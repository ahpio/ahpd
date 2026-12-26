/**
 * Neutral service record, capabilities, options, drift, and kind-adapter
 * contracts for `@ahpd/services`.
 *
 * Nothing in `src/core/` names a specific supervisor kind or imports
 * any deploy package.
 */

import type { Grant, ListProcess, OperationCaller, ProcessWork, RuntimeState, RuntimeStatus } from '@ahpd/sdk';

/** How a row's definition relates to files managed by this host. */
export type ServiceProvenance = 'owned' | 'inherited' | 'overridden' | 'foreign';

/** How a supervisor kind applies configuration edits to a running service. */
export type EditTakesEffect = 'apply' | 'apply-and-restart' | 'recreate';

/** Lifecycle verbs beyond host-owned `start` and `stop`. */
export type ServiceLifecycleVerb = 'restart' | 'reload' | 'apply' | 'enable' | 'disable';

/** How a service executes: argument vector by default, or explicit shell command. */
export type ServiceExec =
  | { argv: string[]; shell?: undefined }
  | { shell: string; argv?: undefined };

/** Restart policy for a service. */
export interface ServiceRestart {
  policy: 'always' | 'on_failure' | 'no';
  backoffSeconds?: number;
  maxRestarts?: number;
}

/** Dependency on another service row. */
export interface ServiceDependency {
  name: string;
  condition: 'started' | 'ready' | 'completed';
}

/** A single HTTP or exec health probe. */
export type ServiceHealthCheck =
  | {
      kind: 'http';
      url: string;
      intervalSeconds?: number;
      timeoutSeconds?: number;
      retries?: number;
    }
  | {
      kind: 'exec';
      argv: string[];
      intervalSeconds?: number;
      timeoutSeconds?: number;
      retries?: number;
    };

/** Startup, readiness, and liveness health probes. */
export interface ServiceHealth {
  startup?: ServiceHealthCheck;
  readiness?: ServiceHealthCheck;
  liveness?: ServiceHealthCheck;
}

/** Live outcome of one health check probe. */
export interface ServiceHealthResult {
  status: 'healthy' | 'unhealthy' | 'unknown';
  checkedAt: string;
  detail?: string;
}

/** Live outcomes for each declared health probe. */
export interface ServiceHealthResults {
  startup?: ServiceHealthResult;
  readiness?: ServiceHealthResult;
  liveness?: ServiceHealthResult;
}

/** Scheduled execution (cron or interval). */
export interface ServiceSchedule {
  cron?: string;
  interval?: string;
  timezone?: string;
  runOnStart?: boolean;
}

/** Memory alarm and kill thresholds (in megabytes). */
export interface ServiceMemory {
  alarm?: number;
  kill?: number;
}

/** Stop tuning: signal and grace timeout. */
export interface ServiceStop {
  signal?: string;
  timeoutSeconds?: number;
}

/** Reload tuning: signal or explicit argv command. */
export type ServiceReload =
  | { signal: string; argv?: undefined }
  | { argv: string[]; signal?: undefined };

/** A row-declared action exposed via `rowOperations`. */
export interface ServiceAction {
  id: string;
  label?: string;
  description?: string;
  icon?: string;
  confirmation?: string;
  /** Dedicated grant under `service:<op>` (defaults to `service:action`). */
  grant?: Grant;
  long?: boolean;
  input?: Record<string, unknown>;
  /** `exec` takes argv only (never a shell); `http` calls localhost only. */
  exec?: { argv: string[]; timeoutSeconds?: number };
  http?: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    port: number;
    path: string;
    timeoutSeconds?: number;
  };
}

/** How a service's own settings are delivered. */
export type ServiceSettingsDeliver =
  | 'env'
  | { file: string; format?: 'json' | 'env' };

/** Service-owned settings schema, values, delivery, and change handling. */
export interface ServiceSettings {
  schema?: Record<string, unknown>;
  values?: Record<string, unknown>;
  deliver?: ServiceSettingsDeliver;
  onChange?: 'reload' | 'restart' | 'none';
}

/** Provenance of who created or manages the service record. */
export interface ServiceSource {
  kind: 'file' | 'program' | 'agent' | 'ci';
  id: string;
}

