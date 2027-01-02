/**
 * `x-ahpd-connectors`: the connectors made from the adapters a host serves.
 *
 * One row for each stored connector, keyed by the connector's id, holding the
 * record as it is kept, a `state` and its `alerts`. The state is `ready`,
 * `unauthorized` when it is open and its last check was denied, `failed` when
 * its adapter could not open it, `invalid` when its config does not fit the
 * adapter's schema, or `unavailable` when no plugin registers its adapter any
 * more. Each alert names one problem a person has to fix: an `env:` or a
 * `secret:` a record is missing, an `open` that failed, a `check` that did not
 * pass, or a `call` that failed. The adapters themselves are listed on
 * `x-ahpd-adapters`.
 *
 * Each row carries `operations`, the ids its record offers now: Enable on a
 * record that is off, Disable on one that is on, and Remove on every one. The
 * channel lists those three for `x-ahpd/invokeOperation`, beside the commands
 * below. Sign in is not one of them: it stays `x-ahpd/connectors/signin`, with
 * the form its adapter fills.
 *
 * A row carries `views`, by surface, when the plugin that opened the connector
 * showed one: each a view with its data model, as a plugin's own row carries
 * its page. The views are in memory only, as the alerts are, and a close, a
 * removal or an unloaded plugin takes them away. A change to one value of a
 * view's data is sent as `x-ahpd-connectors/viewData` `{ id, surface, path, value }`
 * to each reader of the connector, and the row is not sent again.
 *
 * Where an adapter's schema marks a field `secret`, the value is a secret. A
 * put moves it to the vault under `connector/<id>/<field>` in the owner's
 * scope and keeps a `{ "$secret": "<name>" }` in the record instead, so a
 * listing, a snapshot, an answer and the log never carry it. A field sent
 * empty keeps the secret the record already had, because a client is never
 * given one to send back. A host connector's field may hold
 * `{ "fromEnv": "<NAME>" }` instead, which the host reads from its own
 * environment when it opens the connector; a team's or a person's connector
 * that names one is refused.
 *
 * A record whose secret field still holds the value itself, as one written
 * before its adapter marked the field, is moved the same way when the channel
 * opens it, and written with the reference. A read answers such a value as
 * `<set>` until then. When the vault cannot take it, the record keeps the
 * value, the connector still opens, and a `plain-secret` alert asks for a save.
 *
 * Three commands serve a connector. `x-ahpd/connectors/put` takes
 * `{ id, adapter, owner, title?, tags?, config }`, checks `config` against the
 * adapter's schema, closes the connector with that id, writes the record, calls
 * the adapter's `open` with each secret read back, and waits for its `check`.
 * `x-ahpd/connectors/remove` takes `{ id }`, closes it, takes its secrets out
 * of the vault and takes the record out. Both answer the row a client now
 * holds. `x-ahpd/connectors/check` takes `{ id }`, runs the adapter's `check`
 * again and answers the row, so a person who fixed the service side sees the
 * connector work without saving it again. The plugin that registered the
 * connector's adapter may ask for it with no grant.
 *
 * An adapter may also declare a `signIn`, and then two more commands are
 * served. `x-ahpd/connectors/signin` takes what a put takes, checks it the same
 * way except for the fields the sign-in fills, and answers `{ url, state }` for
 * a pasted code or `{ state, code, url, expires }` for a device code. A pasted
 * code's start keeps a PKCE verifier and the put's own params in memory for ten
 * minutes under a state. A device code's start keeps the handle, the params and
 * the starter's reader, and the host polls the adapter for as long as the code
 * lasts. `x-ahpd/connectors/signin-finish` takes `{ state, code }` for the
 * pasted code and `{ state }` alone for the device code. It runs the put's
 * owner checks again, and answers the row: the pasted code exchanges through
 * the adapter first, and the device code waits for the approval the host has
 * been polling. A state is the caller's. A pasted state is used once, and a
 * device one answers the same settled outcome until its code expires. No
 * answer, row, error or log carries the code, the verifier, the handle or the
 * key.
 *
 * `x-ahpd/connectors/note` takes `{ id, ok?, status?, error? }`, one call an
 * open connector made, and raises or clears its `call` alert as a host part's
 * outcome is kept. A note with no `ok` records no call. Only the plugin that
 * registered the connector's adapter notes, since it makes the connector's
 * calls outside `run`. It needs no grant and no owner's rule for a connector of
 * its own adapter. It answers the row.
 *
 * `x-ahpd/connectors/secret` takes `{ id, values }`, the secret fields a plugin
 * refreshed for one open connector, and writes each value to the vault under
 * `connector/<id>/<field>` in the owner's scope. Only the plugin that registered
 * the connector's adapter sends it, as only that plugin notes, with no grant. A field whose
 * record does not point at its vault name yet is written to point at it, and the
 * connector is not reopened, because the plugin holds the new value already. It
 * answers the row, and no answer, error or log carries a value.
 *
 * `x-ahpd/connectors/models` takes `{ id }` and answers the models one open
 * provider connector serves, as the model gateway's catalog last read them, with
 * the name a caller sends and whether this reader may call each one. It is
 * served on a host that hands the channel a `models` reader.
 *
 * `connector:list` reads the caller's own connectors, their teams' and the
 * host's; `connector:all` reads every connector. A caller with neither reads
 * no connector, its own included. A connector of an adapter no plugin
 * registers stays on disk and is served as `unavailable`: a disabled plugin
 * keeps its connectors.
 */

import { createHash, randomBytes } from 'node:crypto';

import { INVALID_PARAMS, INTERNAL_ERROR, ownerRefusal, RpcError } from '../rpc.js';
import { sameOwnerOrHost } from './fields.js';
import { fromEnvRef, scopeOf, secretRef, vaultRefusal, type VaultRefusal } from '../access/vault.js';
import {
  CONNECTOR_SECRETS,
  DENIED,
  HELD,
  asOwner,
  forget as forgetSecret,
  forgetAll as forgetRecordSecrets,
  heldAgainst as heldSecrets,
  moveSecrets as moveRecordSecrets,
  onTeam,
  ownerAllows,
  refuseOwner,
  resolved as resolvedRecord,
  secretFields,
  secretNameOf,
  secretRefs,
  writeOnlyHeld,
  type MoveSecretsJournal,
} from '../channels/owners.js';
import { isRecordSlug } from '../resources/records.js';
import { recordsChannel, type RecordsChannel } from '../resources/recordschannel.js';
import { recordViews } from '../plugins/views.js';
import { alertList, dropOpenAlerts, raiseOpenAlerts } from '../plugins/alerts.js';
import { bag, isRecord, reason } from '../utils/values.js';
import { tagsOf, tagsProblem } from '../utils/tags.js';
import type { ActionCall, ActionEffect, CheckResult, Connector, ConnectorModels, ConnectorOwner, ConnectorRef, ConnectorState, DeviceSignIn, DeviceSignInPoll, ProviderConnector, RedirectSignIn, ServedAdapter } from '../types/connectors.js';
import { authorizeUrl, exchangeToken, refreshToken } from './oauth.js';
import type { AlertList } from '../plugins/alerts.js';
import { hostOperationText, withOperations, type OperationChannel } from '../kinds/operations.js';
import type { PluginMethod, ViewHandle } from '../types/plugin.js';
import type { RecordCollection, StoredRecord } from '../types/records.js';
import type { Grant, Principal } from '../types/users.js';
import type { ChannelOperation, Operation } from '../types/kinds.js';
import { membership } from '../usage/scopes.js';
import type { Owner } from '../types/usage.js';
import type { Vault } from '../types/vault.js';
import type { Audit } from '../types/audit.js';
import { actionAuditRecord as auditRecord, TARGET_LENGTH, TARGETS_KEPT } from '../audit/audit.js';

/** The channel's scheme, and the domain its commands are named under. */
const SCHEME = 'x-ahpd-connectors';
const DOMAIN = 'x-ahpd/connectors';
/** The URI a client reads the list at, and the one `x-ahpd/invokeOperation` names. */
const URI = `${SCHEME}://`;
/** The channel `x-ahpd/invokeOperation` names for a connector's operations. */
export const CONNECTORS_OPERATIONS_URI = URI;
const PUT = `${DOMAIN}/put`;
const REMOVE = `${DOMAIN}/remove`;
const CHECK = `${DOMAIN}/check`;
const ENABLE = `${DOMAIN}/enable`;
const DISABLE = `${DOMAIN}/disable`;
const SIGNIN = `${DOMAIN}/signin`;
const SIGNIN_FINISH = `${DOMAIN}/signin-finish`;
const MODELS = `${DOMAIN}/models`;
const NOTE = `${DOMAIN}/note`;
const SECRET = `${DOMAIN}/secret`;

/** The kind every connector operation is named under: `connector/<verb>`. */
const KIND = 'connector';
/** One operation's id, `connector/<verb>`. */
const opId = (verb: string): string => `${KIND}/${verb}`;
const CREATE_OP = opId('create');
const UPDATE_OP = opId('update');
/** `connector/update`, the operation a save of a connector's settings file runs. */
export const CONNECTOR_UPDATE_OPERATION = UPDATE_OP;
const CHECK_OP = opId('check');
const SIGNIN_OP = opId('signin');
const LOGOUT_OP = opId('logout');
const ENABLE_OP = opId('enable');
const DISABLE_OP = opId('disable');
const REMOVE_OP = opId('remove');

/**
 * The fields a connector is made of, as `connector/create` and
 * `connector/update` take them. `config` is the adapter's own form, which the
 * channel checks against that adapter's schema once it knows which one.
 */
const connectorFields = (): Record<string, Record<string, unknown>> => ({
  adapter: { type: 'string', minLength: 1, title: 'Adapter', description: 'The adapter it is made from, such as openrouter.' },
  owner: { type: 'string', minLength: 1, title: 'Owner', description: 'Whose it is: host, team:<team> or user:<id>.' },
  title: { type: 'string', title: 'Title', description: 'What a client shows for it.' },
  tags: { type: 'array', items: { type: 'string' }, title: 'Tags', description: 'Words to find it by.' },
  sessionDefault: { type: 'string', enum: ['on', 'off'], title: 'In a new session', description: 'Whether a new session has it on.' },
  config: { type: 'object', title: 'Config', description: "The adapter's own settings. A secret goes to the vault." },
});

/**
 * The fields `connector/update` takes: every one but the adapter. A connector
 * of another adapter is another connector, so it is removed and made again.
 */
const editFields = (): Record<string, Record<string, unknown>> => {
  const { adapter: _adapter, ...rest } = connectorFields();
  return { ...rest, replace: REPLACE_FIELD };
};

/**
 * `connector/update`'s `replace`: the fields sent are the whole record, so a
 * config field, a title, tags or a session default left out is cleared. Off,
 * an update keeps every value it is not sent. A save of a connector's
 * settings file sends it on.
 */
const REPLACE_FIELD: Record<string, unknown> = {
  type: 'boolean',
  title: 'Replace',
  description: 'The fields sent are the whole record: a config field, title, tags or session default left out is cleared. A required field left out is refused.',
};

/**
 * Every operation a connector offers, with no channel behind it.
 *
 * The channel lists these, and the daemon declares a command for each from
 * this same list, so a shell and a client offer the same verbs. Sign in stays
 * `x-ahpd/connectors/signin`, with the form its adapter fills.
 */
export const connectorOperations = (): Operation[] => [
  {
    id: CREATE_OP,
    kind: KIND,
    label: 'Add',
    description: 'Makes a connector from an adapter, and opens and checks it.',
    input: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 1, title: 'Id', description: 'The id it is named by.' }, ...connectorFields() },
      required: ['id', 'adapter', 'owner'],
    },
    scopes: ['list'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: UPDATE_OP,
    kind: KIND,
    label: 'Edit',
    description: 'Changes the connector. A field that is not sent keeps its value, a secret as well.',
    input: { type: 'object', properties: editFields() },
    scopes: ['connector'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: CHECK_OP,
    kind: KIND,
    label: 'Check',
    description: 'Runs the connector\'s own check again.',
    scopes: ['connector'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: SIGNIN_OP,
    kind: KIND,
    label: 'Sign in',
    description: 'Signs in to the connector\'s account again, and keeps the key the sign-in answers.',
    scopes: ['connector'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: LOGOUT_OP,
    kind: KIND,
    label: 'Sign out',
    description: 'Forgets the key or token the connector signed in with, and keeps the rest of its settings.',
    confirmation: 'Sign this connector out? Its saved key or token is deleted from the vault, and it stops working until it signs in again. Its other settings stay.',
    scopes: ['connector'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: ENABLE_OP,
    kind: KIND,
    label: 'Enable',
    description: 'Turns the connector on and checks it.',
    scopes: ['connector'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: DISABLE_OP,
    kind: KIND,
    label: 'Disable',
    description: 'Turns the connector off. Registers and calls through it stop.',
    scopes: ['connector'],
    grant: 'connector:put',
    status: 'idle',
  },
  {
    id: REMOVE_OP,
    kind: KIND,
    label: 'Remove',
    description: 'Deletes the connector and its saved credentials.',
    confirmation: 'Remove this connector? Its saved credentials are deleted too.',
    scopes: ['connector'],
    grant: 'connector:remove',
    status: 'idle',
  },
];

/** The name the host serves the redirect sign-in's callback under, as a plugin's route is served. */
export const CONNECTORS_CALLBACK_ROUTE = 'connectors';
/** The path of that callback, which a provider's app registers as its redirect URI after the host's origin. */
export const CONNECTORS_CALLBACK_PATH = `/plugins/${CONNECTORS_CALLBACK_ROUTE}/callback`;

/** How long one sign-in waits for the code a person pastes, in milliseconds. */
const SIGNIN_LIMIT_MS = 10 * 60 * 1000;

/** The longest a timer may wait, which a later refresh is woken at and set again. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** How long a refresh that failed waits before the next try. */
const REFRESH_RETRY_MS = 15 * 60 * 1000;

/** A day, the most a refresh runs before its token expires. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a failed refresh waits once its token has expired. */
const EXPIRED_RETRY_MS = 60 * 60 * 1000;

/**
 * When a failed refresh tries again, or nothing once it stops: fifteen
 * minutes on, or halfway to the expiry when that is sooner but at least a
 * minute, then hourly until a day past the expiry.
 */
export const retryAt = (now: number, expires: number): number | undefined => {
  if (now < expires) return now + Math.min(REFRESH_RETRY_MS, Math.max(60 * 1000, (expires - now) / 2));
  const next = now + EXPIRED_RETRY_MS;
  return next <= expires + DAY_MS ? next : undefined;
};

/**
 * When a redirect sign-in's token was issued and when it expires, as ISO times.
 * Kept on the connector's record as `signedIn`, so a restart refreshes on time.
 */
export interface SignedIn {
  at: string;
  expires: string;
}

/** The `signedIn` of a token that lasts `seconds` from now. */
const signedInFor = (seconds: number): SignedIn => {
  const now = Date.now();
  return { at: new Date(now).toISOString(), expires: new Date(now + seconds * 1000).toISOString() };
};

/** A record's `signedIn`, or nothing when it is not one. */
const signedInOf = (value: unknown): SignedIn | undefined => {
  if (!isRecord(value) || typeof value.at !== 'string' || typeof value.expires !== 'string') return undefined;
  if (Number.isNaN(Date.parse(value.at)) || Number.isNaN(Date.parse(value.expires))) return undefined;
  return { at: value.at, expires: value.expires };
};

/**
 * When a token is refreshed: the later of 80% of its lifetime gone and a day
 * before it expires. A token of an hour is refreshed at 48 minutes, and one of
 * sixty days on its fifty-ninth.
 */
export const refreshPoint = (signedIn: SignedIn): number => {
  const at = Date.parse(signedIn.at);
  const expires = Date.parse(signedIn.expires);
  const lifetime = Math.max(0, expires - at);
  return expires - Math.min(lifetime * 0.2, DAY_MS);
};

/** The most started sign-ins one caller may have waiting; the oldest goes first. */
const SIGNIN_KEPT = 10;

/** How long one exchange may take. */
const EXCHANGE_LIMIT_MS = 10_000;

/** How long a check may take before its connector is called `unreachable`. */
const CHECK_LIMIT_MS = 10_000;

/** The most of an error message an alert keeps. */
const ALERT_MESSAGE_LIMIT = 500;

/** The most alerts one connector's row holds, as a plugin's row holds. */
const MAX_ALERTS = 50;

/** The least time between two refreshes that a call outcome sends. */
const NOTE_REFRESH_MS = 1000;

export type { ConnectorState } from '../types/connectors.js';

/**
 * Whether a reader may read a connector of this owner: the connectors
 * channel's rule, and the one a session's list of connectors is read by.
 *
 * `connector:all` reads every connector. `connector:list` reads the ones the
 * caller owns, the ones their teams own and the host's. A reader holding
 * neither reads nothing, its own connector included.
 */
export const readsConnector = (owner: ConnectorOwner | undefined, reader: Principal): boolean => {
  if (reader.can('connector:all' as Grant)) return true;
  if (!reader.can('connector:list' as Grant)) return false;
  if (owner === undefined) return false;
  if (owner === 'host') return true;
  if (owner.startsWith('user:')) return reader.plugin === undefined && reader.id === owner.slice('user:'.length);
  return onTeam(reader, owner.slice('team:'.length));
};

/** The most characters an account label keeps. */
const ACCOUNT_LIMIT = 120;

/** An account label as one line of at most `ACCOUNT_LIMIT` characters, or nothing. */
const accountLine = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const line = value.replace(/\s+/gu, ' ').trim();
  if (line === '') return undefined;
  return line.length > ACCOUNT_LIMIT ? `${line.slice(0, ACCOUNT_LIMIT - 1)}…` : line;
};

/** The one value besides on a record's `sessionDefault` may hold. */
const sessionDefaultOf = (value: unknown): 'off' | undefined => (value === 'off' ? 'off' : undefined);

/** The ref of the alert a record raises while a secret field still holds its value in plain text. */
const PLAIN_SECRET = 'plain-secret';

/** Whether a stored value is a secret held in plain text: a string that is neither empty nor a reference. */
const isPlain = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** The secret fields of a schema whose value a config holds in plain text, with each value. */
const plainSecrets = (schema: Record<string, unknown>, config: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const field of secretFields(schema)) {
    const value = config[field];
    if (isPlain(value)) out[field] = value;
  }
  return out;
};

/**
 * A config with each plain value of a secret field stood in for by `HELD`.
 *
 * A record written before its adapter marked a field `secret`, or one whose
 * move to the vault failed, still holds the value. A read never answers it.
 */
const plainHeld = (schema: Record<string, unknown>, config: Record<string, unknown>): Record<string, unknown> => {
  const plain = Object.keys(plainSecrets(schema, config));
  if (plain.length === 0) return config;
  const out = { ...config };
  for (const field of plain) out[field] = HELD;
  return out;
};

/**
 * A config with every string stood in for by `HELD`, at any depth, references aside.
 *
 * The config of a connector whose adapter no plugin registers: with no schema,
 * no field can be told apart from a secret, so none is answered.
 */
const everyValueHeld = (config: Record<string, unknown>): Record<string, unknown> => {
  const hold = (value: unknown): unknown => {
    if (isPlain(value)) return HELD;
    if (Array.isArray(value)) return value.map(hold);
    if (!isRecord(value) || secretRef(value) !== undefined || fromEnvRef(value) !== undefined) return value;
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, hold(one)]));
  };
  return hold(config) as Record<string, unknown>;
};


