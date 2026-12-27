/**
 * The `instagram` adapter: the connector's form, and one action per tool.
 *
 * Each action is the host tool `instagram_<name>`, so a permission rule can
 * allow a read and ask for a write. An action names the setups it works on, and
 * on another one it answers `unsupported` with what it needs. A list answers
 * `{ items, next }`, and a call passes `next` back for the next page.
 */

import { randomUUID } from 'node:crypto';
import type { ActionCall, ActionEffect, Adapter, Capability, CheckResult, Connector, ViewHandle } from '@ahpd/sdk';
import { reactionBody } from './driver.js';
import { InstagramError } from './graph.js';
import type { GraphClient } from './graph.js';
import { DEFAULT_GRAPH_VERSION, INSTAGRAM, LOGIN_TITLES, loginOf } from './types.js';
import type { InstagramConnectorConfig, InstagramLogin, MessageEvent, OutboundMessage, StoredInstagramMessage } from './types.js';

/** Which setups an action works on, and the permission it needs on each. */
export interface ActionSpec {
  setups: readonly InstagramLogin[];
  permission: string;
  /** What the action does to the world, which the host turns into the tool's hints and a default ask. */
  effect: ActionEffect;
}

/** Every setup: what Instagram Login serves, Facebook Login and Unified Login serve too. */
export const ALL_SETUPS: readonly InstagramLogin[] = ['instagram', 'facebook', 'unified'];

/** The setups and permissions of each action, which `run` checks and `get_account` reports. */
export const ACTION_SPECS: Record<string, ActionSpec> = {
  get_account: { setups: ALL_SETUPS, permission: 'instagram_business_basic / instagram_basic', effect: 'read' },
  send_message: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'write' },
  send_media: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'write' },
  send_private_reply: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments and pages_messaging', effect: 'write' },
  react_to_message: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'write' },
  mark_seen: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'write' },
  list_conversations: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'read' },
  read_conversation: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'read' },
  get_user_profile: { setups: ALL_SETUPS, permission: 'instagram_business_manage_messages / instagram_manage_messages', effect: 'read' },
  // A simulate connector's only: on a live one it could put in a message from a person linked to any sender id.
  simulate_inbound: { setups: ALL_SETUPS, permission: 'none', effect: 'write' },
  list_media: { setups: ALL_SETUPS, permission: 'instagram_business_basic / instagram_basic', effect: 'read' },
  get_media: { setups: ALL_SETUPS, permission: 'instagram_business_basic / instagram_basic', effect: 'read' },
  list_stories: { setups: ALL_SETUPS, permission: 'instagram_business_basic / instagram_basic', effect: 'read' },
  set_comments_enabled: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'write' },
  list_comments: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'read' },
  reply_to_comment: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'write' },
  create_comment: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'write' },
  hide_comment: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'write' },
  delete_comment: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'destructive' },
  list_mentions: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'read' },
  reply_to_mention: { setups: ALL_SETUPS, permission: 'instagram_business_manage_comments / instagram_manage_comments', effect: 'write' },
  get_account_insights: { setups: ALL_SETUPS, permission: 'instagram_business_manage_insights / instagram_manage_insights', effect: 'read' },
  get_media_insights: { setups: ALL_SETUPS, permission: 'instagram_business_manage_insights / instagram_manage_insights', effect: 'read' },
};

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
const need = (input: Record<string, unknown>, key: string): string => {
  const value = str(input[key]);
  if (value === undefined) throw new Error(`${key} is required`);
  return value;
};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map((one) => str(one)).filter((one): one is string => one !== undefined) : []);
const limitOf = (input: Record<string, unknown>, most = 100): number | undefined =>
  typeof input['limit'] === 'number' && input['limit'] > 0 ? Math.min(Math.floor(input['limit']), most) : undefined;

const NEXT = { type: 'string', description: 'The `next` cursor a previous page answered.' } as const;
const LIMIT = { type: 'number', description: 'How many items a page holds.' } as const;