/** The neutral service record exchanged with clients across all supervisor kinds. */
export interface ServiceRecord {
  name: string;
  exec: ServiceExec;
  cwd?: string;
  user?: string;
  /** Secret environment entries only (stored as `{ "$secret": "..." }`). */
  env?: Record<string, unknown>;
  /** Plain environment entries restricted to names listed in plugin `plainEnv`. */
  plainEnv?: Record<string, string>;
  restart?: ServiceRestart;
  dependsOn?: ServiceDependency[];
  health?: ServiceHealth;
  schedule?: ServiceSchedule;
  memory?: ServiceMemory;
  stop?: ServiceStop;
  reload?: ServiceReload;
  boot?: boolean;
  /** Optional unit type hint (e.g. `simple`, `notify`). */
  type?: 'simple' | 'notify' | 'oneshot';
  actions?: ServiceAction[];
  settings?: ServiceSettings;
  owner?: string;
  source?: ServiceSource;
  /** Kept whole by `@ahpd/services`; validated and consumed by a separate deploy plugin. */
  deploy?: Record<string, unknown>;
  /** Optimistic concurrency token (sha256 of last read file, or `"absent"` on create). */
  ifVersion?: string;
  /** Live/read-only fields (`x-ahpd-live: true`). */
  provenance?: ServiceProvenance;
  version?: string;
  appliedVersion?: string;
  pendingApply?: boolean;
  drifted?: boolean;
  driftFields?: string[];
  driftKind?: 'configure' | 'command';
  status?: RuntimeStatus;
  pid?: number;
  restarts?: number;
  startedAt?: string;
  memoryBytes?: number;
  healthResults?: ServiceHealthResults;
}

/** What one supervisor kind supports so unsupported fields are refused by name. */
export interface ServiceKindCapabilities {
  verbs: readonly ServiceLifecycleVerb[];
  editTakesEffect: EditTakesEffect;
  execModes: readonly ('argv' | 'shell' | 'image')[];
  supportsUser: boolean;
  dependsOnConditions: readonly ('started' | 'ready' | 'completed')[];
  supportsSchedule: boolean;
  supportsMemory: boolean;
  supportsLogs: boolean;
  supportsBoot: boolean;
  supportsSecrets: boolean;
  minVersion?: string;
}

/** Drift state computed for one row relative to its last accepted snapshot. */
export interface ServiceDrift {
  drifted: boolean;
  /** Current on-disk revision sha256. */
  revision: string;
  /** Names of fields changed on disk, or `['unclassified']` when unclassifiable. */
  fields: string[];
  /** Highest grant level required to accept this drift. */
  requiredGrant: 'service:configure' | 'service:command';
  /** True when the unit exists on disk with no accepted sidecar yet (adoption). */
  unadopted?: boolean;
  /** Human-readable summary for alerts and change log. */
  summary?: string;
}

/** One row returned by a supervisor kind adapter. */
export interface ServiceAdapterRow {
  id: string;
  record: ServiceRecord;
  provenance: ServiceProvenance;
  /** sha256 of the unit file currently on disk. */
  revision: string;
  /** sha256 of the unit revision currently loaded in the supervisor, when tracked. */
  appliedRevision?: string;
  /** True when saved changes on disk wait for an explicit apply or restart. */
  pendingApply?: boolean;
  drift: ServiceDrift;
}

/** Live runtime reading returned by a supervisor kind adapter. */
export interface ServiceLiveReading {
  status: RuntimeStatus;
  /** True when the supervisor currently holds this service loaded (even if idle/scheduled). */
  loaded?: boolean;
  pid?: number;
  restarts?: number;
  startedAt?: string;
  memoryBytes?: number;
  /** True when the supervisor gave up restarting this unit. */
  gaveUp?: boolean;
  /** True when the unit was OOM-killed by the kernel/supervisor. */
  oomKilled?: boolean;
  processId?: string;
}

/** Outcome of saving a record to disk and applying it to the supervisor. */
export interface ServiceWriteResult {
  revision: string;
  /** Names of other managed units that had unaccepted drift when a manager-wide reload ran. */
  reloadedDriftedUnits?: string[];
}

/** Supervisor availability & version status checked at startup and on writes. */
export interface SupervisorStatus {
  reachable: boolean;
  version?: string;
  watchOnly?: boolean;
  reason?: string;
}

/**
 * Contract implemented by each supervisor kind adapter.
 *
 * `src/core/` interacts with every supervisor strictly through this interface.
 */
export interface ServiceKindAdapter {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly icon?: string;
  readonly capabilities: ServiceKindCapabilities;

  /** Check supervisor availability and version (used at startup and before writes). */
  checkSupervisor(): Promise<SupervisorStatus>;

