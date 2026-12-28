/**
 * The daemon's own settings, as one key classification, one served read view,
 * and one shared writer for HTTP, WebSocket and the local CLI.
 *
 * `config.json` is the source: `values` reads it and `write` edits it in place,
 * beside every entry nothing here touches. The host is handed this as a port
 * rather than given the file, because the host is the protocol and a daemon's
 * settings are not its own.
 *
 * Every key in `configSchema.properties` belongs to one of three classes in
 * `CONFIG_KEY_CLASS`, and any unclassified key fails closed to `file-only`:
 * - `file-only`: nobody remote, root included; local CLI and file only.
 * - `root-only`: the deployment token over HTTP and WS, plus local CLI and file.
 * - `config:change`: any caller holding `config:change` (including root).
 *
 * A write is checked before the file is touched, so a value this daemon would
 * refuse at the next start never reaches it - and is said in one message naming
 * the key, which is the `rejectionReason` over WS and the error over HTTP.
 *
 * The daemon's `rootConfigWrite` says how an object a client sends is written:
 * `merged`, the default, over what the key holds, a `null` taking a key back
 * and a `<set>` leaving a credential as it is; or `replaced`, each top-level
 * key's value replaced whole, as the protocol's reducer applies a
 * `root/configChanged` (types/channels-root/reducer.ts L26-L36 at spec v1.0.0).
 */

import type { Field, JsonSchema } from '@cofold/commands';
import { check } from '@cofold/commands';
import type { PluginSpec, RootConfigAnswer, RootConfigPort, ToolCaller } from '@ahpd/sdk';
import { scopeOf, secretRef } from '@ahpd/sdk';
import { asSpec, configDir, configPath, oldNameOf, PEOPLE_OFF_NOTE, sameConfigPath } from './config.js';
export { PEOPLE_OFF_NOTE } from './config.js';
import { SET, keyed, maskValue, withoutUserinfoIn } from './commands/config.js';
import { checkConfig, checkSecret, configSchema, hasCredential, mcpServerSchema, mcpServers, optionsFrom, serverFields, type ConfigKey, type Options } from './commands/options.js';
import { editableEntry, oneAtATime, readEntry, writeEntry } from './install.js';
import { optionsSchemaLoaded, optionsSchemaOfSync } from './plugins.js';
import { deploymentOnly } from './commands/scopes.js';
import { preserveReadOnly, preserveRootOnly, readOnlyChangeIn, rootOnlyChangeIn } from './readonly.js';

/** The three remote access classes for every key in `configSchema.properties`. */
export type ConfigKeyClass = 'file-only' | 'root-only' | 'config:change';

/**
 * Single source of truth classifying every key in `configSchema.properties`.
 *
 * Moving a key between classes is a one-line change here plus its test. Any
 * key not listed here fails closed to `'file-only'` via `configKeyClass`.
 *
 * `plugins` is marked `'file-only'` here because the array itself is managed
 * exclusively by `ahpd plugin` commands (never via `config set`/`unset` or
 * `root/configChanged`), while individual `plugins.<id>` entries are edited
 * over WS with per-option `readOnly` and `rootOnly` checks.
 */
export const CONFIG_KEY_CLASS: Readonly<Record<ConfigKey, ConfigKeyClass>> = Object.freeze({
  // file-only: nobody remote, root included (local CLI and file only)
  connectionToken: 'file-only',
  connectionTokenFile: 'file-only',
  withoutConnectionToken: 'file-only',
  plugins: 'file-only',

  // root-only: deployment token over HTTP and WS, plus local CLI and file
  people: 'root-only',
  // code keys
  commandParser: 'root-only',
  ripgrepPath: 'root-only',
  pluginEntryOutside: 'root-only',
  pluginMarketplaces: 'root-only',
  mcpServers: 'root-only',
  // listener keys
  host: 'root-only',
  port: 'root-only',
  httpApi: 'root-only',
  modelApi: 'root-only',
  routes: 'root-only',
  origins: 'root-only',
  tunnelHosts: 'root-only',
  resource: 'root-only',
  mcpTools: 'root-only',
  // guardrail, policy, and path keys
  policies: 'root-only',
  fileAccess: 'root-only',
  managedSettingsPermissions: 'root-only',
  managedSettingsSandbox: 'root-only',
  managedRules: 'root-only',
  eligibleForAutoApproval: 'root-only',
  sessionlessActionAsks: 'root-only',
  terminalAutoApproveDefaults: 'root-only',
  unattendedAutoApprove: 'root-only',
  shellEnv: 'root-only',
  childEnvPass: 'root-only',
  issuer: 'root-only',
  issuerVerify: 'root-only',
  requireIssuer: 'root-only',
  tokensPerPerson: 'root-only',
  standingCheck: 'root-only',
  service: 'root-only',
  daemonRecord: 'root-only',
  zshFolder: 'root-only',
  onPath: 'root-only',
  rootConfigWrite: 'root-only',
  stopWaitMs: 'root-only',
  // How long the record of who did what is kept, which a person whose acts it
  // holds should not be the one to shorten.
  auditKeepMonths: 'root-only',
  paths: 'root-only',
  worktreesRoot: 'root-only',
  wire: 'root-only',
  rootOwner: 'root-only',

  // config:change: writable by any caller holding `config:change` (including root)
  updateCheck: 'config:change',
  advancedTools: 'config:change',
  sessionTools: 'config:change',
  sessionToolsProviders: 'config:change',
  closedChats: 'config:change',
  unofferedModel: 'config:change',
  workspacelessFolder: 'config:change',
  turnSenders: 'config:change',
  steerReadBack: 'config:change',
  connectorSwitchNotes: 'config:change',
  connectorCallNotes: 'config:change',
  backendBackgroundWork: 'config:change',
  agentOrchestrationLimitsScope: 'config:change',
  archiveDirtyWorktree: 'config:change',
  turnWrites: 'config:change',
  branchChangesBase: 'config:change',
  pullRequestLookup: 'config:change',
  silentClients: 'config:change',
  agentOffSessions: 'config:change',
  sideChatSelection: 'config:change',
  orphanSessions: 'config:change',
  queueAfterOwnCancel: 'config:change',
  clientToolTimeoutMs: 'config:change',
  modelGateway: 'config:change',
  logLevel: 'config:change',
  logTime: 'config:change',
  deltaWindowMs: 'config:change',
  sleepAfterMinutes: 'config:change',
  sessionResidencyLimit: 'config:change',
  attachmentFetchLimitBytes: 'config:change',
  toolResultResourceLimitBytes: 'config:change',
  iconLimitBytes: 'config:change',
  iconTimeoutMs: 'config:change',
  readyTimeoutMs: 'config:change',
  mcpStreamMaxMs: 'config:change',
  clientToolCallDisconnectTimeoutMs: 'config:change',
  pluginCheckHours: 'config:change',
  nodeRestart: 'config:change',
  automations: 'config:change',
  unownedAutomations: 'config:change',
  sessions: 'config:change',
  usage: 'config:change',
});