const MEDIA_FIELDS = 'id,caption,media_type,media_product_type,media_url,permalink,shortcode,thumbnail_url,timestamp,username,like_count,comments_count,is_comment_enabled';
const COMMENT_FIELDS = 'id,text,timestamp,username,like_count,hidden,parent_id,from{id,username},replies{id,text,timestamp,username,hidden}';
const PROFILE_FIELDS = 'name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user,is_verified_user';
const ACCOUNT_METRICS = ['reach', 'views', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'saves', 'shares', 'replies', 'follows_and_unfollows', 'profile_links_taps'];
const MEDIA_METRICS = ['reach', 'views', 'likes', 'comments', 'saved', 'shares', 'total_interactions'];

/** The input and answer keys that hold an id a call touched, for the host's audit. Never text or a token. */
const TARGET_KEYS = ['to', 'userId', 'from', 'commentId', 'mediaId', 'messageId', 'conversationId', 'id', 'containerId', 'hashtagId'];

/** The ids a call touched, read from its input and its answer. */
export const targetsOf = (input: Record<string, unknown>, answer: unknown): string[] => {
  const ids = new Set<string>();
  const take = (from: unknown): void => {
    if (typeof from !== 'object' || from === null || Array.isArray(from)) return;
    for (const key of TARGET_KEYS) {
      const value = (from as Record<string, unknown>)[key];
      if (typeof value === 'string' && value !== '' && value.length <= 200) ids.add(value);
    }
  };
  take(input);
  take(answer);
  return [...ids];
};

/** One action capability. */
const action = (name: string, title: string, description: string, properties: Record<string, unknown>, required: string[] = []): Capability => ({
  type: 'action',
  name,
  title,
  description,
  // A tool that takes nothing says so, so its input is not taken for an object left unnamed.
  input: { type: 'object', properties, ...(Object.keys(properties).length === 0 ? { additionalProperties: false } : {}), ...(required.length === 0 ? {} : { required }) },
});

