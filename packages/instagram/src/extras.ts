/**
 * The actions Meta serves on Facebook Login only, and the ice breakers.
 *
 * Deleting media, likes, hashtag search, business discovery and live media
 * need a Facebook Login connector and a permission Meta grants that setup. On
 * Instagram Login and Unified Login each one answers `unsupported`, and the
 * host does not offer it there, since the adapter says which actions a
 * connector runs. Meta documents none of them for Unified Login, so they wait
 * for a live check there. Ice breakers work on every setup.
 */

import type { Capability } from '@ahpd/sdk';
import { accountPathOf, ALL_SETUPS } from './adapter.js';
import type { ActionSpec } from './adapter.js';
import { InstagramError } from './graph.js';
import type { PluginPart, PluginState } from './plugin.js';
import type { InstagramConnectorConfig } from './types.js';

const FB_ONLY = ['facebook'] as const;

export const EXTRA_SPECS: Record<string, ActionSpec> = {
  delete_media: { setups: FB_ONLY, permission: 'instagram_manage_contents', effect: 'destructive' },
  like: { setups: FB_ONLY, permission: 'instagram_manage_engagement', effect: 'write' },
  search_hashtag: { setups: FB_ONLY, permission: 'instagram_basic with Instagram Public Content Access (reviewed)', effect: 'read' },
  discover_business: { setups: FB_ONLY, permission: 'instagram_basic with Instagram Public Content Access (reviewed)', effect: 'read' },
  list_live_media: { setups: FB_ONLY, permission: 'instagram_basic', effect: 'read' },
  set_ice_breakers: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'write' },
};

const action = (name: string, title: string, description: string, properties: Record<string, unknown>, required: string[] = []): Capability => ({
  type: 'action',
  name,
  title,
  description,
  // A tool that takes nothing says so, so its input is not taken for an object left unnamed.
  input: { type: 'object', properties, ...(Object.keys(properties).length === 0 ? { additionalProperties: false } : {}), ...(required.length === 0 ? {} : { required }) },
});

const MEDIA_FIELDS = 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count';

export const EXTRA_CAPABILITIES: Capability[] = [
  action('delete_media', 'Delete Instagram media', 'Delete one post, reel, story or carousel. It cannot be brought back. Not a carousel child or an ad. Facebook Login only.', {
    mediaId: { type: 'string', description: 'The media id.' },
  }, ['mediaId']),
  action('like', 'Like on Instagram', 'Like or unlike a media or a comment, as the account. Not a story. Facebook Login only.', {
    mediaId: { type: 'string', description: 'The media to like, or' },
    commentId: { type: 'string', description: 'the comment to like.' },
    unlike: { type: 'boolean', description: 'Take the like back.' },
  }),
  action('search_hashtag', 'Search an Instagram hashtag', 'The top or recent public media of one hashtag. An account searches at most 30 hashtags a week. Facebook Login only, with Public Content Access.', {
    hashtag: { type: 'string', description: 'The hashtag, with or without #.' },
    order: { type: 'string', enum: ['top', 'recent'], description: 'Top media (default) or the last 24 hours.' },
    next: { type: 'string', description: 'The `next` cursor a previous page answered.' },
  }, ['hashtag']),
  action('discover_business', 'Discover an Instagram business', 'Another business or creator account\'s public profile and latest media. Facebook Login only.', {
    username: { type: 'string', description: 'The account\'s username, without @.' },
    media: { type: 'number', description: 'How many latest media to read (default 12, at most 50).' },
  }, ['username']),
  action('list_live_media', 'List Instagram live media', 'The account\'s live broadcast on now, whose comments come as live_comment events and are answered with create_comment. Facebook Login only.', {}),
  action('set_ice_breakers', 'Set Instagram ice breakers', 'Set up to 4 questions a person can tap to start a conversation, or remove them with an empty list.', {
    questions: {
      type: 'array',
      description: 'Up to 4 questions, each with the key a tap sends back.',
      items: { type: 'object', properties: { question: { type: 'string' }, key: { type: 'string' } }, required: ['question', 'key'] },
    },
    locale: { type: 'string', description: 'The locale the questions are for (default `default`).' },
  }, ['questions']),
];

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
const need = (input: Record<string, unknown>, key: string): string => {
  const value = str(input[key]);
  if (value === undefined) throw new Error(`${key} is required`);
  return value;
};

/** The path ice breakers are set on: the Page on Facebook Login, `me` on Instagram Login, the account id on Unified Login. */
const profilePathOf = (cfg: InstagramConnectorConfig): string =>
  `${cfg.login === 'facebook' ? (cfg.pageId ?? accountPathOf(cfg)) : cfg.login === 'unified' ? accountPathOf(cfg) : 'me'}/messenger_profile`;

