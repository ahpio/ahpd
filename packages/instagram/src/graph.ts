/**
 * A thin `fetch` client for the Instagram API, on both hosts.
 *
 * Instagram Login calls `graph.instagram.com`, and Facebook Login and Unified
 * Login call `graph.facebook.com`; the paths and the bodies are the same Graph API. The
 * request, the error body and the usage header are copied from `@ahpd/whatsapp`
 * and extended, as the brief says: no Meta SDK and no shared Meta package.
 *
 * Every failure is an `InstagramError` whose message starts with a code a
 * caller can act on. A message never carries the token, because the token
 * travels in a header and the exchange's query never reaches an error.
 */

import { randomUUID } from 'node:crypto';
import { createLimiter } from '@ahpd/sdk';
import type { LimitRule } from '@ahpd/sdk';
import { DEFAULT_GRAPH_VERSION } from './types.js';
import type { FetchLike, InstagramConnectorConfig } from './types.js';

export const IG_HOST = 'https://graph.instagram.com';
export const FB_HOST = 'https://graph.facebook.com';
export const RUPLOAD_HOST = 'https://rupload.facebook.com';

/** The codes a failed action starts its message with. */
export type InstagramErrorCode =
  | 'unsupported'
  | 'permission_missing'
  | 'window_closed'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'media_rejected'
  | 'not_found'
  | 'token_invalid'
  | 'files_refused'
  | 'meta_error';

/** A failure with a code the caller can act on. */
export class InstagramError extends Error {
  readonly code: InstagramErrorCode;
  /** The HTTP status Meta answered, when the failure came from Meta. */
  status = 0;
  constructor(code: InstagramErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'InstagramError';
    this.code = code;
  }
}

/** The limits of the research note's *Rate limits*, by the name a call counts under. */
export const LIMITS: Record<string, readonly LimitRule[]> = {
  send: [{ limit: 100, windowMs: 1000 }],
  sendMedia: [{ limit: 10, windowMs: 1000 }],
  conversations: [{ limit: 2, windowMs: 1000 }],
  privateReply: [{ limit: 750, windowMs: 3_600_000 }],
  like: [{ limit: 50, windowMs: 5000 }],
  hashtag: [{ limit: 30, windowMs: 7 * 86_400_000 }],
};

/** Meta's limit codes: app, user, Page, custom, Instagram. */
const LIMIT_CODES = new Set([4, 17, 32, 613, 80002]);

/** What the Graph API answered on failure, as far as the mapping reads it. */
interface MetaError {
  message: string;
  code?: number;
  subcode?: number;
  userMessage?: string;
}

const asObj = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

const metaErrorOf = (status: number, body: Record<string, unknown>, text: string): MetaError => {
  const error = asObj(body['error']);
  return {
    message: typeof error?.['message'] === 'string' ? error['message'] : `Meta answered HTTP ${status}${text === '' ? '' : `: ${text.slice(0, 200)}`}`,
    ...(typeof error?.['code'] === 'number' ? { code: error['code'] } : {}),
    ...(typeof error?.['error_subcode'] === 'number' ? { subcode: error['error_subcode'] } : {}),
    ...(typeof error?.['error_user_msg'] === 'string' ? { userMessage: error['error_user_msg'] } : {}),
  };
};

/**
 * Meta's error as one of the brief's codes, with what to do next.
 *
 * `waitMinutes` is what the usage header said, for a limit.
 */