/** Look up a key's class; any unclassified key fails closed to `'file-only'`. */
export const configKeyClass = (key: string): ConfigKeyClass =>
  (Object.hasOwn(CONFIG_KEY_CLASS, key) ? CONFIG_KEY_CLASS[key as ConfigKey] : 'file-only');

/** All daemon keys visible to served readers (every non-`file-only` key). */
export const EXPOSED_KEYS: readonly ConfigKey[] = Object.freeze(
  (Object.keys(CONFIG_KEY_CLASS) as ConfigKey[]).filter((key) => CONFIG_KEY_CLASS[key] !== 'file-only'),
);

/** Refusal raised when a write tries to modify the deprecated `users` key directly. */
export const DEPRECATED_USERS_REFUSAL = 'users is deprecated; set people instead, e.g. {"enabled": true, "file": "./users.json"}.';

/** Refusal raised when a write tries to modify the top-level `plugins` array directly. */
export const PLUGINS_REFUSAL = 'plugins is kept by the plugin commands: ahpd plugin install, remove, enable and disable.';

/** Typed write error so HTTP maps authorization refusals to 403 and invalid inputs to 400. */
export class ConfigWriteError extends Error {
  readonly kind: 'forbidden' | 'invalid';
  constructor(kind: 'forbidden' | 'invalid', message: string) {
    super(message);
    this.name = 'ConfigWriteError';
    this.kind = kind;
  }
}

/**
 * The keys this daemon can apply while it runs.
 *
 * Every other key is written to the file and answered `restartNeeded`, which is
 * the notice in root state that a setting is not in force yet.
 */
export const LIVE_DAEMON_KEYS = new Set<string>([
  'sessionTools', 'sessionToolsProviders', 'closedChats', 'unofferedModel',
  'workspacelessFolder', 'rootOwner', 'turnSenders', 'steerReadBack', 'connectorSwitchNotes', 'connectorCallNotes',
  'backendBackgroundWork', 'agentOrchestrationLimitsScope', 'archiveDirtyWorktree',
  'turnWrites', 'branchChangesBase', 'pullRequestLookup', 'silentClients',
  'agentOffSessions', 'sideChatSelection', 'orphanSessions', 'queueAfterOwnCancel',
  'wire', 'mcpServers',
]);

/** The keys that are `true`, `false` or a listener's `{ port, host }`. */
const LISTENERS = new Set<string>(['httpApi', 'modelApi']);

/** A flag as a person types it: `--port`, and `--path` where the field says so. */
const flagOf = (key: ConfigKey): string => {
  const cli = (serverFields[key] as Field).cli;
  return typeof cli?.flag === 'string'
    ? cli.flag
    : `--${key.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`;
};

/** Whether two values would be written the same way, which is all this asks. */
const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

/**
 * The key a value is stored under: the new name when the file has it, and the
 * old one when that is all the file carries.
 *
 * The read side answers an old name under the new one, so a client sees one
 * key whatever the file was written with. The write side still edits the file
 * in place, and removes the old name only when that setting is written, so a
 * key the client never touched keeps the spelling it had.
 */
const heldName = (held: Record<string, unknown>, key: string): string | undefined => {
  if (Object.hasOwn(held, key)) return key;
  if (key === 'people' && typeof held['users'] === 'string') return 'users';
  const was = oldNameOf(key);
  return was !== undefined && Object.hasOwn(held, was) ? was : undefined;
};

/** Mask `shellEnv` values as `<set>` while preserving variable names and explicit `null` removals. */
const maskShellEnv = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([name, one]) => [name, one === null ? null : SET]),
  );
};

/**
 * Merge a client-submitted `shellEnv` map over what `config.json` currently holds.
 *
 * A `<set>` entry leaves the stored variable untouched (never writing the literal
 * word `<set>`), `null` removes the variable, and any other value replaces it.
 */
const mergeShellEnv = (held: unknown, asked: unknown, replaceMode: boolean): unknown => {
  if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) return asked;
  const stored = typeof held === 'object' && held !== null && !Array.isArray(held)
    ? held as Record<string, unknown>
    : {};
  const out: Record<string, unknown> = replaceMode ? {} : { ...stored };
  for (const [name, one] of Object.entries(asked as Record<string, unknown>)) {
    if (one === SET) {
      if (replaceMode && Object.hasOwn(stored, name)) out[name] = stored[name];
      continue;
    }
    if (one === null) {
      delete out[name];
      continue;
    }
    out[name] = one;
  }
  return out;
};

