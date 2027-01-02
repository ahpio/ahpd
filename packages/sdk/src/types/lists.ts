/**
 * A list a plugin declares and the kinds any plugin adds to it.
 *
 * A list is what every row in it shares, whatever its kind: the scheme of one
 * row, the channel a client subscribes to, the words a client shows, and the
 * filters and sorts a query may name. A kind is one type of record in a list,
 * with its own schema and verbs, and it keeps its own rows: the host keeps the
 * list's structure and asks the kinds for every row, and keeps none.
 *
 * This is step 1 of `.project/briefs/a-list-and-its-kinds.md`: a list with no
 * instances and no paging, and kinds of class `data`.
 */

import type { Catalogs } from '../i18n.js';
import type { KindOperation } from './kinds.js';
import type { Owner } from './usage.js';
import type { Grant, Principal } from './users.js';

/**
 * Who asked the host to run a list operation.
 *
 * A frozen projection matching `OwnerGrants` and carrying no raw `Principal`
 * (no token id, key scope, key limits, folders, ask rules, teams or projects).
 * `owner` is whose work the call is (`user:<id>`, `plugin:<name>` or
 * `root:<host>`). `id`, `roles`, `memberships` and `can` come from the
 * signed-in principal when there is one, and are absent on the root connection.
 */
export interface OperationCaller {
  readonly owner?: Owner;
  readonly id?: string;
  readonly roles?: readonly string[];
  readonly memberships?: readonly string[];
  can?(grant: Grant): boolean;
  /** The plugin that relayed this call on `owner`'s behalf, when verified. */
  readonly actor?: `plugin:${string}`;
  /** The specific actor subject inside the relaying plugin (e.g. `bot:nightly-review`), when delegated. */
  readonly subject?: string;
  /** The standing delegation id (`dlg_...`) authorizing this call, when delegated. */
  readonly delegationId?: string;
  /**
   * Short-lived host-signed relay proof bound to this operation's plugin and
   * `owner`, when the call arrived from a live `user:` caller (never minted
   * from a narrowed standing delegation so downstream calls cannot escalate).
   */
  readonly proof?: string;
}

/**
 * How a filter matches a kind's field.
 *
 * `enum` matches a field with `enum`, and `boolean` a `boolean` field. `range`
 * and `uri` are named so a declaration reads as the brief writes it; they are
 * refused until the step that builds them.
 */
export type ListFilterType = 'enum' | 'range' | 'uri' | 'boolean';

/** One filter of a list: the field a query names, and how a kind's field matches it. */
export interface ListFilter {
  /** The field's name in a query and in each kind's schema. */
  field: string;
  type: ListFilterType;
  /** For a `uri` filter, the channel its picker lists. */
  channel?: string;
}

/**
 * Where a client's navigation places a list's shortcut by default when it has no
 * dedicated built-in slot:
 * - `'primary'`: top/main activity bar alongside everyday workspaces (e.g. Contacts, Inbox).
 * - `'secondary'`: bottom/secondary activity bar alongside builders & resources (default, e.g. Flows).
 * - `'manage'`: inside the settings / Manage menu alongside host admin lists (Tunnels, Clients, Users, Teams).
 * - `'hidden'`: no shortcut at all. The list is served and granted as any other, and a client shows it only
 *   where something else brings it in, such as an application.
 */
export type ListPlacement = 'primary' | 'secondary' | 'manage' | 'hidden';

/** How a client maps row fields into list-item slots when drawing a list generically. */
export interface ListDisplay {
  /** Optional layout hint, such as `'list'` (default) or `'inbox'`. */
  layout?: string;
  /** Optional default navigation placement hint (`'primary'`, `'secondary'`, or `'manage'`). */
  placement?: ListPlacement;
  /** Field name for the row's primary title. */
  title?: string;
  /** Field name for the row's secondary preview / subtitle. */
  subtitle?: string;
  /** Field name for the row's ISO timestamp. */
  timestamp?: string;
  /** Field name for a pill/badge (such as status or mode). */
  badge?: string;
  /** Field name for a numeric counter badge (such as unreadCount). */
  counter?: string;
  /** Field name for a small icon / platform hint. */
  icon?: string;
  /** Additional field names surfaced as row metadata. */
  meta?: string[];
}

