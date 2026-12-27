/**
 * Field-level authorization, capability checks, `remoteCommands`, `env` /
 * `plainEnv` validation, and optimistic concurrency (`ifVersion`) for
 * `@ahpd/services`.
 *
 * Kind-agnostic: never names any supervisor kind.
 */

import { fromEnvRef, isRecord, RpcError, secretRef } from '@ahpd/sdk';
import type { Grant, OperationCaller } from '@ahpd/sdk';
import {
  ABSOLUTE_PATH_RE,
  ENV_VAR_RE,
  SCHEDULE_CRON_RE,
  SCHEDULE_INTERVAL_RE,
  SCHEDULE_TIMEZONE_RE,
  SERVICE_NAME_RE,
  SIGNAL_RE,
} from './schema.js';
import type {
  ServiceAction,
  ServiceHealth,
  ServiceKindCapabilities,
  ServiceRecord,
  ServicesOptions,
} from './types.js';

export const INVALID_PARAMS = -32602;
export const DENIED = -32009;
export const CONFLICT = -32010;

const UNSAFE_PREFIX_RE = /[/\\\s\u0000-\u001f\u007f]/u;

/** Strict POSIX username: lowercase letters/digits/underscore/hyphen, no numeric-only UIDs. */
export const POSIX_USERNAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/u;

/**
 * Validate a target OS username against strict POSIX syntax, unconditional
 * `root` refusal, and file-only `allowedUsers`.
 */
export const validateOsUser = (user: unknown, allowedUsers: readonly string[]): string => {
  if (typeof user !== 'string' || user.length === 0) {
    throw new RpcError(INVALID_PARAMS, 'user must be a non-empty POSIX username');
  }
  if (/[\u0000-\u001f\u007f]/u.test(user) || !POSIX_USERNAME_RE.test(user)) {
    throw new RpcError(
      INVALID_PARAMS,
      `user ${JSON.stringify(user)} must be a strict lowercase POSIX username (numeric UIDs and special characters are refused)`,
    );
  }
  if (user === 'root') {
    throw new RpcError(DENIED, 'user "root" is never allowed for managed services');
  }
  if (!allowedUsers.includes(user)) {
    throw new RpcError(
      DENIED,
      `user "${user}" is refused unless listed in allowedUsers under @ahpd/services in config.json`,
    );
  }
  return user;
};

/**
 * Validate a managed filename prefix.
 * Refuses non-strings, empty strings, `/`, `\`, `..`, `.`, whitespace, and
 * ASCII control characters so a bad prefix can never escape its managed directory.
 */