/** Pattern matching a URL whose authority carries `<set>@` masked userinfo. */
const MASKED_URL_USERINFO = /^([a-zA-Z][\w+.-]*:\/\/)<set>@([^/?#\s]+)(.*)$/u;

/** Pattern matching a stored URL whose authority carries credentials (`userinfo@`). */
const STORED_URL_USERINFO = /^([a-zA-Z][\w+.-]*:\/\/)([^/?#@\s]+)@([^/?#\s]+)(.*)$/u;

/** Canonical origin (`scheme://host[:port]`) for a URL or `scheme://authority`, or `undefined`. */
const originOfUrl = (raw: string): string | undefined => {
  try {
    const parsed = new URL(raw);
    if (parsed.origin !== 'null') return parsed.origin;
    return parsed.host !== '' ? `${parsed.protocol}//${parsed.host.toLowerCase()}` : undefined;
  }
  catch {
    return undefined;
  }
};

interface StoredUrlCandidate {
  index: number;
  raw: string;
  masked: string;
  userinfo: string;
  origin: string | undefined;
}

const storedCandidatesOf = (stored: readonly string[]): StoredUrlCandidate[] => {
  const out: StoredUrlCandidate[] = [];
  for (let index = 0; index < stored.length; index++) {
    const raw = stored[index];
    if (typeof raw !== 'string') continue;
    const match = STORED_URL_USERINFO.exec(raw);
    if (match === null) continue;
    out.push({
      index,
      raw,
      masked: withoutUserinfoIn(raw),
      userinfo: match[2] as string,
      origin: originOfUrl(`${match[1] as string}${match[3] as string}`),
    });
  }
  return out;
};

/**
 * Restore stored URL userinfo when `asked` carries `<set>@` in its authority.
 *
 * Matches an exact masked URL first (preferring `preferredIndex` when duplicates
 * exist), then a unique same-origin (`scheme://host[:port]`) stored URL. Refuses
 * cross-origin, unmatched, or ambiguous `<set>@` URLs so credentials never leak
 * across hosts and literal `<set>` is never written to disk.
 */
const restoreMaskedUrl = (
  asked: string,
  candidates: readonly StoredUrlCandidate[],
  label: string,
  preferredIndex?: number,
  used?: Set<number>,
): string => {
  const match = MASKED_URL_USERINFO.exec(asked);
  if (match === null) return asked;
  const scheme = match[1] as string;
  const authority = match[2] as string;
  const rest = match[3] as string;
  const askedOrigin = originOfUrl(`${scheme}${authority}`);

  // 1. Exact masked URL match (with preferred index tie-breaker for arrays).
  if (preferredIndex !== undefined) {
    const sameSpot = candidates.find((c) => c.index === preferredIndex && c.masked === asked && !used?.has(c.index));
    if (sameSpot !== undefined) {
      used?.add(sameSpot.index);
      return sameSpot.raw;
    }
  }
  const exact = candidates.filter((c) => c.masked === asked && !used?.has(c.index));
  if (exact.length === 1) {
    const hit = exact[0] as StoredUrlCandidate;
    used?.add(hit.index);
    return hit.raw;
  }
  if (exact.length > 1) {
    const distinct = new Set(exact.map((c) => c.userinfo));
    if (distinct.size === 1) {
      const hit = exact[0] as StoredUrlCandidate;
      used?.add(hit.index);
      return hit.raw;
    }
    throw new ConfigWriteError('invalid', `${label} matches multiple stored URLs with different credentials; provide the full URL.`);
  }

  // 2. Unique same-origin match (scheme, host, and port).
  if (askedOrigin !== undefined) {
    const sameOrigin = candidates.filter((c) => c.origin === askedOrigin && !used?.has(c.index));
    if (sameOrigin.length === 1) {
      const hit = sameOrigin[0] as StoredUrlCandidate;
      used?.add(hit.index);
      return `${scheme}${hit.userinfo}@${authority}${rest}`;
    }
    if (sameOrigin.length > 1) {
      throw new ConfigWriteError('invalid', `${label} matches multiple stored URLs for ${askedOrigin}; provide the full URL.`);
    }
  }

  throw new ConfigWriteError('invalid', `${label} cannot keep <set> credentials for a different or unstored host; provide the full URL.`);
};

/** Mask `mcpServers` env, headers, and URL userinfo while leaving `args` and query strings visible. */
const maskMcpServers = (value: unknown): unknown => {
  const masked = maskValue({ type: 'object', additionalProperties: mcpServerSchema }, value);
  if (typeof masked !== 'object' || masked === null || Array.isArray(masked)) return masked;
  return Object.fromEntries(
    Object.entries(masked as Record<string, unknown>).map(([name, entry]) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [name, entry];
      const server = entry as Record<string, unknown>;
      if (typeof server['url'] !== 'string') return [name, entry];
      return [name, { ...server, url: withoutUserinfoIn(server['url']) }];
    }),
  );
};

/** Restore `<set>@` userinfo in `mcpServers.<name>.url` against the stored entry for each server. */
const restoreMcpServerUrls = (stored: unknown, asked: unknown): unknown => {
  if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) return asked;
  const prev = typeof stored === 'object' && stored !== null && !Array.isArray(stored)
    ? stored as Record<string, unknown>
    : {};
  return Object.fromEntries(
    Object.entries(asked as Record<string, unknown>).map(([name, entry]) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [name, entry];
      const server = entry as Record<string, unknown>;
      if (typeof server['url'] !== 'string') return [name, entry];
      const before = prev[name];
      const beforeUrl = typeof before === 'object' && before !== null && !Array.isArray(before)
        && typeof (before as Record<string, unknown>)['url'] === 'string'
        ? [(before as Record<string, unknown>)['url'] as string]
        : [];
      const url = restoreMaskedUrl(server['url'], storedCandidatesOf(beforeUrl), `mcpServers.${name}.url`);
      return [name, { ...server, url }];
    }),
  );
};

/**
 * What one served daemon key answers, shared by WebSocket `values()` and HTTP
 * `GET /config`.
 *
 * An env entry or a header on an MCP server, every value in `shellEnv`, and
 * URL userinfo in `mcpServers.<name>.url`, `pluginMarketplaces`, and `issuer`
 * answer as `<set>`. Query strings and `mcpServers.<name>.args` stay visible.
 * `httpApi` and `modelApi` are normalized to the object form (`true` -> `{}`).
 */
export const servedKeyValue = (key: string, value: unknown): unknown => {
  if (key === 'mcpServers') return maskMcpServers(value);
  if (key === 'shellEnv') return maskShellEnv(value);
  if (key === 'issuer') return typeof value === 'string' ? withoutUserinfoIn(value) : value;
  if (key === 'pluginMarketplaces') {
    return Array.isArray(value)
      ? value.map((one) => (typeof one === 'string' ? withoutUserinfoIn(one) : one))
      : value;
  }
  if (LISTENERS.has(key)) return value === true ? {} : value;
  return value;
};

/**
 * Project a config object to the served read view shared by HTTP `GET /config`
 * and WebSocket `rootConfig.values()`.
 *
 * Omits all `file-only` keys (`connectionToken`, `connectionTokenFile`,
 * `withoutConnectionToken`, `plugins`), omits `httpApi`/`modelApi` when stored
 * as `false`, normalizes old key names to canonical names, and masks
 * `mcpServers` env and headers.
 */
export const servedDaemonValues = (held: Record<string, unknown>): Record<string, unknown> => {
  const carried = EXPOSED_KEYS.filter((key) => {
    const name = heldName(held, key);
    return name !== undefined && !(LISTENERS.has(key) && held[name] === false);
  });
  return Object.fromEntries(carried.map((key) => {
    const name = heldName(held, key) as string;
    const raw = key === 'people' && name === 'users' && typeof held[name] === 'string'
      ? { enabled: true, file: held[name] }
      : held[name];
    return [key, servedKeyValue(key, raw)];
  }));
};

/** The types a property may be, which is the five the protocol declares. */
const TYPES = ['string', 'number', 'boolean', 'array', 'object'];

/** A key as a title, for a level that declares none: `apiKey` reads `Api Key`. */
const titleOf = (key: string): string => key
  .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
  .split(/[^A-Za-z0-9]+/u)
  .filter((word) => word.length > 0)
  .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  .join(' ');

/** The patterns a person reads in words, by the pattern; any other is said as written. */
const PATTERN_WORDS: Readonly<Record<string, string>> = {
  '^\\S+$': 'Has no spaces.',
};

/**
 * What a bound says, as the one sentence the description carries instead.
 *
 * A property schema declares no bound, so a client is told in words what a
 * value may be; the write is refused by the check either way.
 */
const boundOf = (of: Record<string, unknown>): string | undefined => {
  const least = of['minimum'];
  const most = of['maximum'];
  if (typeof least === 'number' && typeof most === 'number') return `Between ${least} and ${most}.`;
  if (typeof least === 'number') return `At least ${least}.`;
  if (typeof most === 'number') return `At most ${most}.`;
  const pattern = of['pattern'];
  if (typeof pattern !== 'string') return undefined;
  return PATTERN_WORDS[pattern] ?? `Matches ${pattern}.`;
};

/** The one type a schema is sent as. */
const typeOf = (of: Record<string, unknown>): string => {
  const declared = of['type'];
  const first = Array.isArray(declared) ? declared.find((one) => one !== 'null') : declared;
  if (first === 'integer') return 'number';
  if (typeof first === 'string' && TYPES.includes(first)) return first;
  // Nothing said: an object where there are keys to show, a string otherwise.
  return of['properties'] !== undefined
    || (typeof of['additionalProperties'] === 'object' && of['additionalProperties'] !== null)
    ? 'object'
    : 'string';
};

/**
 * A schema, as a property of the protocol's root config.
 *
 * The daemon's fields and a plugin's `optionsSchema` are JSON Schema, written
 * to check a file. A client reads the protocol's property schema, which
 * declares one type, a title, and no bound - so a bound and a pattern are said
 * in the description, an `integer` is a `number`, and every other keyword is
 * dropped. `rootOnly` is preserved here so the host's `rootFor` projection can
 * convert it into `readOnly: true` for non-root callers and strip `rootOnly`
 * before sending the schema on the wire.
 */
const conforming = (key: string, schema: unknown): Record<string, unknown> => {
  const of = (typeof schema === 'object' && schema !== null ? schema : {}) as Record<string, unknown>;
  const type = typeOf(of);
  const said = [of['description'], boundOf(of)].filter((one): one is string => typeof one === 'string' && one.length > 0);
  const written = of['title'];
  const out: Record<string, unknown> = {
    type,
    title: typeof written === 'string' && written.length > 0 ? written : titleOf(key),
    ...(said.length === 0 ? {} : { description: said.join(' ') }),
  };
  for (const kept of ['default', 'enum', 'enumLabels', 'enumDescriptions', 'readOnly', 'rootOnly', 'required']) {
    if (of[kept] !== undefined) out[kept] = of[kept];
  }
  if (type === 'array') {
    if (of['minItems'] !== undefined) out['minItems'] = of['minItems'];
    if (of['maxItems'] !== undefined) out['maxItems'] = of['maxItems'];
    if (of['items'] !== undefined) out['items'] = conforming(key, of['items']);
  }
  if (type === 'object') {
    const properties = of['properties'];
    if (typeof properties === 'object' && properties !== null && !Array.isArray(properties)) {
      out['properties'] = Object.fromEntries(
        Object.entries(properties as Record<string, unknown>).map(([name, one]) => [name, conforming(name, one)]),
      );
    }
    // An object here is the shape of the values under keys the schema does not
    // name; `true` and `false` say nothing a property schema can carry.
    const additional = of['additionalProperties'];
    if (typeof additional === 'object' && additional !== null && !Array.isArray(additional)) {
      out['additionalProperties'] = conforming(key, additional);
    }
  }
  return out;
};

/**
 * The values a client asked for, with every `<set>` at any depth taken out.
 *
 * `<set>` is what the mask answers for a credential, so a form that sends the
 * whole object back is saying the secret is left as it is; writing it would
 * replace every one of them with the word. An object left holding nothing asked
 * for goes with them, so a client that changed nothing at all says nothing.
 */
const askedOf = (value: unknown): unknown => {
  if (value === SET) return undefined;
  if (Array.isArray(value)) return value.map(askedOf).filter((one) => one !== undefined);
  if (typeof value !== 'object' || value === null) return value;
  const held = Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, one]) => [key, askedOf(one)]).filter(([, one]) => one !== undefined),
  );
  return Object.keys(held).length === 0 ? undefined : held;
};