export const INSTAGRAM_CAPABILITIES: Capability[] = [
  { type: 'view', name: 'main', title: 'Account', description: 'The profile Meta serves for this account: its picture, name, biography and counts, with the setup and the app it uses.' },
  { type: 'view', name: 'webhook', title: 'Webhook activity', description: 'The last webhook deliveries of this account, and the ones refused.' },
  { type: 'receive', name: 'webhook', title: 'Meta webhook', description: 'Messages, echoes, reactions, comments and mentions of this account.', path: '/plugins/instagram' },
  // --- account ---
  action('get_account', 'Get Instagram account', 'The profile, the setup, the permissions the token holds and the tool groups this setup serves.', {}),
  // --- messaging ---
  action('send_message', 'Send Instagram message', 'Send text to a person who wrote in the last 24 hours, with optional quick replies (up to 13) and a message to reply to.', {
    to: { type: 'string', description: 'The person\'s Instagram-scoped id (IGSID).' },
    text: { type: 'string', description: 'The text, at most 1000 bytes.' },
    quickReplies: {
      type: 'array',
      description: 'Up to 13 quick replies; each title is cut at 20 characters.',
      items: { type: 'object', properties: { key: { type: 'string' }, label: { type: 'string' } }, required: ['key', 'label'] },
    },
    replyTo: { type: 'string', description: 'The message id (mid) to reply to.' },
    humanAgent: { type: 'boolean', description: 'A person answers, up to 7 days after the person last wrote (the HUMAN_AGENT tag). Never for automation; the app needs Meta\'s Human Agent feature.' },
  }, ['to', 'text']),
  action('send_media', 'Send Instagram media', 'Send images (up to 10), an audio, a video or a PDF to a person who wrote in the last 24 hours. Each is a public https: URL or a file of the session\'s attachments.', {
    to: { type: 'string', description: 'The person\'s IGSID.' },
    media: { type: 'string', enum: ['image', 'audio', 'video', 'document'], description: 'The kind of media; a document is a PDF.' },
    urls: { type: 'array', items: { type: 'string' }, description: 'Public https: URLs, up to 10 images or one of another kind.' },
    paths: { type: 'array', items: { type: 'string' }, description: 'Files of the session\'s attachments, instead of URLs.' },
  }, ['to', 'media']),
  action('send_private_reply', 'Send private reply', 'Answer one comment in the commenter\'s inbox: once per comment, within 7 days.', {
    commentId: { type: 'string', description: 'The comment to answer.' },
    text: { type: 'string', description: 'The text.' },
  }, ['commentId', 'text']),
  action('react_to_message', 'React to Instagram message', 'React to a message with an emoji, a heart by default, or take the reaction back.', {
    to: { type: 'string', description: 'The person\'s IGSID.' },
    messageId: { type: 'string', description: 'The message id (mid).' },
    emoji: { type: 'string', description: 'The reaction, any emoji; `love`, a heart, when absent.' },
    unreact: { type: 'boolean', description: 'Take the reaction back.' },
  }, ['to', 'messageId']),
  action('mark_seen', 'Mark Instagram chat seen', 'Mark a person\'s messages seen, and optionally show typing.', {
    to: { type: 'string', description: 'The person\'s IGSID.' },
    typing: { type: 'boolean', description: 'Show typing after marking seen.' },
  }, ['to']),
  action('list_conversations', 'List Instagram conversations', 'The account\'s threads, newest first.', { next: NEXT, limit: LIMIT }),
  action('read_conversation', 'Read Instagram conversation', 'The messages ahpd kept with a person, and Meta\'s 20 latest of the thread.', {
    to: { type: 'string', description: 'The person\'s IGSID.' },
    conversationId: { type: 'string', description: 'The thread id list_conversations answered.' },
  }),
  action('get_user_profile', 'Get Instagram user profile', 'Name, username and follow flags of a person who wrote to the account.', {
    userId: { type: 'string', description: 'The person\'s IGSID.' },
  }, ['userId']),
  action('simulate_inbound', 'Simulate Instagram message', 'Put in a message as if a person sent it, to test flows, bots and the inbox.', {
    from: { type: 'string', description: 'A made-up IGSID.' },
    name: { type: 'string', description: 'The sender\'s name.' },
    text: { type: 'string', description: 'The text.' },
    choiceKey: { type: 'string', description: 'A quick reply key, as if the person tapped it.' },
  }, ['from', 'text']),
  // --- publishing ---
  action('list_media', 'List Instagram media', 'The account\'s published media, newest first, with permalinks.', { next: NEXT, limit: LIMIT }),
  action('get_media', 'Get Instagram media', 'One media, its carousel children and its counts.', { mediaId: { type: 'string', description: 'The media id.' } }, ['mediaId']),
  action('list_stories', 'List Instagram stories', 'The stories live now.', { next: NEXT }),
  action('set_comments_enabled', 'Turn Instagram comments on or off', 'Turn comments on or off for one media.', {
    mediaId: { type: 'string', description: 'The media id.' },
    enabled: { type: 'boolean', description: 'Whether comments are on.' },
  }, ['mediaId', 'enabled']),
  // --- engagement ---
  action('list_comments', 'List Instagram comments', 'The comments of one media, with their replies.', { mediaId: { type: 'string', description: 'The media id.' }, next: NEXT, limit: LIMIT }, ['mediaId']),
  action('reply_to_comment', 'Reply to Instagram comment', 'Answer a comment in public.', {
    commentId: { type: 'string', description: 'The comment to answer.' },
    text: { type: 'string', description: 'The text.' },
  }, ['commentId', 'text']),
  action('create_comment', 'Comment on Instagram media', 'Comment on one of the account\'s own media.', {
    mediaId: { type: 'string', description: 'The media id.' },
    text: { type: 'string', description: 'The text.' },
  }, ['mediaId', 'text']),
  action('hide_comment', 'Hide Instagram comment', 'Hide or unhide a comment.', {
    commentId: { type: 'string', description: 'The comment id.' },
    hidden: { type: 'boolean', description: 'Hide it (true, the default) or show it again (false).' },
  }, ['commentId']),
  action('delete_comment', 'Delete Instagram comment', 'Delete a comment on the account\'s media.', { commentId: { type: 'string', description: 'The comment id.' } }, ['commentId']),
  action('list_mentions', 'List Instagram mentions', 'Media the account is tagged in.', { next: NEXT, limit: LIMIT }),
  action('reply_to_mention', 'Reply to Instagram mention', 'Answer a caption or a comment that mentions the account.', {
    mediaId: { type: 'string', description: 'The media that mentions the account.' },
    commentId: { type: 'string', description: 'The comment that mentions it, when the mention is in a comment.' },
    text: { type: 'string', description: 'The text.' },
  }, ['mediaId', 'text']),
  // --- insights ---
  action('get_account_insights', 'Get Instagram account insights', 'Account metrics and demographics over a period.', {
    metrics: { type: 'array', items: { type: 'string' }, description: `The metrics. Default: ${ACCOUNT_METRICS.join(', ')}.` },
    period: { type: 'string', enum: ['day', 'week', 'days_28', 'month', 'lifetime'], description: 'The period, default day.' },
    since: { type: 'string', description: 'The start, as a date or a Unix time.' },
    until: { type: 'string', description: 'The end, as a date or a Unix time.' },
    breakdown: { type: 'string', description: 'A breakdown for a demographic metric, such as country or age.' },
    metricType: { type: 'string', enum: ['total_value', 'time_series'], description: 'Default total_value.' },
  }),
  action('get_media_insights', 'Get Instagram media insights', 'One media\'s metrics.', {
    mediaId: { type: 'string', description: 'The media id.' },
    metrics: { type: 'array', items: { type: 'string' }, description: `The metrics. Default: ${MEDIA_METRICS.join(', ')}.` },
  }, ['mediaId']),
];

