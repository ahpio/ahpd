/**
 * Publishing: `publish_media`, its publish job, and the recovery of a job after a restart.
 *
 * A publish follows Meta's two steps: create a container with the media, wait
 * until Meta has fetched and processed it, then `media_publish` it. The job is
 * a record in `instagram-publications`, written before each step, so a daemon
 * that stops at any point resumes the job on the next open and never posts one
 * publication twice: a container Meta published already says `PUBLISHED`.
 *
 * The plugin keeps no drafts and no approval of its own. `publish_media` is a
 * write tool, and the host asks before it runs, as its permission rules say.
 */

import { randomBytes } from 'node:crypto';
import { open as openFile, readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { ActionCall, ActionCaller, Capability } from '@ahpd/sdk';
import { reason } from '@ahpd/sdk';
import { accountPathOf, ALL_SETUPS } from './adapter.js';
import type { ActionSpec } from './adapter.js';
import { InstagramError } from './graph.js';
import { createMediaServer, MEDIA_LIFE_MS, MEDIA_PATH, publicBaseOf } from './media.js';
import type { MediaServer } from './media.js';
import type { PluginPart, PluginState } from './plugin.js';
import type { InstagramConnectorConfig } from './types.js';

/** What a publication is. A feed video is a reel: Meta has no other feed video. */
export type PublicationKind = 'image' | 'reel' | 'story' | 'carousel';

/** One media of a publication: a URL Meta fetches, and the served file behind it when there is one. */
export interface PublicationMedia {
  media: 'image' | 'video';
  /** A public URL the caller gave. Absent for a served file, whose URL holds its token. */
  url?: string;
  /** The served file: its token, path and type, so a restart serves it again. */
  token?: string;
  path?: string;
  mime?: string;
  /** Whether the bytes went to a resumable container, on Facebook Login. */
  uploaded?: boolean;
}

/** A publish job, kept in `instagram-publications`. */
export interface Publication {
  id: string;
  connectorId: string;
  kind: PublicationKind;
  caption?: string;
  media: PublicationMedia[];
  options: { shareToFeed?: boolean; coverUrl?: string; thumbOffset?: number; altText?: string };
  state: 'publishing' | 'published' | 'failed';
  /** Who asked for the publish, as the host named the call's caller. */
  caller?: ActionCaller;
  childIds?: string[];
  containerId?: string;
  mediaId?: string;
  permalink?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  /** When the served files stop being served. */
  mediaExpiresAt: number;
}

/** How often a container is polled at first, and how many times. */
const FIRST_EVERY_MS = 5_000;
const FIRST_POLLS = 60;
/** Then, for a video still in progress, each minute for 24 hours. */
const LATER_EVERY_MS = 60_000;
const LATER_POLLS = 24 * 60;

/** Image types Meta does not take for a post. */
const NOT_JPEG = new Set(['.png', '.gif', '.webp', '.heic', '.heif', '.bmp', '.tif', '.tiff', '.avif', '.svg']);

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

/**
 * Refuse an image that is not JPEG, as Meta does for a post.
 *
 * Phase 1 refuses: see the Instagram connector brief, *Media*, at git 64aee3813,
 * and the Instagram plan's `deferred.md` in `.project/plans/plugin/`.
 * Note for later: converting an image to JPEG is phase 3 work, a host or
 * plugin feature that WhatsApp's audio needs too; until then the caller sends
 * a JPEG.
 */
const refuseNotJpeg = async (one: { url?: string; path?: string }): Promise<void> => {
  if (one.path !== undefined) {
    const handle = await openFile(one.path, 'r');
    try {
      const head = Buffer.alloc(3);
      await handle.read(head, 0, 3, 0);
      if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return;
    }
    finally {
      await handle.close();
    }
    throw new InstagramError('media_rejected', `${one.path} is not a JPEG image; Instagram posts take JPEG only, so send a JPEG`);
  }
  if (one.url !== undefined) {
    let ext = '';
    try { ext = extname(new URL(one.url).pathname).toLowerCase(); }
    catch { ext = ''; }
    if (NOT_JPEG.has(ext)) throw new InstagramError('media_rejected', `${one.url} is a ${ext.slice(1)} image; Instagram posts take JPEG only, so send a JPEG`);
  }
};

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v']);
const kindOfFile = (pathOrUrl: string): 'image' | 'video' => {
  let ext = '';
  try { ext = extname(/^https?:/i.test(pathOrUrl) ? new URL(pathOrUrl).pathname : pathOrUrl).toLowerCase(); }
  catch { ext = ''; }
  return VIDEO_EXT.has(ext) ? 'video' : 'image';
};

const PUBLISHING = { setups: ALL_SETUPS, permission: 'instagram_business_content_publish / instagram_content_publish' } as const;

export const PUBLISHING_SPECS: Record<string, ActionSpec> = {
  publish_media: { ...PUBLISHING, effect: 'write' },
  list_publications: { setups: ALL_SETUPS, permission: 'none', effect: 'read' },
  get_publishing_limit: { ...PUBLISHING, effect: 'read' },
};

const MEDIA_ITEM = {
  type: 'object',
  properties: {
    url: { type: 'string', description: 'A public https: URL.' },
    path: { type: 'string', description: 'A file of the session\'s attachments, instead of a URL.' },
    media: { type: 'string', enum: ['image', 'video'], description: 'Image or video; read from the name when absent.' },
  },
} as const;

export const PUBLISHING_CAPABILITIES: Capability[] = [
  {
    type: 'action',
    name: 'publish_media',
    title: 'Publish on Instagram',
    description: 'Publish an image, a reel, a story or a carousel (2 to 10 items). An image must be a JPEG. Waits up to 5 minutes; a video still processing goes on, and fires publication_published or publication_failed.',
    input: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['image', 'reel', 'story', 'carousel'], description: 'What to publish. A feed video is a reel.' },
        caption: { type: 'string', description: 'The caption, with hashtags and mentions. A story has none.' },
        url: { type: 'string', description: 'The media\'s public https: URL, for an image, a reel or a story.' },
        path: { type: 'string', description: 'A file of the session\'s attachments, instead of a URL.' },
        media: { type: 'string', enum: ['image', 'video'], description: 'For a story: image or video; read from the name when absent.' },
        items: { type: 'array', items: MEDIA_ITEM, description: 'For a carousel: 2 to 10 images or videos.' },
        shareToFeed: { type: 'boolean', description: 'For a reel: also show it in the feed (default true).' },
        coverUrl: { type: 'string', description: 'For a reel: a cover image URL.' },
        thumbOffset: { type: 'number', description: 'For a reel: the cover frame, in milliseconds.' },
        altText: { type: 'string', description: 'For an image: the alternative text.' },
      },
      required: ['kind'],
    },
  },
  {
    type: 'action',
    name: 'list_publications',
    title: 'List Instagram publications',
    description: 'The publish jobs this plugin ran for the account, newest first, by state.',
    input: { type: 'object', properties: { state: { type: 'string', enum: ['publishing', 'published', 'failed'] } } },
  },
  {
    type: 'action',
    name: 'get_publishing_limit',
    title: 'Get Instagram publishing limit',
    description: 'The posts the account published in the last 24 hours, and the most Meta allows.',
    input: { type: 'object', properties: {}, additionalProperties: false },
  },
];