/**
 * `asked` over what the entry holds, so an option the client did not name is
 * not one it decided to remove.
 *
 * A `null` takes a key back, wherever it is, and an object is merged rather than
 * replaced, which is what lets a client send back one nested credential beside
 * the ordinary value it changed and leave the rest of the object alone.
 */
const mergedWith = (held: unknown, asked: unknown): unknown => {
  if (asked === null) return undefined;
  if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) return asked;
  const stored = typeof held === 'object' && held !== null && !Array.isArray(held) ? held as Record<string, unknown> : {};
  const out: Record<string, unknown> = { ...stored };
  for (const [key, one] of Object.entries(asked as Record<string, unknown>)) {
    const merged = mergedWith(stored[key], one);
    if (merged === undefined) delete out[key];
    else out[key] = merged;
  }
  return out;
};

/**
 * The servers a client asked for, over the ones the file holds.
 *
 * Entry by entry, and merged only where the two agree on a `type`: a server
 * that changes shape is another server, and merging one into the other leaves
 * it holding the `command` of the stdio it was beside the `url` of the http one
 * it has become, or an env and a header both. An entry sent back whole with its
 * credentials as `<set>` is merged as everywhere else, so saying leave a secret
 * as it is does not take it away.
 */
const mergedServers = (held: unknown, asked: unknown): unknown => {
  const stored = typeof held === 'object' && held !== null && !Array.isArray(held) ? held as Record<string, unknown> : {};
  if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) return asked;
  const out: Record<string, unknown> = { ...stored };
  const both = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  for (const [name, one] of Object.entries(asked as Record<string, unknown>)) {
    const before = stored[name];
    const merged = one === null
      ? undefined
      : both(before) && both(one) && before['type'] === one['type'] ? mergedWith(before, one) : one;
    if (merged === undefined) delete out[name];
    else out[name] = merged;
  }
  return out;
};

