/**
 * Media the plugin serves for Meta to fetch, at `/plugins/instagram/media/<token>`.
 *
 * Meta takes a post's media, and a message's attachment, only from a public
 * URL. The daemon is public for the webhook already, so it serves each file
 * under a random token, until the publish ends or the token's time is up.
 * A local file is taken only inside the calling session's attachments.
 */

import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { resolveInside } from '@ahpd/sdk';
import { InstagramError } from './graph.js';
import type { InstagramConnectorConfig } from './types.js';

/** The route a served file is under. */
export const MEDIA_PATH = '/plugins/instagram/media/';

/** How long a token lives when nothing ends it sooner. */
export const MEDIA_LIFE_MS = 24 * 3_600_000;

/** The largest file the plugin serves: Meta takes a video of up to 300 MB on Instagram Login, 1 GB on Facebook Login. */
const MOST_BYTES = 1024 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.pdf': 'application/pdf',
};

/** The type of a file by its name, or `application/octet-stream`. */
export const mimeOf = (path: string): string => MIME_BY_EXT[extname(path).toLowerCase()] ?? 'application/octet-stream';

/** One served file: a local path, or bytes held in memory. */
interface Served {
  connectorId: string;
  mime: string;
  expiresAt: number;
  path?: string;
  bytes?: Uint8Array;
}

/** What the media server needs from the plugin. */
export interface MediaDeps {
  now: () => number;
  /** The daemon's public origin: the Host of the last webhook an App Secret signed. */
  learnedOrigin(): string | undefined;
}

export interface MediaServer {
  /** A file of the session's attachments, resolved and checked, not served. */
  checkFile(files: string | undefined, path: string): Promise<{ path: string; mime: string }>;
  /** A file of the session's attachments, served under a new token. */
  serveFile(cfg: InstagramConnectorConfig, files: string | undefined, path: string, lifeMs?: number): Promise<{ url: string; token: string; path: string; mime: string }>;
  /** A local path the plugin resolved before, served again under a token it kept, after a restart. */
  serveAgain(cfg: InstagramConnectorConfig, token: string, path: string, mime: string, expiresAt: number): void;
  /** Bytes held in memory, such as a message's attachment from the inbox. */
  serveBytes(cfg: InstagramConnectorConfig, bytes: Uint8Array, mime: string, lifeMs?: number): string;
  /** End a token. */
  end(token: string): void;
  /** Answer a request under `MEDIA_PATH`, or `undefined` for any other path. */
  route(request: Request, url: URL): Promise<Response | undefined>;
}

/** The public base of a connector's served URLs. */
export const publicBaseOf = (cfg: InstagramConnectorConfig, learned: string | undefined): string => {
  const base = cfg.publicUrl ?? learned;
  if (base === undefined || !/^https:\/\//i.test(base)) {
    throw new InstagramError('unsupported', 'Meta fetches a local file from this daemon\'s public https: address, which is not known yet: set publicUrl on the connector, or wait for a signed webhook to a public Host');
  }
  return base.replace(/\/+$/, '');
};

export function createMediaServer(deps: MediaDeps): MediaServer {
  const served = new Map<string, Served>();

  const sweep = (): void => {
    const at = deps.now();
    for (const [token, one] of served) if (one.expiresAt <= at) served.delete(token);
  };

  const urlOf = (cfg: InstagramConnectorConfig, token: string): string => `${publicBaseOf(cfg, deps.learnedOrigin())}${MEDIA_PATH}${token}`;

  const checkFile: MediaServer['checkFile'] = async (files, path) => {
    if (files === undefined || files === '') {
      throw new InstagramError('files_refused', `${path} is not a file of this session, and this call has no attachments folder`);
    }
    let resolved: string;
    try {
      resolved = await resolveInside(files, path);
    }
    catch {
      throw new InstagramError('files_refused', `${path} is outside the session's attachments`);
    }
    const info = await stat(resolved).catch(() => undefined);
    if (info === undefined || !info.isFile()) throw new InstagramError('not_found', `${path} is not a file of this session`);
    if (info.size > MOST_BYTES) throw new InstagramError('media_rejected', `${path} is larger than Meta takes`);
    return { path: resolved, mime: mimeOf(resolved) };
  };

  return {
    checkFile,

    serveFile: async (cfg, files, path, lifeMs = MEDIA_LIFE_MS) => {
      const { path: resolved, mime } = await checkFile(files, path);
      sweep();
      const token = randomBytes(24).toString('base64url');
      const url = urlOf(cfg, token);
      served.set(token, { connectorId: cfg.id, mime, expiresAt: deps.now() + lifeMs, path: resolved });
      return { url, token, path: resolved, mime };
    },

    serveAgain: (cfg, token, path, mime, expiresAt) => {
      if (expiresAt > deps.now()) served.set(token, { connectorId: cfg.id, mime, expiresAt, path });
    },

    serveBytes: (cfg, bytes, mime, lifeMs = 3_600_000) => {
      sweep();
      const token = randomBytes(24).toString('base64url');
      const url = urlOf(cfg, token);
      served.set(token, { connectorId: cfg.id, mime, expiresAt: deps.now() + lifeMs, bytes });
      return url;
    },

    end: (token) => { served.delete(token); },

    route: async (request, url) => {
      if (!url.pathname.startsWith(MEDIA_PATH)) return undefined;
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      const token = url.pathname.slice(MEDIA_PATH.length);
      const one = served.get(token);
      if (one === undefined || one.expiresAt <= deps.now()) {
        served.delete(token);
        return new Response('Not Found', { status: 404 });
      }
      const head = request.method === 'HEAD';
      const of = (size: number) => ({ 'content-type': one.mime, 'content-length': String(size), 'cache-control': 'no-store' });
      if (one.bytes !== undefined) return new Response(head ? null : one.bytes, { status: 200, headers: of(one.bytes.byteLength) });
      // A file is never read whole: HEAD answers from its size, and GET streams it from disk, up to that size.
      const info = await stat(one.path!).catch(() => undefined);
      if (info === undefined || !info.isFile() || info.size > MOST_BYTES) return new Response('Not Found', { status: 404 });
      if (head || info.size === 0) return new Response(head ? null : new Uint8Array(0), { status: 200, headers: of(info.size) });
      const stream = Readable.toWeb(createReadStream(one.path!, { start: 0, end: info.size - 1 })) as unknown as ReadableStream<Uint8Array>;
      return new Response(stream, { status: 200, headers: of(info.size) });
    },
  };
}