/** The connector's form. */
export const INSTAGRAM_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    // A new connector's form starts on Unified Login, which Meta recommends. A saved connector with no `login` stays on Instagram Login: see `loginOf`.
    login: {
      type: 'string',
      title: 'Setup',
      enum: ['unified', 'instagram', 'facebook'],
      default: 'unified',
      description: 'unified: Unified Login, which Meta recommends (graph.facebook.com, a system user token, no Page). instagram: Instagram Login (graph.instagram.com). facebook: Facebook Login (graph.facebook.com, through a Page).',
    },
    accountId: { type: 'string', title: 'Instagram Account ID', description: 'The professional account\'s id. The check finds it when empty, or lists the accounts the token reaches.' },
    pageId: { type: 'string', title: 'Facebook Page ID', description: 'The Page linked to the account, on Facebook Login only.' },
    token: { type: 'string', title: 'Access Token', secret: true, description: 'An access token: Generate token in the App Dashboard, or your own app\'s. The plugin refreshes an Instagram Login token; a Unified Login token does not expire.' },
    appId: { type: 'string', title: 'App ID', description: 'The Meta app id. The check says when the token belongs to another app.' },
    appSecret: { type: 'string', title: 'App Secret', secret: true, description: 'The Meta app secret, which signs each webhook and the token exchange.' },
    verifyToken: { type: 'string', title: 'Webhook Verify Token', secret: true, description: 'A word you choose, which Meta sends to verify the webhook URL.' },
    responder: { type: 'string', title: 'Default Responder', description: 'Who answers a new conversation: flow://<id> or bot://<slug>.' },
    allowPersons: { type: 'boolean', title: 'Allow Linked Persons', description: 'Let host persons link their Instagram account (default true).' },
    echoTakeover: { type: 'boolean', title: 'Reply From App Takes Over', description: 'A reply sent from the Instagram app pauses the flow or the bot (default true).' },
    graphVersion: { type: 'string', title: 'Graph API Version', description: `The Graph API version (default ${DEFAULT_GRAPH_VERSION}).` },
    publicUrl: { type: 'string', title: 'Public URL', description: 'This daemon\'s public https: address, which Meta fetches post media from. When empty, the public Host a signed webhook came to; set it behind a proxy that rewrites Host to localhost.' },
    simulate: { type: 'boolean', title: 'Simulate Mode', description: 'Send nothing to Meta, and keep what would be sent.' },
  },
  required: ['token'],
};

/** A connector's config as the plugin reads it, with what the plugin learned of the account. */
export const configOf = (connector: Connector, defaultGraphVersion: string, learned: { accountId?: string; appUserId?: string } = {}): InstagramConnectorConfig => {
  const cfg = connector.config;
  const text = (key: string): string | undefined => str(cfg[key]);
  const login = loginOf(cfg);
  const accountId = text('accountId') ?? learned.accountId ?? '';
  const pageId = text('pageId');
  const appId = text('appId');
  const responder = text('responder');
  const publicUrl = text('publicUrl');
  return {
    id: connector.id,
    ...(connector.owner === undefined ? {} : { owner: connector.owner as InstagramConnectorConfig['owner'] & string }),
    login,
    accountId,
    ...(learned.appUserId === undefined ? {} : { appUserId: learned.appUserId }),
    ...(pageId === undefined ? {} : { pageId }),
    token: text('token') ?? '',
    ...(appId === undefined ? {} : { appId }),
    appSecret: text('appSecret') ?? '',
    verifyToken: text('verifyToken') ?? '',
    ...(responder === undefined ? {} : { responder }),
    allowPersons: cfg['allowPersons'] !== false,
    echoTakeover: cfg['echoTakeover'] !== false,
    graphVersion: text('graphVersion') ?? defaultGraphVersion,
    ...(publicUrl === undefined ? {} : { publicUrl: publicUrl.replace(/\/+$/, '') }),
    simulate: cfg['simulate'] === true,
  };
};