export const validateSafePrefix = (value: unknown, optionName: string): string => {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${optionName} must be a non-empty string`);
  }
  if (value === '.' || value.includes('..') || UNSAFE_PREFIX_RE.test(value)) {
    throw new Error(
      `${optionName} (${JSON.stringify(value)}) must not contain '/', '\\', '..', whitespace, or control characters`,
    );
  }
  return value;
};

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Row-aware grant check: accepts either unscoped `<grant>` or row-narrowed `<grant>:<rowKey>`. */
export const hasRowGrant = (
  caller: OperationCaller | undefined,
  grant: Grant,
  rowKey: string,
): boolean => {
  if (caller === undefined || caller.can === undefined) return true;
  if (caller.can(grant)) return true;
  return caller.can(`${grant}:${rowKey}` as Grant);
};

/** Require a row-aware grant on `rowKey`, throwing `DENIED` if missing. */
export const requireRowGrant = (
  caller: OperationCaller | undefined,
  grant: Grant,
  rowKey: string,
  why?: string,
): void => {
  if (hasRowGrant(caller, grant, rowKey)) return;
  const suffix = why === undefined ? '' : ` (${why})`;
  throw new RpcError(DENIED, `${caller?.id ?? 'caller'} lacks ${grant} on ${rowKey}${suffix}`);
};

/**
 * Enforce file-only `remoteCommands` for every caller, including root.
 * Error message states both ways to change commands.
 */
export const requireRemoteCommands = (options: ServicesOptions, operation: string): void => {
  if (options.remoteCommands) return;
  throw new RpcError(
    DENIED,
    `${operation} changes command fields, which is refused while remoteCommands is false. Edit the unit file on this machine and run accept, or set "remoteCommands": true in config.json.`,
  );
};

/** Return the set of property names declared in `record.settings.schema.properties`. */
const declaredSettingKeys = (record: ServiceRecord | undefined): Set<string> => {
  const schema = record?.settings?.schema;
  const props = isRecord(schema) && isRecord(schema['properties']) ? schema['properties'] : undefined;
  return new Set(props === undefined ? [] : Object.keys(props));
};

/** Check whether a health object contains any `exec` check. */
const hasExecHealth = (health: ServiceHealth | undefined): boolean => {
  if (health === undefined) return false;
  return health.startup?.kind === 'exec'
    || health.readiness?.kind === 'exec'
    || health.liveness?.kind === 'exec';
};

/** Check whether two health objects differ on any `exec` probe. */
const execHealthChanged = (next: ServiceHealth | undefined, prev: ServiceHealth | undefined): boolean => {
  for (const key of ['startup', 'readiness', 'liveness'] as const) {
    const a = next?.[key];
    const b = prev?.[key];
    if (deepEqual(a, b)) continue;
    if (a?.kind === 'exec' || b?.kind === 'exec') return true;
  }
  return false;
};

/** Check whether `env` or `settings.values` contains any `{ fromEnv }` reference. */
const findFromEnvPath = (record: Record<string, unknown>): string | undefined => {
  const scan = (val: unknown, path: string): string | undefined => {
    if (fromEnvRef(val) !== undefined) return path;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        const hit = scan(val[i], `${path}.${i}`);
        if (hit !== undefined) return hit;
      }
      return undefined;
    }
    if (isRecord(val)) {
      for (const [k, v] of Object.entries(val)) {
        const hit = scan(v, path === '' ? k : `${path}.${k}`);
        if (hit !== undefined) return hit;
      }
    }
    return undefined;
  };
  if (record['env'] !== undefined) {
    const hit = scan(record['env'], 'env');
    if (hit !== undefined) return hit;
  }
  const settings = isRecord(record['settings']) ? record['settings'] : undefined;
  if (settings !== undefined && settings['values'] !== undefined) {
    const hit = scan(settings['values'], 'settings.values');
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/** Check whether `record` carries any secret references in `env` or `settings.values`. */
export const hasAnySecrets = (record: ServiceRecord): boolean => {
  if (record.env !== undefined && Object.keys(record.env).length > 0) return true;
  const vals = record.settings?.values;
  if (isRecord(vals)) {
    for (const one of Object.values(vals)) {
      if (secretRef(one) !== undefined) return true;
    }
  }
  return false;
};

/**
 * Validate services' own unit limits on `env` and `plainEnv`:
 * - refuse `{ fromEnv }` references (units cannot read the daemon's environment),
 * - refuse secrets on non-host-owned instances,
 * - enforce valid env var names,
 * - enforce `plainEnv` keys belong to the plugin's `plainEnv` option,
 * - refuse any variable name present in both `env` and `plainEnv`.
 */
export const validateEnvRules = (
  record: ServiceRecord,
  options: ServicesOptions,
  instanceOwner?: string,
): void => {
  const fromEnvAt = findFromEnvPath(record as unknown as Record<string, unknown>);
  if (fromEnvAt !== undefined) {
    throw new RpcError(
      INVALID_PARAMS,
      `${fromEnvAt} uses { fromEnv }, which services refuse because supervised units cannot read the daemon's environment; store the value in the vault instead.`,
    );
  }
  if (instanceOwner !== undefined && instanceOwner !== 'host' && hasAnySecrets(record)) {
    throw new RpcError(
      INVALID_PARAMS,
      `Secrets on person- or team-owned instances (${instanceOwner}) are refused because vault exec implies host: secrets only.`,
    );
  }

  const allowedPlain = new Set(options.plainEnv);
  const envKeys = new Set<string>();
  if (record.env !== undefined) {
    for (const key of Object.keys(record.env)) {
      if (!ENV_VAR_RE.test(key)) {
        throw new RpcError(INVALID_PARAMS, `env.${key} is not a valid environment variable name`);
      }
      envKeys.add(key);
    }
  }
  if (record.plainEnv !== undefined) {
    for (const [key, val] of Object.entries(record.plainEnv)) {
      if (!ENV_VAR_RE.test(key)) {
        throw new RpcError(INVALID_PARAMS, `plainEnv.${key} is not a valid environment variable name`);
      }
      if (typeof val !== 'string') {
        throw new RpcError(INVALID_PARAMS, `plainEnv.${key} must be a string`);
      }
      if (!allowedPlain.has(key)) {
        throw new RpcError(
          INVALID_PARAMS,
          `plainEnv.${key} is not listed in the plugin's plainEnv option; add "${key}" to plainEnv in config.json or store it as a secret in env`,
        );
      }
      if (envKeys.has(key)) {
        throw new RpcError(
          INVALID_PARAMS,
          `Environment variable ${key} cannot appear in both env and plainEnv`,
        );
      }
    }
  }
};