/** Every `plugins` entry the file holds, with its key, id, spec, and index. */
const pluginEntriesOf = (held: Record<string, unknown>): { key: string; name: string; spec: PluginSpec; at: number }[] => {
  if (!Array.isArray(held.plugins)) return [];
  const specs = held.plugins.map((one, at) => ({ spec: asSpec(one), at }))
    .filter((one): one is { spec: PluginSpec; at: number } => one.spec !== undefined);
  return keyed(specs.map(({ spec }) => spec)).map(({ key, spec }, index) =>
    ({ key, name: key.slice('plugins.'.length), spec, at: (specs[index] as { at: number }).at }));
};

/** Where a plugin spec is resolved when its schema is not already loaded. */
const pluginWhere = (): { configDir: string; cwd: string } => ({ configDir: configDir(), cwd: process.cwd() });

/** Options for the single shared daemon configuration writer. */
export interface WriteDaemonConfigOptions {
  /** Configuration file to read, validate, and write atomically. */
  file: string;
  /** Explicit `--config-file` if started with one; undefined folds user config and `$AHPD_CONFIG`. */
  configFile?: string | undefined;
  /** Startup flags (`typed`) to fold over the new configuration layers before writing. */
  typed?: Readonly<Record<string, unknown>>;
  /** True when the running daemon started with a valid credential, so removing the last one is refused. */
  startedWithCredential?: boolean;
  /** How top-level objects merge (`merged` default, or `replaced`). */
  rootConfigWrite?: Options['rootConfigWrite'];
  /** True for remote HTTP/WS callers; false for the local CLI editing the file directly. */
  remote: boolean;
  /** True when the daemon runs with a people directory, so missing remote callers fail closed. */
  hasUsers?: boolean;
  /** Caller identity for remote writes (`root: true` for deployment token, `principal` for non-root). */
  caller?: ToolCaller | undefined;
  /** Live wire-capture handler when running inside a daemon. */
  openWire?: (at: string | undefined) => void;
  /** Live MCP-server handler when running inside a daemon. */
  holdMcpServers?: (servers: unknown) => void;
  /** Live plugin-reconfigure handler when running inside a daemon. */
  applyPlugins?: () => Promise<boolean>;
}

/** Result of one write through `writeDaemonConfig`. */
export interface WriteDaemonConfigResult extends RootConfigAnswer {
  /** Whether the change cannot apply while this process runs. */
  restartNeeded: boolean;
  /** False when every requested unset targeted keys already absent from the file. */
  changed: boolean;
  /** Plain-language warnings to log and return to HTTP callers. */
  warnings?: string[];
}

/**
 * The single shared configuration writer used by HTTP `POST /config/set` and
 * `POST /config/unset`, WebSocket `root/configChanged`, and the local CLI
 * `ahpd config set` and `unset`.
 *
 * Enforces key classification, caller checks, `mcpServers` credential merge,
 * plugin-option `readOnly`/`rootOnly` checks, `oldNameOf` cleanup, and full
 * `checkConfig` validation inside `oneAtATime` before touching disk.
 */