export const extrasPart = (state: PluginState): PluginPart => {
  /** Hashtag ids found once, since a search counts against the weekly 30. */
  const hashtags = new Map<string, string>();

  const run = async (cfg: InstagramConnectorConfig, name: string, input: Record<string, unknown>): Promise<unknown> => {
    const account = accountPathOf(cfg);
    switch (name) {
      case 'delete_media': {
        const mediaId = need(input, 'mediaId');
        await state.graph.request(cfg, mediaId, { method: 'DELETE' });
        return { ok: true, mediaId, deleted: true, simulated: cfg.simulate };
      }

      case 'like': {
        const mediaId = str(input['mediaId']);
        const commentId = str(input['commentId']);
        if ((mediaId === undefined) === (commentId === undefined)) throw new Error('like takes one of mediaId or commentId');
        const unlike = input['unlike'] === true;
        await state.graph.request(cfg, `${account}/likes`, {
          method: unlike ? 'DELETE' : 'POST',
          limit: 'like',
          query: mediaId === undefined ? { comment_id: commentId } : { media_id: mediaId },
        });
        return { ok: true, ...(mediaId === undefined ? { commentId } : { mediaId }), liked: !unlike, simulated: cfg.simulate };
      }

      case 'search_hashtag': {
        const tag = need(input, 'hashtag').replace(/^#/, '').toLowerCase();
        const key = `${cfg.id}\u0000${tag}`;
        let hashtagId = hashtags.get(key);
        if (hashtagId === undefined) {
          const found = await state.graph.request(cfg, 'ig_hashtag_search', { limit: 'hashtag', query: { user_id: account, q: tag } });
          const first = Array.isArray(found['data']) ? found['data'][0] as Record<string, unknown> | undefined : undefined;
          hashtagId = typeof first?.['id'] === 'string' ? first['id'] : undefined;
          if (hashtagId === undefined) throw new InstagramError('not_found', `no hashtag #${tag}`);
          hashtags.set(key, hashtagId);
        }
        const edge = input['order'] === 'recent' ? 'recent_media' : 'top_media';
        const page = await state.graph.list(cfg, `${hashtagId}/${edge}`, { user_id: account, fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count' }, str(input['next']));
        return { hashtagId, ...page };
      }

      case 'discover_business': {
        const username = need(input, 'username').replace(/^@/, '');
        if (!/^[\w.]{1,30}$/.test(username)) throw new Error('username is letters, digits, dots and underscores');
        const count = typeof input['media'] === 'number' ? Math.min(Math.max(Math.floor(input['media']), 0), 50) : 12;
        const fields = `business_discovery.username(${username}){id,username,name,biography,website,followers_count,follows_count,media_count,profile_picture_url,media.limit(${String(count)}){${MEDIA_FIELDS}}}`;
        const answer = await state.graph.request(cfg, account, { query: { fields } });
        const found = answer['business_discovery'] as Record<string, unknown> | undefined;
        if (found === undefined) {
          if (cfg.simulate) return { simulated: true };
          throw new InstagramError('not_found', `@${username} is not a business or creator account`);
        }
        const media = found['media'] as { data?: unknown[] } | undefined;
        return { ...found, media: { items: Array.isArray(media?.data) ? media.data : [] } };
      }

      case 'list_live_media':
        return await state.graph.list(cfg, `${account}/live_media`, { fields: 'id,media_type,media_product_type,owner,username,timestamp' });

      case 'set_ice_breakers': {
        const raw = Array.isArray(input['questions']) ? input['questions'] as Record<string, unknown>[] : [];
        if (raw.length > 4) throw new InstagramError('unsupported', 'an account takes at most 4 ice breakers');
        const path = profilePathOf(cfg);
        if (raw.length === 0) {
          await state.graph.request(cfg, path, { method: 'DELETE', json: { platform: 'instagram', fields: ['ice_breakers'] } });
          return { ok: true, removed: true, simulated: cfg.simulate };
        }
        const questions = raw.map((one) => ({ question: need(one, 'question').slice(0, 80), payload: need(one, 'key').slice(0, 1000) }));
        await state.graph.request(cfg, path, {
          method: 'POST',
          json: { platform: 'instagram', ice_breakers: [{ locale: str(input['locale']) ?? 'default', call_to_actions: questions }] },
        });
        return { ok: true, count: questions.length, simulated: cfg.simulate };
      }

      default:
        return undefined;
    }
  };

  return {
    deps: {
      capabilities: EXTRA_CAPABILITIES,
      specs: EXTRA_SPECS,
      extra: async (cfg, name, input) => await run(cfg, name, input),
    },
  };
};