/** What clicking a row in a list opens in a client. */
export interface ListOpen {
  /** `'detail'` (default schema detail page) or `'session'` (open a host session URI as a chat). */
  kind: 'detail' | 'session';
  /** For `'session'`, the field on the row record that holds the session URI (defaults to `'sessionUri'`). */
  field?: string;
}

/** What `registerList` is given. */
export interface ListDeclaration {
  /** The scheme of one row, `<name>://<id>`, and the subject of the list's grants. */
  name: string;
  /** The list's channel scheme, such as `x-ahpd-todos`, so the list is `x-ahpd-todos://`. */
  channel: string;
  /** What a client shows for the list. */
  title: string;
  description?: string;
  icon?: string;
  /** One emoji a client draws for the list, before `icon`; a client that does not draw emoji uses `icon`. */
  emoji?: string;
  /**
   * Whether a row comes from one of several instances of its kind, such as
   * one Desk connector each. A row is then `<name>://<instance>/<id>`, and a
   * reader sees the rows of the instances whose owner lets them in.
   */
  instances?: boolean;
  /**
   * Whether other plugins may attach read-only live fields onto rows of this
   * list through `host.registerListFields`. Defaults to `false`; only the
   * owning (first) declaration of a list decides this.
   */
  acceptsFields?: boolean;
  /** The filters a query may set, in the order a client draws them. */
  filters?: ListFilter[];
  /** The fields a free-text search reads, as `?search=`. */
  search?: string[];
  /** The fields a client may sort by. */
  sorts?: string[];
  /** The order with none asked: a field of `sorts`, with `-` for descending. */
  defaultSort?: string;
  /** Optional display hints so any client can render rows meaningfully without list-specific code. */
  display?: ListDisplay;
  /** Optional click target for rows (default: schema detail page). */
  open?: ListOpen;
  /** The page size. Refused until the step that builds the merged cursor. */
  page?: { size: number };
}

/**
 * What a query of a list asks of each kind: the filters set, by field, each
 * with the values any of which a row may have; the free text; and the sort,
 * with `-` for descending.
 */
export interface ListQuery {
  filters: Record<string, string[]>;
  /** In an instance list, the instances asked for; the host asks each kind once per instance, so a kind may leave this unread. */
  instances?: string[];
  search?: string;
  sort?: string;
}

/** One row as a kind answers it: its id, who made it, and the fields of the kind's schema. */
export interface ListRow {
  /** The row's slug, so its URI is `<name>://<id>`. */
  id: string;
  /** Who made it: `user:<id>`, a team or the host. */
  owner?: string;
  /** The fields of the kind's schema, and only those. */
  record: Record<string, unknown>;
  /** In an instance list, the instance it comes from. The host sets it on the row it hands `invoke`, `start` and `stop`. */
  instance?: string;
}

/** One instance of a kind: a connector, a machine, an account. */
export interface ListInstance {
  /** Its id, with no slash: the part of a row's URI before the row's own id. */
  id: string;
  /** What a client shows for it. */
  title: string;
  /** Whose it is: `host`, `team:<team>` or `user:<id>`. Absent, a reader of the list reads it. */
  owner?: string;
}

/**
 * Where a kind's rows are.
 *
 * `list` answers the rows a query asks for, filtered and sorted by the kind,
 * and `read` answers one row, or nothing for an id the kind does not hold.
 * `instance` is undefined until instances are built. `reader` is the person
 * asking, so a kind may answer only what they may read.
 */
export interface ListRows {
  list(query: ListQuery, instance: string | undefined, reader: Principal | undefined): ListRow[] | Promise<ListRow[]>;
  read(id: string, instance: string | undefined, reader: Principal | undefined): ListRow | undefined | Promise<ListRow | undefined>;
}

/** Which field of a row holds the URI of a row of another list, and the field there that points back. */
export interface ListRelation {
  /** The channel of the other list. */
  channel: string;
  /** The field on the other list that holds this row's URI, where this row points at one. */
  one?: string;
  /** The field on the other list that holds this row's URI, where this row points at many. */
  many?: string;
}