export function writeDaemonConfig(
  values: Record<string, unknown>,
  writeOptions: WriteDaemonConfigOptions,
): Promise<WriteDaemonConfigResult> {
  const {
    file,
    configFile,
    typed,
    startedWithCredential = false,
    rootConfigWrite,
    remote,
    hasUsers = false,
    caller,
    openWire = () => {},
    holdMcpServers = () => {},
    applyPlugins = async () => true,
  } = writeOptions;

  return oneAtATime(async () => {
    if (remote && hasUsers && caller?.root !== true && caller?.principal === undefined) {
      throw new ConfigWriteError('forbidden', 'Sign in to use this host');
    }
    const nonRoot = caller?.principal !== undefined && caller.root !== true;
    const held = readEntry(file);
    let restartNeeded = false;
    let pluginKeysWritten = false;
    let changed = false;
    const warnings: string[] = [];

    for (const [key, value] of Object.entries(values)) {
      if (!key.startsWith('plugins.')) {
        if (key === 'plugins') {
          throw new ConfigWriteError('invalid', PLUGINS_REFUSAL);
        }
        if (key === 'users') {
          throw new ConfigWriteError('invalid', DEPRECATED_USERS_REFUSAL);
        }
        if (!Object.hasOwn(configSchema.properties, key)) {
          throw new ConfigWriteError('invalid', `${key} is not a setting ahpd knows.`);
        }
        const keyClass = configKeyClass(key);
        if (remote) {
          if (keyClass === 'file-only') {
            throw new ConfigWriteError('forbidden', `${key} can only be changed in the configuration file or with the local CLI.`);
          }
          if (keyClass === 'root-only' && nonRoot) {
            throw new ConfigWriteError('forbidden', deploymentOnly(caller!.principal!.id, `change ${key}`));
          }
        }

        const existed = heldName(held, key) !== undefined;
        const peopleWasOn = key === 'people' && (
          typeof held['users'] === 'string'
          || (typeof held['people'] === 'object' && held['people'] !== null && !Array.isArray(held['people'])
            && (held['people'] as Record<string, unknown>)['enabled'] === true)
        );
        // `null` or `undefined` removes the key (and its old name).
        if (value === null || value === undefined) {
          if (!existed) continue;
          changed = true;
          restartNeeded = restartNeeded || !LIVE_DAEMON_KEYS.has(key);
          if (remote && peopleWasOn) warnings.push(PEOPLE_OFF_NOTE);
          delete held[key];
          if (key === 'people') delete held['users'];
          const was = oldNameOf(key);
          if (was !== undefined) delete held[was];
          continue;
        }

        changed = true;
        restartNeeded = restartNeeded || !LIVE_DAEMON_KEYS.has(key);
        if (key === 'people') {
          const willBeOn = typeof value === 'object' && value !== null && !Array.isArray(value)
            && (value as Record<string, unknown>)['enabled'] === true;
          if (remote && peopleWasOn && !willBeOn) warnings.push(PEOPLE_OFF_NOTE);
          held['people'] = value;
          delete held['users'];
          continue;
        }
        /*
         * The servers are merged rather than replaced, because an env entry
         * or a header on one is answered as `<set>`: a client that sends the
         * map back is saying the credentials are left as they are, and
         * writing what it was shown would put the word over every one of them.
         * Under `rootConfigWrite` `replaced` the map sent is the map, a `<set>`
         * in it taken out, as the protocol's reducer replaces each top-level
         * key's value whole.
         */
        if (key === 'mcpServers') {
          const restored = restoreMcpServerUrls(held[key], askedOf(value));
          const merged = rootConfigWrite === 'replaced' ? restored : mergedServers(held[key], restored);
          if (merged === undefined || Object.keys(merged as Record<string, unknown>).length === 0) delete held[key];
          else held[key] = merged;
          continue;
        }
        if (key === 'issuer' && typeof value === 'string') {
          const prev = typeof held[key] === 'string' ? [held[key] as string] : [];
          held[key] = restoreMaskedUrl(value, storedCandidatesOf(prev), 'issuer');
          const was = oldNameOf(key);
          if (was !== undefined) delete held[was];
          continue;
        }
        if (key === 'pluginMarketplaces' && Array.isArray(value)) {
          const prev = Array.isArray(held[key])
            ? (held[key] as unknown[]).filter((one): one is string => typeof one === 'string')
            : [];
          const candidates = storedCandidatesOf(prev);
          const used = new Set<number>();
          held[key] = value.map((one, idx) => (typeof one === 'string'
            ? restoreMaskedUrl(one, candidates, `pluginMarketplaces[${String(idx)}]`, idx, used)
            : one));
          const was = oldNameOf(key);
          if (was !== undefined) delete held[was];
          continue;
        }
        if (key === 'shellEnv') {
          const merged = mergeShellEnv(held[key], value, rootConfigWrite === 'replaced');
          if (merged === undefined || (typeof merged === 'object' && merged !== null && !Array.isArray(merged) && Object.keys(merged as Record<string, unknown>).length === 0)) {
            delete held[key];
          }
          else {
            held[key] = merged;
          }
          continue;
        }
        held[key] = value;
        // A write is under the new name, and the old one has no other place
        // here: leaving it beside would make the next start refuse the file.
        const was = oldNameOf(key);
        if (was !== undefined) delete held[was];
        continue;
      }

      // A key of a plugin's is one the plugin is configured with, so the
      // plugins are loaded again once the file holds it. Whether that can
      // happen while the daemon runs is `applyPlugins`' answer, below.
      pluginKeysWritten = true;
      changed = true;
      const list = Array.isArray(held.plugins) ? [...held.plugins] : [];
      const found = pluginEntriesOf(held).find((one) => one.key === key);
      if (found === undefined) throw new ConfigWriteError('invalid', `${key} is not in plugins in ${file}.`);
      const { at, spec, name } = found;
      // A string entry is a name and nothing else, so it becomes an object
      // entry here for the first time it says anything else.
      const entry: Record<string, unknown> = { ...editableEntry(spec, list[at]) };
      const asked = (typeof value === 'object' && value !== null ? value : {}) as { enabled?: unknown; options?: unknown };
      // A string entry is already on and holds nothing else, so asking for
      // that is asking for no change: the name stays a name, as
      // `plugin enable` leaves it.
      if (typeof spec === 'string' && asked.enabled !== false && asked.options === undefined) continue;
      let schema = optionsSchemaLoaded(name);
      if (asked.options !== undefined && schema === undefined) {
        try {
          schema = optionsSchemaOfSync(spec, pluginWhere());
        }
        catch (error) {
          const why = error instanceof Error ? error.message : String(error);
          throw new ConfigWriteError('invalid', `Could not read ${name}'s options schema (${why}); refusing to change ${key}.options.`);
        }
      }
      const known = schema?.['properties'];
      const cleaned = askedOf(asked.options);
      const given = (cleaned !== null && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {}) as Record<string, unknown>;
      let merged: unknown;
      if (asked.options !== undefined) {
        // Over what the entry holds rather than instead of it: a client that
        // was never shown a credential sends it back as `<set>`, and an
        // option it did not name is not one it decided to remove. Under
        // `rootConfigWrite` `replaced` what was sent is the options whole,
        // except omitted `readOnly: true` options which are kept as stored.
        merged = cleaned === null
          ? undefined
          : rootConfigWrite === 'replaced'
            ? (() => {
              const keptReadOnly = preserveReadOnly(schema, entry.options, given, mergedWith({}, given));
              return nonRoot ? preserveRootOnly(schema, entry.options, given, keptReadOnly) : keptReadOnly;
            })()
            : mergedWith(entry.options, given);
        const readOnlyAt = readOnlyChangeIn(schema, entry.options, merged);
        if (readOnlyAt !== undefined) {
          const atPath = readOnlyAt === '' ? `${key}.options` : `${key}.options.${readOnlyAt}`;
          throw new ConfigWriteError('forbidden', `${atPath} is read-only; edit the configuration file directly.`);
        }
        if (nonRoot) {
          const rootOnlyAt = rootOnlyChangeIn(schema, entry.options, merged);
          if (rootOnlyAt !== undefined) {
            const atPath = rootOnlyAt === '' ? `${key}.options` : `${key}.options.${rootOnlyAt}`;
            throw new ConfigWriteError('forbidden', deploymentOnly(caller!.principal!.id, `change ${atPath}`));
          }
        }
      }
      for (const [option, one] of Object.entries(given)) {
        // A null takes the option back, as it does everywhere else here, and
        // there is nothing left of it to check.
        if (one === null) continue;
        // A reference is held to the name rule rather than to the option's
        // schema: what it will resolve to is the plugin's business, read
        // through `host.secret` once it loads.
        const ref = secretRef(one);
        if (ref !== undefined) {
          scopeOf(ref);
          continue;
        }
        // Only an option the schema names is checked: the defaults a plugin
        // merges under its own are not in the file, so holding the whole
        // object to `required` would refuse what the plugin itself accepts.
        if (known === undefined || typeof known !== 'object' || known === null) continue;
        if (!Object.hasOwn(known, option)) continue;
        check(one, (known as Record<string, JsonSchema>)[option] as JsonSchema, `${key}.options.${option}`);
      }
      // A string entry is already on, so switching one on leaves the file as
      // it was, the way `plugin enable` does.
      if (asked.enabled !== undefined && !(typeof spec === 'string' && asked.enabled === true)) {
        entry.enabled = asked.enabled === true;
      }
      if (asked.options !== undefined) {
        if (merged === undefined || Object.keys(merged as Record<string, unknown>).length === 0) delete entry.options;
        else entry.options = merged;
      }
      list[at] = entry;
      held.plugins = list;
    }

    if (!changed) return { restartNeeded: false, changed: false };

    try {
      checkConfig(held, () => file);
      const explicitFile = configFile ?? (sameConfigPath(file, configPath()) ? undefined : file);
      const nextInput: Record<string, unknown> = {
        ...(typed ?? {}),
        ...(explicitFile === undefined ? {} : { configFile: explicitFile }),
      };
      const nextOptions = optionsFrom(nextInput, { file, values: held });
      checkSecret(nextOptions, { requireCredential: startedWithCredential });
    }
    catch (error) {
      if (error instanceof ConfigWriteError) throw error;
      throw new ConfigWriteError('invalid', error instanceof Error ? error.message : String(error));
    }
    writeEntry(file, held);
    if (pluginKeysWritten) restartNeeded = await applyPlugins();
    // The capture follows the file, and only once the file is what it says.
    if ('wire' in values) openWire(typeof values['wire'] === 'string' ? values['wire'] : undefined);
    /*
     * The servers as the file now holds them, credentials included, for the
     * next session, and through the same check a start applies: an entry the
     * file holds but a server cannot be built from is left in the file, where
     * the next start says what is wrong with it, rather than handed to a
     * session that would fail on it.
     */
    if ('mcpServers' in values) holdMcpServers(mcpServers(held['mcpServers'], () => file).servers);
    return {
      restartNeeded,
      changed: true,
      ...(warnings.length === 0 ? {} : { warnings }),
    };
  });
}