/** The account's path in a call: its id, or `me` on Instagram Login before the check found it. On Unified Login `me` is the system user, never the account. */
export const accountPathOf = (cfg: InstagramConnectorConfig): string => {
  if (cfg.accountId !== '') return cfg.accountId;
  if (cfg.login === 'instagram') return 'me';
  throw new InstagramError('unsupported', 'the check has not found the Instagram account yet; set accountId or run the check');
};

/** What the adapter needs from the plugin. */
export interface AdapterDeps {
  graph: GraphClient;
  defaultGraphVersion: string;
  /** The connector's config, with what the plugin learned of its account. */
  configOf(connector: Connector): InstagramConnectorConfig;
  /** Start serving one connector. */
  open(cfg: InstagramConnectorConfig, view: ViewHandle | undefined): () => void;
  /** Check the token and find the account. */
  check(cfg: InstagramConnectorConfig): Promise<CheckResult>;
  /** Send a message through the same path the driver sends, so its echo is known. */
  send(cfg: InstagramConnectorConfig, to: string, message: OutboundMessage | { kind: 'raw'; body: Record<string, unknown>; text: string }, limit?: string): Promise<{ externalId: string }>;
  /** The messages the plugin kept with one person. */
  readMessages(connectorId: string, chatId?: string, limit?: number): Promise<StoredInstagramMessage[]>;
  /** Put a message in as if a person sent it. */
  emitInbound(event: MessageEvent): Promise<void>;
  /** The permissions the check found, for `get_account`. */
  permissionsOf(connectorId: string): string[] | undefined;
  /** A file of the session's attachments as a URL Meta can fetch. Absent until the media route exists. */
  serveFile?(cfg: InstagramConnectorConfig, call: ActionCall | undefined, path: string): Promise<{ url: string; mime: string }>;
  /** More actions, run before the ones here; answers `undefined` for an action it does not run. */
  extra?(cfg: InstagramConnectorConfig, action: string, input: Record<string, unknown>, call: ActionCall | undefined): Promise<unknown>;
  /** More capabilities and specs, from the parts built later. */
  capabilities?: Capability[];
  specs?: Record<string, ActionSpec>;
}

