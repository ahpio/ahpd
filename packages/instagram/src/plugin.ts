/**
 * The `instagram` plugin: the adapter, the webhook route, the messaging driver and the trigger type.
 *
 * One connector is one professional account. One route serves every
 * connector, because one Meta app has one callback URL for many accounts, and
 * each entry of a delivery is checked with the secrets of its own account's
 * connectors only. The plugin keeps its own records: the facts it learned of
 * each account and its last token refresh, the event ids it saw in the last 48
 * hours, the comments it heard and the messages it sent and received.
 */

import { createHash } from 'node:crypto';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import { reason, seenIds } from '@ahpd/sdk';
import type { CheckResult, PluginHost, PluginPeer, StoredRecord, TriggerTypeDefinition } from '@ahpd/sdk';
import { accountPathOf, configOf, createInstagramAdapter } from './adapter.js';
import type { AdapterDeps } from './adapter.js';
import { buildMessageBody, createDriver, sendPathOf } from './driver.js';
import { canonicalMid, webhookMid } from './ids.js';
import { createGraphClient, InstagramError } from './graph.js';
import type { GraphClient } from './graph.js';
import { DEFAULT_GRAPH_VERSION, INSTAGRAM, LOGIN_TITLES, MESSAGING_PLATFORM_SLOT } from './types.js';
import type { FetchLike, InboundEvent, InstagramConnectorConfig, MessagingRuntime, OutboundMessage, StoredInstagramMessage } from './types.js';
import { extrasPart } from './extras.js';
import { publishingPart } from './publisher.js';
import { createWebhookMonitor } from './views.js';
import { createAccountViews, PICTURE_SCHEME, PROFILE_EVERY_MS } from './profile.js';
import { accountIdsOf, handleVerifyChallenge, parseEntry, verifyMetaSignature } from './webhook.js';
import type { WebhookItem } from './webhook.js';

export const name = INSTAGRAM;
export const title = 'Instagram';
export const defaults = { graphVersion: DEFAULT_GRAPH_VERSION };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A delivery is retried by Meta for 36 hours; an id is kept longer. */
const SEEN_FOR = 48 * HOUR;
/** How long an echo waits for a send to the same chat to answer, before it is taken as the app's. */
const ECHO_WAIT = 10_000;
/** An Instagram Login token is refreshed once it is this old. */
const REFRESH_AFTER = DAY;
/** A token lives about this long after a refresh. */
const TOKEN_LIFE = 60 * DAY;
/** `token_expiring` fires when a token has fewer than this left. */
const EXPIRING_WITHIN = 7 * DAY;

/** The webhook fields an account is subscribed to on open. */
const IG_FIELDS = 'messages,messaging_postbacks,messaging_seen,messaging_referral,message_reactions,messaging_handover,standby,message_echoes,comments,live_comments';
const FB_FIELDS = 'messages,messaging_postbacks,messaging_seen,messaging_referral,message_reactions,messaging_handovers,standby';
/** On Unified Login, only the fields a live `subscribed_apps` read listed on 2026-12-26, so no unknown field fails the call. */
const UNIFIED_FIELDS = 'messages,messaging_postbacks,messaging_seen,messaging_referral,message_reactions,standby,comments,live_comments,mentions';

/** A token's first letters say which side of Meta made it: `EAA` a Facebook-side token, `IG` an Instagram Login token. */
const tokenSideOf = (token: string): 'facebook' | 'instagram' | undefined =>
  token.startsWith('EAA') ? 'facebook' : token.startsWith('IG') ? 'instagram' : undefined;

/** Why a token cannot serve a setup, from its first letters alone. Never the token itself. */
export const wrongTokenFor = (login: InstagramConnectorConfig['login'], token: string): string | undefined => {
  const side = tokenSideOf(token);
  if (login === 'instagram' && side === 'facebook') {
    return 'This is a Facebook-side token (EAA...), which graph.instagram.com refuses: use login unified, or facebook with a Page';
  }
  if (login !== 'instagram' && side === 'instagram') {
    return `This is an Instagram Login token (IG...), which graph.facebook.com refuses: use login instagram, not ${login}`;
  }
  return undefined;
};

/**
 * The public origin a webhook came to: `https://` and the request's `Host`.
 *
 * The daemon refuses a route request whose `Host` is not one of its own names,
 * so the `Host` is checked, and `X-Forwarded-Host` is checked by nothing and
 * never read. A public name is reached through a tunnel or a proxy that ends
 * `https:`, so it is taken as `https:`. A loopback `Host` names no public
 * address and gives no origin: behind a proxy that rewrites `Host` to
 * localhost, the connector's `publicUrl` says where Meta fetches media.
 */
export const originOf = (request: Request): string | undefined => {
  const host = request.headers.get('host')?.trim();
  if (host === undefined || host === '') return undefined;
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d+$/, '');
  if (['localhost', '127.0.0.1', '[::1]'].includes(name.toLowerCase())) return undefined;
  return `https://${host}`;
};

/** The trigger's form: the account it watches. */
const TRIGGER_CONFIG: Record<string, unknown> = {
  type: 'object',
  properties: {
    connector: { type: 'string', title: 'Account', description: 'The Instagram connector to watch.', 'x-ahpd-connector': { adapter: INSTAGRAM } },
  },
  required: ['connector'],
};

/** What the plugin learned of one account, kept in `instagram-accounts`. */
export interface AccountRecord {
  id: string;
  connectorId: string;
  accountId?: string;
  appUserId?: string;
  username?: string;
  permissions?: string[];
  /** Whether the pasted token was offered to the exchange for a long-lived one. */
  exchanged?: boolean;
  /** When the plugin first held this token, as epoch milliseconds. */
  firstSeenAt?: number;
  /** When the plugin last refreshed the token. */
  refreshedAt?: number;
  /** When the token expires, as far as the last exchange or refresh said. */
  expiresAt?: number;
  /** When `token_expiring` last fired. */
  warnedAt?: number;
}