/** How a connectors channel reads its store, and who it writes a secret for. */
export interface ConnectorsChannelOptions {
  /** The `connectors` collection: one JSON record for each connector. */
  collection: RecordCollection;
  /**
   * Every user and team on the host, by id: the owners the root connection
   * may name, which `x-ahpd/operationForm` lists on a create or an edit.
   * Absent, as on a host with no users directory, the root connection is
   * offered the host and the owner the record holds.
   */
  people?(): Promise<{ users: string[]; teams: string[] }>;
  /**
   * The person a `user:<id>` owner is, with their grants and teams, so a
   * reference on their connector is asked of them as `ahpd vault` asks it.
   * Absent, or nothing for one the host does not know, the owner is asked as
   * a person with no grant: their own secrets alone.
   */
  principalOf?(owner: `user:${string}`): Promise<Principal | undefined>;
  /**
   * The adapters the plugins registered, read at each call.
   *
   * Read through a function because the adapters are known only after the
   * load, and a channel built before it would hold none.
   */
  adapters(): Record<string, ServedAdapter>;
  /** The vault a secret is written to, and read back from when an adapter opens. */
  vault(): Vault | undefined;
  /**
   * Check one value against an adapter's schema, throwing the first finding.
   *
   * Taken as an option rather than imported: the sdk takes no third-party
   * runtime, and the schema checker the daemon uses belongs to the server.
   */
  check(value: unknown, schema: Record<string, unknown>, label: string): void;
  /**
   * One automation a schema field may name, by id, read at each put.
   *
   * A field marked `x-ahpd-automation: true` names one of these, and a put is
   * refused when it names none or one the connector's owner may not read.
   * Absent on a host with no automations store, which checks no reference.
   */
  automations?(id: string): { owner?: Owner | undefined } | undefined;
  /**
   * The models one open provider connector serves, for one reader.
   *
   * Taken as an option because the catalog the list is kept in, and the routes
   * and policies that say what a reader may call, belong to the server's model
   * proxy. Absent: the host serves no `x-ahpd/connectors/models`.
   */
  models?(connector: ProviderConnector, reader: Principal | undefined): Promise<ConnectorModels>;
  /**
   * The URL the redirect sign-in's callback is reached at, read at each start.
   *
   * The whole URL, ending in `CONNECTORS_CALLBACK_PATH`, which the provider
   * sends the person back to and the provider's app registers. Absent, or
   * answering nothing, a redirect sign-in is refused: the host has no address
   * a browser reaches it by.
   */
  callbackUrl?(): string | undefined;
  /**
   * Whose session with this host the browser that came back to the callback
   * carries, as an owner such as `user:<id>`, or nothing when it carries none.
   *
   * With a session, the callback takes the state only when the session is
   * the starter's own, and ends the sign-in when it is somebody else's. With
   * none, as when a desktop or mobile app opened the system browser, the
   * state alone is the proof, as it was before. Absent, no browser is asked.
   */
  browserSession?(request: Request): Promise<Owner | undefined>;
  /** What the token endpoint is asked with; the global `fetch` when absent. */
  fetch?: typeof fetch;
  /** Where a connector that could not be opened is said. */
  onProblem?(message: string): void;
  /**
   * The store each action call is recorded in, read at each call.
   *
   * A function because a plugin may replace the store after the channel is
   * built. Absent, or answering nothing, no call is recorded.
   */
  audit?(): Audit | undefined;
  /**
   * Called when the id, adapter, owner or title of a stored connector changes.
   *
   * A schema the host sends lists the connectors as a field's choices, so the
   * channels that send one are told to send it again.
   */
  onRefs?(): void;
}

/** One open connector: what `open` was handed, and what stops it. */
interface Opened {
  /** The connector as it was opened, secrets read back from the vault. */
  connector: Connector;
  /** What stops it, or nothing where the adapter answered nothing to stop. */
  stop?: () => void | Promise<void>;
}

/** The outcome a device sign-in settles on once, and a finish waits for. */
type DeviceOutcome =
  | { ok: true; row: Record<string, unknown> }
  | { ok: false; error: RpcError };

/** The device half of a started sign-in: its poll, its outcome and who waits. */
interface StartedDevice {
  /** The adapter's sign-in, as it was declared when the sign-in started. */
  signIn: DeviceSignIn | RedirectSignIn;
  /** The handle `poll` takes, sent to nothing but the adapter. */
  handle: string;
  /** The poll's next run, or the cleanup that forgets a settled sign-in. */
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The finishes waiting for the outcome, told once it settles. */
  waiting: ((outcome: DeviceOutcome) => void)[];
  /** The row or the error, kept until the expiry so a late finish answers it. */
  outcome: DeviceOutcome | undefined;
  /** Whether the values are being written, which an expiry does not cut off. */
  finishing?: boolean;
}

/**
 * One sign-in a caller started, kept in memory until its code arrives.
 *
 * The verifier is the PKCE secret the challenge was made from, and the params
 * are what the start was asked to make, with the sign-in's field left out so
 * only the exchange can fill it. A device sign-in keeps the adapter's handle
 * and its poll instead of a verifier: the host asks the adapter, not a person.
 */
interface StartedSignIn {
  /** Which sign-in this is: the pasted code, the device flow or the redirect. */
  flow: 'code' | 'device' | 'redirect';
  /** The PKCE verifier, sent to nothing but the adapter's exchange. */
  verifier: string;
  /** What the put is made with once the code is exchanged. */
  params: Record<string, unknown>;
  /** Who started it: the owner their connection works as, or nothing on a host with no users. */
  caller: Owner | undefined;
  /** Who started it, as a reader the owner's rule is asked of again when it writes. */
  reader: Principal | undefined;
  /** When it stops being finishable, in epoch milliseconds. */
  expires: number;
  /**
   * The device half, on a device sign-in. A redirect sign-in keeps its outcome
   * and its waiters here too, and never polls.
   */
  device?: StartedDevice;
  /** The redirect half: the redirect URI the URL named, and the config the exchange reads, each secret read back. */
  redirect?: { uri: string; config: Record<string, unknown> };
}

/** What a put and a sign-in both check before anything is written. */
interface Prepared {
  /** The connector's id, already a slug. */
  id: string;
  /** The adapter the connector names, as this host serves it. */
  adapter: ServedAdapter;
  /** Who the connector belongs to. */
  owner: ConnectorOwner;
  /** What the client calls it, when it said. */
  title: string | undefined;
  /** Its tags, each once, when the client sent some. */
  tags: string[] | undefined;
  /** `off` where a session starts with it switched off; absent, on. */
  sessionDefault: 'off' | undefined;
  /** The config as the client sent it. */
  config: Record<string, unknown>;
  /** The record the id held, when it held one. */
  before: StoredRecord | undefined;
  /** The owner the record held, when it named one. */
  was: ConnectorOwner | undefined;
  /** The secrets a record of this owner keeps, read for the fields sent empty. */
  kept: Record<string, unknown>;
}

/** A connectors channel, the commands beside it, and the connectors it has open. */
export interface ConnectorsChannel {
  /** What `servedRecords` takes. */
  channel: RecordsChannel;
  /** `x-ahpd/connectors/put`, `remove`, `check`, `note`, `signin`, `signin-finish` and `models`, by name. */
  methods: Record<string, PluginMethod>;
  /**
   * The operations `x-ahpd/invokeOperation` reads: Enable, Disable and Remove.
   *
   * Each row's `operations` names the ones it offers now, and `run` carries
   * each through the same code as its fixed command.
   */
  operations: OperationChannel;
  /**
   * Run one action on one open connector for one reader.
   *
   * The connector has to be open, its adapter has to declare an `action` of
   * that name and have a `run`, and the reader has to pass `mayRead` - the
   * same answer a listing gives, asked again at each call so a remove or a
   * lost grant takes hold at once. A reader of nothing is the daemon itself,
   * as it is for a read. `call` is what the calling session hands the
   * adapter's `run` beside the input: its attachments folder, and where the
   * call's partial content is said. The answer is the adapter's own, passed
   * on unchanged.
   *
   * Every call, a refused one included, is kept as one record in the
   * `audit` store: who made it from `call.caller`, the connector, the action,
   * the ids the adapter named through `call.target`, the outcome and how long
   * it took. No input is kept.
   */
  run(id: string, reader: Principal | undefined, action: string, input: Record<string, unknown>, call?: ActionCall): Promise<unknown>;
  /**
   * Whether one connector runs one action, by its adapter's `actions`.
   *
   * True for a connector that is not open, whose adapter has no `actions`, or
   * whose `actions` answers nothing or throws: those are offered as before,
   * and `run` gives the reason a call cannot run.
   */
  supports(id: string, action: string): boolean;
  /**
   * Record the outcome of one call for one connector, as `run` and a host part
   * do.
   *
   * With `ok: false` it raises the connector's `call` alert, and with `ok: true`
   * it clears it. An error is cut to 500 characters. A note with no `ok` records no call. The
   * rows that carry it go out at most once a second.
   */
  note(id: string, outcome: { ok?: boolean; status?: number; error?: string }): void;
  /**
   * Every open connector whose adapter serves models, and how to call it.
   *
   * The answer is what the model gateway routes over: each open connector of an
   * adapter with a `provider`, with its id, adapter, owner and the
   * `ModelProvider` the adapter answers from the resolved config. A provider
   * that throws leaves its connector out, and the problem is said once.
   * An adapter with a `models` adds a `models()` bound to that open connector,
   * so its list is read from the resolved config and the key stays here.
   * Nothing sends this answer: it is for the host, and a key can be in it.
   */
  providers(): ProviderConnector[];
  /** Send every reader what the connectors are now. */
  refresh(): Promise<void>;
  /**
   * Every stored connector as a save that may name one reads it, as of the
   * last read of the collection.
   *
   * Id, adapter and owner, synchronously - what an automation's save is checked
   * against, which cannot wait for a collection that answers later. Filled by
   * every listing and by this channel's own puts and removes.
   */
  refs(): readonly ConnectorRef[];
  /**
   * One stored connector's settings, as `connector/create` and `--from-file`
   * take them: its id, adapter, owner, title, tags, session default and
   * config. A secret is said as the record holds it: a vault reference or an
   * environment reference as written, and a plain value or a `writeOnly` one
   * as `<set>`, as a row says it. Nothing for an id the store does not hold.
   */
  settings(id: string): Promise<Record<string, unknown> | undefined>;
  /** Open every stored connector of a registered adapter, as a start does. */
  openAll(): Promise<void>;
  /**
   * The redirect sign-in's callback, served at `CONNECTORS_CALLBACK_PATH`.
   *
   * It takes `state` and `code`, or `state` and `error`, as the provider sends
   * the person back. A state this host did not issue, one already used, and one
   * past its ten minutes are refused with a page and nothing else. The exchange
   * and the put run as the person who started the sign-in, and the page says
   * whether the connector was made. No page carries the code or a token.
   */
  callback(request: Request): Promise<Response>;
}