export function createInstagramAdapter(deps: AdapterDeps): Adapter {
  const specs: Record<string, ActionSpec> = { ...ACTION_SPECS, ...deps.specs };

  const refuseSetup = (cfg: InstagramConnectorConfig, name: string): void => {
    const spec = specs[name];
    if (spec === undefined || spec.setups.includes(cfg.login)) return;
    const wanted = spec.setups.map((one) => LOGIN_TITLES[one]).join(' or ');
    throw new InstagramError('unsupported', `${name} needs ${wanted} with ${spec.permission}; this connector uses ${LOGIN_TITLES[cfg.login]}`);
  };

  const run = async (cfg: InstagramConnectorConfig, name: string, input: Record<string, unknown>, call: ActionCall | undefined): Promise<unknown> => {
    refuseSetup(cfg, name);
    const extra = await deps.extra?.(cfg, name, input, call);
    if (extra !== undefined) return extra;
    const account = (): string => accountPathOf(cfg);

    switch (name) {
      case 'get_account': {
        const fields = cfg.login === 'instagram'
          ? 'user_id,username,name,account_type,profile_picture_url,followers_count,follows_count,media_count'
          : 'id,username,name,profile_picture_url,followers_count,follows_count,media_count';
        const profile = await deps.graph.request(cfg, account(), { query: { fields } });
        const groups = [...new Set(Object.entries(specs).filter(([, spec]) => spec.setups.includes(cfg.login)).map(([one]) => one))];
        return { profile, setup: cfg.login, permissions: deps.permissionsOf(cfg.id) ?? 'unknown', actions: groups };
      }

      case 'send_message': {
        const to = need(input, 'to');
        const text = need(input, 'text');
        const replyTo = str(input['replyTo']);
        const quick = Array.isArray(input['quickReplies']) ? (input['quickReplies'] as Record<string, unknown>[]) : [];
        if (quick.length > 13) throw new InstagramError('unsupported', 'a message takes at most 13 quick replies');
        const message: OutboundMessage = quick.length > 0
          ? { kind: 'choices', text, menu: 'quickReplies', options: quick.map((one) => ({ key: String(one['key']), label: String(one['label']) })), ...(replyTo === undefined ? {} : { replyTo }) }
          : { kind: 'text', text, ...(replyTo === undefined ? {} : { replyTo }) };
        if (input['humanAgent'] === true) {
          // Meta allows the tag only for a person's reply, so a call an automation, a bot or a plugin made is refused.
          const via = call?.caller?.via;
          if (via === 'automation' || via === 'bot' || via === 'plugin') {
            throw new InstagramError('unsupported', `the HUMAN_AGENT tag is for a person's reply, and this call came from ${via}`);
          }
          if (quick.length > 0) throw new InstagramError('unsupported', 'a HUMAN_AGENT message takes no quick replies');
          const body = { recipient: { id: to }, messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT', message: { text }, ...(replyTo === undefined ? {} : { reply_to: { mid: replyTo } }) };
          const tagged = await deps.send(cfg, to, { kind: 'raw', body, text });
          return { ok: true, messageId: tagged.externalId, humanAgent: true, simulated: cfg.simulate };
        }
        const sent = await deps.send(cfg, to, message);
        return { ok: true, messageId: sent.externalId, simulated: cfg.simulate };
      }

      case 'send_media': {
        const to = need(input, 'to');
        const media = str(input['media']) as 'image' | 'audio' | 'video' | 'document' | undefined;
        if (media === undefined || !['image', 'audio', 'video', 'document'].includes(media)) throw new Error('media is one of image, audio, video, document');
        const urls = strings(input['urls']);
        const paths = strings(input['paths']);
        if (paths.length > 0) {
          if (deps.serveFile === undefined) throw new InstagramError('unsupported', 'this plugin cannot serve a local file yet; pass a public https: URL');
          for (const path of paths) urls.push((await deps.serveFile(cfg, call, path)).url);
        }
        if (urls.length === 0) throw new Error('urls or paths is required');
        if (media !== 'image' && urls.length > 1) throw new InstagramError('unsupported', `one message takes one ${media}`);
        if (urls.length > 10) throw new InstagramError('unsupported', 'one message takes at most 10 images');
        for (const url of urls) {
          if (!/^https:\/\//i.test(url)) throw new InstagramError('unsupported', `${url} is not a public https: URL`);
        }
        const type = media === 'document' ? 'file' : media;
        const body = urls.length === 1
          ? { recipient: { id: to }, message: { attachment: { type, payload: { url: urls[0] } } } }
          : { recipient: { id: to }, message: { attachments: urls.map((url) => ({ type, payload: { url } })) } };
        const sent = await deps.send(cfg, to, { kind: 'raw', body, text: `[${media}]` }, media === 'audio' || media === 'video' ? 'sendMedia' : 'send');
        return { ok: true, messageId: sent.externalId, simulated: cfg.simulate };
      }

      case 'send_private_reply': {
        const commentId = need(input, 'commentId');
        const text = need(input, 'text');
        const path = cfg.login === 'facebook' ? `${cfg.pageId ?? ''}/messages` : `${account()}/messages`;
        if (cfg.login === 'facebook' && (cfg.pageId ?? '') === '') throw new InstagramError('unsupported', 'a Facebook Login connector needs pageId to send messages');
        const answer = await deps.graph.request(cfg, path, { method: 'POST', limit: 'privateReply', json: { recipient: { comment_id: commentId }, message: { text } } });
        return { ok: true, messageId: answer['message_id'] ?? null, recipientId: answer['recipient_id'] ?? null, simulated: cfg.simulate };
      }

      case 'react_to_message': {
        const to = need(input, 'to');
        const messageId = need(input, 'messageId');
        const unreact = input['unreact'] === true;
        const emoji = typeof input['emoji'] === 'string' && input['emoji'].trim() !== '' ? input['emoji'].trim() : 'love';
        await deps.send(cfg, to, { kind: 'raw', text: '', body: reactionBody(to, messageId, unreact ? '' : emoji) });
        return { ok: true, simulated: cfg.simulate };
      }

      case 'mark_seen': {
        const to = need(input, 'to');
        await deps.send(cfg, to, { kind: 'raw', text: '', body: { recipient: { id: to }, sender_action: 'mark_seen' } });
        if (input['typing'] === true) await deps.send(cfg, to, { kind: 'raw', text: '', body: { recipient: { id: to }, sender_action: 'typing_on' } });
        return { ok: true, simulated: cfg.simulate };
      }

      case 'list_conversations': {
        const owner = cfg.login === 'facebook' ? (cfg.pageId ?? account()) : account();
        return await deps.graph.list(cfg, `${owner}/conversations`, {
          platform: 'instagram',
          fields: 'id,updated_time,participants',
          limit: limitOf(input, 50),
        }, str(input['next']), 'conversations');
      }

      case 'read_conversation': {
        const to = str(input['to']);
        let conversationId = str(input['conversationId']);
        const stored = await deps.readMessages(cfg.id, to, 100);
        if (conversationId === undefined && to !== undefined) {
          const owner = cfg.login === 'facebook' ? (cfg.pageId ?? account()) : account();
          const found = await deps.graph.list(cfg, `${owner}/conversations`, { platform: 'instagram', user_id: to }, undefined, 'conversations');
          conversationId = str(found.items[0]?.['id']);
        }
        if (conversationId === undefined) {
          if (to === undefined) throw new Error('to or conversationId is required');
          return { stored, latest: [] };
        }
        const thread = await deps.graph.request(cfg, conversationId, { query: { fields: 'messages{id,created_time,from,to,message}' }, limit: 'conversations' });
        const latest = Array.isArray((thread['messages'] as Record<string, unknown> | undefined)?.['data'])
          ? (thread['messages'] as Record<string, unknown>)['data']
          : [];
        return { conversationId, stored, latest };
      }

      case 'get_user_profile':
        return await deps.graph.request(cfg, need(input, 'userId'), { query: { fields: PROFILE_FIELDS } });

      case 'simulate_inbound': {
        if (!cfg.simulate) throw new InstagramError('unsupported', 'simulate_inbound runs only on a connector in simulate mode');
        const from = need(input, 'from');
        const text = String(input['text'] ?? '');
        const choiceKey = str(input['choiceKey']);
        const externalId = `mid.sim.in.${randomUUID()}`;
        const senderName = str(input['name']);
        await deps.emitInbound({
          kind: 'message',
          platform: INSTAGRAM,
          connectorId: cfg.id,
          ...(cfg.owner === undefined ? {} : { owner: cfg.owner }),
          ...(cfg.responder === undefined ? {} : { responder: cfg.responder }),
          allowPersons: cfg.allowPersons,
          externalId,
          timestamp: new Date().toISOString(),
          chatId: from,
          senderId: from,
          ...(senderName === undefined ? {} : { senderName }),
          text,
          messageType: choiceKey === undefined ? 'text' : 'choice',
          ...(choiceKey === undefined ? {} : { choiceKey, choiceLabel: text }),
        });
        return { ok: true, externalId, connectorId: cfg.id };
      }

      case 'list_media':
        return await deps.graph.list(cfg, `${account()}/media`, { fields: MEDIA_FIELDS, limit: limitOf(input) }, str(input['next']));

      case 'get_media':
        return await deps.graph.request(cfg, need(input, 'mediaId'), { query: { fields: `${MEDIA_FIELDS},children{id,media_type,media_url,thumbnail_url}` } });

      case 'list_stories':
        return await deps.graph.list(cfg, `${account()}/stories`, { fields: MEDIA_FIELDS }, str(input['next']));

      case 'set_comments_enabled': {
        if (typeof input['enabled'] !== 'boolean') throw new Error('enabled is required');
        await deps.graph.request(cfg, need(input, 'mediaId'), { method: 'POST', query: { comment_enabled: input['enabled'] } });
        return { ok: true, mediaId: need(input, 'mediaId'), enabled: input['enabled'], simulated: cfg.simulate };
      }

      case 'list_comments':
        return await deps.graph.list(cfg, `${need(input, 'mediaId')}/comments`, { fields: COMMENT_FIELDS, limit: limitOf(input, 50) }, str(input['next']));

      case 'reply_to_comment': {
        const answer = await deps.graph.request(cfg, `${need(input, 'commentId')}/replies`, { method: 'POST', query: { message: need(input, 'text') } });
        return { ok: true, commentId: answer['id'] ?? null, simulated: cfg.simulate };
      }

      case 'create_comment': {
        const answer = await deps.graph.request(cfg, `${need(input, 'mediaId')}/comments`, { method: 'POST', query: { message: need(input, 'text') } });
        return { ok: true, commentId: answer['id'] ?? null, simulated: cfg.simulate };
      }

      case 'hide_comment': {
        const hidden = input['hidden'] !== false;
        await deps.graph.request(cfg, need(input, 'commentId'), { method: 'POST', query: { hide: hidden } });
        return { ok: true, commentId: need(input, 'commentId'), hidden, simulated: cfg.simulate };
      }

      case 'delete_comment':
        await deps.graph.request(cfg, need(input, 'commentId'), { method: 'DELETE' });
        return { ok: true, commentId: need(input, 'commentId'), deleted: true, simulated: cfg.simulate };

      case 'list_mentions':
        return await deps.graph.list(cfg, `${account()}/tags`, { fields: 'id,caption,media_type,media_url,permalink,timestamp,username', limit: limitOf(input) }, str(input['next']));

      case 'reply_to_mention': {
        const commentId = str(input['commentId']);
        const answer = await deps.graph.request(cfg, `${account()}/mentions`, {
          method: 'POST',
          query: { media_id: need(input, 'mediaId'), ...(commentId === undefined ? {} : { comment_id: commentId }), message: need(input, 'text') },
        });
        return { ok: true, commentId: answer['id'] ?? null, simulated: cfg.simulate };
      }

      case 'get_account_insights': {
        const metrics = strings(input['metrics']);
        const answer = await deps.graph.request(cfg, `${account()}/insights`, {
          query: {
            metric: (metrics.length === 0 ? ACCOUNT_METRICS : metrics).join(','),
            period: str(input['period']) ?? 'day',
            metric_type: str(input['metricType']) ?? 'total_value',
            since: str(input['since']),
            until: str(input['until']),
            breakdown: str(input['breakdown']),
          },
        });
        return { items: Array.isArray(answer['data']) ? answer['data'] : [] };
      }

      case 'get_media_insights': {
        const metrics = strings(input['metrics']);
        const answer = await deps.graph.request(cfg, `${need(input, 'mediaId')}/insights`, { query: { metric: (metrics.length === 0 ? MEDIA_METRICS : metrics).join(',') } });
        return { items: Array.isArray(answer['data']) ? answer['data'] : [] };
      }

      default:
        throw new Error(`Unknown Instagram action: ${name}`);
    }
  };

  return {
    name: INSTAGRAM,
    title: 'Instagram',
    description: 'One professional Instagram account: its messages, comments, media, insights and posts.',
    icons: [{ src: 'mark:instagram' }],
    schema: INSTAGRAM_SCHEMA,
    // Each action says its effect, from its spec, so the host sets the tool's hints and asks before a destructive one.
    capabilities: [...INSTAGRAM_CAPABILITIES, ...(deps.capabilities ?? [])].map((one) => {
      const effect = one.type === 'action' ? specs[one.name]?.effect : undefined;
      return effect === undefined ? one : { ...one, effect };
    }),
    // A connector runs only the actions its setup serves, so a Facebook Login action is not offered on Instagram Login or Unified Login.
    // simulate_inbound is offered only on a connector in simulate mode.
    actions: (connector) => {
      const login = loginOf(connector.config);
      const simulate = connector.config['simulate'] === true;
      return Object.entries(specs)
        .filter(([name, spec]) => spec.setups.includes(login) && (name !== 'simulate_inbound' || simulate))
        .map(([name]) => name);
    },
    open: (connector, view) => deps.open(deps.configOf(connector), view),
    check: async (connector) => await deps.check(deps.configOf(connector)),
    run: async (connector, name, input, call) => {
      const answer = await run(deps.configOf(connector), name, input, call);
      call?.target?.(...targetsOf(input, answer));
      return answer;
    },
  };
}