/** Validate declared row actions: argv-only exec (no shell) or localhost http, valid ids and grants. */
export const validateActions = (actions: readonly ServiceAction[] | undefined): void => {
  if (actions === undefined) return;
  const seen = new Set<string>();
  for (const action of actions) {
    if (!SERVICE_NAME_RE.test(action.id)) {
      throw new RpcError(INVALID_PARAMS, `action id ${JSON.stringify(action.id)} is not valid`);
    }
    if (seen.has(action.id)) {
      throw new RpcError(INVALID_PARAMS, `duplicate action id ${action.id}`);
    }
    seen.add(action.id);
    const hasExec = action.exec !== undefined;
    const hasHttp = action.http !== undefined;
    if (hasExec === hasHttp) {
      throw new RpcError(INVALID_PARAMS, `action ${action.id} must declare exactly one of exec or http`);
    }
    if (hasExec) {
      const raw = action.exec as Record<string, unknown>;
      if ('shell' in raw && raw['shell'] !== undefined) {
        throw new RpcError(INVALID_PARAMS, `action ${action.id} may not use a shell; use exec.argv instead`);
      }
      if (!Array.isArray(action.exec!.argv) || action.exec!.argv.length === 0 || action.exec!.argv.some((a) => typeof a !== 'string')) {
        throw new RpcError(INVALID_PARAMS, `action ${action.id} exec.argv must be a non-empty list of strings`);
      }
    }
    if (hasHttp) {
      if (!action.http!.path.startsWith('/')) {
        throw new RpcError(INVALID_PARAMS, `action ${action.id} http.path must start with /`);
      }
    }
    if (action.grant !== undefined) {
      if (!action.grant.startsWith('service:') || action.grant.includes('*')) {
        throw new RpcError(INVALID_PARAMS, `action ${action.id} grant must be a concrete service:<operation> grant`);
      }
    }
  }
};