/**
 * Live status of a row of a `class: 'runtime'` kind (managed by an external
 * supervisor such as systemd, launchd or process-compose, or by the plugin
 * itself).
 *
 * - `stopped`, `failed` and `completed` offer host `<kind>/start` and hide `<kind>/stop`.
 * - `running`, `starting` and `backoff` offer host `<kind>/stop` and hide `<kind>/start`.
 * - `unreachable` means the supervisor or runtime cannot be reached; the host
 *   hides both `<kind>/start` and `<kind>/stop` and the kind may refuse writes.
 */
export type RuntimeStatus = 'running' | 'starting' | 'backoff' | 'stopped' | 'failed' | 'completed' | 'unreachable';

/**
 * Live state read from a `class: 'runtime'` kind for one row.
 *
 * `status` drives host `start`/`stop` offers and is surfaced on `ServedRow.live`
 * and on `record.status` whenever the schema marks `status` with `x-ahpd-live: true`.
 * `processId` optionally links `ServedRow.process` to `x-ahpd-processes://` when
 * the kind exposes `processes`. `fields` carries additional live values (such as
 * `pid`, `restarts`, `startedAt`, `health`) merged onto `record` for schema
 * properties marked `x-ahpd-live: true`.
 */
export interface RuntimeState {
  status: RuntimeStatus;
  processId?: string;
  fields?: Record<string, unknown>;
}