/** The port a daemon shares between `createHost` (WS) and `ServedFacts` (HTTP). */
export interface DaemonRootConfigPort extends RootConfigPort {
  /** Same write as `write`, additionally reporting whether any key changed on disk. */
  writeDetailed(values: Record<string, unknown>, caller?: ToolCaller): Promise<WriteDaemonConfigResult>;
}

/**
 * The port a run hands both the host (WS) and `ServedFacts` (HTTP), for the
 * file `options` was folded from, the flags `typed` was started with, and the
 * live handlers `openWire`, `holdMcpServers`, and `applyPlugins`.
 *
 * The file is what a form edits, so a value a start flag overrode is said in
 * that key's description rather than shown in place of it: a client that saved
 * the value it was given has written what the daemon will read next time, and
 * one that was not told would think the running daemon had changed.
 */
export function daemonRootConfig(
  options: Options,
  typed: Readonly<Record<string, unknown>> = {},
  openWire: (at: string | undefined) => void = () => {},
  holdMcpServers: (servers: unknown) => void = () => {},
  /**
   * What loads, unloads or reconfigures the plugins whose keys were written,
   * answering whether the daemon must restart for the change to take.
   *
   * Called after the file is written and inside the same `oneAtATime` turn, so
   * what it applies is exactly what the file now says. Absent, a plugin key is
   * a restart as it always was.
   */
  applyPlugins: () => Promise<boolean> = async () => true,
): DaemonRootConfigPort {
  const file = options.configFile ?? configPath();

  /** The schema for a plugin entry, from the loaded copy or its manifest on disk. */
  const manifestSchemaOf = (name: string, spec: PluginSpec): Record<string, unknown> | undefined => {
    const loaded = optionsSchemaLoaded(name);
    if (loaded !== undefined) return loaded;
    try {
      return optionsSchemaOfSync(spec, pluginWhere());
    }
    catch {
      return undefined;
    }
  };

  /** One plugin key, as a schema and a value. */
  const pluginKey = (name: string, spec: PluginSpec) => {
    const off = typeof spec !== 'string' && spec.enabled === false;
    // A plugin switched off was never loaded, so nothing masks its values as
    // credentials and every value it holds still answers `<set>`. Its manifest
    // schema is still read without importing so clients see `readOnly: true`
    // and `rootOnly: true` options even while the plugin is disabled.
    const loaded = off ? undefined : optionsSchemaLoaded(name);
    const schema = loaded ?? manifestSchemaOf(name, spec);
    const pluginOptions = (typeof spec === 'string' ? {} : spec.options) ?? {};
    return {
      schema: {
        type: 'object',
        title: name,
        description: 'Whether this plugin is loaded at the next start, and the options it is loaded with.',
        properties: {
          enabled: { type: 'boolean', title: 'Enabled', description: `Load ${name} at the next start.` },
          // No schema for a plugin whose manifest declares none: an object with
          // nothing in it is a shape a client can draw, and no promise about its keys.
          options: schema ?? { type: 'object', title: 'Options' },
        },
      },
      // The same mask every served answer uses: a credential is never sent
      // back, only whether it is set, wherever in the plugin's options it is.
      // Using the manifest schema when available keeps values aligned with the
      // declared types (while a plugin with no schema still masks every value).
      value: { enabled: !off, options: maskValue(schema, pluginOptions) },
    };
  };

  return {
    owns: (key: string): boolean => key === 'users' || Object.hasOwn(configSchema.properties, key) || key.startsWith('plugins.'),
    schema: () => {
      const held = readEntry(file);
      return {
        type: 'object',
        properties: {
          ...Object.fromEntries(EXPOSED_KEYS.map((key) => {
            const said = serverFields[key].description;
            const name = heldName(held, key);
            const overrode = key === 'people'
              ? typed['users'] !== undefined
              : typed[key] !== undefined && !same(typed[key], name === undefined ? undefined : held[name]);
            const mapped = conforming(key, configSchema.properties[key]);
            // `httpApi` and `modelApi` are one type whatever order the field
            // names them in: a file may hold `true` or `false`, and a client
            // reads the object.
            if (LISTENERS.has(key)) mapped['type'] = 'object';
            if (configKeyClass(key) === 'root-only') mapped['rootOnly'] = true;
            const flag = key === 'people' ? '--users' : flagOf(key);
            const parts = [
              typeof mapped['description'] === 'string' ? mapped['description'] : said,
              ...(overrode ? [`This run was started with ${flag}, so what is here is not what this daemon is using.`] : []),
            ].filter((one): one is string => typeof one === 'string' && one.length > 0);
            if (parts.length > 0) mapped['description'] = parts.join(' ');
            return [key, mapped];
          })),
          ...Object.fromEntries(pluginEntriesOf(held).map(({ key, name, spec }) => [key, conforming(key, pluginKey(name, spec).schema)])),
        },
      };
    },
    /** What the file holds (shared served view), and no `file-only` key. */
    values: () => {
      const held = readEntry(file);
      return {
        ...servedDaemonValues(held),
        ...Object.fromEntries(pluginEntriesOf(held).map(({ key, name, spec }) => [key, pluginKey(name, spec).value])),
      };
    },
    /**
     * Held to the same check a start is, in place, before anything is written.
     *
     * Inside `oneAtATime`, so an edit arriving while `plugin install` is
     * rewriting the file cannot read the half it wrote.
     */
    writeDetailed: (values, caller) => writeDaemonConfig(values, {
      file,
      configFile: options.configFile,
      typed,
      startedWithCredential: hasCredential(options),
      rootConfigWrite: options.rootConfigWrite,
      remote: true,
      hasUsers: options.users !== undefined,
      caller,
      openWire,
      holdMcpServers,
      applyPlugins,
    }),
    write: async (values, caller) => {
      const { restartNeeded, warnings } = await writeDaemonConfig(values, {
        file,
        configFile: options.configFile,
        typed,
        startedWithCredential: hasCredential(options),
        rootConfigWrite: options.rootConfigWrite,
        remote: true,
        hasUsers: options.users !== undefined,
        caller,
        openWire,
        holdMcpServers,
        applyPlugins,
      });
      return {
        restartNeeded,
        ...(warnings === undefined ? {} : { warnings }),
      };
    },
  };
}