/** A record id for any key: a slug of at most 40 characters. */
export const slugOf = (prefix: string, ...parts: string[]): string =>
  `${prefix}${createHash('sha256').update(parts.join('\u0000'), 'utf8').digest('hex').slice(0, 40 - prefix.length)}`;

/** The seams a test sets; nothing a person configures. */
interface Seams {
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** How often open tokens are looked at for a refresh. */
  refreshEveryMs?: number;
  /** How often open connectors' profiles are read again. */
  profileEveryMs?: number;
  /** How long an echo waits for a send in flight to the same chat. */
  echoWaitMs?: number;
  /** The host calls the plugin makes, for a test with no daemon. */
  through?: Through;
}

/** The two host calls the plugin makes on its own connectors. */
export interface Through {
  secret(id: string, values: Record<string, string>): Promise<void>;
  note(id: string, outcome: { ok: boolean; error?: string }): void;
}

/**
 * The host calls, over the plugin's own connection, as the Dev Tunnels plugin
 * makes them: the first one waits until the host listens.
 */
const throughHost = (host: PluginHost): Through => {
  let listening!: () => void;
  const started = new Promise<void>((resolve) => { listening = resolve; });
  host.on('listening', () => { listening(); });
  let opened: Promise<PluginPeer> | undefined;
  const connection = async (): Promise<PluginPeer> => {
    await started;
    opened ??= (async () => {
      const conn = host.connect();
      await conn.request('initialize', { clientId: INSTAGRAM, protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS] });
      return conn;
    })();
    opened.catch(() => { opened = undefined; });
    return await opened;
  };
  return {
    secret: async (id, values) => {
      const conn = await connection();
      await conn.request('x-ahpd/connectors/secret', { id, values });
    },
    note: (id, outcome) => {
      void connection()
        .then((conn) => conn.request('x-ahpd/connectors/note', { id, ...outcome }))
        .catch((error: unknown) => { host.log.warn(`${INSTAGRAM}: the host did not note connector ${id}: ${reason(error)}`); });
    },
  };
};

/** What the plugin exposes to the parts built on it. */
export interface PluginState {
  host: PluginHost;
  graph: GraphClient;
  connectors: Map<string, InstagramConnectorConfig>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The daemon's public origin: the Host of the last webhook an App Secret signed. */
  learnedOrigin(): string | undefined;
  fire(cfg: InstagramConnectorConfig, event: string, data: Record<string, unknown>): void;
}

/** A part of the plugin built on the core: more actions, capabilities and routes. */
export interface PluginPart {
  deps?: Partial<Pick<AdapterDeps, 'capabilities' | 'specs' | 'serveFile' | 'extra'>>;
  /** Serve a request under the plugin's route that the core does not, or answer `undefined`. */
  route?(request: Request, url: URL): Promise<Response | undefined>;
  /** Called once a connector opens. */
  opened?(cfg: InstagramConnectorConfig): void;
  /** Make bytes reachable from Meta, for the messaging driver. */
  serveMedia?(connectorId: string, bytes: Uint8Array, mime: string, filename?: string): Promise<string>;
  /** Stop the part's own work when the plugin closes. */
  close?(): Promise<void>;
}

/** The parts the plugin is built of past its core. */
export const PARTS: ((state: PluginState) => PluginPart)[] = [publishingPart, extrasPart];