/** What `registerKind` is given. */
export interface ListKind {
  /** The channel of the list it joins, such as `x-ahpd-todos`. */
  channel: string;
  /** Its name, unique in the list, and the part of each operation id before the slash. */
  name: string;
  /** What a client shows for the kind, and the label of its create. */
  title: string;
  description?: string;
  icon?: string;
  /** One emoji a client draws for the kind, before `icon`. */
  emoji?: string;
  /**
   * The host's remove, in this kind's own words, for a kind whose remove is
   * not a deletion, such as one that archives. Said in English, as given.
   */
  removeWords?: { label: string; confirmation: string; description?: string };
  /**
   * - `data` (default): a record a person reads and changes.
   * - `runtime`: a record of something that runs (such as a systemd unit,
   *   process-compose service or local child process). Gives `state` (and
   *   optional batch `states`), handles host-owned `<kind>/start` and
   *   `<kind>/stop` through `invoke`, never starts by itself, and outlives the
   *   host by default unless `stopOnClose: true`.
   */
  class?: 'data' | 'runtime';
  /** The fields a row has, as JSON Schema with AHP's `enumLabels`. Create and update take it as their form. */
  schema: Record<string, unknown>;
  /** The kind's own verbs, beside the create, update and remove the host lists for every kind. */
  operations?: KindOperation[];
  /**
   * Optional operations specific to one row (such as custom actions declared by
   * a service manifest like `migrate` or `create-admin`).
   *
   * Called with the row after live runtime fields are merged into `record`.
   * Each returned operation must declare an explicit dedicated `grant` under
   * the list's own subject (`<list>:<operation>`, not `*`, `read`, `write`, or
   * a built-in read/write group operation such as `get` or `put`), and may not
   * collide with reserved host ids (`create`, `update`, `remove`, `start`,
   * `stop`), the kind's own `operations`, or plugin-added operations. Invalid
   * entries are dropped and reported as plugin warnings without breaking the
   * list.
   */
  rowOperations?(row: ListRow): KindOperation[] | Promise<KindOperation[]>;
  /** Which fields hold the URI of a row of another list. Kept, and served by a later step. */
  relations?: Record<string, ListRelation>;
  /** Where the kind's rows are. */
  rows: ListRows;
  /**
   * Run one operation on the kind: `create`, `update`, `remove`, host-owned
   * `start` and `stop` for `class: 'runtime'`, or one of the kind's own
   * operations, by the id after the kind's name.
   *
   * `row` is the row it was pointed at, read with `rows.read`, and undefined
   * for an operation on the list as a whole, such as `create`. `input` is what
   * the host checked against the schema. For a runtime kind, `start` and `stop`
   * return as soon as the command finishes (they do not stay open while the
   * service runs); live status is read through `state`/`states`. A create
   * answers the id of the row it made, so the host can answer the caller with
   * it: in a list with instances, `<instance>/<id>`. A throw fails the call
   * with its message. A row that changed is said with the handle's `changed`.
   */
  invoke(
    operation: string,
    row: ListRow | undefined,
    input?: Record<string, unknown>,
    process?: ProcessWork,
    caller?: OperationCaller,
  ): string | void | Promise<string | void>;
  /**
   * The processes the kind ran or runs: a service it exposes logs for, a
   * deploy, a CI job. The kind answers them from where the work lives - its
   * own store, journalctl, the CI's API - and the host keeps none. Required
   * when an operation is `long`; optional on `runtime` kinds.
   */
  processes?: ListProcesses;
  /** Read current live state for one row of a `runtime` kind. Required when `class === 'runtime'`. */
  state?(row: ListRow): RuntimeState | undefined | Promise<RuntimeState | undefined>;
  /**
   * Optional batch read of live state for listed rows (keyed by `row.id`),
   * avoiding N+1 supervisor calls on subscribe/snapshot. Falls back to `state`
   * per row when omitted.
   */
  states?(
    rows: readonly ListRow[],
    instance: string | undefined,
  ): Record<string, RuntimeState> | Map<string, RuntimeState> | Promise<Record<string, RuntimeState> | Map<string, RuntimeState>>;
  /**
   * Optional permission grant required for host-owned `<kind>/start` and
   * `<kind>/stop` on a `runtime` kind (defaults to `<list>:put`, e.g.
   * `service:control`).
   */
  controlGrant?: Grant;
  /**
   * Optional dotted paths of additional secrets that only the row itself knows
   * (such as `settings.values.<key>` fields marked `format: secret` in the
   * row's own `settings.schema`).
   *
   * Called on both the incoming record and the previous record so newly added
   * secrets move to the vault and removed secrets are deleted.
   */
  secretPaths?(record: Record<string, unknown>): readonly string[];
  /**
   * Optional policy deciding whether a sent `{ "$secret": name }` reference
   * that is not this field's own vault name may be kept on `row`.
   *
   * Return `true` to allow, `false` to refuse with the default error, or a
   * non-empty refusal message string (for example, naming the `ahpd vault bind`
   * command needed). Absent, every non-own `$secret` reference is refused.
   */
  mayReference?(
    row: { id: string; instance?: string; record: Record<string, unknown> },
    name: string,
  ): boolean | string | Promise<boolean | string>;
  /**
   * Optional canonical row key (`<id>` on a plain list, `<instance>/<id>` on an
   * instance list) derived from a `create` input before `invoke` runs.
   *
   * Required in two cases:
   * - when a `create` input contains any secret value or `$secret` reference,
   *   so the host moves secrets into the vault before `invoke` sees the input;
   * - on an instance list (`instances: true`) where the kind has any person-
   *   or team-owned instance, whenever a non-root caller runs `create` — even
   *   when that create targets the kind's host-owned or unowned instance,
   *   because the SDK cannot tell which instance is targeted without `rowKey`.
   *
   * Absent or returning an invalid key in either case refuses `create`. Kinds
   * with only host-owned or unowned instances (and root callers with no
   * secrets) do not require it. If `invoke('create')` returns a key different
   * from `rowKey`, the host logs a plugin warning (and keeps any moved secrets
   * under `rowKey`'s names).
   */
  rowKey?(input: Record<string, unknown>): string | undefined;
  /**
   * Whether the host stops active rows (calling `invoke('stop', row)`) when it
   * closes. Defaults to `false` so externally supervised programs outlive the
   * host; set `true` for host-owned child processes. Use `host.registerClose`
   * to close watch sockets or timers on shutdown.
   */
  stopOnClose?: boolean;
}

/** How a process is going: `running` is a resting state for a service and a passing one for a job. */
export type ProcessLifecycle = 'pending' | 'running' | 'completed' | 'failed' | 'stopped';