/** Validate a service record against what a supervisor kind supports, refusing unsupported fields by name. */
export const validateCapabilities = (
  record: ServiceRecord,
  capabilities: ServiceKindCapabilities,
  kindName: string,
  options: ServicesOptions,
  currentOsUser: string,
  previous?: ServiceRecord,
): void => {
  if (!SERVICE_NAME_RE.test(record.name)) {
    throw new RpcError(INVALID_PARAMS, `service name ${JSON.stringify(record.name)} is not valid`);
  }
  const hasArgv = Array.isArray(record.exec?.argv) && record.exec.argv.length > 0;
  const hasShell = typeof record.exec?.shell === 'string' && record.exec.shell.length > 0;
  if (hasArgv === hasShell) {
    throw new RpcError(INVALID_PARAMS, 'exec must set exactly one of argv or shell');
  }
  if (hasArgv && !capabilities.execModes.includes('argv')) {
    throw new RpcError(INVALID_PARAMS, `kind ${kindName} does not support exec.argv`);
  }
  if (hasShell && !capabilities.execModes.includes('shell')) {
    throw new RpcError(INVALID_PARAMS, `kind ${kindName} does not support exec.shell`);
  }
  if (record.cwd !== undefined) {
    const unchanged = previous !== undefined && record.cwd === previous.cwd;
    if (
      typeof record.cwd !== 'string'
      || /[\u0000-\u001f\u007f]/u.test(record.cwd)
      || (!unchanged && !ABSOLUTE_PATH_RE.test(record.cwd))
    ) {
      throw new RpcError(INVALID_PARAMS, 'cwd must be an absolute path with no control characters');
    }
  }
  if (record.user !== undefined) {
    if (!capabilities.supportsUser) {
      throw new RpcError(
        INVALID_PARAMS,
        `kind ${kindName} does not support the user field (omit user to run under the supervisor's OS user once allowed in allowedUsers)`,
      );
    }
    validateOsUser(record.user, options.allowedUsers);
  }
  if (record.dependsOn !== undefined) {
    for (const dep of record.dependsOn) {
      if (typeof dep.name !== 'string' || !SERVICE_NAME_RE.test(dep.name)) {
        throw new RpcError(
          INVALID_PARAMS,
          `dependsOn name ${JSON.stringify(dep.name)} is not a valid service name`,
        );
      }
      if (!capabilities.dependsOnConditions.includes(dep.condition)) {
        throw new RpcError(
          INVALID_PARAMS,
          `kind ${kindName} does not support dependsOn condition "${dep.condition}" (supported: ${capabilities.dependsOnConditions.join(', ')})`,
        );
      }
    }
  }
  if (record.schedule !== undefined) {
    if (!capabilities.supportsSchedule) {
      throw new RpcError(INVALID_PARAMS, `kind ${kindName} does not support schedule`);
    }
    const hasCron = typeof record.schedule.cron === 'string' && record.schedule.cron.length > 0;
    const hasInterval = typeof record.schedule.interval === 'string' && record.schedule.interval.length > 0;
    if (hasCron === hasInterval) {
      throw new RpcError(INVALID_PARAMS, 'schedule must set exactly one of cron or interval');
    }
    if (record.schedule.cron !== undefined && !SCHEDULE_CRON_RE.test(record.schedule.cron)) {
      throw new RpcError(INVALID_PARAMS, 'schedule.cron contains invalid characters');
    }
    if (record.schedule.interval !== undefined && !SCHEDULE_INTERVAL_RE.test(record.schedule.interval)) {
      throw new RpcError(INVALID_PARAMS, 'schedule.interval contains invalid characters');
    }
    if (record.schedule.timezone !== undefined && !SCHEDULE_TIMEZONE_RE.test(record.schedule.timezone)) {
      throw new RpcError(INVALID_PARAMS, 'schedule.timezone contains invalid characters');
    }
  }
  if (record.memory !== undefined && !capabilities.supportsMemory) {
    throw new RpcError(INVALID_PARAMS, `kind ${kindName} does not support memory limits`);
  }
  if (record.boot !== undefined && !capabilities.supportsBoot) {
    throw new RpcError(INVALID_PARAMS, `kind ${kindName} does not support boot`);
  }
  if (hasAnySecrets(record) && !capabilities.supportsSecrets) {
    throw new RpcError(INVALID_PARAMS, `kind ${kindName} does not support vault secrets`);
  }
  if (record.health !== undefined) {
    for (const probe of ['startup', 'readiness', 'liveness'] as const) {
      const check = record.health[probe];
      if (check === undefined) continue;
      if (check.kind === 'http' && (typeof check.url !== 'string' || !/^https?:\/\//u.test(check.url))) {
        throw new RpcError(INVALID_PARAMS, `health.${probe}.url must be an http:// or https:// URL`);
      }
      if (check.kind === 'exec' && (!Array.isArray(check.argv) || check.argv.length === 0)) {
        throw new RpcError(INVALID_PARAMS, `health.${probe}.argv must be a non-empty list of strings`);
      }
    }
  }
  if (record.stop?.signal !== undefined && (typeof record.stop.signal !== 'string' || !SIGNAL_RE.test(record.stop.signal))) {
    throw new RpcError(INVALID_PARAMS, `stop.signal ${JSON.stringify(record.stop.signal)} is not a valid signal name`);
  }
  if (record.reload !== undefined) {
    const hasSig = typeof record.reload.signal === 'string' && record.reload.signal.length > 0;
    const hasReloadArgv = Array.isArray(record.reload.argv) && record.reload.argv.length > 0;
    if (hasSig === hasReloadArgv) {
      throw new RpcError(INVALID_PARAMS, 'reload must set exactly one of signal or argv');
    }
    if (hasSig && !SIGNAL_RE.test(record.reload.signal!)) {
      throw new RpcError(INVALID_PARAMS, `reload.signal ${JSON.stringify(record.reload.signal)} is not a valid signal name`);
    }
  }
  validateActions(record.actions);
};

export interface ClassifiedChanges {
  changedFields: string[];
  needsConfigure: boolean;
  needsCommand: boolean;
  commandReasons: string[];
}

/**
 * Classify which fields changed between `prev` (undefined on create) and `next`,
 * determining whether `service:configure`, `service:command` (+ `remoteCommands`),
 * or both are required.
 */
export const classifyChanges = (
  next: ServiceRecord,
  prev: ServiceRecord | undefined,
): ClassifiedChanges => {
  const changedFields: string[] = [];
  const commandReasons: string[] = [];
  let needsConfigure = false;
  let needsCommand = false;

  if (prev === undefined) {
    changedFields.push('exec');
    needsCommand = true;
    commandReasons.push('creating a service sets exec');
    if (next.restart !== undefined || next.schedule !== undefined || next.dependsOn !== undefined
      || next.memory !== undefined || next.stop !== undefined || next.boot !== undefined
      || next.plainEnv !== undefined || next.env !== undefined || next.settings?.values !== undefined) {
      needsConfigure = true;
    }
    return { changedFields, needsConfigure, needsCommand, commandReasons };
  }

  // Command fields.
  for (const field of ['exec', 'cwd', 'user', 'type', 'actions', 'deploy'] as const) {
    if (!deepEqual(next[field], prev[field])) {
      changedFields.push(field);
      needsCommand = true;
      commandReasons.push(field);
    }
  }

  // Health: exec probes need service:command; http-only probes need service:configure.
  if (!deepEqual(next.health, prev.health)) {
    changedFields.push('health');
    if (execHealthChanged(next.health, prev.health) || hasExecHealth(next.health)) {
      needsCommand = true;
      commandReasons.push('health (exec)');
    } else {
      needsConfigure = true;
    }
  }

  // Reload: argv needs service:command; signal needs service:configure.
  if (!deepEqual(next.reload, prev.reload)) {
    changedFields.push('reload');
    if (next.reload?.argv !== undefined || prev.reload?.argv !== undefined) {
      needsCommand = true;
      commandReasons.push('reload (argv)');
    } else {
      needsConfigure = true;
    }
  }

  // Settings: schema and deliver need service:command; values and onChange need service:configure.
  if (!deepEqual(next.settings, prev.settings)) {
    if (!deepEqual(next.settings?.schema, prev.settings?.schema)) {
      changedFields.push('settings.schema');
      needsCommand = true;
      commandReasons.push('settings.schema');
    }
    if (!deepEqual(next.settings?.deliver, prev.settings?.deliver)) {
      changedFields.push('settings.deliver');
      needsCommand = true;
      commandReasons.push('settings.deliver');
    }
    if (!deepEqual(next.settings?.values, prev.settings?.values)) {
      changedFields.push('settings.values');
      needsConfigure = true;
    }
    if (!deepEqual(next.settings?.onChange, prev.settings?.onChange)) {
      changedFields.push('settings.onChange');
      needsConfigure = true;
    }
  }

  // Env secrets: adding a new key not already on the row and not declared in settings.schema needs service:command;
  // rotating/removing existing keys or setting declared keys needs service:configure.
  if (!deepEqual(next.env, prev.env)) {
    changedFields.push('env');
    const prevEnvKeys = new Set(Object.keys(prev.env ?? {}));
    const settingKeys = declaredSettingKeys(prev);
    const addedUndeclared = Object.keys(next.env ?? {}).filter(
      (k) => !prevEnvKeys.has(k) && !settingKeys.has(k),
    );
    if (addedUndeclared.length > 0) {
      needsCommand = true;
      commandReasons.push(`new env keys (${addedUndeclared.join(', ')})`);
    } else {
      needsConfigure = true;
    }
  }

  // Configure fields.
  for (const field of ['plainEnv', 'restart', 'dependsOn', 'schedule', 'memory', 'stop', 'boot', 'owner', 'source'] as const) {
    if (!deepEqual(next[field], prev[field])) {
      changedFields.push(field);
      needsConfigure = true;
    }
  }

  return { changedFields, needsConfigure, needsCommand, commandReasons };
};

/** Enforce optimistic concurrency `ifVersion` token. */
export const checkIfVersion = (
  operation: 'create' | 'update' | 'configure' | 'setCommand' | 'accept',
  ifVersion: string | undefined,
  currentRevision: string | undefined,
): void => {
  if (operation === 'create') {
    if (ifVersion !== undefined && ifVersion !== 'absent') {
      throw new RpcError(INVALID_PARAMS, `create takes ifVersion "absent" (or omitted), got ${JSON.stringify(ifVersion)}`);
    }
    return;
  }
  if (operation === 'accept') {
    if (typeof ifVersion !== 'string' || ifVersion === '') {
      throw new RpcError(INVALID_PARAMS, 'accept requires ifVersion naming the exact drifted revision');
    }
    if (ifVersion !== currentRevision) {
      throw new RpcError(CONFLICT, `ifVersion mismatch: expected ${currentRevision ?? '(none)'}, got ${ifVersion}`);
    }
    return;
  }
  if (ifVersion !== undefined && ifVersion !== currentRevision) {
    throw new RpcError(CONFLICT, `ifVersion mismatch: file changed on disk (current ${currentRevision ?? '(none)'}, got ${ifVersion})`);
  }
};