export function apply(host: PluginHost, rawOptions: Record<string, unknown> = {}, parts: ((state: PluginState) => PluginPart)[] = PARTS): void {
  const seams = rawOptions as Seams;
  const defaultGraphVersion = typeof rawOptions['graphVersion'] === 'string' && rawOptions['graphVersion'].trim() !== ''
    ? rawOptions['graphVersion'].trim()
    : DEFAULT_GRAPH_VERSION;
  const now = seams.now ?? Date.now;
  const sleep = seams.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));

  const messages = host.records('instagram-messages', { format: 'json' });
  const accountsCollection = host.records('instagram-accounts', { format: 'json' });
  const comments = host.records('instagram-comments', { format: 'json' });
  const seen = seenIds(host.records('instagram-seen', { format: 'json' }), { keepMs: SEEN_FOR, now });

  const graph = createGraphClient({
    ...(seams.fetch === undefined ? {} : { fetch: seams.fetch }),
    sleep,
    now,
    onSimulated: (cfg, method, path, body) => { host.log.debug(`${INSTAGRAM} ${cfg.id} simulated ${method} ${path} ${JSON.stringify(body ?? null).slice(0, 500)}`); },
  });
  const through = seams.through ?? throughHost(host);
  const monitor = createWebhookMonitor();
  const connectors = new Map<string, InstagramConnectorConfig>();
  const accountViews = createAccountViews({
    graph,
    configOf: (id) => connectors.get(id),
    now,
    warn: (line) => { host.log.warn(`${INSTAGRAM} ${line}`); },
    unreadable: (cfg) => (cfg.simulate ? undefined : cfg.token === '' ? 'The access token is missing' : wrongTokenFor(cfg.login, cfg.token)),
  });
  host.registerResourceProvider(PICTURE_SCHEME, accountViews.provider);
  /** Connectors whose account another open connector serves, by id, with that one's id. */
  const duplicates = new Map<string, string>();
  const accounts = new Map<string, AccountRecord>();
  /** Messages the plugin sent in the last hour, by `canonicalMid`, so their echoes are not taken for a person on the app. */
  const sentRecently = new Map<string, number>();
  /** The sends that have not answered yet, by connector and chat. */
  const inFlight = new Map<string, Set<Promise<void>>>();
  const echoWait = seams.echoWaitMs ?? ECHO_WAIT;
  /** Chats Meta's inbox holds, after a `standby` or a handover away from this app. */
  const held = new Set<string>();
  /** People whose profile was read once. */
  const profiles = new Map<string, { name?: string; username?: string }>();
  /** Tokens the plugin wrote to the vault, until the connector the host hands back holds them. */
  const freshTokens = new Map<string, string>();
  let runtime: MessagingRuntime | undefined;
  let origin: string | undefined;
  let work: Promise<void> = Promise.resolve();

  const accountsReady = (async () => {
    for (const one of await accountsCollection.list()) {
      if (typeof one['connectorId'] === 'string') accounts.set(one['connectorId'], one as unknown as AccountRecord);
    }
  })().catch((error: unknown) => { host.log.warn(`${INSTAGRAM}: the account records did not read: ${reason(error)}`); });

  const accountOf = (connectorId: string): AccountRecord =>
    accounts.get(connectorId) ?? { id: slugOf('a', connectorId), connectorId };
  const saveAccount = async (record: AccountRecord): Promise<void> => {
    accounts.set(record.connectorId, record);
    await accountsCollection.put(record as unknown as StoredRecord);
  };

  const fire = (cfg: InstagramConnectorConfig, event: string, data: Record<string, unknown>): void => {
    host.fireTrigger(INSTAGRAM, event, { connector: cfg.id, accountId: cfg.accountId, ...data }, cfg.owner);
  };

  /** A message's record id: one for both forms of its id. */
  const messageSlug = (connectorId: string, externalId: string): string => slugOf('m', connectorId, canonicalMid(externalId));

  const storeMessage = async (msg: StoredInstagramMessage): Promise<void> => {
    const id = messageSlug(msg.connectorId, msg.externalId);
    await messages.put({ id, data: { ...msg, id } });
  };

  /** The id messaging keeps for a message the webhook names, which is the one the plugin handed it. */
  const keptIdOf = async (connectorId: string, mid: string): Promise<string> => {
    const row = await messages.get(messageSlug(connectorId, mid));
    const kept = (row?.['data'] as StoredInstagramMessage | undefined)?.externalId;
    return kept ?? mid;
  };

  /** Run one send to a chat, kept in flight until it answers, so an echo waits for it. */
  const sending = async <T>(connectorId: string, chatId: string, work: () => Promise<T>): Promise<T> => {
    const key = `${connectorId}\u0000${chatId}`;
    const running = work();
    const settled = running.then(() => undefined, () => undefined);
    const set = inFlight.get(key) ?? new Set<Promise<void>>();
    inFlight.set(key, set);
    set.add(settled);
    try {
      return await running;
    }
    finally {
      set.delete(settled);
      if (set.size === 0 && inFlight.get(key) === set) inFlight.delete(key);
    }
  };

  /** Wait, at most `echoWait`, for the sends in flight to a chat. */
  const sendsSettled = async (connectorId: string, chatId: string): Promise<void> => {
    const pending = inFlight.get(`${connectorId}\u0000${chatId}`);
    if (pending === undefined || pending.size === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, echoWait);
      timer.unref?.();
    });
    await Promise.race([Promise.all([...pending]), late]);
    clearTimeout(timer);
  };

  const readMessages = async (connectorId: string, chatId?: string, limit = 50): Promise<StoredInstagramMessage[]> => {
    const out: StoredInstagramMessage[] = [];
    for (const row of await messages.list()) {
      const msg = row['data'] as StoredInstagramMessage | undefined;
      if (msg === undefined || msg.connectorId !== connectorId) continue;
      if (chatId !== undefined && msg.chatId !== chatId) continue;
      out.push(msg);
    }
    out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return out.slice(-limit);
  };

  const configFor = (connector: Parameters<typeof configOf>[0]): InstagramConnectorConfig => {
    const learned = accountOf(connector.id);
    const cfg = configOf(connector, defaultGraphVersion, {
      ...(learned.accountId === undefined ? {} : { accountId: learned.accountId }),
      ...(learned.appUserId === undefined ? {} : { appUserId: learned.appUserId }),
    });
    // A token the plugin refreshed is the one to use until the host hands the new one back.
    const fresh = freshTokens.get(connector.id);
    if (fresh === undefined) return cfg;
    if (fresh === cfg.token) {
      freshTokens.delete(connector.id);
      return cfg;
    }
    return { ...cfg, token: fresh };
  };

  const openConfig = (connectorId: string): InstagramConnectorConfig => {
    const cfg = connectors.get(connectorId);
    if (cfg === undefined) throw new InstagramError('unsupported', `Instagram connector ${connectorId} is not open`);
    return cfg;
  };

  /** The open connectors that serve one account, the duplicates left out. */
  const servingAccount = (id: string): InstagramConnectorConfig[] =>
    [...connectors.values()].filter((one) => !duplicates.has(one.id) && (one.accountId === id || one.appUserId === id || one.pageId === id));

  /** The open connector, other than `cfg`, that already serves `cfg`'s account. */
  const otherServing = (cfg: InstagramConnectorConfig): InstagramConnectorConfig | undefined =>
    cfg.accountId === '' ? undefined : [...connectors.values()].find((one) => one.id !== cfg.id && !duplicates.has(one.id) && one.accountId === cfg.accountId);

  const rememberSent = (connectorId: string, externalId: string): void => {
    const at = now();
    sentRecently.set(`${connectorId}\u0000${canonicalMid(externalId)}`, at + HOUR);
    for (const [key, until] of sentRecently) if (until < at) sentRecently.delete(key);
  };

  /**
   * Keep a message the plugin sent, and answer the id messaging keeps for it:
   * the webhook form, which reactions, read receipts and replies name.
   */
  const recordSent = async (cfg: InstagramConnectorConfig, chatId: string, answered: string, text: string, kind: string, payload: Record<string, unknown>): Promise<string> => {
    rememberSent(cfg.id, answered);
    const externalId = webhookMid(answered);
    await storeMessage({
      id: messageSlug(cfg.id, externalId),
      connectorId: cfg.id,
      externalId,
      ...(externalId === answered ? {} : { sentAs: answered }),
      chatId,
      senderId: cfg.accountId,
      direction: 'outbound',
      messageType: kind,
      text,
      timestamp: new Date(now()).toISOString(),
      ...(cfg.simulate ? { payload } : {}),
    });
    return externalId;
  };

  const textOf = (message: OutboundMessage): string =>
    message.kind === 'text' || message.kind === 'choices' ? message.text : message.kind === 'media' ? (message.caption ?? `[${message.media}]`) : `[${message.kind}]`;

  /** Send through the account's messages endpoint, as the driver and the tools both do. */
  const send: AdapterDeps['send'] = async (cfg, to, message, limit) => {
    if (held.has(`${cfg.id}\u0000${to}`)) {
      throw new InstagramError('unsupported', "Meta's inbox holds this conversation; ahpd answers again once the inbox passes it back");
    }
    const body = message.kind === 'raw' ? message.body : buildMessageBody({ chatId: to }, message);
    return await sending(cfg.id, to, async () => {
      const answer = await graph.request(cfg, sendPathOf(cfg), { method: 'POST', json: body, limit: limit ?? 'send' });
      const answered = typeof answer['message_id'] === 'string' ? answer['message_id'] : '';
      if (answered === '') return { externalId: '' };
      return { externalId: await recordSent(cfg, to, answered, message.kind === 'raw' ? message.text : textOf(message), message.kind, body) };
    });
  };

  // ---- tokens -------------------------------------------------------------

  /** Write a new token to the vault, then use it. A token the vault did not take is not used. */
  const swapToken = async (cfg: InstagramConnectorConfig, token: string, expiresIn: number): Promise<void> => {
    await through.secret(cfg.id, { token });
    freshTokens.set(cfg.id, token);
    const open = connectors.get(cfg.id);
    if (open !== undefined) open.token = token;
    cfg.token = token;
    const record = accountOf(cfg.id);
    await saveAccount({ ...record, exchanged: true, refreshedAt: now(), expiresAt: now() + expiresIn * 1000 });
  };

  /** Refresh an Instagram Login token once it is a day old, and warn before it expires. */
  const maybeRefresh = async (cfg: InstagramConnectorConfig): Promise<void> => {
    if (cfg.simulate || cfg.login !== 'instagram' || cfg.token === '') return;
    await accountsReady;
    const record = accountOf(cfg.id);
    const since = record.refreshedAt ?? record.firstSeenAt;
    if (since === undefined) {
      await saveAccount({ ...record, firstSeenAt: now() });
      return;
    }
    if (now() - since < REFRESH_AFTER) return;
    try {
      const fresh = await graph.refreshToken(cfg);
      await swapToken(cfg, fresh.token, fresh.expiresIn);
      through.note(cfg.id, { ok: true });
    }
    catch (error) {
      const message = `the token refresh failed: ${reason(error)}`;
      host.log.warn(`${INSTAGRAM} ${cfg.id}: ${message}`);
      through.note(cfg.id, { ok: false, error: message });
      const expiresAt = record.expiresAt ?? since + TOKEN_LIFE;
      const left = expiresAt - now();
      if (left < EXPIRING_WITHIN && (record.warnedAt === undefined || now() - record.warnedAt >= DAY)) {
        await saveAccount({ ...accountOf(cfg.id), warnedAt: now() });
        fire(cfg, 'token_expiring', { expiresAt: new Date(expiresAt).toISOString(), daysLeft: Math.max(0, Math.floor(left / DAY)) });
      }
    }
  };

  /** Offer a pasted Instagram Login token to the exchange once, for one of about 60 days. */
  const maybeExchange = async (cfg: InstagramConnectorConfig): Promise<void> => {
    if (cfg.simulate || cfg.login !== 'instagram' || cfg.appSecret === '') return;
    await accountsReady;
    const record = accountOf(cfg.id);
    if (record.exchanged === true) return;
    try {
      const long = await graph.exchangeToken(cfg);
      await swapToken(cfg, long.token, long.expiresIn);
    }
    catch {
      // A token that is long-lived already is refused by the exchange; it is refreshed from now on.
      await saveAccount({ ...accountOf(cfg.id), exchanged: true, firstSeenAt: accountOf(cfg.id).firstSeenAt ?? now() });
    }
  };

  // ---- check and open -----------------------------------------------------

  /** Whether the token is another app's than `appId`, read with one cheap call on graph.facebook.com. */
  const otherAppOf = async (cfg: InstagramConnectorConfig): Promise<string | undefined> => {
    if (cfg.login === 'instagram' || cfg.appId === undefined) return undefined;
    let app: Record<string, unknown>;
    try {
      app = await graph.request(cfg, 'app', { query: { fields: 'id,name' } });
    }
    catch (error) {
      if (error instanceof InstagramError && error.code === 'token_invalid') throw error;
      // The token may not read its app; the calls after this one say what is wrong.
      return undefined;
    }
    const id = typeof app['id'] === 'string' ? app['id'] : undefined;
    if (id === undefined || id === cfg.appId) return undefined;
    const name = typeof app['name'] === 'string' ? ` (${app['name']})` : '';
    return `The app id ${cfg.appId} does not match the token's app ${id}${name}: set appId and appSecret to that app's, or generate the token in app ${cfg.appId}`;
  };

  /** A Facebook Login connector with no `pageId`: say which Pages the token reaches, or that it reaches none. */
  const noPageMessage = async (cfg: InstagramConnectorConfig): Promise<string> => {
    let pages: Record<string, unknown>[];
    try {
      pages = (await graph.list(cfg, 'me/accounts', { fields: 'id,name' })).items;
    }
    catch {
      return 'A Facebook Login connector needs pageId';
    }
    if (pages.length === 0) {
      return 'The token reaches no Page, and Facebook Login works through the Page linked to the account (pageId): use login unified, which needs no Page';
    }
    const named = pages.map((one) => `${String(one['id'])}${typeof one['name'] === 'string' ? ` (${one['name']})` : ''}`).join(', ');
    return `A Facebook Login connector needs pageId; the token reaches the Pages ${named}`;
  };

  /** On Unified Login, the account the system user token reaches: the one `accountId` names, or the only one assigned. */
  const unifiedAccountOf = async (cfg: InstagramConnectorConfig): Promise<{ accountId: string; username?: string } | { failed: string }> => {
    if (cfg.accountId !== '') {
      const one = await graph.request(cfg, cfg.accountId, { query: { fields: 'id,username' } });
      return { accountId: cfg.accountId, ...(typeof one['username'] === 'string' ? { username: one['username'] } : {}) };
    }
    const assigned = (await graph.list(cfg, 'me/assigned_instagram_accounts', { fields: 'id,username' })).items;
    const found = assigned.filter((one) => typeof one['id'] === 'string' || typeof one['id'] === 'number');
    if (found.length === 0) {
      return { failed: 'The token reaches no Instagram account: assign one to the system user, or add it in the App Dashboard under API setup with unified login' };
    }
    if (found.length > 1) {
      const named = found.map((one) => `${typeof one['username'] === 'string' ? `@${one['username']}` : 'an account'} (${String(one['id'])})`).join(', ');
      return { failed: `The token reaches ${String(found.length)} Instagram accounts; set accountId to one of: ${named}` };
    }
    const only = found[0]!;
    return { accountId: String(only['id']), ...(typeof only['username'] === 'string' ? { username: only['username'] } : {}) };
  };

  const check = async (cfg: InstagramConnectorConfig): Promise<CheckResult> => {
    if (cfg.simulate) return { result: 'ok', message: 'Instagram connector ready (simulate mode)' };
    if (cfg.token === '') return { result: 'denied', message: 'The access token is missing' };
    const wrong = wrongTokenFor(cfg.login, cfg.token);
    if (wrong !== undefined) return { result: 'failed', message: wrong };
    try {
      const otherApp = await otherAppOf(cfg);
      if (otherApp !== undefined) return { result: 'failed', message: otherApp };
      if (cfg.login === 'facebook' && (cfg.pageId ?? '') === '') return { result: 'failed', message: await noPageMessage(cfg) };
      await maybeExchange(cfg);
      let accountId = cfg.accountId;
      let appUserId: string | undefined;
      let username: string | undefined;
      if (cfg.login === 'instagram') {
        const me = await graph.request(cfg, 'me', { query: { fields: 'id,user_id,username,account_type' } });
        appUserId = typeof me['id'] === 'string' ? me['id'] : undefined;
        if (accountId === '') accountId = typeof me['user_id'] === 'string' ? me['user_id'] : typeof me['user_id'] === 'number' ? String(me['user_id']) : appUserId ?? '';
        username = typeof me['username'] === 'string' ? me['username'] : undefined;
        if (me['account_type'] === 'PERSONAL') return { result: 'failed', message: 'A personal account cannot be connected; switch it to Business or Creator' };
      }
      else if (cfg.login === 'unified') {
        const found = await unifiedAccountOf(cfg);
        if ('failed' in found) return { result: 'failed', message: found.failed };
        accountId = found.accountId;
        username = found.username;
      }
      else {
        const page = await graph.request(cfg, cfg.pageId!, { query: { fields: 'instagram_business_account{id,username}' } });
        const linked = page['instagram_business_account'] as Record<string, unknown> | undefined;
        if (accountId === '') accountId = typeof linked?.['id'] === 'string' ? linked['id'] : '';
        username = typeof linked?.['username'] === 'string' ? linked['username'] : undefined;
        if (accountId === '') return { result: 'failed', message: `Page ${cfg.pageId!} has no linked Instagram professional account` };
      }
      const learned = { ...cfg, accountId, ...(appUserId === undefined ? {} : { appUserId }) };
      const open = connectors.get(cfg.id);
      if (open !== undefined) {
        open.accountId = accountId;
        if (appUserId !== undefined) open.appUserId = appUserId;
      }
      let permissions: string[] | undefined;
      if (cfg.login !== 'instagram') {
        try {
          const granted = await graph.list(learned, 'me/permissions');
          permissions = granted.items.filter((one) => one['status'] === 'granted').map((one) => String(one['permission']));
        }
        catch {
          // A Page token reads no permissions; the actions say what is missing when Meta refuses.
        }
      }
      await saveAccount({
        ...accountOf(cfg.id),
        accountId,
        ...(appUserId === undefined ? {} : { appUserId }),
        ...(username === undefined ? {} : { username }),
        ...(permissions === undefined ? {} : { permissions }),
      });
      const other = otherServing(learned);
      if (other !== undefined) {
        duplicates.set(cfg.id, other.id);
        return { result: 'failed', message: `Account ${accountId}${username === undefined ? '' : ` (@${username})`} is served by connector ${other.id} already; one account has one connector` };
      }
      duplicates.delete(cfg.id);
      let subscribed = '';
      try {
        const apps = await graph.request(learned, `${cfg.login === 'facebook' ? cfg.pageId! : accountPathOf(learned)}/subscribed_apps`);
        const list = Array.isArray(apps['data']) ? apps['data'] : [];
        subscribed = list.length === 0 ? '; the account is not subscribed to webhooks yet' : '';
      }
      catch (error) {
        subscribed = `; the webhook subscription could not be read (${reason(error)})`;
      }
      return {
        result: 'ok',
        message: `Connected to ${username === undefined ? `account ${accountId}` : `@${username}`} on ${LOGIN_TITLES[cfg.login]} (${cfg.graphVersion})${subscribed}`,
        // Which account this is, as a model reads it to tell two apart: the username the check already read.
        ...(username === undefined ? {} : { account: `@${username}` }),
      };
    }
    catch (error) {
      if (error instanceof InstagramError && error.code === 'token_invalid') return { result: 'denied', message: error.message };
      return { result: 'failed', message: reason(error) };
    }
  };

  /** Subscribe the account to the webhook fields its setup has. */
  const subscribe = async (cfg: InstagramConnectorConfig): Promise<void> => {
    if (cfg.simulate || cfg.token === '') return;
    try {
      if (cfg.login === 'facebook') {
        if ((cfg.pageId ?? '') === '') return;
        await graph.request(cfg, `${cfg.pageId!}/subscribed_apps`, { method: 'POST', query: { subscribed_fields: FB_FIELDS } });
      }
      else if (cfg.login === 'unified') {
        // The subscription is on the account id; `me` is the system user, so it waits for the check to find the account.
        if (cfg.accountId === '') return;
        await graph.request(cfg, `${cfg.accountId}/subscribed_apps`, { method: 'POST', query: { subscribed_fields: UNIFIED_FIELDS } });
      }
      else {
        await graph.request(cfg, `${accountPathOf(cfg)}/subscribed_apps`, { method: 'POST', query: { subscribed_fields: IG_FIELDS } });
      }
    }
    catch (error) {
      host.log.warn(`${INSTAGRAM} ${cfg.id}: the webhook subscription failed: ${reason(error)}`);
    }
  };

  // ---- parts built on the core -------------------------------------------

  const state: PluginState = {
    host,
    graph,
    connectors,
    now,
    sleep,
    learnedOrigin: () => origin,
    fire,
  };
  const built = parts.map((part) => part(state));
  const serveMedia = built.find((one) => one.serveMedia !== undefined)?.serveMedia;

  const adapterDeps: AdapterDeps = {
    graph,
    defaultGraphVersion,
    configOf: configFor,
    open: (cfg, view) => {
      connectors.set(cfg.id, cfg);
      const other = otherServing(cfg);
      if (other !== undefined) duplicates.set(cfg.id, other.id);
      monitor.attach(cfg.id, cfg.accountId, view);
      accountViews.attach(cfg, view);
      void (async () => {
        await accountsReady;
        await maybeRefresh(cfg);
        // The profile is read with the token the refresh may have just swapped, and the open does not wait for it.
        void accountViews.refresh(cfg.id);
        await subscribe(cfg);
      })().catch((error: unknown) => { host.log.warn(`${INSTAGRAM} ${cfg.id}: open work failed: ${reason(error)}`); });
      for (const part of built) part.opened?.(cfg);
      return () => {
        if (connectors.get(cfg.id) === cfg) connectors.delete(cfg.id);
        duplicates.delete(cfg.id);
        monitor.detach(cfg.id);
        accountViews.detach(cfg.id);
      };
    },
    // A check reads the profile again, once the account it found is on the open connector.
    check: async (cfg) => {
      const result = await check(cfg);
      if (connectors.has(cfg.id)) void accountViews.refresh(cfg.id);
      return result;
    },
    send,
    readMessages,
    emitInbound: async (event) => { await ingestMessage(openOrConfig(event.connectorId), event, undefined); },
    permissionsOf: (connectorId) => accounts.get(connectorId)?.permissions,
  };
  // Each part adds its actions: its capabilities and specs join the core's, and its `extra` runs in turn.
  const extras = built.map((part) => part.deps?.extra).filter((one) => one !== undefined);
  adapterDeps.capabilities = built.flatMap((part) => part.deps?.capabilities ?? []);
  adapterDeps.specs = Object.assign({}, ...built.map((part) => part.deps?.specs ?? {})) as NonNullable<AdapterDeps['specs']>;
  const serveFile = built.find((part) => part.deps?.serveFile !== undefined)?.deps?.serveFile;
  if (serveFile !== undefined) adapterDeps.serveFile = serveFile;
  adapterDeps.extra = async (cfg, action, input, call) => {
    for (const extra of extras) {
      const answer = await extra(cfg, action, input, call);
      if (answer !== undefined) return answer;
    }
    return undefined;
  };
  host.registerAdapter(createInstagramAdapter(adapterDeps));

  /** The open config of a connector, for an inbound event the adapter made. */
  const openOrConfig = (connectorId: string): InstagramConnectorConfig => openConfig(connectorId);

  // ---- inbound ------------------------------------------------------------

  /** The name and username of a person, read once per person. */
  const profileOf = async (cfg: InstagramConnectorConfig, igsid: string): Promise<{ name?: string; username?: string }> => {
    const key = `${cfg.id}\u0000${igsid}`;
    const known = profiles.get(key);
    if (known !== undefined || cfg.simulate) return known ?? {};
    try {
      const profile = await graph.request(cfg, igsid, { query: { fields: 'name,username' } });
      const found = {
        ...(typeof profile['name'] === 'string' ? { name: profile['name'] } : {}),
        ...(typeof profile['username'] === 'string' ? { username: profile['username'] } : {}),
      };
      profiles.set(key, found);
      return found;
    }
    catch {
      profiles.set(key, {});
      return {};
    }
  };

  const ingest = async (event: InboundEvent): Promise<void> => {
    if (runtime !== undefined) await runtime.ingest(event);
  };

  const ingestMessage = async (cfg: InstagramConnectorConfig, event: Extract<InboundEvent, { kind: 'message' }>, story: 'mention' | 'reply' | undefined): Promise<void> => {
    const profile = event.senderName === undefined ? await profileOf(cfg, event.senderId) : {};
    const named: Extract<InboundEvent, { kind: 'message' }> = {
      ...event,
      ...(profile.name === undefined ? {} : { senderName: profile.name }),
      ...(profile.username === undefined ? {} : { senderUsername: profile.username }),
    };
    await storeMessage({
      id: messageSlug(cfg.id, event.externalId),
      connectorId: cfg.id,
      externalId: event.externalId,
      chatId: event.chatId,
      senderId: event.senderId,
      ...(named.senderName === undefined ? {} : { senderName: named.senderName }),
      direction: 'inbound',
      messageType: event.messageType,
      text: event.text,
      timestamp: event.timestamp,
    });
    if (story !== undefined) {
      const storyInfo = (event.raw?.['story'] ?? {}) as Record<string, unknown>;
      fire(cfg, story === 'mention' ? 'story_mention' : 'story_reply', {
        messageId: event.externalId,
        from: event.senderId,
        ...(named.senderUsername === undefined ? {} : { username: named.senderUsername }),
        text: event.text,
        ...(typeof storyInfo['id'] === 'string' ? { storyId: storyInfo['id'] } : {}),
        ...(event.media?.url === undefined ? {} : { url: event.media.url }),
      });
    }
    await ingest(named);
  };

  /** What one item does, after the route answered. */
  const act = async (cfg: InstagramConnectorConfig, item: WebhookItem): Promise<void> => {
    switch (item.type) {
      case 'message':
        await ingestMessage(cfg, item.event, item.story);
        return;
      case 'echo': {
        // Meta can deliver the echo of a send before the send answers; it waits for the send.
        await sendsSettled(cfg.id, item.chatId);
        // The echo of the plugin's own send: messaging holds the message already, and nobody took the chat over.
        if (sentRecently.has(`${cfg.id}\u0000${canonicalMid(item.mid)}`)) return;
        await storeMessage({
          id: messageSlug(cfg.id, item.mid),
          connectorId: cfg.id,
          externalId: item.mid,
          chatId: item.chatId,
          senderId: cfg.accountId,
          direction: 'outbound',
          messageType: item.messageType,
          text: item.text,
          timestamp: item.at,
        });
        await ingest({
          kind: 'echo',
          platform: INSTAGRAM,
          connectorId: cfg.id,
          externalId: item.mid,
          timestamp: item.at,
          chatId: item.chatId,
          text: item.text,
          messageType: item.messageType,
          ...(item.media === undefined ? {} : { media: item.media }),
          senderName: 'Instagram app',
          takeover: cfg.echoTakeover,
        });
        return;
      }
      case 'reaction':
        await ingest({ kind: 'reaction', platform: INSTAGRAM, connectorId: cfg.id, chatId: item.chatId, senderId: item.senderId, targetExternalId: await keptIdOf(cfg.id, item.mid), emoji: item.emoji, timestamp: item.at });
        return;
      case 'read':
        await ingest({ kind: 'status', platform: INSTAGRAM, connectorId: cfg.id, externalId: await keptIdOf(cfg.id, item.mid), status: 'read', timestamp: item.at });
        return;
      case 'standby':
        held.add(`${cfg.id}\u0000${item.chatId}`);
        return;
      case 'handover':
        if (item.toUs) held.delete(`${cfg.id}\u0000${item.chatId}`);
        else held.add(`${cfg.id}\u0000${item.chatId}`);
        return;
      case 'comment': {
        const comment = item.comment;
        if (item.live) {
          fire(cfg, 'live_comment', {
            commentId: comment.commentId,
            ...(comment.mediaId === undefined ? {} : { mediaId: comment.mediaId }),
            ...(comment.username === undefined ? {} : { username: comment.username }),
            ...(comment.fromId === undefined ? {} : { from: comment.fromId }),
            text: comment.text,
          });
          return;
        }
        await comments.put({ id: slugOf('c', cfg.id, comment.commentId), connectorId: cfg.id, ...comment });
        const username = accounts.get(cfg.id)?.username;
        const mentions = username !== undefined && comment.text.toLowerCase().includes(`@${username.toLowerCase()}`);
        fire(cfg, mentions ? 'mention' : 'comment', {
          commentId: comment.commentId,
          ...(comment.mediaId === undefined ? {} : { mediaId: comment.mediaId }),
          ...(comment.parentId === undefined ? {} : { parentId: comment.parentId }),
          ...(comment.username === undefined ? {} : { username: comment.username }),
          ...(comment.fromId === undefined ? {} : { from: comment.fromId }),
          text: comment.text,
        });
        return;
      }
      case 'mention':
        fire(cfg, 'mention', {
          ...(item.commentId === undefined ? {} : { commentId: item.commentId }),
          ...(item.mediaId === undefined ? {} : { mediaId: item.mediaId }),
        });
        return;
    }
  };

  // ---- the route -----------------------------------------------------------

  host.registerRoute(async (request) => {
    const url = new URL(request.url);
    for (const part of built) {
      const answered = await part.route?.(request, url);
      if (answered !== undefined) return answered;
    }
    if (request.method === 'GET') {
      const all = [...connectors.values()];
      const response = handleVerifyChallenge(url, all);
      monitor.record(
        response.status === 200
          ? { status: '200 · Verify OK', detail: 'Meta GET webhook verification challenge accepted.' }
          : { status: `${response.status} · Verify failed`, detail: response.status === 403 ? 'Invalid hub.verify_token. Check the Webhook Verify Token.' : 'Missing hub verification parameters.' },
      );
      return response;
    }
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

    const raw = Buffer.from(await request.arrayBuffer());
    const signature = request.headers.get('x-hub-signature-256');
    const all = [...connectors.values()];
    if (all.length === 0) return new Response('No Instagram connector configured', { status: 404 });

    let body: unknown;
    try { body = JSON.parse(raw.toString('utf8')); }
    catch { body = undefined; }
    const verified = (one: InstagramConnectorConfig): boolean => verifyMetaSignature(raw, signature, one.appSecret);
    const signs = (one: InstagramConnectorConfig): boolean => verified(one) || (one.simulate && signature === null);

    // Each entry is checked with the secrets of its own account's connectors only.
    const entries = Array.isArray((body as Record<string, unknown> | undefined)?.['entry']) ? (body as { entry: unknown[] }).entry : [];
    const accepted: { cfg: InstagramConnectorConfig; entry: unknown; verified: boolean }[] = [];
    const refused = new Set<string>();
    const unknown = new Set<string>();
    for (const entry of entries) {
      const id = accountIdsOf({ entry: [entry] })[0];
      if (id === undefined) continue;
      const serving = servingAccount(id);
      if (serving.length === 0) {
        unknown.add(id);
        continue;
      }
      const cfg = serving.find(verified) ?? serving.find(signs);
      if (cfg === undefined) serving.forEach((one) => refused.add(one.id));
      else accepted.push({ cfg, entry, verified: verified(cfg) });
    }
    const anySigned = accepted.length > 0 || (refused.size === 0 && all.some(signs));
    if (!anySigned) {
      const why = signature === null ? 'Missing X-Hub-Signature-256 header' : 'Invalid X-Hub-Signature-256 signature';
      host.log.warn(`${INSTAGRAM} webhook POST 401: ${why} (accounts: ${accountIdsOf(body).join(', ') || 'unknown'})`);
      monitor.record({ status: '401 · Auth failed', detail: `${why}. Check that the App Secret matches the Meta app sending this webhook.` }, refused.size > 0 ? [...refused] : undefined);
      return new Response('Invalid or missing X-Hub-Signature-256', { status: 401 });
    }
    if (body === undefined) {
      monitor.record({ status: '400 · Bad JSON', detail: 'The webhook body could not be parsed as JSON.' });
      return new Response('Invalid JSON body', { status: 400 });
    }
    for (const id of refused) {
      monitor.record({ status: '401 · Auth failed', detail: 'A delivery named this account, and this connector\'s App Secret did not sign it, so its events were dropped.' }, [id]);
    }
    // Only an entry an App Secret signed says where the daemon is reached, by the Host it came to, so a forged request cannot move served media.
    // An entry taken unsigned because its connector is in simulate mode leaves the origin as it was.
    if (accepted.some((one) => one.verified)) origin = originOf(request) ?? origin;
    for (const id of unknown) host.log.warn(`${INSTAGRAM} webhook: no connector serves account ${id}`);

    // The events are kept by id before the answer, and worked on after it, so Meta's retries stay rare.
    const kept: { cfg: InstagramConnectorConfig; item: WebhookItem }[] = [];
    for (const { cfg, entry } of accepted) {
      for (const item of parseEntry(cfg, entry)) {
        if (await seen.first(`${cfg.id}\u0000${item.key}`)) kept.push({ cfg, item });
      }
    }
    const byConnector = new Map<string, number>();
    for (const { cfg } of kept) byConnector.set(cfg.id, (byConnector.get(cfg.id) ?? 0) + 1);
    for (const [id, count] of byConnector) monitor.record({ status: '200 · Delivered', detail: `Kept ${String(count)} webhook event(s).` }, [id]);
    work = work.then(async () => {
      for (const { cfg, item } of kept) {
        try {
          await act(cfg, item);
        }
        catch (error) {
          host.log.warn(`${INSTAGRAM} webhook: ${item.type} on ${cfg.id} failed: ${reason(error)}`);
          monitor.record({ status: 'Error · Ingest failed', detail: `${item.type} failed: ${reason(error)}` }, [cfg.id]);
        }
      }
    });
    return new Response(JSON.stringify({ ok: true, received: kept.length }), { status: 200, headers: { 'content-type': 'application/json' } });
  });

  // ---- messaging driver ----------------------------------------------------

  host.contribute(MESSAGING_PLATFORM_SLOT, createDriver({
    graph,
    config: openConfig,
    chatOf: async (connectorId, externalId) => {
      const row = await messages.get(messageSlug(connectorId, externalId));
      return (row?.['data'] as StoredInstagramMessage | undefined)?.chatId;
    },
    heldByInbox: (connectorId, chatId) => held.has(`${connectorId}\u0000${chatId}`),
    sending,
    sent: async (connectorId, chatId, externalId, message, payload) =>
      await recordSent(openConfig(connectorId), chatId, externalId, textOf(message), message.kind, payload),
    ...(serveMedia === undefined ? {} : { serveMedia }),
    started: (next) => { runtime = next; },
  }));

  // ---- trigger type ----------------------------------------------------------

  host.registerTriggerType({
    type: INSTAGRAM,
    title: 'Instagram',
    description: 'Fires on a comment, a mention, a story reply or mention, a live comment, a publication and a token about to expire, for one Instagram account.',
    events: [
      { id: 'comment', title: 'Comment', description: 'A comment or a reply on the account\'s media.' },
      { id: 'mention', title: 'Mention', description: 'A caption or a comment mentions the account.' },
      { id: 'story_mention', title: 'Story mention', description: 'A story mentions the account.' },
      { id: 'story_reply', title: 'Story reply', description: 'A person answered one of the account\'s stories.' },
      { id: 'live_comment', title: 'Live comment', description: 'A comment on a live broadcast.' },
      { id: 'publication_published', title: 'Publication published', description: 'A publication went live, with its permalink.' },
      { id: 'publication_failed', title: 'Publication failed', description: 'A publication failed, with the reason.' },
      { id: 'token_expiring', title: 'Token expiring', description: 'The access token has fewer than 7 days left and could not be refreshed.' },
    ],
    configSchema: TRIGGER_CONFIG as unknown as NonNullable<TriggerTypeDefinition['configSchema']>,
  });

  // ---- refresh timer ---------------------------------------------------------

  const timer = setInterval(() => {
    for (const cfg of connectors.values()) {
      void maybeRefresh(cfg).catch((error: unknown) => { host.log.warn(`${INSTAGRAM} ${cfg.id}: refresh failed: ${reason(error)}`); });
    }
  }, seams.refreshEveryMs ?? 6 * HOUR);
  timer.unref?.();
  const profileTimer = setInterval(() => { accountViews.refreshAll(); }, seams.profileEveryMs ?? PROFILE_EVERY_MS);
  profileTimer.unref?.();
  host.registerClose(async () => {
    clearInterval(timer);
    clearInterval(profileTimer);
    await Promise.allSettled(built.map(async (part) => { await part.close?.(); }));
    await work;
  });
}