export const mapGraphError = (status: number, error: MetaError, waitMinutes = 0): InstagramError => {
  const { code, subcode, message } = error;
  const reasonText = error.userMessage ?? message;
  if (code === 10 && subcode === 2534022) {
    return new InstagramError('window_closed', 'the person last wrote more than 24 hours ago, so Instagram takes no message until they write again');
  }
  if (code === 9 && subcode === 2207042) {
    return new InstagramError('quota_exhausted', 'the account has no post left in its daily publishing limit');
  }
  if (code !== undefined && LIMIT_CODES.has(code)) {
    const minutes = Math.max(waitMinutes, 1);
    return new InstagramError('rate_limited', `Meta's rate limit was reached (${String(code)}); wait about ${String(minutes)} minute${minutes === 1 ? '' : 's'}`);
  }
  if (code === 190 || code === 102 || code === 463 || code === 467) {
    return new InstagramError('token_invalid', `the token expired or was revoked: ${message}. Paste a new token on the connector`);
  }
  if (code === 10 || code === 200 || (code !== undefined && code >= 200 && code < 300)) {
    return new InstagramError('permission_missing', `${message}. The token lacks a permission this call needs`);
  }
  if (subcode !== undefined && subcode >= 2207000 && subcode < 2208000) {
    const fetchFailed = subcode === 2207052 || subcode === 2207003;
    return new InstagramError('media_rejected', `${reasonText}${fetchFailed ? '. The media URL may not be publicly reachable' : ''}`);
  }
  if (status === 404 || (code === 100 && subcode === 33)) {
    return new InstagramError('not_found', `${message}. The object does not exist, or is older than the API keeps`);
  }
  return new InstagramError('meta_error', reasonText);
};

/** One request to the Graph API. */
export interface GraphRequest {
  method?: 'GET' | 'POST' | 'DELETE';
  /** Query parameters; an undefined value is left out. */
  query?: Record<string, string | number | boolean | undefined>;
  /** A JSON body. */
  json?: unknown;
  /** The limit the call counts under, a key of `LIMITS`. */
  limit?: string;
  /** Call `graph.facebook.com` whatever the connector's login. */
  facebook?: boolean;
}

/** One page of a list, and the cursor of the next. */
export interface Page {
  items: Record<string, unknown>[];
  next?: string;
}

export interface GraphClient {
  /** One call, with the limiter, the usage header and the retries of a `GET`. */
  request(cfg: InstagramConnectorConfig, path: string, request?: GraphRequest): Promise<Record<string, unknown>>;
  /** One page of a list: `next` is the cursor a caller passes back. */
  list(cfg: InstagramConnectorConfig, path: string, query?: Record<string, string | number | boolean | undefined>, next?: string, limit?: string): Promise<Page>;
  /** Exchange a short-lived Instagram Login token for one of about 60 days. */
  exchangeToken(cfg: InstagramConnectorConfig): Promise<{ token: string; expiresIn: number }>;
  /** Refresh an Instagram Login token at least 24 hours old. */
  refreshToken(cfg: InstagramConnectorConfig): Promise<{ token: string; expiresIn: number }>;
  /** Read the bytes at a URL Meta gave, such as an attachment on its CDN. */
  fetchBytes(url: string): Promise<{ bytes: Uint8Array; mime: string }>;
  /** Send a video's bytes to a resumable container, on Facebook Login. */
  upload(cfg: InstagramConnectorConfig, containerId: string, bytes: Uint8Array): Promise<void>;
}

export interface GraphClientOptions {
  fetch?: FetchLike;
  /** How the client waits, for a test. */
  sleep?: (ms: number) => Promise<void>;
  /** The clock, for a test. */
  now?: () => number;
  /** Told each call a `simulate` connector would have made. */
  onSimulated?: (cfg: InstagramConnectorConfig, method: string, path: string, body: unknown) => void;
}

/** The share of the usage header's figures that slows the client down. */
const SLOW_ABOVE = 80;

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** What a `simulate` connector is answered, for a call it would have made. */
const simulated = (cfg: InstagramConnectorConfig, method: string, path: string): Record<string, unknown> => {
  if (method === 'DELETE') return { success: true, simulated: true };
  if (method === 'POST') {
    if (path.endsWith('/messages')) return { recipient_id: 'simulated', message_id: `mid.sim.${randomUUID()}`, simulated: true };
    return { id: `sim.${randomUUID().slice(0, 12)}`, success: true, simulated: true };
  }
  if (path.includes('/')) return { data: [], simulated: true };
  return { id: cfg.accountId || 'simulated', user_id: cfg.accountId || 'simulated', username: 'simulated', name: 'Simulated account', simulated: true };
};