/** The publication as a tool answers it, with no served URL, since that URL holds its token. */
const shown = (job: Publication): Record<string, unknown> => ({
  id: job.id,
  kind: job.kind,
  state: job.state,
  ...(job.caption === undefined ? {} : { caption: job.caption }),
  media: job.media.map((one) => ({ media: one.media, ...(one.url === undefined ? {} : { url: one.url }), ...(one.path === undefined ? {} : { file: one.path }) })),
  ...(job.mediaId === undefined ? {} : { mediaId: job.mediaId }),
  ...(job.permalink === undefined ? {} : { permalink: job.permalink }),
  ...(job.error === undefined ? {} : { error: job.error }),
  createdAt: job.createdAt,
  updatedAt: job.updatedAt,
});

/** The publishing part of the plugin: the media route, the actions and the recovery. */
export const publishingPart = (state: PluginState): PluginPart => {
  const jobs = state.host.records('instagram-publications', { format: 'json' });
  const media: MediaServer = createMediaServer({ now: state.now, learnedOrigin: state.learnedOrigin });
  /** Jobs a loop drives now, so a reopen does not start a second one. */
  const driving = new Set<string>();
  const loops = new Set<Promise<void>>();
  let closed = false;
  let wake!: () => void;
  const closing = new Promise<void>((resolve) => { wake = resolve; });
  /** Wait between polls, and stop waiting when the plugin closes. */
  const nap = async (ms: number): Promise<void> => { await Promise.race([state.sleep(ms), closing]); };

  const save = async (job: Publication): Promise<void> => {
    job.updatedAt = new Date(state.now()).toISOString();
    await jobs.put(job as unknown as Parameters<typeof jobs.put>[0]);
  };

  const urlOf = (cfg: InstagramConnectorConfig, one: PublicationMedia): string => {
    if (one.url !== undefined) return one.url;
    if (one.token === undefined) throw new InstagramError('not_found', 'a served file of this publication is gone');
    return `${publicBaseOf(cfg, state.learnedOrigin())}${MEDIA_PATH}${one.token}`;
  };

  /** The posts used and allowed, or `undefined` when Meta did not say. */
  const limitOf = async (cfg: InstagramConnectorConfig): Promise<{ used: number; total: number } | undefined> => {
    const answer = await state.graph.request(cfg, `${accountPathOf(cfg)}/content_publishing_limit`, { query: { fields: 'quota_usage,config' } });
    const row = Array.isArray(answer['data']) ? answer['data'][0] as Record<string, unknown> | undefined : undefined;
    const config = row?.['config'] as Record<string, unknown> | undefined;
    if (typeof row?.['quota_usage'] !== 'number' || typeof config?.['quota_total'] !== 'number') return undefined;
    return { used: row['quota_usage'], total: config['quota_total'] };
  };

  /** One container: its fields as Meta takes them. */
  const containerQuery = (cfg: InstagramConnectorConfig, job: Publication, one: PublicationMedia, carouselItem: boolean): Record<string, string | number | boolean | undefined> => {
    if (resumable(cfg, one)) {
      // A local video on Facebook Login goes to Meta as bytes, with no served URL.
      const mediaType = carouselItem ? 'VIDEO' : job.kind === 'story' ? 'STORIES' : 'REELS';
      return {
        upload_type: 'resumable',
        media_type: mediaType,
        ...(carouselItem ? { is_carousel_item: true } : {}),
        ...(mediaType === 'REELS' ? { caption: job.caption, share_to_feed: job.options.shareToFeed, cover_url: job.options.coverUrl, thumb_offset: job.options.thumbOffset } : {}),
      };
    }
    const url = urlOf(cfg, one);
    if (carouselItem) {
      return one.media === 'video' ? { media_type: 'VIDEO', video_url: url, is_carousel_item: true } : { image_url: url, is_carousel_item: true };
    }
    if (job.kind === 'story') return one.media === 'video' ? { media_type: 'STORIES', video_url: url } : { media_type: 'STORIES', image_url: url };
    if (job.kind === 'reel') {
      return {
        media_type: 'REELS',
        video_url: url,
        caption: job.caption,
        share_to_feed: job.options.shareToFeed,
        cover_url: job.options.coverUrl,
        thumb_offset: job.options.thumbOffset,
      };
    }
    return { image_url: url, caption: job.caption, alt_text: job.options.altText };
  };

  /** Whether a media goes as bytes to a resumable container: a local video, on Facebook Login. */
  const resumable = (cfg: InstagramConnectorConfig, one: PublicationMedia): boolean =>
    cfg.login === 'facebook' && one.media === 'video' && one.path !== undefined;

  /** Create one media's container, and send its bytes when it is resumable. */
  const containerFor = async (cfg: InstagramConnectorConfig, job: Publication, one: PublicationMedia, carouselItem: boolean): Promise<string> => {
    const id = await createContainer(cfg, containerQuery(cfg, job, one, carouselItem));
    if (resumable(cfg, one)) {
      await state.graph.upload(cfg, id, new Uint8Array(await readFile(one.path!)));
      one.uploaded = true;
    }
    return id;
  };

  const createContainer = async (cfg: InstagramConnectorConfig, query: Record<string, string | number | boolean | undefined>): Promise<string> => {
    const answer = await state.graph.request(cfg, `${accountPathOf(cfg)}/media`, { method: 'POST', query });
    const id = typeof answer['id'] === 'string' ? answer['id'] : '';
    if (id === '') throw new InstagramError('meta_error', 'Meta answered no container id');
    return id;
  };

  /** A container's status, as Meta names it. */
  const statusOf = async (cfg: InstagramConnectorConfig, containerId: string): Promise<{ code: string; detail?: string }> => {
    const answer = await state.graph.request(cfg, containerId, { query: { fields: 'status_code,status' } });
    const code = typeof answer['status_code'] === 'string' ? answer['status_code'] : cfg.simulate ? 'FINISHED' : 'IN_PROGRESS';
    return { code, ...(typeof answer['status'] === 'string' ? { detail: answer['status'] } : {}) };
  };

  /** The media a container became, found in the account's latest media, for a job a restart cut. */
  const findPublished = async (cfg: InstagramConnectorConfig, job: Publication): Promise<{ mediaId?: string; permalink?: string }> => {
    const path = `${accountPathOf(cfg)}/${job.kind === 'story' ? 'stories' : 'media'}`;
    const latest = await state.graph.list(cfg, path, { fields: 'id,caption,permalink,timestamp', limit: 10 });
    const since = Date.parse(job.createdAt) - 60_000;
    const after = latest.items.filter((one) => typeof one['timestamp'] !== 'string' || Date.parse(one['timestamp']) >= since);
    const found = after.find((one) => job.caption === undefined || one['caption'] === job.caption) ?? after[0];
    if (found === undefined) return {};
    return {
      ...(typeof found['id'] === 'string' ? { mediaId: found['id'] } : {}),
      ...(typeof found['permalink'] === 'string' ? { permalink: found['permalink'] } : {}),
    };
  };

  const finish = async (cfg: InstagramConnectorConfig, job: Publication, outcome: { mediaId?: string; permalink?: string } | { error: string }): Promise<void> => {
    if ('error' in outcome) {
      job.state = 'failed';
      job.error = outcome.error;
      await save(job);
      state.fire(cfg, 'publication_failed', { jobId: job.id, kind: job.kind, error: outcome.error });
    }
    else {
      job.state = 'published';
      if (outcome.mediaId !== undefined) job.mediaId = outcome.mediaId;
      if (outcome.permalink !== undefined) job.permalink = outcome.permalink;
      await save(job);
      state.fire(cfg, 'publication_published', {
        jobId: job.id,
        kind: job.kind,
        ...(job.mediaId === undefined ? {} : { mediaId: job.mediaId }),
        ...(job.permalink === undefined ? {} : { permalink: job.permalink }),
      });
    }
    for (const one of job.media) if (one.token !== undefined) media.end(one.token);
  };

  /** Publish a finished container, once. */
  const publish = async (cfg: InstagramConnectorConfig, job: Publication): Promise<void> => {
    const answer = await state.graph.request(cfg, `${accountPathOf(cfg)}/media_publish`, { method: 'POST', query: { creation_id: job.containerId } });
    const mediaId = typeof answer['id'] === 'string' ? answer['id'] : undefined;
    if (mediaId !== undefined) job.mediaId = mediaId;
    await save(job);
    let permalink: string | undefined;
    if (mediaId !== undefined) {
      try {
        const read = await state.graph.request(cfg, mediaId, { query: { fields: 'permalink' } });
        permalink = typeof read['permalink'] === 'string' ? read['permalink'] : undefined;
      }
      catch {
        // The post is live; a permalink that does not read is left out.
      }
    }
    await finish(cfg, job, { ...(mediaId === undefined ? {} : { mediaId }), ...(permalink === undefined ? {} : { permalink }) });
  };

  /**
   * Drive one job from where its record says, until it is published or failed,
   * or until the first polls run out. Answers whether the job is still going.
   */
  const step = async (cfg: InstagramConnectorConfig, job: Publication, polls: number, every: number): Promise<boolean> => {
    if (job.containerId === undefined) {
      if (job.kind === 'carousel') {
        const childIds = job.childIds ?? [];
        for (const one of job.media.slice(childIds.length)) {
          childIds.push(await containerFor(cfg, job, one, true));
          job.childIds = childIds;
          await save(job);
        }
        job.containerId = await createContainer(cfg, { media_type: 'CAROUSEL', children: childIds.join(','), caption: job.caption });
      }
      else {
        job.containerId = await containerFor(cfg, job, job.media[0]!, false);
      }
      await save(job);
    }
    for (let poll = 0; poll < polls && !closed; poll += 1) {
      const status = await statusOf(cfg, job.containerId);
      if (status.code === 'FINISHED') {
        await publish(cfg, job);
        return false;
      }
      if (status.code === 'PUBLISHED') {
        await finish(cfg, job, await findPublished(cfg, job).catch(() => ({})));
        return false;
      }
      if (status.code === 'ERROR' || status.code === 'EXPIRED') {
        await finish(cfg, job, { error: `media_rejected: Meta could not process the media (${status.code}${status.detail === undefined ? '' : `: ${status.detail}`})` });
        return false;
      }
      await nap(every);
    }
    return !closed;
  };

  /** The rest of a job, after the first polls, in the background. */
  const goOn = (cfg: InstagramConnectorConfig, job: Publication, polls: number, every: number): void => {
    if (driving.has(job.id)) return;
    driving.add(job.id);
    const loop = (async () => {
      try {
        const going = await step(cfg, job, polls, every);
        if (going && !closed) await finish(cfg, job, { error: 'media_rejected: Meta did not finish processing the media within 24 hours' });
      }
      catch (error) {
        if (!closed) await finish(cfg, job, { error: reason(error) });
      }
    })().catch((error: unknown) => { state.host.log.warn(`instagram ${cfg.id}: publication ${job.id} failed: ${reason(error)}`); });
    loops.add(loop);
    void loop.finally(() => {
      loops.delete(loop);
      driving.delete(job.id);
    });
  };

  /** Read the input into a job's media, serving local files. */
  const mediaOf = async (cfg: InstagramConnectorConfig, kind: PublicationKind, input: Record<string, unknown>, call: ActionCall | undefined): Promise<PublicationMedia[]> => {
    const raw: Record<string, unknown>[] = kind === 'carousel'
      ? (Array.isArray(input['items']) ? input['items'] as Record<string, unknown>[] : [])
      : [{ url: input['url'], path: input['path'], media: input['media'] }];
    if (kind === 'carousel' && (raw.length < 2 || raw.length > 10)) throw new InstagramError('unsupported', 'a carousel takes 2 to 10 items');
    const out: PublicationMedia[] = [];
    for (const one of raw) {
      const url = str(one['url']);
      const path = str(one['path']);
      if ((url === undefined) === (path === undefined)) throw new Error('each media is one url or one path');
      const said = one['media'] === 'video' || one['media'] === 'image' ? one['media'] : undefined;
      const mediaKind = kind === 'reel' ? 'video' : kind === 'image' ? 'image' : said ?? kindOfFile(url ?? path!);
      if (url !== undefined) {
        if (!/^https:\/\//i.test(url)) throw new InstagramError('unsupported', `${url} is not a public https: URL`);
        if (mediaKind === 'image') await refuseNotJpeg({ url });
        out.push({ media: mediaKind, url });
        continue;
      }
      if (cfg.login === 'facebook' && mediaKind === 'video') {
        // A local video on Facebook Login goes to Meta as bytes, so it is not served.
        const checked = await media.checkFile(call?.files, path!);
        out.push({ media: mediaKind, path: checked.path, mime: checked.mime });
        continue;
      }
      const served = await media.serveFile(cfg, call?.files, path!, MEDIA_LIFE_MS);
      try {
        if (mediaKind === 'image') await refuseNotJpeg({ path: served.path });
      }
      catch (error) {
        media.end(served.token);
        throw error;
      }
      out.push({ media: mediaKind, token: served.token, path: served.path, mime: served.mime });
    }
    return out;
  };

  const publishMedia = async (cfg: InstagramConnectorConfig, input: Record<string, unknown>, call: ActionCall | undefined): Promise<unknown> => {
    const said = str(input['kind']);
    const kind: PublicationKind | undefined = said === 'video' ? 'reel' : said === 'image' || said === 'reel' || said === 'story' || said === 'carousel' ? said : undefined;
    if (kind === undefined) throw new Error('kind is one of image, reel, story, carousel');
    const caption = kind === 'story' ? undefined : str(input['caption']);
    if (caption !== undefined && caption.length > 2200) throw new InstagramError('unsupported', 'a caption has at most 2200 characters');
    const limit = await limitOf(cfg).catch(() => undefined);
    if (limit !== undefined && limit.used >= limit.total) {
      throw new InstagramError('quota_exhausted', `the account published ${String(limit.used)} of its ${String(limit.total)} posts in the last 24 hours`);
    }
    const items = await mediaOf(cfg, kind, input, call);
    const at = state.now();
    const job: Publication = {
      id: `p${randomBytes(8).toString('hex')}`,
      connectorId: cfg.id,
      kind,
      ...(caption === undefined ? {} : { caption }),
      media: items,
      options: {
        ...(typeof input['shareToFeed'] === 'boolean' ? { shareToFeed: input['shareToFeed'] } : {}),
        ...(str(input['coverUrl']) === undefined ? {} : { coverUrl: str(input['coverUrl'])! }),
        ...(typeof input['thumbOffset'] === 'number' ? { thumbOffset: input['thumbOffset'] } : {}),
        ...(str(input['altText']) === undefined ? {} : { altText: str(input['altText'])! }),
      },
      state: 'publishing',
      ...(call?.caller === undefined ? {} : { caller: call.caller }),
      createdAt: new Date(at).toISOString(),
      updatedAt: new Date(at).toISOString(),
      mediaExpiresAt: at + MEDIA_LIFE_MS,
    };
    await save(job);
    driving.add(job.id);
    let going: boolean;
    try {
      going = await step(cfg, job, FIRST_POLLS, FIRST_EVERY_MS);
    }
    catch (error) {
      driving.delete(job.id);
      await finish(cfg, job, { error: reason(error) });
      throw error;
    }
    driving.delete(job.id);
    if (going) goOn(cfg, job, LATER_POLLS, LATER_EVERY_MS);
    return {
      ...shown(job),
      simulated: cfg.simulate,
      ...(going ? { note: 'Meta is still processing the media; the plugin goes on, and fires publication_published or publication_failed' } : {}),
    };
  };

  /** Resume a connector's jobs a restart cut. */
  const recover = async (cfg: InstagramConnectorConfig): Promise<void> => {
    for (const row of await jobs.list()) {
      const job = row as unknown as Publication;
      if (job.connectorId !== cfg.id || job.state !== 'publishing' || driving.has(job.id)) continue;
      for (const one of job.media) {
        if (one.token !== undefined && one.path !== undefined) media.serveAgain(cfg, one.token, one.path, one.mime ?? 'application/octet-stream', job.mediaExpiresAt);
      }
      if (job.containerId === undefined && job.media.some((one) => one.token !== undefined) && job.mediaExpiresAt <= state.now()) {
        await finish(cfg, job, { error: 'the daemon stopped before Meta took the media, and the served files have expired; publish again' });
        continue;
      }
      const single = job.media[0];
      if (job.kind !== 'carousel' && job.containerId !== undefined && single !== undefined && resumable(cfg, single) && single.uploaded !== true) {
        // The bytes did not all reach Meta before the stop, so they go again from the start.
        await state.graph.upload(cfg, job.containerId, new Uint8Array(await readFile(single.path!)));
        single.uploaded = true;
        await save(job);
      }
      state.host.log.info(`instagram ${cfg.id}: resuming publication ${job.id}`);
      const left = Math.max(1, Math.ceil((Date.parse(job.createdAt) + 24 * 3_600_000 - state.now()) / LATER_EVERY_MS));
      goOn(cfg, job, Math.min(left, LATER_POLLS), job.containerId === undefined ? FIRST_EVERY_MS : LATER_EVERY_MS);
    }
  };

  return {
    deps: {
      capabilities: PUBLISHING_CAPABILITIES,
      specs: PUBLISHING_SPECS,
      serveFile: async (cfg, call, path) => {
        const served = await media.serveFile(cfg, call?.files, path, 3_600_000);
        return { url: served.url, mime: served.mime };
      },
      extra: async (cfg, action, input, call) => {
        switch (action) {
          case 'publish_media':
            return await publishMedia(cfg, input, call);
          case 'list_publications': {
            const wanted = str(input['state']);
            const mine = (await jobs.list())
              .map((row) => row as unknown as Publication)
              .filter((job) => job.connectorId === cfg.id && (wanted === undefined || job.state === wanted))
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
            return { items: mine.map(shown) };
          }
          case 'get_publishing_limit': {
            const limit = await limitOf(cfg);
            if (limit === undefined) return { known: false, simulated: cfg.simulate };
            return { used: limit.used, total: limit.total, left: Math.max(0, limit.total - limit.used), window: '24 hours' };
          }
          default:
            return undefined;
        }
      },
    },
    route: async (request, url) => await media.route(request, url),
    opened: (cfg) => {
      void recover(cfg).catch((error: unknown) => { state.host.log.warn(`instagram ${cfg.id}: the publications did not resume: ${reason(error)}`); });
    },
    serveMedia: async (connectorId, bytes, mime) => {
      const cfg = state.connectors.get(connectorId);
      if (cfg === undefined) throw new InstagramError('unsupported', `Instagram connector ${connectorId} is not open`);
      return media.serveBytes(cfg, bytes, mime);
    },
    close: async () => {
      closed = true;
      wake();
      await Promise.allSettled([...loops]);
    },
  };
};