  /**
   * Optional kind-specific readiness/opt-in guard before mutating, starting,
   * or adopting rows. Return an error message string to refuse, or `undefined`
   * when allowed.
   */
  guardExecution?(operation: string, rowName: string): string | undefined;

  /**
   * Optional kind-specific record validator called before writing a row so
   * supervisor-specific field limits are refused by name with `INVALID_PARAMS`.
   */
  validateRecord?(record: ServiceRecord, previous?: ServiceRecord): void;

  /** List every service row this kind knows about. */
  listRows(): Promise<ServiceAdapterRow[]>;

  /** Read one service row by name, or `undefined` if absent. */
  readRow(name: string): Promise<ServiceAdapterRow | undefined>;

  /** Read cached or fresh drift for one row. */
  readDrift(name: string, fresh?: boolean): Promise<ServiceDrift | undefined>;

  /** Write a new or updated service record to disk (and apply if `editTakesEffect === 'apply'`). */
  writeRow(record: ServiceRecord, previous: ServiceAdapterRow | undefined): Promise<ServiceWriteResult>;

  /** Remove a service's unit/timer files and sidecar from disk. */
  removeRow(name: string): Promise<void>;

  /** Accept on-disk drift at `expectedRevision` and persist the sidecar without restarting. */
  acceptDrift(name: string, expectedRevision: string): Promise<ServiceAdapterRow>;

  /** Read live state for one row. */
  readLive(row: ServiceAdapterRow): Promise<ServiceLiveReading>;

  /** Batch read live state for multiple rows (single supervisor round-trip). */
  readLiveBatch(rows: readonly ServiceAdapterRow[]): Promise<Map<string, ServiceLiveReading>>;

  /** Run a lifecycle verb (`start`, `stop`, `restart`, `reload`, `apply`, `enable`, `disable`). */
  runVerb(verb: 'start' | 'stop' | ServiceLifecycleVerb, row: ServiceAdapterRow): Promise<void>;

  /** Read bounded log lines for a row (max 1000 lines). */
  readLogs(name: string, lines: number): Promise<string[]>;

  /** Optional cleanup when the plugin unloads. */
  close?(): Promise<void> | void;
}

/** Registration mode for read/default-on agent tools (`on`, `optIn`, or `off`). */
export type ToolsReadMode = 'on' | 'optIn' | 'off';

/** Registration mode for mutating agent tools (`optIn` or `off`; never always `on`). */
export type ToolsWriteMode = 'optIn' | 'off';

/** Normalized `tools` plugin option for `@ahpd/services`. */
export interface ServicesToolsOptions {
  read: ToolsReadMode;
  write: ToolsWriteMode;
}

/** Normalized kind-agnostic plugin options for `@ahpd/services`. */
export interface ServicesOptions {
  machine: string;
  kinds?: string[];
  plainEnv: string[];
  remoteCommands: boolean;
  allowedUsers: string[];
  changeLog: string;
  checkEveryMs: number;
  tools?: ServicesToolsOptions;
}

/** Action runtime context passed from core to action execution. */
export interface ActionRunContext {
  row: ServiceRecord;
  action: ServiceAction;
  input: Record<string, unknown>;
  caller?: OperationCaller;
  work?: ProcessWork;
}

/** Live action process store surface exposed as `ListProcesses`. */
export interface ActionProcessTracker {
  list(reader: unknown): ListProcess[];
  read(id: string, reader: unknown): ListProcess | undefined;
  stop(id: string): void;
  track(rowName: string, actionId: string, work: ProcessWork, abort: AbortController): {
    appendLine(line: string): void;
    finish(lifecycle: 'completed' | 'failed' | 'stopped', error?: string): void;
  };
}

/** Helper to turn `ServiceLiveReading` + optional health/provenance into SDK `RuntimeState`. */
export const toRuntimeState = (
  live: ServiceLiveReading,
  extra?: Partial<Record<string, unknown>>,
): RuntimeState => ({
  status: live.status,
  ...(live.processId === undefined ? {} : { processId: live.processId }),
  fields: {
    status: live.status,
    ...(live.pid === undefined ? {} : { pid: live.pid }),
    ...(live.restarts === undefined ? {} : { restarts: live.restarts }),
    ...(live.startedAt === undefined ? {} : { startedAt: live.startedAt }),
    ...(live.memoryBytes === undefined ? {} : { memoryBytes: live.memoryBytes }),
    ...extra,
  },
});