export function createGraphClient(options: GraphClientOptions = {}): GraphClient {
  const fetchImpl = options.fetch ?? fetch;
  const sleep = options.sleep ?? realSleep;
  const now = options.now ?? Date.now;
  const limiter = createLimiter(now);
  /** The highest share of the usage header per connector, and when access comes back. */
  const usage = new Map<string, { percent: number; regainAt: number }>();

  /** Wait for room in the connector's limit, or refuse when the wait is long. */
  const takeLimit = async (cfg: InstagramConnectorConfig, name: string | undefined): Promise<void> => {
    if (name === undefined) return;
    const rules = LIMITS[name];
    if (rules === undefined) return;
    for (let tries = 0; tries < 5; tries += 1) {
      const answer = limiter.take(`${cfg.id}\u0000${name}`, rules, now());
      if (answer.ok) return;
      if (answer.retryAfterMs > 2000) {
        const minutes = Math.ceil(answer.retryAfterMs / 60_000);
        throw new InstagramError('rate_limited', `this connector's own limit for ${name} is reached; wait about ${String(minutes)} minute${minutes === 1 ? '' : 's'}`);
      }
      await sleep(answer.retryAfterMs);
    }
    throw new InstagramError('rate_limited', `this connector's own limit for ${name} is reached; try again in a moment`);
  };

  /** Slow down above 80 percent of Meta's usage, and refuse while Meta has cut access. */
  const respectUsage = async (cfg: InstagramConnectorConfig): Promise<void> => {
    const held = usage.get(cfg.id);
    if (held === undefined) return;
    if (held.regainAt > now()) {
      const minutes = Math.ceil((held.regainAt - now()) / 60_000);
      throw new InstagramError('rate_limited', `Meta's usage for this account is at its limit; wait about ${String(minutes)} minute${minutes === 1 ? '' : 's'}`);
    }
    if (held.percent > SLOW_ABOVE) await sleep(Math.min(5000, (held.percent - SLOW_ABOVE) * 100));
  };

  /** Read `X-Business-Use-Case-Usage`, and answer the minutes until access comes back. */
  const readUsage = (cfg: InstagramConnectorConfig, response: Response): number => {
    const header = response.headers.get('x-business-use-case-usage');
    if (header === null) return 0;
    let percent = 0;
    let minutes = 0;
    try {
      const parsed = asObj(JSON.parse(header));
      for (const entries of Object.values(parsed ?? {})) {
        if (!Array.isArray(entries)) continue;
        for (const raw of entries) {
          const one = asObj(raw);
          if (one === undefined) continue;
          for (const key of ['call_count', 'total_cputime', 'total_time']) {
            if (typeof one[key] === 'number') percent = Math.max(percent, one[key]);
          }
          if (typeof one['estimated_time_to_regain_access'] === 'number') minutes = Math.max(minutes, one['estimated_time_to_regain_access']);
        }
      }
    }
    catch {
      return 0;
    }
    usage.set(cfg.id, { percent, regainAt: minutes > 0 ? now() + minutes * 60_000 : 0 });
    return minutes;
  };

  const urlOf = (cfg: InstagramConnectorConfig, path: string, query: GraphRequest['query'], facebook: boolean): string => {
    const base = facebook || cfg.login !== 'instagram' ? FB_HOST : IG_HOST;
    const url = new URL(`${base}/${cfg.graphVersion || DEFAULT_GRAPH_VERSION}/${path.replace(/^\/+/, '')}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url.toString();
  };

  const once = async (cfg: InstagramConnectorConfig, path: string, request: GraphRequest): Promise<Record<string, unknown>> => {
    const method = request.method ?? 'GET';
    const response = await fetchImpl(urlOf(cfg, path, request.query, request.facebook === true), {
      method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        ...(request.json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(request.json === undefined ? {} : { body: JSON.stringify(request.json) }),
    });
    const waitMinutes = readUsage(cfg, response);
    const text = await response.text();
    let body: Record<string, unknown> = {};
    try { body = text === '' ? {} : asObj(JSON.parse(text)) ?? { data: JSON.parse(text) as unknown }; }
    catch { body = { raw: text }; }
    if (!response.ok || body['error'] !== undefined) {
      const error = mapGraphError(response.status, metaErrorOf(response.status, body, text), waitMinutes);
      error.status = response.status;
      throw error;
    }
    return body;
  };

  const request = async (cfg: InstagramConnectorConfig, path: string, req: GraphRequest = {}): Promise<Record<string, unknown>> => {
    const method = req.method ?? 'GET';
    if (cfg.simulate) {
      options.onSimulated?.(cfg, method, path, req.json ?? req.query);
      return simulated(cfg, method, path);
    }
    await takeLimit(cfg, req.limit);
    await respectUsage(cfg);
    // A GET that meets a limit or a server error is tried twice more; a write never is.
    const attempts = method === 'GET' ? 3 : 1;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await once(cfg, path, req);
      }
      catch (error) {
        const retryable = error instanceof InstagramError && (error.code === 'rate_limited' || error.status >= 500);
        if (!retryable || attempt >= attempts) throw error;
        await sleep(500 * 2 ** (attempt - 1));
      }
    }
  };

  /** A token endpoint of Instagram Login, which takes its values in the query and has no version. */
  const tokenCall = async (path: string, query: Record<string, string>): Promise<{ token: string; expiresIn: number }> => {
    const url = new URL(`${IG_HOST}/${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await fetchImpl(url.toString(), { method: 'GET' });
    const text = await response.text();
    let body: Record<string, unknown> = {};
    try { body = asObj(JSON.parse(text)) ?? {}; }
    catch { body = {}; }
    if (!response.ok || body['error'] !== undefined) throw mapGraphError(response.status, metaErrorOf(response.status, body, ''));
    const token = typeof body['access_token'] === 'string' ? body['access_token'] : '';
    if (token === '') throw new InstagramError('meta_error', 'Meta answered no token');
    return { token, expiresIn: typeof body['expires_in'] === 'number' ? body['expires_in'] : 60 * 86_400 };
  };

  return {
    request,

    list: async (cfg, path, query = {}, next, limit) => {
      const body = await request(cfg, path, { query: { ...query, ...(next === undefined ? {} : { after: next }) }, ...(limit === undefined ? {} : { limit }) });
      const items = Array.isArray(body['data']) ? (body['data'] as unknown[]).map((one) => asObj(one) ?? {}) : [];
      const paging = asObj(body['paging']);
      const after = asObj(paging?.['cursors'])?.['after'];
      // A cursor is only worth following while Meta says there is a next page.
      return typeof paging?.['next'] === 'string' && typeof after === 'string' ? { items, next: after } : { items };
    },

    exchangeToken: async (cfg) => {
      if (cfg.appSecret === '') throw new InstagramError('unsupported', 'the token exchange needs the app secret on the connector');
      return await tokenCall('access_token', { grant_type: 'ig_exchange_token', client_secret: cfg.appSecret, access_token: cfg.token });
    },

    refreshToken: async (cfg) => await tokenCall('refresh_access_token', { grant_type: 'ig_refresh_token', access_token: cfg.token }),

    upload: async (cfg, containerId, bytes) => {
      if (cfg.simulate) {
        options.onSimulated?.(cfg, 'POST', `ig-api-upload/${containerId}`, { bytes: bytes.byteLength });
        return;
      }
      const response = await fetchImpl(`${RUPLOAD_HOST}/ig-api-upload/${cfg.graphVersion || DEFAULT_GRAPH_VERSION}/${encodeURIComponent(containerId)}`, {
        method: 'POST',
        headers: { authorization: `OAuth ${cfg.token}`, offset: '0', file_size: String(bytes.byteLength) },
        body: bytes,
      });
      const text = await response.text();
      let body: Record<string, unknown> = {};
      try { body = asObj(JSON.parse(text)) ?? {}; }
      catch { body = {}; }
      if (response.ok && body['success'] === true) return;
      const debug = asObj(body['debug_info']);
      if (debug !== undefined) {
        throw new InstagramError('media_rejected', `the video upload failed: ${typeof debug['message'] === 'string' ? debug['message'] : String(debug['type'] ?? 'unknown')}`);
      }
      throw mapGraphError(response.status, metaErrorOf(response.status, body, ''));
    },

    fetchBytes: async (url) => {
      if (!/^https:\/\//i.test(url)) throw new InstagramError('unsupported', 'only an https: URL Meta gave can be read');
      const response = await fetchImpl(url, { method: 'GET' });
      if (!response.ok) throw new InstagramError(response.status === 404 ? 'not_found' : 'meta_error', `the media answered HTTP ${String(response.status)}`);
      return { bytes: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('content-type') ?? 'application/octet-stream' };
    },
  };
}