/** One process as a kind answers it. */
export interface ListProcess {
  /** Its id, unique in its kind, so its URI is `x-ahpd-processes://<channel>/<kind>/<id>`. */
  id: string;
  /** What a client shows for it. */
  title?: string;
  /**
   * The row it runs for, and the operation that started it, where it has them.
   *
   * `row` must be the full canonical row key: `<instance>/<id>` on a list with
   * `instances: true`, and `<id>` (with no `/`) otherwise. When the host did
   * not start the process itself, row-narrowed process reads and stops are
   * checked against `origin.row`; a malformed value is reported as a plugin
   * problem and fails closed to unnarrowed `<list>:get` / stop grants.
   */
  origin?: { row?: string; operation?: string };
  /** Who started this process (`user:<id>`, `plugin:<name>` or `root:<host>`), where known. */
  startedBy?: Owner;
  /** The plugin that relayed the operation starting this process, when acting for `startedBy`. */
  actor?: `plugin:${string}`;
  /** The specific actor subject inside the relaying plugin, when delegated. */
  subject?: string;
  /** The standing delegation id (`dlg_...`) authorizing this process, when delegated. */
  delegationId?: string;
  lifecycle: ProcessLifecycle;
  /** When it started and ended, as ISO dates. */
  startedAt?: string;
  endedAt?: string;
  /** How far it is, from 0 to 1, where it knows. */
  progress?: number;
  /** Its log lines so far, or the last of them. */
  log?: string[];
  /** Why it failed. */
  error?: string;
}

/** Where a kind's processes are. */
export interface ListProcesses {
  /** Every process the reader may see, newest first. */
  list(reader: Principal | undefined): ListProcess[] | Promise<ListProcess[]>;
  /** One process, or nothing for an id the kind does not hold. */
  read(id: string, reader: Principal | undefined): ListProcess | undefined | Promise<ListProcess | undefined>;
  /** Stop one process the host did not start, such as a CI job. Absent, only a process the host runs can stop. */
  stop?(id: string): void | Promise<void>;
}

/** What one report of a running process says; each part is relayed to the process's subscribers. */
export interface ProcessReport {
  lifecycle?: ProcessLifecycle;
  progress?: number;
  /** One log line. */
  line?: string;
  error?: string;
}

/**
 * What a long operation's `invoke` is handed: the id the host gave its
 * process, a report the host relays to subscribers, and a signal a stop
 * aborts. The kind keeps the process itself, so a read answers it later.
 */
export interface ProcessWork {
  id: string;
  report(report: ProcessReport): void;
  signal: AbortSignal;
  /** Who asked the host to start this process, when the host knows. */
  readonly caller?: OperationCaller;
}

/** What `registerKind` answers: how the kind tells the host a row changed. */
export interface ListKindHandle {
  /**
   * Say one row changed, was made or was removed. The host reads it again with
   * `rows.read` and tells the list's subscribers. `instance` is undefined until
   * instances are built.
   */
  changed(instance: string | undefined, id: string): void;
  /** Say one process changed, started or ended. The host reads it again with `processes.read` and tells its subscribers. */
  processChanged(id: string): void;
  /** Add an instance of the kind, in a list with `instances`, or change one already added. */
  addInstance(instance: ListInstance): void;
  /** Remove an instance of the kind; its rows leave the list. */
  removeInstance(id: string): void;
}

/**
 * What `registerOperation` is given: an operation a plugin adds onto kinds of
 * a list that other plugins registered, or onto the list as a whole.
 */
export interface ListOperation {
  /** The channel of the list, such as `x-ahpd-services`. */
  channel: string;
  /** The kinds it lands on, each under its own id `<kind>/<operation>`. Absent, it is on the list as a whole, as `<plugin>/<operation>`. */
  kinds?: string[];
  /** The operation, as a kind's own is declared. Its `offered` narrows it to some rows. */
  operation: KindOperation;
  /** Run it on the row it was pointed at, or on the list when it has none. A long one gets its process. */
  invoke(
    row: ListRow | undefined,
    input?: Record<string, unknown>,
    process?: ProcessWork,
    caller?: OperationCaller,
  ): void | Promise<void>;
  /** The processes it ran, which this plugin keeps. Required when the operation is long. */
  processes?: ListProcesses;
}

/** What `registerOperation` answers: how the plugin tells the host one of its processes changed. */
export interface ListOperationHandle {
  processChanged(id: string): void;
}

/**
 * Frozen narrowed view of one row handed to a `registerListFields` batch reader.
 *
 * Carries only the row's identity and kind — never its stored record, `env`,
 * secrets, or reader identity.
 */
export interface ListFieldRow {
  readonly id: string;
  readonly instance?: string;
  readonly kind: string;
}

/**
 * What `registerListFields` is given: read-only live fields a plugin attaches
 * onto rows of another plugin's list (only when that list opted in with
 * `acceptsFields: true`).
 */