export function connectorsChannel(options: ConnectorsChannelOptions): ConnectorsChannel {
  /** The owner of each stored connector, as the last read of the collection found it. */
  const owners = new Map<string, ConnectorOwner | undefined>();
  /** The same connectors as a reference is checked against: id, adapter, owner and title. */
  const known = new Map<string, ConnectorRef>();
  /** One record as a reference reads it. */
  const refOf = (record: StoredRecord): ConnectorRef => ({
    id: record.id,
    adapter: String(record.adapter),
    owner: asOwner(record.owner),
    ...(typeof record.title === 'string' ? { title: record.title } : {}),
    ...(tagsOf(record.tags).length === 0 ? {} : { tags: tagsOf(record.tags) }),
    ...(sessionDefaultOf(record.sessionDefault) === undefined ? {} : { sessionDefault: 'off' as const }),
  });
  /**
   * The stored records as the last read or write left them, by id.
   *
   * What a reference's state is read from when it is asked for: the state
   * moves as a connector opens, fails or is checked, and none of that writes
   * the record.
   */
  const lastRecords = new Map<string, StoredRecord>();
  /** Keep a record's last known form, and its reference. */
  const learn = (record: StoredRecord): void => {
    lastRecords.set(record.id, record);
    known.set(record.id, refOf(record));
  };
  /** Every reference, with the state each connector is in now. */
  const refsNow = (): ConnectorRef[] => [...known.values()].map((ref) => {
    const record = lastRecords.get(ref.id);
    const account = accounts.get(ref.id);
    return record === undefined ? ref : { ...ref, state: stateOf(record), ...(account === undefined ? {} : { account }) };
  });
  /**
   * The actions one open connector runs, as its adapter's `actions` answers
   * for its config, or nothing where it runs every one. `say` says an answer
   * that could not be read, once for each time it is asked by a call.
   */
  const offeredBy = (id: string, say = false): readonly string[] | undefined => {
    const entry = open.get(id);
    if (entry === undefined) return undefined;
    const adapter = options.adapters()[entry.connector.adapter];
    if (typeof adapter?.actions !== 'function') return undefined;
    try {
      const names = adapter.actions(entry.connector);
      return Array.isArray(names) ? names : undefined;
    }
    catch (error) {
      if (say) options.onProblem?.(`${adapter.name}'s actions for ${id} could not be read, so every action is offered: ${reason(error)}`);
      return undefined;
    }
  };
  /**
   * The references as one string, so a change is said only when there is one,
   * with the actions each connector runs, which its config can move.
   */
  const refsKey = (): string => JSON.stringify(refsNow()
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((ref) => ({ ...ref, offers: offeredBy(ref.id) ?? null })));
  /** The references as last said, so `onRefs` is called once for each change. */
  let saidRefs = '[]';
  /**
   * Call `onRefs` where the references moved since they were last said: an id,
   * an adapter, an owner, a title, a default or a state.
   */
  const refsMoved = (): void => {
    const now = refsKey();
    if (now === saidRefs) return;
    saidRefs = now;
    options.onRefs?.();
  };
  /** What stops each open connector, by id; an id in the map was opened. */
  const open = new Map<string, Opened>();
  /** What the host knows of each connector's alerts, by id, in memory only. */
  const alerts = new Map<string, AlertList>();
  /** The last check result of each connector, by id, which `unauthorized` reads. */
  const checks = new Map<string, CheckResult>();
  /**
   * Which account each open connector is, as its last check said, by id.
   *
   * A check that worked and named none clears it; a check that failed keeps
   * the last one, because the connector is still that account. Closing the
   * connector drops it, since an edit may name another account.
   */
  const accounts = new Map<string, string>();
  /** The ids whose open failed, which a record reads `failed` for. */
  const openFailures = new Set<string>();
  /** The provider problems already said, so a route on every call says each one once. */
  const providerProblems = new Set<string>();
  /** The sign-ins this host has started, by state, in memory only: a restart loses them. */
  const started = new Map<string, StartedSignIn>();

  const problem = (message: string): void => { options.onProblem?.(`${SCHEME}: ${message}`); };

  /** The alert list of one record, made on the first alert it raises. */
  const alertsOf = (id: string): AlertList => {
    let list = alerts.get(id);
    if (list === undefined) {
      list = alertList(MAX_ALERTS);
      alerts.set(id, list);
    }
    return list;
  };

  /** Drop a record's list once it holds nothing. */
  const settle = (id: string): void => {
    if (alerts.get(id)?.list().length === 0) alerts.delete(id);
  };

  /** Raise a record's open alerts in place of the last open's: one per gap it is missing, or one `open`. */
  const raiseOpen = (id: string, error: unknown): void => {
    raiseOpenAlerts(alertsOf(id), error, 'the connector could not be opened', ALERT_MESSAGE_LIMIT);
  };

  /** Clear what an open that worked leaves: the `open` alert and every gap alert. */
  const clearOpen = (id: string): void => {
    openFailures.delete(id);
    const list = alerts.get(id);
    if (list === undefined) return;
    dropOpenAlerts(list);
    settle(id);
  };

  /** Raise or clear the `check` alert of one connector. */
  const noteCheck = (id: string, result: CheckResult): void => {
    const list = alerts.get(id);
    if (result.result === 'ok') {
      list?.drop('check');
      settle(id);
      return;
    }
    const fallback = result.result === 'denied'
      ? 'the check was denied'
      : result.result === 'unreachable' ? 'the check did not answer in time' : 'the check failed';
    alertsOf(id).add({
      level: result.result === 'denied' ? 'error' : 'warning',
      text: result.message === undefined ? fallback : result.message.slice(0, ALERT_MESSAGE_LIMIT),
      ref: 'check',
    });
  };

  /** Raise or clear the `call` alert of one connector. */
  const raiseCall = (id: string, outcome: { ok?: boolean; status?: number; error?: string }): void => {
    if (outcome.ok === undefined) return;
    const list = alerts.get(id);
    if (outcome.ok) {
      list?.drop('call');
      settle(id);
      return;
    }
    const text = outcome.error !== undefined
      ? outcome.error.slice(0, ALERT_MESSAGE_LIMIT)
      : outcome.status === undefined ? 'the call failed' : `the call answered ${outcome.status}`;
    alertsOf(id).add({ level: 'warning', text, ref: 'call' });
  };

  /**
   * What each open connector shows, by id and surface.
   *
   * A whole view sends the row again; one value of its data goes to the
   * connector's readers alone, and the last row sent takes the same change.
   */
  const views = recordViews({
    problem,
    changed: () => { void channel.refresh().catch(() => {}); },
    data: (id, surface, path, value) => {
      void channel.notify(id, { type: `${SCHEME}/viewData`, surface, path, value }, (record) => ({ ...record, views: views.of(id) ?? {} }));
    },
  });

  /** The config a stored record holds, as an object. */
  const configOf = (record: StoredRecord): Record<string, unknown> => bag(record.config);

  /**
   * A config with each moved secret stood in for by what a client is shown.
   *
   * A schema says a secret field is a string, and the record holds a reference
   * object instead. The reference is checked as `HELD`, so the rules a person
   * filled the value in under are asked of the record and a value nobody may
   * read is never read to ask them.
   */
  const heldAgainst = (config: Record<string, unknown>): Record<string, unknown> => heldSecrets(config, CONNECTOR_SECRETS);

  /** Whether a stored config is still one the adapter's schema describes. */
  const fits = (config: Record<string, unknown>, schema: Record<string, unknown>): boolean => {
    try {
      options.check(heldAgainst(config), schema, 'config');
      return true;
    } catch {
      return false;
    }
  };

  /** The state a stored connector is in now. */
  const stateOf = (record: StoredRecord): ConnectorState => {
    // A record that is off is not opened or checked: that it is off is the one
    // thing its row says, whatever its adapter or its config would say.
    if (record.enabled === false) return 'disabled';
    const adapter = options.adapters()[String(record.adapter)];
    if (adapter === undefined) return 'unavailable';
    if (!fits(configOf(record), adapter.schema)) return 'invalid';
    if (openFailures.has(record.id)) return 'failed';
    if (!open.has(record.id)) return 'invalid';
    // An open connector whose provider refused its credential is not one that answers.
    return checks.get(record.id)?.result === 'denied' ? 'unauthorized' : 'ready';
  };

  /**
   * Whether the reader is the plugin that registered the record's adapter.
   *
   * That plugin holds the connector's credential from the open, so it notes its
   * calls, asks for its check and writes its refreshed secrets with no grant
   * and whoever owns it.
   */
  const ownPlugin = (record: StoredRecord, reader: Principal | undefined): boolean =>
    reader?.plugin !== undefined && options.adapters()[String(record.adapter)]?.by === reader.plugin;

  /** The adapter a record is made from, when this host serves it. */
  const adapterOf = (record: StoredRecord): ServedAdapter | undefined => options.adapters()[String(record.adapter)];

  /**
   * The fields of a record that hold what its adapter's sign-in gave, and
   * that the record holds a value for now. A sign-in fills its key and the
   * token it refreshes by, and nothing else: the account it names is who the
   * connector is for, not a credential. An adapter with no sign-in has none,
   * so a key a person only types is never signed out.
   */
  const credentialsHeld = (record: StoredRecord): string[] => {
    const signIn = adapterOf(record)?.signIn;
    if (signIn === undefined) return [];
    const config = configOf(record);
    const refresh = signIn.flow === 'redirect' ? signIn.refreshField : undefined;
    return [signIn.field, ...(refresh === undefined ? [] : [refresh])]
      .filter((field) => secretRef(config[field]) !== undefined || (typeof config[field] === 'string' && config[field] !== ''));
  };

  /**
   * The ids one record offers now: Edit, Check while it is open, Sign in where
   * its adapter signs in, Sign out while it holds what the sign-in gave, the
   * toggle its state calls for, and Remove.
   *
   * Sign in is for an adapter with a sign-in of its own, a code, a device code
   * or a redirect. A key a person types is not a sign-in: Edit takes it.
   */
  const offersOn = (record: StoredRecord, state: ConnectorState): string[] => [
    UPDATE_OP,
    ...(open.has(record.id) ? [CHECK_OP] : []),
    ...(adapterOf(record)?.signIn === undefined ? [] : [SIGNIN_OP]),
    ...(credentialsHeld(record).length === 0 ? [] : [LOGOUT_OP]),
    state === 'disabled' ? ENABLE_OP : DISABLE_OP,
    REMOVE_OP,
  ];

  /**
   * The operations whose form or words are one record's own: Edit, with its
   * adapter's fields under `config`, and Sign in, named as its adapter names it.
   *
   * The list's Edit cannot know the fields, because each adapter has its own.
   * None is required here, because a field an edit does not send keeps its
   * value. A record whose adapter this host does not serve has none.
   */
  const ownOperations = (record: StoredRecord): Operation[] => {
    const adapter = adapterOf(record);
    if (adapter === undefined) return [];
    const listed = connectorOperations();
    const edit = listed.find((one) => one.id === UPDATE_OP)!;
    const { required: _required, ...form } = adapter.schema;
    const config = { ...form, title: 'Config', description: `${adapter.title}'s own settings. A secret goes to the vault, and one left empty keeps what it holds.` };
    const out: Operation[] = [{ ...edit, input: { type: 'object', properties: { ...editFields(), config } } }];
    const signIn = adapter.signIn;
    if (signIn !== undefined) {
      const start = listed.find((one) => one.id === SIGNIN_OP)!;
      out.push({ ...start, label: signIn.title });
    }
    return out;
  };

  /**
   * One stored connector as a client is shown it: its record, its state, and
   * its alerts where it has some.
   */
  /**
   * A record's config as a client is shown it. A value its adapter marks
   * `writeOnly` is never answered, a vault field's reference aside, and
   * neither is a plain value a secret field still holds. With no adapter to
   * say which fields are secret, no value is answered.
   */
  const shownConfig = (record: StoredRecord): Record<string, unknown> => {
    const adapter = options.adapters()[String(record.adapter)];
    return adapter === undefined
      ? everyValueHeld(configOf(record))
      : plainHeld(adapter.schema, writeOnlyHeld(adapter.schema, configOf(record)));
  };

  const connectorRow = (record: StoredRecord): Record<string, unknown> => {
    const held = alerts.get(record.id)?.list() ?? [];
    const shows = views.of(record.id);
    const shown = record.config === undefined ? record : { ...record, config: shownConfig(record) };
    const state = stateOf(record);
    const account = accounts.get(record.id);
    return {
      ...shown,
      state,
      ...(account === undefined ? {} : { account }),
      operations: offersOn(record, state),
      rowOperations: ownOperations(record).map(({ status: _status, ...one }) => one),
      ...(shows === undefined ? {} : { views: shows }),
      ...(held.length === 0 ? {} : { alerts: held }),
    };
  };

  /** The connector records the store holds, and the owner each names. */
  const stored = async (): Promise<StoredRecord[]> => {
    const records = await options.collection.list();
    owners.clear();
    known.clear();
    lastRecords.clear();
    for (const one of records) {
      owners.set(one.id, asOwner(one.owner));
      learn(one);
    }
    refsMoved();
    return records;
  };

  /** The fields an adapter's schema marks `x-ahpd-automation`: the ones that name an automation. */
  const automationFields = (schema: Record<string, unknown>): string[] =>
    Object.entries(bag(schema['properties']))
      .filter(([, one]) => isRecord(one) && one['x-ahpd-automation'] === true)
      .map(([field]) => field);

  /**
   * Refuse a config naming an automation this connector's owner may not read.
   *
   * Read off the adapter's schema rather than the config, so a field the
   * adapter marks and the client left out is no reference at all - the schema's
   * own rules say whether it was required.
   */
  const checkAutomationLinks = (adapter: ServedAdapter, config: Record<string, unknown>, owner: ConnectorOwner): void => {
    const lookup = options.automations;
    if (lookup === undefined) return;
    for (const field of automationFields(adapter.schema)) {
      const named = config[field];
      if (named === undefined || named === '') continue;
      if (typeof named !== 'string') {
        throw new RpcError(INVALID_PARAMS, `A connector's ${field} names an automation, so it is sent as its id`);
      }
      const found = lookup(named);
      if (found === undefined) {
        throw new RpcError(INVALID_PARAMS, `${field} names ${named}, and this host holds no such automation`);
      }
      if (!sameOwnerOrHost(owner, found.owner)) {
        throw ownerRefusal(`${field} names ${named}, which belongs to ${found.owner ?? 'the host'}, so ${owner} may not start it`, named);
      }
    }
  };

  const source = {
    ids: async (): Promise<string[]> => (await stored()).map((one) => one.id).sort(),
    find: async (id: string): Promise<Record<string, unknown> | undefined> => {
      const record = await options.collection.get(id);
      owners.set(id, record === undefined ? undefined : asOwner(record.owner));
      return record === undefined ? undefined : connectorRow(record);
    },
  };

  /**
   * Whether this reader sees this row, asked of every reader.
   *
   * `connector:all` reads every connector. `connector:list` reads the ones the
   * caller owns, the ones their teams own and the host's. A reader holding
   * neither sees nothing, its own connector included.
   */
  const mayRead = (id: string, reader: Principal): boolean => readsConnector(owners.get(id), reader);

  const channel = recordsChannel(SCHEME, source, {
    /*
     * `connector:list` is the channel's own gate, because a person who may
     * make their own connector holds it. Every reader's rows go through
     * `mayRead`, the gate holder included, so `connector:list` reads its own,
     * its teams' and the host's and no one else's. `connector:all` reads every
     * row and is let in by `authorize` without `connector:list`.
     */
    grant: 'connector:list' as Grant,
    mayRead,
    mayReadEveryReader: true,
    alsoGrant: 'connector:all' as Grant,
    /*
     * A host connector belongs to everyone and to nobody, so the filter leaves
     * it out and `?owner=me` is the caller's own connectors.
     */
    ownerOf: (id, record) => {
      const owner = asOwner(record.owner);
      return owner === undefined || owner === 'host' ? undefined : owner;
    },
    describe: () => ({
      title: 'Connectors',
      description: 'The connectors made from the adapters this host serves.',
    }),
    onProblem: problem,
  });
  /*
   * Every refresh is where a state moved - an open, a check, a switch - so the
   * references are compared after each one, whether or not a client holds the
   * list.
   */
  channel.listing.onRefresh(refsMoved);

  /** One check, or `unreachable` when it takes more than the limit to answer. */
  const within = async (check: Promise<CheckResult>): Promise<CheckResult> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<CheckResult>((done) => {
      timer = setTimeout(() => { done({ result: 'unreachable' }); }, CHECK_LIMIT_MS);
      timer.unref?.();
    });
    try {
      return await Promise.race([check, late]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  /**
   * Ask one open connector's adapter whether it works, and keep the answer.
   *
   * A connector that is not open, or whose adapter has no check, is asked
   * nothing and answers `undefined`. A check that throws is `failed` with its
   * message, and one that has not answered in ten seconds is `unreachable`.
   */
  const checkOne = async (id: string): Promise<CheckResult | undefined> => {
    const entry = open.get(id);
    if (entry === undefined) return undefined;
    const adapter = options.adapters()[entry.connector.adapter];
    if (adapter === undefined || typeof adapter.check !== 'function') return undefined;
    const check = adapter.check.bind(adapter);
    const result = await within(check(entry.connector)).catch((error: unknown): CheckResult => {
      const message = reason(error);
      return { result: 'failed', ...(message === '' ? {} : { message }) };
    });
    checks.set(id, result);
    const account = accountLine(result.account);
    if (account !== undefined) accounts.set(id, account);
    else if (result.result === 'ok') accounts.delete(id);
    openFailures.delete(id);
    noteCheck(id, result);
    return result;
  };

  /** A refresh queued from `note`, and when the last one went out. */
  let notedAt = 0;
  let noting: ReturnType<typeof setTimeout> | undefined;

  /** Send the rows `note` changed, at most once a second. */
  const scheduleNoteRefresh = (): void => {
    if (noting !== undefined) return;
    const wait = Math.max(0, notedAt + NOTE_REFRESH_MS - Date.now());
    noting = setTimeout(() => {
      noting = undefined;
      notedAt = Date.now();
      void channel.refresh().catch(() => {});
    }, wait);
    noting.unref?.();
  };

  /**
   * Keep one call's outcome as the connector's `call` alert.
   *
   * `run` records each action with it, and a host part records each call it
   * makes for a connector. A failed call raises a `warning` alert, and a call
   * that worked clears it. An error is cut to 500 characters so a row stays small.
   */
  const note = (id: string, outcome: { ok?: boolean; status?: number; error?: string }): void => {
    raiseCall(id, outcome);
    scheduleNoteRefresh();
  };

  /** Stop one open connector, if it is open. A close that fails is said and not thrown. */
  const close = async (id: string): Promise<void> => {
    const entry = open.get(id);
    unscheduleRefresh(id);
    open.delete(id);
    alerts.delete(id);
    checks.delete(id);
    accounts.delete(id);
    openFailures.delete(id);
    views.drop(id);
    const stop = entry?.stop;
    if (stop === undefined) return;
    try {
      await stop();
    } catch (error) {
      problem(`${id} could not be closed: ${reason(error)}`);
    }
  };

  /** Open one stored connector through its adapter, and keep what stops it. */
  const openOne = async (adapter: ServedAdapter, stored: StoredRecord, owner: ConnectorOwner): Promise<void> => {
    const { record, plain } = await movePlain(adapter, stored, owner);
    try {
      await openRecord(adapter, record, owner);
    } catch (error) {
      // The row lists why, as a failed check does, so a client shows it.
      raiseOpen(record.id, error);
      openFailures.add(record.id);
      raisePlain(record.id, plain);
      throw error;
    }
    clearOpen(record.id);
    raisePlain(record.id, plain);
    scheduleRefresh(adapter, record);
  };

  /**
   * Move each plain value of a secret field into the vault, once, and answer
   * the record that points at it.
   *
   * A record written before its adapter marked a field `secret` holds the
   * value itself. The value goes through `keepSecrets`, under the name and in
   * the scope a put uses, and the record is written with the reference. The
   * log names the connector and the fields, never a value. When the vault is
   * missing or refuses, the record keeps the value, so the connector still
   * works, and `plain` names the fields for the alert that asks for a save.
   */
  const movePlain = async (
    adapter: ServedAdapter,
    record: StoredRecord,
    owner: ConnectorOwner,
  ): Promise<{ record: StoredRecord; plain: string[] }> => {
    const values = plainSecrets(adapter.schema, configOf(record));
    const fields = Object.keys(values);
    if (fields.length === 0) return { record, plain: [] };
    try {
      const { after, changed } = await keepSecrets(record, owner, values);
      if (changed) await options.collection.put(after);
      problem(`${record.id}'s ${fields.join(', ')} moved from the record to the vault`);
      return { record: after, plain: [] };
    } catch (error) {
      // Only the host's own refusals are quoted: a store's error might carry the value it was handed.
      const why = error instanceof RpcError ? `: ${error.message}` : '';
      problem(`${record.id}'s ${fields.join(', ')} could not be moved to the vault, so the record still holds ${fields.length === 1 ? 'it' : 'them'}${why}`);
      return { record, plain: fields };
    }
  };

  /** Raise the alert of a record whose secret fields still hold their values, or clear it. */
  const raisePlain = (id: string, plain: readonly string[]): void => {
    if (plain.length === 0) {
      alerts.get(id)?.drop(PLAIN_SECRET);
      settle(id);
      return;
    }
    alertsOf(id).add({
      level: 'warning',
      text: `${plain.join(', ')} ${plain.length === 1 ? 'is' : 'are'} kept in plain text, because the vault could not take ${plain.length === 1 ? 'it' : 'them'}. Save the connector again to move ${plain.length === 1 ? 'it' : 'them'} to the vault.`,
      ref: PLAIN_SECRET,
    });
  };

  /** Open one stored record with its adapter, in place of whatever was open under its id. */
  const openRecord = async (adapter: ServedAdapter, record: StoredRecord, owner: ConnectorOwner): Promise<void> => {
    const config = configOf(record);
    options.check(heldAgainst(config), adapter.schema, `connector ${record.id}`);
    const connector: Connector = {
      id: record.id,
      adapter: adapter.name,
      owner,
      ...(typeof record.title === 'string' ? { title: record.title } : {}),
      ...(tagsOf(record.tags).length === 0 ? {} : { tags: tagsOf(record.tags) }),
      config: await resolvedRecord(config, owner, options.vault(), CONNECTOR_SECRETS),
    };
    await close(record.id);
    const view: ViewHandle = views.open({
      id: record.id,
      from: adapter.name,
      by: adapter.by,
      surfaces: adapter.capabilities.filter((one) => one.type === 'view').map((one) => one.name),
      methods: adapter.methods ?? {},
    });
    let stop: void | (() => void | Promise<void>);
    try {
      stop = adapter.open(connector, view);
    } catch (error) {
      // An adapter that did not open shows nothing: the handle it was handed goes.
      views.drop(record.id);
      throw error;
    }
    open.set(record.id, { connector, ...(stop === undefined ? {} : { stop }) });
  };

  /**
   * Run one action on one open connector, after the live checks.
   *
   * The order is the one a revoke or a remove changes: the connector has to be
   * open, the adapter has to declare the action and be able to run it, and the
   * reader has to pass `mayRead`. A message names the reason and never a
   * secret, because the adapter's answer and its config are the only things
   * that hold one. `note` keeps the outcome of each call, and a call that
   * throws is kept and thrown on.
   */
  const run = async (
    id: string,
    reader: Principal | undefined,
    action: string,
    input: Record<string, unknown>,
    call?: ActionCall,
  ): Promise<unknown> => {
    const started = Date.now();
    const targets: string[] = [];
    const adapterName = open.get(id)?.connector.adapter ?? '';
    // What the action does, once its capability is found.
    let effect: ActionEffect | undefined;
    const keep = (ok: boolean, error?: unknown): void => {
      const audit = options.audit?.();
      if (audit === undefined) return;
      void audit.append(auditRecord({
        id, action, ok, ms: Date.now() - started, targets, adapter: adapterName, reader,
        ...(effect === undefined ? {} : { effect }),
        ...(call?.caller === undefined ? {} : { caller: call.caller }),
        ...(error === undefined ? {} : { error: reason(error) }),
      })).catch((failed: unknown) => { options.onProblem?.(`Could not keep the audit record of ${id}'s ${action}: ${reason(failed)}`); });
    };
    try {
      const entry = open.get(id);
      if (entry === undefined) throw new Error(`${id} is not an open connector`);
      const adapter = options.adapters()[entry.connector.adapter];
      if (adapter === undefined) throw new Error(`${entry.connector.adapter} is not an adapter this host serves`);
      if (typeof adapter.run !== 'function') throw new Error(`${adapter.name} runs no action`);
      const capability = adapter.capabilities.find((one) => one.type === 'action' && one.name === action);
      if (capability === undefined) throw new Error(`${adapter.name} has no action named ${action}`);
      effect = capability.effect;
      if (reader !== undefined && !mayRead(id, reader)) {
        throw new Error(`${id} is not ${reader.id}'s to use`);
      }
      if (!supports(id, action)) throw new Error(`${id} does not offer ${action}`);
      // The adapter is handed the caller and a place to name the ids it
      // touched, which only the record reads.
      const handed: ActionCall = {
        ...call,
        target: (...ids: string[]) => {
          for (const one of ids) {
            if (typeof one === 'string' && one !== '' && targets.length < TARGETS_KEPT) targets.push(one.slice(0, TARGET_LENGTH));
          }
        },
      };
      try {
        const answer = await adapter.run(entry.connector, action, input, handed);
        note(id, { ok: true });
        keep(true);
        return answer;
      } catch (error) {
        note(id, { ok: false, error: reason(error) });
        throw error;
      }
    } catch (error) {
      keep(false, error);
      throw error;
    }
  };

  /** Whether one connector runs one action, read from its adapter's `actions`. */
  const supports = (id: string, action: string): boolean => {
    const names = offeredBy(id, true);
    return names === undefined || names.includes(action);
  };

  /** A string param that names one connector, or a refusal saying what the command needs. */
  const idParam = (command: string, params: Record<string, unknown>): string => {
    const id = params.id;
    if (typeof id !== 'string' || !isRecordSlug(id)) {
      throw new RpcError(INVALID_PARAMS, `${command} needs id, the connector's id, a slug such as ci-deploys`);
    }
    return id;
  };

  /** One value of 32 random bytes, as base64url: a PKCE verifier and a state. */
  const random = (): string => randomBytes(32).toString('base64url');

  /** The S256 challenge of one verifier. */
  const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');

  /**
   * The status an exchange refused with, when its message is that alone.
   *
   * An adapter's error may carry anything, so only a message that is exactly
   * `HTTP <status>` is shown to the caller. The vendor's body, the code and the
   * verifier never reach a refusal.
   */
  const statusOf = (error: unknown): string | undefined => {
    const message = reason(error).trim();
    return /^HTTP \d{3}$/u.test(message) ? message : undefined;
  };

  /**
   * Run one exchange, answering its key, and refuse when it takes too long.
   *
   * The adapter's own call may have no time limit of its own, so this is the
   * ten seconds a person waits. The marker resolves rather than rejects, so a
   * call that answers first leaves no unhandled rejection behind.
   */
  const LATE = Symbol('the exchange did not answer');
  const exchangeWithin = async <T>(work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<typeof LATE>((done) => {
      timer = setTimeout(() => { done(LATE); }, EXCHANGE_LIMIT_MS);
      timer.unref?.();
    });
    try {
      const answer = await Promise.race([work, late]);
      if (answer === LATE) throw new Error('the exchange did not answer');
      return answer;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  /**
   * The owner checks a put, a sign-in start and a sign-in finish all ask.
   *
   * An id that is taken is its owner's: a put that names another owner takes it
   * from them, which is a remove for the owner it leaves. A record naming no
   * scope was written by hand, and takes `connector:remove`, as its remove does.
   */
  const ownerChecks = async (
    id: string,
    owner: ConnectorOwner,
    reader: Principal | undefined,
  ): Promise<{ before: StoredRecord | undefined; was: ConnectorOwner | undefined }> => {
    refuseOwner('connector', 'make', owner, reader, 'put');
    const before = await options.collection.get(id);
    const was = before === undefined ? undefined : asOwner(before.owner);
    const moving = before !== undefined && was !== owner;
    if (moving && was !== undefined) refuseOwner('connector', 'take', was, reader, 'remove');
    if (moving && was === undefined && reader !== undefined && !reader.can('connector:remove' as Grant)) {
      throw new RpcError(DENIED, `${id} is not ${reader.id}'s to take`);
    }
    return { before, was };
  };

  /**
   * Everything a put checks before the record is written.
   *
   * `filled` names the fields a sign-in is about to fill. The rules are asked
   * of what a person filled in, and those fields are held as `HELD`, because
   * the exchange or the device flow answers them and never the client.
   */
  const prepare = async (
    params: Record<string, unknown>,
    reader: Principal | undefined,
    asked: { command: string; filled?: string | readonly string[] },
  ): Promise<Prepared> => {
    const id = idParam(asked.command, params);
    // An edit is not a toggle: the record keeps the `enabled` it has, and a
    // client turns it off or on through the commands that say so.
    if (params.enabled !== undefined) {
      throw new RpcError(INVALID_PARAMS, `${asked.command} does not take enabled; use ${ENABLE} or ${DISABLE}`);
    }
    const adapterName = params.adapter;
    if (typeof adapterName !== 'string' || adapterName === '') {
      throw new RpcError(INVALID_PARAMS, `${asked.command} needs adapter, the name of an adapter`);
    }
    const adapter = options.adapters()[adapterName];
    if (adapter === undefined) {
      throw new RpcError(INVALID_PARAMS, `${adapterName} is not an adapter this host serves`);
    }
    const owner = asOwner(params.owner);
    if (owner === undefined) {
      throw new RpcError(INVALID_PARAMS, `${asked.command} needs owner, one of host, team:<team> or user:<id>`);
    }
    const sent = params.config ?? {};
    if (!isRecord(sent)) {
      throw new RpcError(INVALID_PARAMS, "A connector's config is a JSON object, and that is not one");
    }
    const title = params.title;
    if (title !== undefined && typeof title !== 'string') {
      throw new RpcError(INVALID_PARAMS, `${asked.command} takes title as a string`);
    }
    const refused = params.tags === undefined ? undefined : tagsProblem(params.tags);
    if (refused !== undefined) throw new RpcError(INVALID_PARAMS, `${asked.command} takes ${refused}`);
    const tags = params.tags === undefined ? undefined : tagsOf(params.tags);
    if (params.sessionDefault !== undefined && params.sessionDefault !== 'on' && params.sessionDefault !== 'off') {
      throw new RpcError(INVALID_PARAMS, `${asked.command} takes sessionDefault as on or off`);
    }
    const sessionDefault = sessionDefaultOf(params.sessionDefault);
    const { before, was } = await ownerChecks(id, owner, reader);
    // Nothing of an old owner's is kept, so nothing of it is read either.
    const kept = before !== undefined && was === owner ? configOf(before) : {};
    /*
     * A secret field the record still holds in plain text was shown as `HELD`.
     * Sent back empty or as `HELD`, it keeps that value, which the put then
     * moves to the vault as one a person typed.
     */
    const config: Record<string, unknown> = { ...sent };
    for (const [field, value] of Object.entries(plainSecrets(adapter.schema, kept))) {
      if (config[field] === '' || config[field] === HELD) config[field] = value;
    }
    /*
     * What the client sent, with a secret it kept stood in for by `HELD`: the
     * rules are asked of what a person filled in, and an empty field that
     * keeps a secret is not refused for being empty.
     */
    const filled = asked.filled === undefined
      ? []
      : typeof asked.filled === 'string' ? [asked.filled] : [...asked.filled];
    const checked: Record<string, unknown> = { ...config };
    for (const field of secretFields(adapter.schema)) {
      if (filled.includes(field)) {
        checked[field] = HELD;
        continue;
      }
      if (checked[field] === '' && secretRef(kept[field]) !== undefined) checked[field] = HELD;
      if (fromEnvRef(checked[field]) !== undefined) checked[field] = HELD;
      // A reference is a name, which the move asks about, not the text the schema reads.
      if (secretRef(checked[field]) !== undefined) checked[field] = HELD;
    }
    // A device flow fills a plain field too, such as the account, which a
    // client leaves out for the same reason.
    for (const field of filled) {
      if (checked[field] === undefined) checked[field] = HELD;
    }
    try {
      options.check(checked, adapter.schema, `connector ${id}`);
    } catch (error) {
      throw new RpcError(INVALID_PARAMS, reason(error));
    }
    checkAutomationLinks(adapter, config, owner);
    return { id, adapter, owner, title, tags, sessionDefault, config, before, was, kept };
  };

  /**
   * Whether an update may put a reference to this vault name in a secret
   * field. Both the person who sends it and the connector's owner, the new
   * one where the update moves it, may read the name in the vault, as
   * `ahpd vault` asks it. The root connection and a host with no users are
   * not asked as a person. A host connector takes a `host:` secret alone, and
   * a team's connector that team's alone. A refusal says who may not read it.
   */
  const mayName = async (reader: Principal | undefined, owner: ConnectorOwner, field: string, name: string): Promise<true | string> => {
    const refused = (who: string, why: string): string =>
      `config.${field} names ${name}, a secret ${who} may not read in the vault: ${why}`;
    const said = (refusal: VaultRefusal): string => ('grant' in refusal ? `it takes ${refusal.grant}` : refusal.reason);
    if (reader !== undefined) {
      const refusal = vaultRefusal(reader, name, 'read');
      if (refusal !== undefined) return refused(reader.id, said(refusal));
    }
    const scope = scopeOf(name);
    if (owner === 'host') {
      return scope.scope === 'host' ? true : refused('the host, which owns this connector,', 'a host connector takes a host: secret alone');
    }
    if (owner.startsWith('team:')) {
      const team = owner.slice('team:'.length);
      return scope.scope === 'team' && scope.team === team ? true : refused(`${owner}, which owns this connector,`, `a team's connector takes a team:${team}/ secret alone`);
    }
    const id = owner.slice('user:'.length);
    const person = await options.principalOf?.(owner as `user:${string}`)
      ?? { id, roles: [], can: () => false };
    const refusal = vaultRefusal(person, name, 'read');
    return refusal === undefined ? true : refused(`${owner}, who owns this connector,`, said(refusal));
  };

  /**
   * Write one connector, open it and wait for its check: what a put does.
   *
   * A sign-in finishes through here too, with the key its exchange answered in
   * the field the adapter named, so a connector a person signed in to is
   * checked and opened exactly as one a person typed.
   */
  const putOne = async (
    params: Record<string, unknown>,
    reader: Principal | undefined,
    signedIn?: SignedIn,
    references = false,
  ): Promise<Record<string, unknown>> => {
    const ready = await prepare(params, reader, { command: PUT });
    const { id, adapter, owner, title, tags, sessionDefault, config, before, was, kept } = ready;
    const moving = before !== undefined && was !== owner;
    /*
     * The secrets this put leaves behind are written down, not deleted: they
     * leave the vault once the record is stored and its connector opened, so
     * a put that fails loses nothing.
     */
    const journal: MoveSecretsJournal = { written: new Map(), toDelete: [] };
    const moved = await moveRecordSecrets({
      rules: CONNECTOR_SECRETS,
      fields: secretFields(adapter.schema),
      config,
      held: kept,
      owner,
      id,
      vault: options.vault(),
      problem,
      journal,
      /*
       * A reference the record holds stays where the owner does. Another is
       * an update's to name, asked of the person and the owner; any other
       * put refuses it.
       */
      allowReference: async (field: string, name: string) => {
        if (!moving && secretRef(kept[field]) === name) return true;
        return references ? await mayName(reader, owner, field, name) : false;
      },
    });
    const record: StoredRecord = {
      id,
      adapter: adapter.name,
      owner,
      ...(title === undefined ? {} : { title }),
      ...(tags === undefined || tags.length === 0 ? {} : { tags }),
      // Only off is written: a record that says nothing is on in a session.
      ...(sessionDefault === undefined ? {} : { sessionDefault }),
      config: moved,
      // An edit keeps the switch where it was, as an agent's put does.
      ...(before?.enabled === undefined ? {} : { enabled: before.enabled }),
      // When a redirect sign-in's token expires, which the host refreshes it by.
      ...(signedIn === undefined ? {} : { signedIn }),
    };
    await close(id);
    await options.collection.put(record);
    owners.set(id, owner);
    learn(record);
    // Said once the put has opened and checked it, at the refresh each way out
    // ends with: a connector being opened again is not one that stopped.
    /*
     * What leaves the vault once the put has stored and opened: the own
     * secrets the move set aside, and those kept under the owner it left. A
     * name the stored record still references never leaves, nor one this put
     * wrote.
     */
    const forgetLeft = async (): Promise<void> => {
      const leaving = [...journal.toDelete];
      if (moving && was !== undefined && before !== undefined) {
        for (const { path, name } of secretRefs(configOf(before), CONNECTOR_SECRETS.nested)) {
          if (name === secretNameOf(CONNECTOR_SECRETS.subject, was, id, path)) leaving.push(name);
        }
      }
      const still = new Set(secretRefs(configOf(record), CONNECTOR_SECRETS.nested).map((one) => one.name));
      const gone = new Set<string>();
      for (const name of leaving) {
        if (still.has(name) || journal.written.has(name) || gone.has(name)) continue;
        gone.add(name);
        await forgetSecret(options.vault(), name, id, problem);
      }
    };
    // A record that is off is not opened or checked: it stays stored for the
    // switch, and nothing of it reaches its adapter.
    if (record.enabled === false) {
      await forgetLeft();
      await channel.refresh();
      return connectorRow(record);
    }
    try {
      await openOne(adapter, record, owner);
      // A put is where a person learns the key is wrong, so it waits for the check.
      await checkOne(id);
    } catch (error) {
      await channel.refresh();
      throw new RpcError(INTERNAL_ERROR, `${id} is stored, but ${adapter.name} could not open it: ${reason(error)}`);
    }
    await forgetLeft();
    await channel.refresh();
    return connectorRow(record);
  };

  const put: PluginMethod = {
    grant: 'connector:put' as Grant,
    describe: () => ({ title: 'Make a connector', description: 'Makes or changes one connector, and opens it.' }),
    authorize: async (params, reader) => ownerAllows('connector', asOwner(params.owner), reader, 'put'),
    handle: async (params, reader) => putOne(params, reader),
  };

  /** A positive number of seconds an adapter answered, or nothing when it is not one. */
  const secondsOf = (value: unknown): number | undefined =>
    (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

  /** The refusal a sign-in answers with: the vendor's status alone, or its title. */
  const refusalOf = (signIn: { title: string }, error: unknown): RpcError => {
    const status = statusOf(error);
    return new RpcError(INTERNAL_ERROR, status === undefined
      ? `${signIn.title} did not finish the sign-in`
      : `${signIn.title} answered ${status}`);
  };

  /** Tell the finishes waiting on one device sign-in its outcome, once. */
  const settleDevice = (device: StartedDevice, outcome: DeviceOutcome): void => {
    if (device.outcome !== undefined) return;
    device.outcome = outcome;
    for (const done of device.waiting.splice(0)) done(outcome);
  };

  /** The outcome a sign-in answers once its code has expired. */
  const expiredOutcome = (): DeviceOutcome => ({
    ok: false,
    error: new RpcError(INVALID_PARAMS, 'This sign-in has expired; start it again'),
  });

  /** Stop one started sign-in's poll and forget it, telling a finish that waits. */
  const dropStarted = (state: string, outcome?: DeviceOutcome): void => {
    const entry = started.get(state);
    if (entry === undefined) return;
    // The values arrived and are being written: the put's own result settles
    // this entry, so an expiry or a full table does not answer in its place.
    if (entry.device?.finishing === true) return;
    started.delete(state);
    const device = entry.device;
    if (device === undefined) return;
    if (device.timer !== undefined) {
      clearTimeout(device.timer);
      device.timer = undefined;
    }
    settleDevice(device, outcome ?? {
      ok: false,
      error: new RpcError(INVALID_PARAMS, 'This host has no such sign-in, or it has already finished'),
    });
  };

  /**
   * Settle one device sign-in on its one outcome.
   *
   * The poll stops, and the row or the error is kept until the expiry, so a
   * finish that comes after the poll still answers it. At the expiry the entry
   * is forgotten, after every waiter has been told.
   */
  const endDevice = (state: string, entry: StartedSignIn, outcome: DeviceOutcome): void => {
    const device = entry.device;
    if (device === undefined || device.outcome !== undefined) return;
    if (device.timer !== undefined) {
      clearTimeout(device.timer);
      device.timer = undefined;
    }
    settleDevice(device, outcome);
    const left = entry.expires - Date.now();
    if (left <= 0) {
      started.delete(state);
      return;
    }
    device.timer = setTimeout(() => { started.delete(state); }, left);
    device.timer.unref?.();
  };

  /** Schedule one poll, no later than the code's expiry. */
  const scheduleDevice = (state: string, entry: StartedSignIn, waitMs: number): void => {
    const device = entry.device;
    if (device === undefined || device.outcome !== undefined) return;
    if (device.timer !== undefined) clearTimeout(device.timer);
    const left = Math.max(0, entry.expires - Date.now());
    device.timer = setTimeout(() => { void pollDevice(state, entry); }, Math.min(waitMs, left));
    device.timer.unref?.();
  };

  /** Run the put with the values a device sign-in answered, and settle on it. */
  const finishDevice = async (state: string, entry: StartedSignIn, values: Record<string, string>, signedIn?: SignedIn): Promise<void> => {
    const device = entry.device;
    if (device === undefined || device.outcome !== undefined) return;
    const signIn = device.signIn;
    // An expiry may not answer in the put's place while it is writing.
    device.finishing = true;
    try {
      const id = String(entry.params['id']);
      const owner = asOwner(entry.params['owner']);
      if (owner === undefined) throw new RpcError(INVALID_PARAMS, `${SIGNIN_FINISH} holds a sign-in with no owner`);
      // The grant and the owner are asked again, as the pasted-code finish asks
      // them, and with the reader that started the sign-in: the poll runs with
      // no caller of its own.
      const { before, was } = await ownerChecks(id, owner, entry.reader);
      if (signIn.account !== undefined) {
        const now = values[signIn.account];
        const then = before !== undefined && was === owner ? bag(configOf(before))[signIn.account] : undefined;
        if (typeof now === 'string' && typeof then === 'string' && now !== then && signIn.switchAccount !== true) {
          throw new RpcError(INVALID_PARAMS, `signed in as ${now}, this connector is ${then}`);
        }
      }
      const config = { ...bag(entry.params['config']), ...bag(values) };
      const row = await putOne({ ...entry.params, config }, entry.reader, signedIn);
      endDevice(state, entry, { ok: true, row });
    } catch (error) {
      endDevice(state, entry, {
        ok: false,
        error: error instanceof RpcError ? error : new RpcError(INTERNAL_ERROR, reason(error)),
      });
    }
  };

  /** Ask one device sign-in's adapter once, and schedule the next ask. */
  const pollDevice = async (state: string, entry: StartedSignIn): Promise<void> => {
    const device = entry.device;
    if (device === undefined || device.outcome !== undefined) return;
    device.timer = undefined;
    if (Date.now() >= entry.expires) {
      dropStarted(state, expiredOutcome());
      return;
    }
    let answer: DeviceSignInPoll;
    try {
      answer = await (device.signIn as DeviceSignIn).poll(device.handle);
    } catch (error) {
      endDevice(state, entry, { ok: false, error: refusalOf(device.signIn, error) });
      return;
    }
    // The entry may have been dropped or settled while the adapter was answering.
    if (started.get(state) !== entry || device.outcome !== undefined) return;
    if ('values' in answer) {
      await finishDevice(state, entry, bag(answer.values) as Record<string, string>);
      return;
    }
    const wait = secondsOf(answer.wait);
    if (wait === undefined) {
      endDevice(state, entry, {
        ok: false,
        error: new RpcError(INTERNAL_ERROR, `${device.signIn.title} answered no wait`),
      });
      return;
    }
    scheduleDevice(state, entry, wait * 1000);
  };

  /**
   * Wait for one device sign-in's outcome, which the poll settles.
   *
   * The wait never outlives the code: its own timer answers the expiry, so a
   * vendor's poll that never returns still leaves the caller an answer.
   */
  const waitForDevice = async (state: string, entry: StartedSignIn): Promise<DeviceOutcome> => {
    const device = entry.device;
    if (device === undefined) {
      return { ok: false, error: new RpcError(INVALID_PARAMS, 'This host has no such sign-in, or it has already finished') };
    }
    if (device.outcome !== undefined) return device.outcome;
    const left = Math.max(0, entry.expires - Date.now());
    return await new Promise<DeviceOutcome>((done) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (outcome: DeviceOutcome): void => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        done(outcome);
      };
      device.waiting.push(settle);
      timer = setTimeout(() => {
        timer = undefined;
        // While the values are being written, that put answers this wait.
        if (device.finishing !== true) dropStarted(state, expiredOutcome());
      }, left);
      timer.unref?.();
    });
  };

  /**
   * Drop the expired sign-ins, and the oldest of one caller's when they hold
   * ten, before another one takes its place.
   */
  const makeRoom = (caller: Owner | undefined): number => {
    const now = Date.now();
    for (const [key, one] of started) if (one.expires <= now) dropStarted(key);
    let mine = 0;
    for (const one of started.values()) if (one.caller === caller) mine += 1;
    if (mine >= SIGNIN_KEPT) {
      // A map keeps insertion order, so the oldest of this caller's goes.
      for (const [key, one] of started) {
        if (one.caller !== caller) continue;
        dropStarted(key);
        break;
      }
    }
    return now;
  };

  /** Start one device-code sign-in, and answer what a client shows. */
  const startDevice = async (
    adapterName: string,
    adapter: ServedAdapter,
    signIn: DeviceSignIn,
    params: Record<string, unknown>,
    reader: Principal | undefined,
    caller: Owner | undefined,
  ): Promise<Record<string, unknown>> => {
    // A plugin's adapter is checked when it registers, and a host adapter is
    // not: a field the schema does not keep would leave the key in the record.
    const secrets = secretFields(adapter.schema);
    if (!secrets.includes(signIn.field)) {
      throw new RpcError(INVALID_PARAMS, `${adapterName} signs in to a field its schema does not keep`);
    }
    // The device flow fills every secret, and the account field besides, so
    // none of them is a client's to send.
    const filled = signIn.account === undefined ? secrets : [...secrets, signIn.account];
    const ready = await prepare(params, reader, { command: SIGNIN, filled });
    let first;
    try {
      first = await signIn.start();
    } catch (error) {
      throw refusalOf(signIn, error);
    }
    const expires = secondsOf(first.expires);
    const interval = secondsOf(first.interval);
    if (typeof first.code !== 'string' || first.code === '' || typeof first.url !== 'string' || first.url === '') {
      throw new RpcError(INTERNAL_ERROR, `${signIn.title} answered no code`);
    }
    if (typeof first.handle !== 'string' || first.handle === '') {
      throw new RpcError(INTERNAL_ERROR, `${signIn.title} answered no handle`);
    }
    if (expires === undefined) throw new RpcError(INTERNAL_ERROR, `${signIn.title} answered no expiry`);
    if (interval === undefined) throw new RpcError(INTERNAL_ERROR, `${signIn.title} answered no interval`);
    const now = makeRoom(caller);
    const state = random();
    const config = { ...ready.config };
    // Only the device flow may fill these, so nothing a client sent is kept.
    for (const field of filled) delete config[field];
    const entry: StartedSignIn = {
      flow: 'device',
      verifier: '',
      params: {
        id: ready.id,
        adapter: adapterName,
        owner: ready.owner,
        ...(ready.title === undefined ? {} : { title: ready.title }),
        ...(ready.tags === undefined ? {} : { tags: ready.tags }),
        config,
      },
      caller,
      reader,
      expires: now + expires * 1000,
      device: {
        signIn,
        handle: first.handle,
        timer: undefined,
        waiting: [],
        outcome: undefined,
      },
    };
    started.set(state, entry);
    scheduleDevice(state, entry, interval * 1000);
    return { state, code: first.code, url: first.url, expires };
  };

  /**
   * The config a redirect sign-in's URL and exchange read: what the person
   * filled, a secret they left empty read back from the record they edit, and
   * each secret read back from the vault. Kept in memory with the state alone.
   */
  const exchangeConfig = async (ready: Prepared, secrets: readonly string[]): Promise<Record<string, unknown>> => {
    const merged: Record<string, unknown> = { ...ready.config };
    for (const field of secrets) {
      if ((merged[field] === undefined || merged[field] === '') && ready.kept[field] !== undefined) merged[field] = ready.kept[field];
    }
    return await resolvedRecord(merged, ready.owner, options.vault(), CONNECTOR_SECRETS);
  };

  /** Start one redirect sign-in, and answer the URL a person opens. */
  const startRedirect = async (
    adapterName: string,
    adapter: ServedAdapter,
    signIn: RedirectSignIn,
    params: Record<string, unknown>,
    reader: Principal | undefined,
    caller: Owner | undefined,
  ): Promise<Record<string, unknown>> => {
    const secrets = secretFields(adapter.schema);
    if (!secrets.includes(signIn.field) || (signIn.refreshField !== undefined && !secrets.includes(signIn.refreshField))) {
      throw new RpcError(INVALID_PARAMS, `${adapterName} signs in to a field its schema does not keep`);
    }
    const uri = options.callbackUrl?.();
    if (uri === undefined || uri === '') {
      throw new RpcError(INVALID_PARAMS, 'This host has no address a browser comes back to, so it cannot run a redirect sign-in');
    }
    // The sign-in fills these, so none of them is a client's to send.
    const filled = [signIn.field, ...(signIn.refreshField === undefined ? [] : [signIn.refreshField]), ...(signIn.account === undefined ? [] : [signIn.account])];
    const ready = await prepare(params, reader, { command: SIGNIN, filled });
    const config = await exchangeConfig(ready, secrets);
    const now = makeRoom(caller);
    const state = random();
    const verifier = signIn.pkce === false ? '' : random();
    let url: string;
    try {
      url = authorizeUrl(signIn, {
        state,
        ...(verifier === '' ? {} : { challenge: challengeOf(verifier) }),
        redirectUri: uri,
        config,
      });
    } catch (error) {
      throw new RpcError(INTERNAL_ERROR, `${signIn.title} could not make its sign-in URL: ${reason(error)}`);
    }
    const kept = { ...ready.config };
    for (const field of filled) delete kept[field];
    started.set(state, {
      flow: 'redirect',
      verifier,
      params: {
        id: ready.id,
        adapter: adapterName,
        owner: ready.owner,
        ...(ready.title === undefined ? {} : { title: ready.title }),
        ...(ready.tags === undefined ? {} : { tags: ready.tags }),
        config: kept,
      },
      caller,
      reader,
      expires: now + SIGNIN_LIMIT_MS,
      device: { signIn, handle: '', timer: undefined, waiting: [], outcome: undefined },
      redirect: { uri, config },
    });
    return { url, state, expires: SIGNIN_LIMIT_MS / 1000 };
  };

  /** A page the callback answers a browser with, its words escaped. */
  const page = (status: number, title: string, text: string): Response => {
    const escape = (one: string): string => one.replace(/[&<>"']/gu, (char) => `&#${String(char.charCodeAt(0))};`);
    const body = `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title></head><body><h1>${escape(title)}</h1><p>${escape(text)}</p></body></html>`;
    return new Response(body, {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        // The URL holds the code until the page is closed.
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'",
      },
    });
  };

  /*
   * The callback takes a state this host issued for a redirect sign-in, once,
   * within its ten minutes. Nothing else of the request is trusted: the code
   * is exchanged with the verifier and the redirect URI the start kept, and the
   * put runs as the reader who started the sign-in, whose grant and owner rule
   * are asked again. A state it does not hold is told nothing about the
   * sign-ins it does hold.
   *
   * When the browser carries a session with this host, it has to be the
   * starter's: a state that arrives in another person's browser was carried
   * there, so the sign-in ends unexchanged. A browser with no session is
   * proved by the state alone.
   */
  const callback = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== CONNECTORS_CALLBACK_PATH) return page(404, 'Not found', 'This host serves no page here.');
    const state = url.searchParams.get('state') ?? '';
    const entry = state === '' ? undefined : started.get(state);
    const device = entry?.device;
    if (entry === undefined || entry.flow !== 'redirect' || device === undefined || entry.redirect === undefined) {
      return page(400, 'Sign-in not found', 'This host has no such sign-in, or it has already finished. Start it again.');
    }
    // Used once: a second arrival of the same state is refused.
    if (device.finishing === true || device.outcome !== undefined) {
      return page(400, 'Sign-in already used', 'This sign-in has already come back. Start it again.');
    }
    if (entry.expires <= Date.now()) {
      dropStarted(state, expiredOutcome());
      return page(400, 'Sign-in expired', 'This sign-in has expired. Start it again.');
    }
    const signIn = device.signIn as RedirectSignIn;
    // Held while the provider answers, so a second arrival is refused and an
    // expiry does not answer in the exchange's place.
    device.finishing = true;
    const refuse = (error: RpcError): Response => {
      device.finishing = false;
      endDevice(state, entry, { ok: false, error });
      return page(400, 'Sign-in not finished', error.message);
    };
    let session: Owner | undefined;
    try {
      session = await options.browserSession?.(request);
    } catch (error) {
      // Closed rather than open: the state stays, so the browser may come back.
      problem(`the browser's session at the callback could not be read: ${reason(error)}`);
      device.finishing = false;
      return page(500, 'Sign-in not finished', 'This host could not read who this browser is signed in as. Try again.');
    }
    if (session !== undefined && session !== entry.caller) {
      device.finishing = false;
      endDevice(state, entry, { ok: false, error: new RpcError(DENIED, 'This sign-in came back to a browser signed in to this host as somebody else') });
      return page(403, 'Sign-in refused', 'This browser is signed in to this host as somebody other than the person who started this sign-in. Start it again from your own session.');
    }
    const code = url.searchParams.get('code') ?? '';
    // The provider's own error text is not shown: it came in the URL, from anybody.
    if (url.searchParams.get('error') !== null || code === '') return refuse(new RpcError(INTERNAL_ERROR, `${signIn.title} did not finish the sign-in`));
    let values: Record<string, string>;
    let lasts: number | undefined;
    try {
      ({ values, expiresIn: lasts } = await exchangeWithin(exchangeToken(signIn, {
        code,
        ...(entry.verifier === '' ? {} : { verifier: entry.verifier }),
        redirectUri: entry.redirect.uri,
        config: entry.redirect.config,
      }, options.fetch ?? fetch)));
    } catch (error) {
      return refuse(refusalOf(signIn, error));
    }
    if (!isRecord(values) || typeof values[signIn.field] !== 'string' || values[signIn.field] === '') {
      return refuse(new RpcError(INTERNAL_ERROR, `${signIn.title} answered no key`));
    }
    // Only the fields the sign-in fills are taken from the exchange.
    const fills = [signIn.field, signIn.refreshField, signIn.account].filter((one): one is string => one !== undefined);
    const taken = Object.fromEntries(Object.entries(values).filter(([field, value]) => fills.includes(field) && typeof value === 'string' && value !== ''));
    device.finishing = false;
    await finishDevice(state, entry, taken, lasts === undefined ? undefined : signedInFor(lasts));
    const outcome = device.outcome as DeviceOutcome | undefined;
    if (outcome?.ok === true) return page(200, 'Signed in', `${signIn.title} is connected. You can close this window.`);
    return page(400, 'Sign-in not finished', outcome?.error.message ?? `${signIn.title} did not finish the sign-in`);
  };

  /*
   * A sign-in start is a put that names an adapter with a `signIn`, and it
   * checks everything a put checks except the fields the sign-in fills. What it
   * keeps is the id, the owner and the config: the grant and the owner are
   * asked again when the code comes back, because the sign-in lasts long
   * enough for both to change.
   *
   * A device sign-in starts the vendor's flow and polls it here, so it needs no
   * code from the caller and no caller to stay connected.
   */
  const signin: PluginMethod = {
    grant: 'connector:put' as Grant,
    describe: () => ({ title: 'Start a sign-in', description: 'Starts a sign-in for an adapter, and answers the URL a person opens.' }),
    authorize: async (params, reader) => ownerAllows('connector', asOwner(params.owner), reader, 'put'),
    handle: async (params, reader, _client, caller) => {
      const adapterName = params.adapter;
      if (typeof adapterName !== 'string' || adapterName === '') {
        throw new RpcError(INVALID_PARAMS, `${SIGNIN} needs adapter, the name of an adapter`);
      }
      const adapter = options.adapters()[adapterName];
      if (adapter === undefined) {
        throw new RpcError(INVALID_PARAMS, `${adapterName} is not an adapter this host serves`);
      }
      const signIn = adapter.signIn;
      if (signIn === undefined) {
        throw new RpcError(INVALID_PARAMS, `${adapterName} has no sign-in`);
      }
      if (signIn.flow === 'device') {
        return await startDevice(adapterName, adapter, signIn, params, reader, caller);
      }
      if (signIn.flow === 'redirect') {
        return await startRedirect(adapterName, adapter, signIn, params, reader, caller);
      }
      // A plugin's adapter is checked when it registers, and a host adapter is
      // not: a field the schema does not keep would leave the key in the record.
      if (!secretFields(adapter.schema).includes(signIn.field)) {
        throw new RpcError(INVALID_PARAMS, `${adapterName} signs in to a field its schema does not keep`);
      }
      const ready = await prepare(params, reader, { command: SIGNIN, filled: signIn.field });
      // An expired state is gone before a new one takes its place, so the map
      // holds no more than the sign-ins somebody may still finish.
      const now = makeRoom(caller);
      const verifier = random();
      const state = random();
      const url = signIn.url(challengeOf(verifier), state);
      const config = { ...ready.config };
      // Only the exchange may fill the field, so nothing a client sent is kept.
      delete config[signIn.field];
      started.set(state, {
        flow: 'code',
        verifier,
        params: {
          id: ready.id,
          adapter: adapterName,
          owner: ready.owner,
          ...(ready.title === undefined ? {} : { title: ready.title }),
          ...(ready.tags === undefined ? {} : { tags: ready.tags }),
          config,
        },
        caller,
        reader,
        expires: now + SIGNIN_LIMIT_MS,
      });
      return { url, state };
    },
  };

  /*
   * The finish takes the state and, for the pasted code, the code. The state is
   * used once, and only by the caller who started it; the put's owner checks
   * are asked again before the exchange, because a grant may be gone by now.
   *
   * A device sign-in's finish takes the state alone: the host has been polling
   * since the start, so there is no code to exchange, and the call waits for
   * the approval, a refusal or the expiry. A later finish answers the same
   * settled outcome, until the code expires.
   */
  const signinFinish: PluginMethod = {
    grant: 'connector:put' as Grant,
    describe: () => ({ title: 'Finish a sign-in', description: 'Exchanges the pasted code for the key, and makes the connector.' }),
    handle: async (params, reader, _client, caller) => {
      const state = params.state;
      if (typeof state !== 'string' || state === '') {
        throw new RpcError(INVALID_PARAMS, `${SIGNIN_FINISH} needs state, the value the start answered`);
      }
      const entry = started.get(state);
      if (entry === undefined) {
        throw new RpcError(INVALID_PARAMS, 'This host has no such sign-in, or it has already finished');
      }
      // An entry whose values are being written settles on that put instead.
      if (entry.expires <= Date.now() && entry.device?.finishing !== true) {
        dropStarted(state);
        throw new RpcError(INVALID_PARAMS, 'This sign-in has expired; start it again');
      }
      /*
       * A state is its starter's. A caller it is not gets nothing, and the
       * state stays: a stranger may not burn a sign-in somebody else started.
       */
      if (entry.caller !== caller) {
        throw new RpcError(DENIED, 'This sign-in is not yours to finish');
      }
      if (entry.flow === 'device' || entry.flow === 'redirect') {
        // The device flow takes no code, and a client that sends one is told so.
        // A redirect's code comes to the callback, never through a client.
        if (typeof params.code === 'string' && params.code !== '') {
          throw new RpcError(INVALID_PARAMS, `${SIGNIN_FINISH} takes state alone for a ${entry.flow} sign-in`);
        }
        const outcome = await waitForDevice(state, entry);
        if (!outcome.ok) throw outcome.error;
        return outcome.row;
      }
      const code = params.code;
      if (typeof code !== 'string' || code === '') {
        throw new RpcError(INVALID_PARAMS, `${SIGNIN_FINISH} needs code, the code the provider showed`);
      }
      // From here the state is used once, even when the exchange refuses.
      dropStarted(state);
      const adapterName = String(entry.params['adapter']);
      const adapter = options.adapters()[adapterName];
      const signIn = adapter?.signIn;
      if (signIn === undefined || (signIn.flow !== undefined && signIn.flow !== 'code')) {
        throw new RpcError(INVALID_PARAMS, `${adapterName} has no sign-in`);
      }
      const id = String(entry.params['id']);
      const owner = asOwner(entry.params['owner']);
      if (owner === undefined) {
        throw new RpcError(INVALID_PARAMS, `${SIGNIN_FINISH} holds a sign-in with no owner`);
      }
      await ownerChecks(id, owner, reader);
      let key: string;
      try {
        key = await exchangeWithin(signIn.exchange(code, entry.verifier));
      } catch (error) {
        const status = statusOf(error);
        throw new RpcError(INTERNAL_ERROR, status === undefined
          ? `${signIn.title} did not finish the sign-in`
          : `${signIn.title} answered ${status}`);
      }
      if (typeof key !== 'string' || key === '') {
        throw new RpcError(INTERNAL_ERROR, `${signIn.title} answered no key`);
      }
      const config = { ...bag(entry.params['config']), [signIn.field]: key };
      return await putOne({ ...entry.params, config }, reader);
    },
  };

  /**
   * Sign one connector out: forget the key and the refresh token its sign-in
   * gave, from the record and from the vault, and keep every other setting.
   *
   * It asks what Edit asks, the grant and the owner's rule. The connector is
   * opened again without the key, so its row says why it stopped.
   */
  const logoutOne = async (params: Record<string, unknown>, reader: Principal | undefined): Promise<unknown> => {
    const id = idParam(LOGOUT_OP, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const owner = asOwner(before.owner);
    if (owner === undefined) throw new RpcError(INVALID_PARAMS, `${id} names no owner, so it is not signed out`);
    await ownerChecks(id, owner, reader);
    const adapter = adapterOf(before);
    if (adapter === undefined || adapter.signIn === undefined) throw new RpcError(INVALID_PARAMS, `${id} has no sign-in to sign out of`);
    const fields = credentialsHeld(before);
    if (fields.length === 0) throw new RpcError(INVALID_PARAMS, `${id} is not signed in`);
    const config = { ...configOf(before) };
    const names: string[] = [];
    for (const field of fields) {
      const name = secretRef(config[field]);
      if (name !== undefined) names.push(name);
      delete config[field];
    }
    const { signedIn: _gone, ...rest } = before;
    const next: StoredRecord = { ...rest, config };
    await close(id);
    await options.collection.put(next);
    learn(next);
    for (const name of names) await forgetSecret(options.vault(), name, id, problem);
    if (next.enabled !== false) {
      try {
        await openOne(adapter, next, owner);
        await checkOne(id);
      } catch (error) {
        // A connector with no key may refuse to open; the row says so.
        problem(`${id} was signed out and could not be opened again: ${reason(error)}`);
      }
    }
    await channel.refresh();
    return connectorRow(next);
  };

  /** Close one connector, forget its secrets and take its record out. */
  const removeOne = async (params: Record<string, unknown>, reader: Principal | undefined): Promise<unknown> => {
    const id = idParam(REMOVE, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const owner = asOwner(before.owner);
    /*
     * A record naming no scope is one written by hand, and only a caller the
     * gate let through with `connector:remove` reaches it; a record that
     * names one is the owner's, and the gate's grant does not widen that.
     */
    if (owner !== undefined) refuseOwner('connector', 'remove', owner, reader, 'remove');
    await close(id);
    await forgetRecordSecrets(configOf(before), owner, id, CONNECTOR_SECRETS, options.vault(), problem);
    await options.collection.remove(id);
    owners.delete(id);
    known.delete(id);
    lastRecords.delete(id);
    refsMoved();
    await channel.refresh();
    return {};
  };

  const remove: PluginMethod = {
    grant: 'connector:remove' as Grant,
    describe: () => ({ title: 'Remove a connector', description: 'Closes one connector and takes it out.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && ownerAllows('connector', asOwner(before.owner), reader, 'remove');
    },
    handle: (params, reader) => removeOne(params, reader),
  };

  /** Run one open connector's check again, as its owner or its adapter's plugin, and answer the row. */
  const checkRow = async (id: string, reader: Principal | undefined): Promise<Record<string, unknown>> => {
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const owner = asOwner(before.owner);
    if (owner !== undefined && !ownPlugin(before, reader)) refuseOwner('connector', 'check', owner, reader, 'put');
    const entry = open.get(id);
    if (entry === undefined) throw new RpcError(INVALID_PARAMS, `${id} is not an open connector`);
    const adapter = options.adapters()[entry.connector.adapter];
    if (adapter === undefined || typeof adapter.check !== 'function') {
      throw new RpcError(INVALID_PARAMS, `${entry.connector.adapter} has no check`);
    }
    await checkOne(id);
    await channel.refresh();
    return connectorRow(before);
  };

  /*
   * The check command takes what a put takes: who may change a connector may
   * test it. The owner's rule is asked here, as a put asks it, because a grant
   * that reads the channel says nothing about another person's connector. The
   * plugin of the connector's adapter asks with no grant, as `ownPlugin` says.
   */
  const check: PluginMethod = {
    grant: 'connector:put' as Grant,
    describe: () => ({ title: 'Check a connector', description: 'Runs one open connector\'s own check, and answers the row.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && (ownPlugin(before, reader) || ownerAllows('connector', asOwner(before.owner), reader, 'put'));
    },
    handle: async (params, reader) => checkRow(idParam(CHECK, params), reader),
  };

  /*
   * The note command keeps one call's outcome, as `note` keeps a host part's.
   *
   * Only the plugin whose adapter the connector is notes: it is the one that
   * makes the connector's calls outside `run`, as the model gateway makes a
   * provider's. A reader of nothing is the daemon itself. That plugin needs no
   * grant, as for a check and a secret.
   */
  const noteCall: PluginMethod = {
    grant: 'connector:put' as Grant,
    describe: () => ({ title: 'Note a call', description: 'Keeps one call\'s outcome as an open connector\'s call alert, for the plugin whose adapter it is.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && (ownPlugin(before, reader) || ownerAllows('connector', asOwner(before.owner), reader, 'put'));
    },
    handle: async (params, reader) => {
      const id = idParam(NOTE, params);
      const { ok, status, error } = params;
      if (ok === undefined) {
        throw new RpcError(INVALID_PARAMS, `${NOTE} needs ok, whether the call worked`);
      }
      if (typeof ok !== 'boolean') throw new RpcError(INVALID_PARAMS, `${NOTE} takes ok as whether the call worked, true or false`);
      if (status !== undefined && !Number.isInteger(status)) {
        throw new RpcError(INVALID_PARAMS, `${NOTE} takes status as the status the service answered, a whole number`);
      }
      if (error !== undefined && typeof error !== 'string') {
        throw new RpcError(INVALID_PARAMS, `${NOTE} takes error as what went wrong, a string`);
      }
      const before = await options.collection.get(id);
      if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
      const owner = asOwner(before.owner);
      if (owner !== undefined && !ownPlugin(before, reader)) refuseOwner('connector', 'note', owner, reader, 'put');
      const entry = open.get(id);
      if (entry === undefined) throw new RpcError(INVALID_PARAMS, `${id} is not an open connector`);
      const by = options.adapters()[entry.connector.adapter]?.by;
      if (reader !== undefined && (by === undefined || reader.plugin !== by)) {
        throw new RpcError(DENIED, `${id}'s calls are noted by the plugin of ${entry.connector.adapter}, not ${reader.id}`);
      }
      note(id, {
        ok,
        ...(status === undefined ? {} : { status: status as number }),
        ...(error === undefined ? {} : { error: error as string }),
      });
      return connectorRow(before);
    },
  };

  /**
   * Write refreshed secret values to the vault of one connector, under the
   * names a put uses, and answer the record pointing at them.
   *
   * What `x-ahpd/connectors/secret` and the host's own refresh both write
   * through. The record is not written here; `changed` says whether it must be.
   */
  const keepSecrets = async (
    before: StoredRecord,
    owner: ConnectorOwner,
    values: Record<string, string>,
  ): Promise<{ after: StoredRecord; changed: boolean }> => {
    const vault = options.vault();
    if (vault === undefined) {
      throw new RpcError(INTERNAL_ERROR, 'This host has no vault, so a secret cannot be kept');
    }
    const config = { ...configOf(before) };
    let changed = false;
    for (const [field, value] of Object.entries(values)) {
      const name = secretNameOf(CONNECTOR_SECRETS.subject, owner, before.id, field);
      try {
        scopeOf(name);
      } catch (error) {
        throw new RpcError(INVALID_PARAMS, reason(error));
      }
      await vault.set(name, value);
      if (secretRef(config[field]) !== name) {
        config[field] = { $secret: name };
        changed = true;
      }
    }
    return { after: changed ? { ...before, config } : before, changed };
  };

  /*
   * The host's own refresh of a token a redirect sign-in made.
   *
   * A connector is refreshed when its adapter signs in by redirect with a
   * `refreshField`, and its record says when the token expires: the sign-in
   * kept the `expires_in` the provider answered. The refresh runs when the
   * later of two points is reached: 80% of the lifetime gone, or a day before
   * the expiry. It writes the values through `keepSecrets`, as the secret
   * command does, keeps the new expiry, and opens the connector again so its
   * adapter holds the new token. A refresh that fails raises the connector's
   * `refresh` alert and says so without a value. It tries again in fifteen
   * minutes, or halfway to the expiry when that is sooner, and hourly for a
   * day past the expiry, since a refresh token often outlives its access
   * token. Then it stops until the person signs in again.
   */
  const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const refreshing = new Set<string>();

  /** Stop the refresh timer of one connector. */
  const unscheduleRefresh = (id: string): void => {
    const timer = refreshTimers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    refreshTimers.delete(id);
  };

  /** The redirect sign-in the host refreshes for one adapter, or nothing. */
  const refreshableOf = (adapter: ServedAdapter | undefined): RedirectSignIn | undefined => {
    const signIn = adapter?.signIn;
    return signIn?.flow === 'redirect' && signIn.refreshField !== undefined ? signIn : undefined;
  };

  /** Set one timer for `at`, waking early when it is further than a timer may wait. */
  const refreshAt = (id: string, at: number): void => {
    unscheduleRefresh(id);
    const wait = Math.max(0, at - Date.now());
    const timer = setTimeout(() => {
      refreshTimers.delete(id);
      if (wait > MAX_TIMER_MS) {
        refreshAt(id, at);
        return;
      }
      void refreshNow(id);
    }, Math.min(wait, MAX_TIMER_MS));
    timer.unref?.();
    refreshTimers.set(id, timer);
  };

  /** Schedule the refresh of one open connector, when its adapter and record call for one. */
  const scheduleRefresh = (adapter: ServedAdapter, record: StoredRecord): void => {
    unscheduleRefresh(record.id);
    if (refreshableOf(adapter) === undefined) return;
    const signedIn = signedInOf(record.signedIn);
    if (signedIn === undefined) return;
    refreshAt(record.id, refreshPoint(signedIn));
  };

  /** Raise the `refresh` alert of one connector. */
  const raiseRefresh = (id: string, text: string): void => {
    alertsOf(id).add({ level: 'warning', text: text.slice(0, ALERT_MESSAGE_LIMIT), ref: 'refresh' });
  };

  /** Refresh one connector's token now, and keep what the provider answered. */
  const refreshNow = async (id: string): Promise<void> => {
    if (refreshing.has(id)) return;
    refreshing.add(id);
    let expires: number | undefined;
    try {
      const record = await options.collection.get(id);
      const entry = open.get(id);
      if (record === undefined || entry === undefined || record.enabled === false) return;
      const adapter = options.adapters()[entry.connector.adapter];
      const signIn = refreshableOf(adapter);
      const signedIn = signedInOf(record.signedIn);
      if (adapter === undefined || signIn === undefined || signedIn === undefined) return;
      expires = Date.parse(signedIn.expires);
      let answer: Awaited<ReturnType<typeof refreshToken>>;
      try {
        answer = await exchangeWithin(refreshToken(signIn, entry.connector.config, options.fetch ?? fetch));
      } catch (error) {
        throw refusalOf(signIn, error);
      }
      // Only the fields the sign-in fills, and only those the schema keeps secret.
      const secrets = secretFields(adapter.schema);
      const taken = Object.fromEntries(Object.entries(answer.values)
        .filter(([field, value]) => (field === signIn.field || field === signIn.refreshField) && secrets.includes(field) && typeof value === 'string' && value !== '')) as Record<string, string>;
      if (taken[signIn.field] === undefined) throw new RpcError(INTERNAL_ERROR, `${signIn.title} answered no key`);
      const owner = entry.connector.owner;
      const { after } = await keepSecrets(record, owner, taken);
      const next: StoredRecord = answer.expiresIn === undefined
        ? (({ signedIn: _gone, ...rest }) => rest)(after) as StoredRecord
        : { ...after, signedIn: signedInFor(answer.expiresIn) };
      await options.collection.put(next);
      // The adapter holds the old token, so it is opened again with the new one.
      await openOne(adapter, next, owner);
      await checkOne(id);
      await channel.refresh();
    } catch (error) {
      const message = error instanceof RpcError ? error.message : 'the token could not be refreshed';
      problem(`${id}'s token could not be refreshed: ${message}`);
      raiseRefresh(id, `The token could not be refreshed: ${message}. Sign in again if it keeps failing.`);
      void channel.refresh().catch(() => {});
      const retry = expires === undefined || !open.has(id) ? undefined : retryAt(Date.now(), expires);
      if (retry !== undefined) refreshAt(id, retry);
    } finally {
      refreshing.delete(id);
    }
  };

  /*
   * The secret command replaces the secret fields a plugin refreshed for one
   * open connector, as a rotating vendor token does.
   *
   * Only the plugin whose adapter the connector is sends it, as only that
   * plugin notes: the plugin already holds the new value, and no caller should
   * be able to write a secret its adapter was never handed. The connector is
   * not closed and reopened, because the plugin has the value already. The
   * record is written only when a field does not point at its vault name yet.
   */
  const secretCall: PluginMethod = {
    grant: 'connector:put' as Grant,
    describe: () => ({ title: 'Keep a refreshed secret', description: 'Writes the secret fields a plugin refreshed to the vault of an open connector.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && (ownPlugin(before, reader) || ownerAllows('connector', asOwner(before.owner), reader, 'put'));
    },
    handle: async (params, reader) => {
      const id = idParam(SECRET, params);
      const values = params.values;
      if (!isRecord(values) || Object.keys(values).length === 0) {
        throw new RpcError(INVALID_PARAMS, `${SECRET} needs values, the secret fields the plugin refreshed`);
      }
      for (const [field, value] of Object.entries(values)) {
        // The value is a secret, so the message names only the field.
        if (typeof value !== 'string' || value === '') {
          throw new RpcError(INVALID_PARAMS, `${SECRET} takes ${field} as a non-empty string`);
        }
      }
      const before = await options.collection.get(id);
      if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
      const owner = asOwner(before.owner);
      if (owner !== undefined && !ownPlugin(before, reader)) refuseOwner('connector', 'secret', owner, reader, 'put');
      const entry = open.get(id);
      if (entry === undefined) throw new RpcError(INVALID_PARAMS, `${id} is not an open connector`);
      const adapter = options.adapters()[entry.connector.adapter];
      if (reader !== undefined && (adapter === undefined || reader.plugin !== adapter.by)) {
        throw new RpcError(DENIED, `${id}'s secrets are written by the plugin of ${entry.connector.adapter}, not ${reader.id}`);
      }
      if (adapter === undefined) throw new RpcError(INVALID_PARAMS, `${id} names an adapter this host does not serve`);
      const fields = secretFields(adapter.schema);
      for (const field of Object.keys(values)) {
        if (!fields.includes(field)) {
          throw new RpcError(INVALID_PARAMS, `${SECRET} takes ${field} as a field the schema marks secret`);
        }
      }
      const { after, changed } = await keepSecrets(before, entry.connector.owner, values as Record<string, string>);
      if (changed) {
        await options.collection.put(after);
        learn(after);
        await channel.refresh();
      }
      return connectorRow(after);
    },
  };

  /** Every open connector whose adapter serves models, as `providers` answers them. */
  const providers = (): ProviderConnector[] => {
    const adapters = options.adapters();
    const listed: ProviderConnector[] = [];
    for (const [id, entry] of open) {
      const adapter = adapters[entry.connector.adapter];
      if (adapter === undefined || typeof adapter.provider !== 'function') continue;
      try {
        /*
         * The list is read here, bound to this open connector, so the caller
         * gets the models and never the resolved config or the key.
         */
        const read = adapter.models;
        listed.push({
          id,
          adapter: adapter.name,
          owner: entry.connector.owner,
          provider: adapter.provider(entry.connector),
          ...(typeof read === 'function' ? { models: () => read(entry.connector) } : {}),
        });
      } catch (error) {
        const line = `${id} serves no model: ${reason(error)}`;
        if (providerProblems.has(line)) continue;
        providerProblems.add(line);
        problem(line);
      }
    }
    return listed.sort((one, two) => one.id.localeCompare(two.id));
  };

  /*
   * The owner is read fresh before the reader check, as `check` reads it, so a
   * connector made since the last listing is not refused for want of one.
   */
  const models: PluginMethod = {
    grant: 'connector:all' as Grant,
    describe: () => ({ title: 'List a connector\'s models', description: 'Answers the models one open provider connector serves, and which of them the caller may call.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      if (before === undefined) return false;
      owners.set(id, asOwner(before.owner));
      return mayRead(id, reader);
    },
    handle: async (params, reader) => {
      const id = idParam(MODELS, params);
      const read = options.models;
      if (read === undefined) throw new RpcError(INVALID_PARAMS, `this host lists no connector's models`);
      const before = await options.collection.get(id);
      if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
      owners.set(id, asOwner(before.owner));
      if (reader !== undefined && !mayRead(id, reader)) throw new RpcError(DENIED, `${id} is not ${reader.id}'s to read`);
      if (!open.has(id)) throw new RpcError(INVALID_PARAMS, `${id} is not an open connector`);
      const connector = providers().find((one) => one.id === id);
      if (connector === undefined) throw new RpcError(INVALID_PARAMS, `${id} serves no models`);
      if (connector.models === undefined) throw new RpcError(INVALID_PARAMS, `${connector.adapter} lists no models`);
      return read(connector, reader);
    },
  };

  /**
   * Turn one connector off or on, as a tunnel is turned off or on.
   *
   * Off closes the connector before the record says so, so its adapter hears
   * the stop and the row says `disabled` with nothing to fix. On writes
   * `enabled: true` and opens and checks the connector as a put does, so the
   * person who turned it on learns there whether it answers. Every other field
   * is kept, and the answer is the row.
   */
  const toggleOne = async (
    command: string,
    enabled: boolean,
    params: Record<string, unknown>,
    reader: Principal | undefined,
  ): Promise<unknown> => {
    const id = idParam(command, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const owner = asOwner(before.owner);
    if (owner !== undefined) refuseOwner('connector', enabled ? 'enable' : 'disable', owner, reader, 'put');
    if (!enabled) {
      await close(id);
      const record: StoredRecord = { ...before, enabled: false };
      await options.collection.put(record);
      learn(record);
      await channel.refresh();
      return connectorRow(record);
    }
    if (owner === undefined) throw new RpcError(INVALID_PARAMS, `${id} names no owner, so it cannot be opened`);
    const adapter = options.adapters()[String(before.adapter)];
    if (adapter === undefined) throw new RpcError(INVALID_PARAMS, `${String(before.adapter)} is not an adapter this host serves`);
    const record: StoredRecord = { ...before, enabled: true };
    await options.collection.put(record);
    learn(record);
    try {
      await openOne(adapter, record, owner);
      await checkOne(id);
    } catch (error) {
      await channel.refresh();
      throw new RpcError(INTERNAL_ERROR, `${id} is on, but ${adapter.name} could not open it: ${reason(error)}`);
    }
    await channel.refresh();
    return connectorRow(record);
  };

  /** One toggle as a method: who may change a connector may turn it off or on, as `check` asks. */
  const toggle = (command: string, enabled: boolean): PluginMethod => ({
    grant: 'connector:put' as Grant,
    describe: () => (enabled
      ? { title: 'Turn a connector on', description: 'Writes enabled: true, opens and checks the connector again, and answers its row.' }
      : { title: 'Turn a connector off', description: 'Closes the connector and writes enabled: false, so it answers no call and lists no model, and answers its row.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && (ownPlugin(before, reader) || ownerAllows('connector', asOwner(before.owner), reader, 'put'));
    },
    handle: (params, reader) => toggleOne(command, enabled, params, reader),
  });

  const methods: Record<string, PluginMethod> = {
    [PUT]: put,
    [REMOVE]: remove,
    [CHECK]: check,
    [ENABLE]: toggle(ENABLE, true),
    [DISABLE]: toggle(DISABLE, false),
    [NOTE]: noteCall,
    [SECRET]: secretCall,
    [SIGNIN]: signin,
    [SIGNIN_FINISH]: signinFinish,
    ...(options.models === undefined ? {} : { [MODELS]: models }),
  };

  /*
   * The operations a connector offers, beside the fixed commands above. Each
   * runs through the code its fixed command runs: create and update through
   * `putOne`, check through `checkRow`, sign in through the `signin` start, the
   * toggles through `toggleOne` and remove through `removeOne`.
   */
  const operationsOf = (): Operation[] => connectorOperations();

  /** Whether one record offers an operation now. */
  const offers = async (target: string, operationId: string): Promise<boolean> => {
    const record = await options.collection.get(target);
    return record !== undefined && offersOn(record, stateOf(record)).includes(operationId);
  };

  /**
   * Whether the store holds `target`. Who may read it is asked where it was
   * before, so a record that is not the caller's is refused as it always was.
   */
  const holds = async (target: string): Promise<boolean> => (await options.collection.get(target)) !== undefined;

  /**
   * One operation as a call on `target` is checked against: the record's own
   * Edit and Sign in where it has them, and the list's otherwise.
   */
  const operationFor = async (operationId: string, target: string | undefined): Promise<Operation | undefined> => {
    const record = target === undefined ? undefined : await options.collection.get(target);
    const own = record === undefined ? undefined : ownOperations(record).find((one) => one.id === operationId);
    return own ?? operationsOf().find((one) => one.id === operationId);
  };

  /**
   * The owners `reader` may make a connector of, each as `ownerAllows` says
   * for a put: the host, themselves and their teams for a person, and the
   * host, every user and every team for the root connection. `held` is the
   * owner an edited record holds, listed first so an edit starts on it.
   */
  const ownersFor = async (reader: Principal | undefined, held: ConnectorOwner | undefined): Promise<ConnectorOwner[]> => {
    const named: ConnectorOwner[] = ['host'];
    if (reader === undefined) {
      const people = await options.people?.() ?? { users: [], teams: [] };
      named.push(...people.users.map((id) => `user:${id}` as ConnectorOwner), ...people.teams.map((id) => `team:${id}` as ConnectorOwner));
    } else {
      if (reader.plugin === undefined) named.push(`user:${reader.id}` as ConnectorOwner);
      for (const one of reader.memberships ?? []) {
        const team = membership(one)?.team;
        if (team !== undefined) named.push(`team:${team}` as ConnectorOwner);
      }
    }
    const allowed = named.filter((owner) => ownerAllows('connector', owner, reader, 'put'));
    const listed = held === undefined ? allowed : [held, ...allowed.filter((one) => one !== held)];
    return [...new Set(listed)];
  };

  /** A create's or an edit's form with its owner as a choice of the owners `reader` may name. */
  const form = async (operation: ChannelOperation, target: string | undefined, reader: Principal | undefined): Promise<ChannelOperation> => {
    if (operation.id !== CREATE_OP && operation.id !== UPDATE_OP) return operation;
    const record = target === undefined ? undefined : await options.collection.get(target);
    const held = record === undefined ? undefined : asOwner(record.owner);
    const owners = await ownersFor(reader, held);
    const input = operation.input ?? { type: 'object' };
    const properties = (input.properties ?? {}) as Record<string, Record<string, unknown>>;
    if (owners.length === 0 || properties.owner === undefined) return operation;
    const owner = { ...properties.owner, enum: owners, ...(held === undefined ? { default: owners[0] } : { default: held }) };
    return { ...operation, input: { ...input, properties: { ...properties, owner } } };
  };

  /** Whether a value sent for a secret field keeps what the record holds: empty, `<set>`, or a reference. */
  const keepsSecret = (value: unknown): boolean =>
    value === '' || value === HELD || secretRef(value) !== undefined;

  /**
   * An edit's input as its schema is asked about it: a secret field that keeps
   * what the record holds reads `<set>`, because a form sends back the
   * reference or the empty value it was shown, and neither is the text the
   * adapter's schema asks for.
   */
  const checkedInput = async (operation: Operation, target: string | undefined, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (operation.id !== UPDATE_OP || target === undefined || !isRecord(input.config)) return input;
    const record = await options.collection.get(target);
    const adapter = record === undefined ? undefined : adapterOf(record);
    if (adapter === undefined) return input;
    const config = { ...input.config };
    for (const field of secretFields(adapter.schema)) {
      if (keepsSecret(config[field]) || fromEnvRef(config[field]) !== undefined) config[field] = HELD;
    }
    return { ...input, config };
  };

  /**
   * What `connector/update` and `connector/signin` hand on: the record's own
   * values under the ones sent. Each secret the record keeps is sent as `""`,
   * which keeps it, so an edit of one value never asks for a key again, and a
   * secret sent back as `""`, `<set>` or the reference it holds keeps it too.
   * Another `$secret` reference is handed on, and the move asks whether the
   * person may name it.
   *
   * With `replace`, the fields sent are the whole record: a config field, a
   * title, tags or a session default left out is cleared, and a required one
   * left out is refused by name.
   *
   * The adapter is not changed: a connector of another adapter is another
   * connector, removed and made again.
   */
  const updated = (before: StoredRecord, input: Record<string, unknown>): Record<string, unknown> => {
    const adapterName = String(before.adapter);
    if (input.adapter !== undefined && input.adapter !== adapterName) {
      throw new RpcError(INVALID_PARAMS, `${before.id} is made from ${adapterName}, and an edit keeps it; remove it and create one from ${String(input.adapter)}`);
    }
    if (input.replace !== undefined && typeof input.replace !== 'boolean') {
      throw new RpcError(INVALID_PARAMS, `${UPDATE_OP} takes replace as true or false`);
    }
    const replace = input.replace === true;
    const beforeOwner = asOwner(before.owner);
    const adapter = options.adapters()[adapterName];
    const secrets = adapter === undefined ? [] : secretFields(adapter.schema);
    const kept: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(configOf(before))) {
      // The connector's own secret is kept as `""`, which the move keeps; a
      // reference to another secret is kept as itself, and asked again.
      const named = secretRef(value);
      const own = beforeOwner !== undefined && named === secretNameOf(CONNECTOR_SECRETS.subject, beforeOwner, before.id, field);
      kept[field] = secrets.includes(field) && fromEnvRef(value) === undefined && (named === undefined || own) ? '' : value;
    }
    const sent: Record<string, unknown> = { ...(isRecord(input.config) ? input.config : {}) };
    const held = configOf(before);
    const keeps = new Set<string>();
    for (const field of secrets) {
      const value = sent[field];
      const named = secretRef(value);
      if (value === '' || value === HELD || (named !== undefined && named === secretRef(held[field]))) {
        delete sent[field];
        keeps.add(field);
      }
    }
    if (replace) {
      const owner = input.owner;
      if (owner === undefined) throw new RpcError(INVALID_PARAMS, `${before.id}'s owner is required, so a whole record names it`);
      const required = adapter === undefined || !Array.isArray(adapter.schema.required) ? [] : adapter.schema.required as unknown[];
      const missing = required.filter((field): field is string => typeof field === 'string' && sent[field] === undefined && !keeps.has(field));
      if (missing.length > 0) {
        throw new RpcError(INVALID_PARAMS, `${before.id}'s config.${missing.join(', config.')} ${missing.length === 1 ? 'is' : 'are'} required, so a whole record keeps ${missing.length === 1 ? 'it' : 'them'}`);
      }
      const config: Record<string, unknown> = { ...sent };
      for (const field of keeps) if (kept[field] !== undefined) config[field] = kept[field];
      return {
        id: before.id,
        adapter: adapterName,
        owner,
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.tags === undefined ? {} : { tags: input.tags }),
        ...(input.sessionDefault === undefined ? {} : { sessionDefault: input.sessionDefault }),
        config,
      };
    }
    return {
      id: before.id,
      adapter: adapterName,
      owner: input.owner ?? before.owner,
      ...(input.title !== undefined ? { title: input.title } : before.title === undefined ? {} : { title: before.title }),
      ...(input.tags !== undefined ? { tags: input.tags } : before.tags === undefined ? {} : { tags: before.tags }),
      ...(input.sessionDefault !== undefined
        ? { sessionDefault: input.sessionDefault }
        : before.sessionDefault === undefined ? {} : { sessionDefault: before.sessionDefault }),
      config: { ...kept, ...sent },
    };
  };

  /** Do what one operation says, through the code its fixed command runs. */
  const runOperation = async (
    operation: Operation,
    target: string | undefined,
    input: Record<string, unknown> | undefined,
    reader: Principal | undefined,
    client?: string,
    owner?: Owner,
  ): Promise<unknown> => {
    if (operation.id === CREATE_OP) {
      const params = input ?? {};
      const id = idParam(CREATE_OP, params);
      if (await options.collection.get(id) !== undefined) {
        throw new RpcError(INVALID_PARAMS, `${SCHEME} already holds ${id}; ${UPDATE_OP} changes it`);
      }
      return await putOne(params, reader);
    }
    if (target === undefined) throw new RpcError(INVALID_PARAMS, `${operation.id} runs on one connector, so it needs a target`);
    const params = { id: target };
    if (operation.id === UPDATE_OP || operation.id === SIGNIN_OP) {
      const before = await options.collection.get(target);
      if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${target}`);
      if (operation.id === UPDATE_OP) return await putOne(updated(before, input ?? {}), reader, undefined, true);
      /*
       * The start a client's sign-in makes, over the record's own values. Its
       * answer is the start's, `{ url, state }` or a device's `{ state, code,
       * url, expires }`, with the flow, and `x-ahpd/connectors/signin-finish`
       * finishes it as the same caller.
       */
      const started = bag(await signin.handle(updated(before, {}), reader, client ?? '', owner));
      return { ...started, flow: adapterOf(before)?.signIn?.flow ?? 'code' };
    }
    if (operation.id === LOGOUT_OP) return await logoutOne(params, reader);
    if (operation.id === CHECK_OP) return await checkRow(target, reader);
    if (operation.id === ENABLE_OP) return await toggleOne(ENABLE, true, params, reader);
    if (operation.id === DISABLE_OP) return await toggleOne(DISABLE, false, params, reader);
    if (operation.id === REMOVE_OP) return await removeOne(params, reader);
    throw new RpcError(INVALID_PARAMS, `${operation.id} is not an operation of ${URI}`);
  };

  const operations: OperationChannel = {
    uri: URI,
    operations: operationsOf,
    operation: (operationId, target) => operationFor(operationId, target),
    begin: () => {},
    settle: () => {},
    offers,
    holds,
    form,
    checkedInput,
    run: runOperation,
  };

  return {
    channel: withOperations(channel, operationsOf, hostOperationText('connector')),
    methods,
    operations,
    run,
    supports,
    note,
    providers,
    refresh: () => {
      const adapters = options.adapters();
      views.dropUnless((name) => adapters[name] !== undefined);
      return channel.refresh();
    },
    refs: refsNow,
    settings: async (id) => {
      const record = await options.collection.get(id);
      if (record === undefined) return undefined;
      return {
        id: record.id,
        adapter: record.adapter,
        ...(record.owner === undefined ? {} : { owner: record.owner }),
        ...(record.title === undefined ? {} : { title: record.title }),
        ...(record.tags === undefined ? {} : { tags: record.tags }),
        ...(record.sessionDefault === undefined ? {} : { sessionDefault: record.sessionDefault }),
        config: shownConfig(record),
      };
    },
    callback,
    /*
     * Every stored connector of a registered adapter, in id order, so two
     * connectors that answer on one URL open the same way on every start.
     */
    openAll: async () => {
      const adapters = options.adapters();
      for (const record of [...(await stored())].sort((one, two) => one.id.localeCompare(two.id))) {
        const owner = owners.get(record.id);
        const adapter = adapters[String(record.adapter)];
        // A record that is off is not opened and reads none of its secrets. A
        // plain value it holds still moves to the vault, which reads nothing.
        if (record.enabled === false) {
          if (owner !== undefined && adapter !== undefined) raisePlain(record.id, (await movePlain(adapter, record, owner)).plain);
          continue;
        }
        if (owner === undefined) {
          problem(`${record.id} names no owner, so it is not opened`);
          continue;
        }
        // An adapter nobody registers keeps its connectors on disk, served as `unavailable`.
        if (adapter === undefined) continue;
        try {
          await openOne(adapter, record, owner);
        } catch (error) {
          problem(`${record.id} could not be opened: ${reason(error)}`);
          continue;
        }
        // A start does not wait for a check: a slow service must not hold it.
        void checkOne(record.id).then(() => channel.refresh()).catch(() => {});
      }
      await channel.refresh();
    },
  };
}