export interface ListFields {
  /** Target list channel, such as `x-ahpd-services`. */
  channel: string;
  /** Optional subset of kind names to attach to; absent attaches to every kind on the list. */
  kinds?: string[];
  /**
   * Map of added field names to their JSON Schema property definitions.
   * The host enforces `readOnly: true` and `x-ahpd-live: true` on every added
   * property and drops any name that collides with the kind's own schema or an
   * earlier plugin's added field.
   */
  schema: Record<string, Record<string, unknown>>;
  /**
   * Batch reader returning added field values keyed by row key (`<instance>/<id>`
   * on an instance list, `<id>` on a plain list) or `row.id` within the batch's
   * instance. Undefined field values are omitted; undeclared keys are ignored.
   */
  read(
    rows: readonly ListFieldRow[],
    instance: string | undefined,
  ): Record<string, Record<string, unknown>> | Map<string, Record<string, unknown>>
    | Promise<Record<string, Record<string, unknown>> | Map<string, Record<string, unknown>>>;
}

/** What `registerListFields` answers: how the plugin triggers live row refreshes. */
export interface ListFieldsHandle {
  /** Notify the host that added fields on one row changed so subscribers receive an updated row. */
  changed(instance: string | undefined, id: string): void;
}

/** One added field set as the fold keeps it. */
export interface ServedListFields extends ListFields {
  /** The plugin that added these fields. */
  by: string;
  /** Accepted field names per kind name after dropping collisions. */
  onto?: Record<string, string[]>;
  /** Accepted property schemas (marked `readOnly: true`, `x-ahpd-live: true`) per kind name. */
  schemas?: Record<string, Record<string, Record<string, unknown>>>;
  /** A warning on the adding plugin's row. */
  problem?: (line: string) => void;
  /** Set by the list channel once a host serves it: how `changed` triggers a row refresh. */
  changed?: (instance: string | undefined, id: string) => void;
}

/** One added operation as the fold keeps it. */
export interface ServedListOperation extends ListOperation {
  /** The plugin that added it. */
  by: string;
  /** The plugin's name without its scope, which names a list operation and the plugin's processes. */
  owner: string;
  /** The kinds it landed on, after the fold left out a kind whose own id it takes. */
  onto?: string[];
  /** A warning on the plugin's row. */
  problem?: (line: string) => void;
  /** The catalogs of that plugin, where the operation's words are translated. */
  catalogs?: Catalogs;
  /** Set by the host: how a `processChanged` reaches the channel of processes. */
  processChanged?: (id: string) => void;
}

/** One `registerList` as the fold keeps it, with the plugin that declared it. */
export interface ServedListDeclaration extends ListDeclaration {
  by: string;
}

/** One kind as the fold keeps it, with the plugin that registered it and the handle's target. */
export interface ServedListKind extends ListKind {
  by: string;
  /** Set by the list channel once a host serves it: how a `changed` reaches it. */
  changed?: (instance: string | undefined, id: string) => void;
  /** Set by the list channel once a host serves it: how a `processChanged` reaches it. */
  processChanged?: (id: string) => void;
  /** The instances the kind added, by id. */
  instances?: Map<string, ListInstance>;
  /** Set by the list channel: whether its list takes instances. */
  acceptsInstances?: boolean;
  /** Set by the list channel: how an instance that came or went reaches it. */
  instancesChanged?: (id: string, present: boolean) => void;
  /** A warning on the row of the plugin that registered it, for a kind that failed to answer. */
  problem?: (line: string) => void;
  /** The catalogs of that plugin, where the kind's words and its own operations are translated. */
  catalogs?: Catalogs;
}

/** One list as the fold joins it: the first declaration's words, every declaration's filters and sorts, and its kinds by name. */
export interface ServedList extends ListDeclaration {
  /** The plugin whose declaration loaded first. */
  by: string;
  /** The plugins that declared it, in load order. */
  declaredBy: string[];
  /** The kinds in it, by name. */
  kinds: Record<string, ServedListKind>;
  /** The operations other plugins added onto its kinds or onto it. */
  operations?: ServedListOperation[];
  /** The read-only live field sets other plugins added onto its kinds (only when `acceptsFields === true`). */
  fields?: ServedListFields[];
}
