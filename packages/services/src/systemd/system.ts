/**
 * Opt-in `systemd-system` `ServiceKindAdapter` for cross-user Linux system
 * units managed through the narrow root-owned `ahpd-systemd-helper` via
 * `sudo -n`.
 *
 * - Off by default (only registered when `"systemd-system"` is listed in `kinds`).
 * - Leaves existing `systemd` (`--user`) units completely untouched.
 * - Requires an explicit non-root POSIX `user` listed in file-only `allowedUsers`
 *   on every row (and refuses `root` / UID 0 unconditionally).
 * - Delivers secrets as plain `LoadCredential=<VAR>:<credentialsDir>/<name>/<VAR>`
 *   files written via helper `stdin` (dir `0700`, files `0600`, `root:root`),
 *   read natively by the service from `$CREDENTIALS_DIRECTORY/<VAR>`.
 * - Refuses `exec` actions, `exec` health probes, and `settings.deliver.file`.
 * - Runs read-only `systemctl show` and `journalctl -u` directly without `sudo`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { RpcError } from '@ahpd/sdk';
import type { PluginHost } from '@ahpd/sdk';
import { CONFLICT, DENIED, INVALID_PARAMS, validateOsUser, validateSafePrefix } from '../core/policy.js';
import type {
  ServiceAdapterRow,
  ServiceDrift,
  ServiceKindAdapter,
  ServiceKindCapabilities,
  ServiceLifecycleVerb,
  ServiceLiveReading,
  ServiceRecord,
  ServicesOptions,
  ServiceWriteResult,
  SupervisorStatus,
} from '../core/types.js';
import {
  classifyUnitDrift,
  readSidecar,
  removeSidecar,
  writeSidecar,
  type SystemdSidecar,
} from './sidecar.js';
import {
  defaultRunCommand,
  readSystemUnitLogs,
  showSystemBatch,
  type RunCommand,
} from './systemctl.js';
import {
  collectUnitEnv,
  parseServiceUnit,
  renderServiceUnit,
  renderTimerUnit,
  serviceNameFromUnitFile,
  sha256,
  unitFileName,
  type ParsedUnit,
} from './units.js';

export const DEFAULT_SYSTEMD_SYSTEM_PREFIX = 'ahpd-sys-';
export const DEFAULT_SYSTEMD_SYSTEM_UNIT_DIR = '/etc/systemd/system';
export const DEFAULT_SYSTEMD_SYSTEM_CREDENTIALS_DIR = '/var/lib/ahpd/credentials';
export const DEFAULT_SYSTEMD_SYSTEM_HELPER_PATH = '/usr/local/libexec/ahpd-systemd-helper';
export const MIN_SYSTEMD_SYSTEM_VERSION = 247;

export const SYSTEMD_SYSTEM_CAPABILITIES: ServiceKindCapabilities = {
  verbs: ['restart', 'reload', 'apply', 'enable', 'disable'],
  editTakesEffect: 'apply',
  execModes: ['argv', 'shell'],
  supportsUser: true,
  dependsOnConditions: ['started', 'completed'],
  supportsSchedule: true,
  supportsMemory: true,
  supportsLogs: true,
  supportsBoot: true,
  supportsSecrets: true,
  minVersion: String(MIN_SYSTEMD_SYSTEM_VERSION),
};

const validateAbsPathOption = (value: unknown, optionName: string): string => {
  if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/u.test(value) || !isAbsolute(value)) {
    throw new Error(`${optionName} (${JSON.stringify(value)}) must be an absolute path with no control characters`);
  }
  return value.replace(/\/+$/u, '') || '/';
};

const recordFromParsedSystem = (
  name: string,
  parsed: ParsedUnit,
  sidecar: SystemdSidecar | undefined,
): ServiceRecord => {
  // Preserve `{ "$secret": "<ref>" }` mappings from sidecar for credentials still declared in the unit.
  const envFromSidecar: Record<string, { $secret: string }> = {};
  if (parsed.credentials !== undefined && sidecar !== undefined) {
    const prevEnv = sidecar.record.env ?? {};
    for (const key of Object.keys(parsed.credentials)) {
      const held = prevEnv[key];
      if (held !== undefined && typeof held === 'object' && held !== null && '$secret' in held) {
        envFromSidecar[key] = held as { $secret: string };
      }
    }
  }
  const base: ServiceRecord = sidecar !== undefined
    ? {
        ...sidecar.record,
        name,
        exec: parsed.exec,
        ...(parsed.user === undefined ? {} : { user: parsed.user }),
        ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
        ...(Object.keys(envFromSidecar).length === 0 ? {} : { env: envFromSidecar }),
        ...(Object.keys(parsed.plainEnv).length === 0 ? {} : { plainEnv: parsed.plainEnv }),
        ...(parsed.restart === undefined ? {} : { restart: parsed.restart }),
        ...(parsed.dependsOn === undefined ? {} : { dependsOn: parsed.dependsOn }),
        ...(parsed.memory === undefined ? {} : { memory: parsed.memory }),
        ...(parsed.stop === undefined ? {} : { stop: parsed.stop }),
        ...(parsed.reload === undefined ? {} : { reload: parsed.reload }),
        boot: parsed.boot,
        ...(parsed.type === undefined ? {} : { type: parsed.type }),
      }
    : {
        name,
        exec: parsed.exec,
        ...(parsed.user === undefined ? {} : { user: parsed.user }),
        ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
        ...(Object.keys(parsed.plainEnv).length === 0 ? {} : { plainEnv: parsed.plainEnv }),
        ...(parsed.restart === undefined ? {} : { restart: parsed.restart }),
        ...(parsed.dependsOn === undefined ? {} : { dependsOn: parsed.dependsOn }),
        ...(parsed.memory === undefined ? {} : { memory: parsed.memory }),
        ...(parsed.stop === undefined ? {} : { stop: parsed.stop }),
        ...(parsed.reload === undefined ? {} : { reload: parsed.reload }),
        boot: parsed.boot,
        ...(parsed.type === undefined ? {} : { type: parsed.type }),
      };
  if (Object.keys(envFromSidecar).length === 0) delete base.env;
  return base;
};

export interface SystemdSystemKindOptions {
  host: PluginHost;
  configDir: string;
  options: ServicesOptions;
  unitDir?: string;
  credentialsDir?: string;
  prefix?: string;
  helperPath?: string;
  /** Optional check to prevent row-name collisions with sibling kinds (e.g. `systemd` user kind). */
  hasSiblingRow?: (name: string) => boolean;
  runCommand?: RunCommand;
}

export function createSystemdSystemKind(cfg: SystemdSystemKindOptions): ServiceKindAdapter {
  const { host, configDir, options } = cfg;
  const unitDir = cfg.unitDir !== undefined
    ? validateAbsPathOption(cfg.unitDir, 'systemdSystem.unitDir')
    : DEFAULT_SYSTEMD_SYSTEM_UNIT_DIR;
  const credentialsDir = cfg.credentialsDir !== undefined
    ? validateAbsPathOption(cfg.credentialsDir, 'systemdSystem.credentialsDir')
    : DEFAULT_SYSTEMD_SYSTEM_CREDENTIALS_DIR;
  const prefix = cfg.prefix !== undefined
    ? validateSafePrefix(cfg.prefix, 'systemdSystem.prefix')
    : DEFAULT_SYSTEMD_SYSTEM_PREFIX;
  const helperPath = cfg.helperPath !== undefined
    ? validateAbsPathOption(cfg.helperPath, 'systemdSystem.helperPath')
    : DEFAULT_SYSTEMD_SYSTEM_HELPER_PATH;
  const sidecarDir = join(configDir, 'services', 'systemd-system');
  const run = cfg.runCommand ?? defaultRunCommand;

  const invokeHelper = async (args: string[], stdin?: string | Buffer): Promise<{ stdout: string; stderr: string }> => {
    const res = await run('sudo', ['-n', helperPath, ...args], stdin);
    if (res.code !== 0) {
      const detail = res.stderr.trim() || res.stdout.trim() || `exit code ${String(res.code)}`;
      throw new Error(`ahpd-systemd-helper ${args[0] ?? ''} failed: ${detail}`);
    }
    return { stdout: res.stdout, stderr: res.stderr };
  };

  const readUnitRow = (name: string): ServiceAdapterRow | undefined => {
    const file = join(unitDir, unitFileName(prefix, name));
    if (!existsSync(file)) return undefined;
    const text = readFileSync(file, 'utf8');
    const sidecar = readSidecar(sidecarDir, name);
    let parsed: ParsedUnit | undefined;
    try {
      parsed = parseServiceUnit(text, prefix);
    } catch {
      parsed = undefined;
    }
    const drift = classifyUnitDrift(text, parsed, sidecar);
    const record: ServiceRecord = parsed !== undefined
      ? recordFromParsedSystem(name, parsed, sidecar)
      : (sidecar?.record ?? { name, exec: { argv: ['(unparseable)'] } });

    return {
      id: name,
      record,
      provenance: 'owned',
      revision: sha256(text),
      drift,
    };
  };

  const listManagedNames = (): string[] => {
    if (!existsSync(unitDir)) return [];
    const names: string[] = [];
    for (const entry of readdirSync(unitDir)) {
      const name = serviceNameFromUnitFile(prefix, entry);
      if (name !== undefined) names.push(name);
    }
    return names.sort();
  };

  /**
   * Verify every secret reference on `record` (own-row `host:service/<name>/*`
   * or explicit `vaultBindingAllows('service:<name>', ref)`), read its value
   * from the live vault via `host.secret`, pipe it to the root helper via
   * `stdin` (never argv or logs), and prune any removed credential files.
   */
  const syncCredentials = async (record: ServiceRecord): Promise<void> => {
    const { secretRefs } = collectUnitEnv(record);
    const ownPrefix = `host:service/${record.name}/`;
    const keepVars: string[] = [];

    for (const [varName, ref] of secretRefs) {
      if (!ref.startsWith(ownPrefix)) {
        const allowed = (await host.vaultBindingAllows?.(`service:${record.name}`, ref)) === true;
        if (!allowed) {
          throw new RpcError(
            DENIED,
            `secret ${ref} is not bound to service:${record.name}; run: ahpd vault bind service:${record.name} ${ref}`,
          );
        }
      }
      const value = await host.secret(ref);
      await invokeHelper(['write-cred', record.name, varName], value);
      keepVars.push(varName);
    }

    await invokeHelper(['prune-creds', record.name, ...keepVars]);
  };

  return {
    name: 'systemd-system',
    title: 'systemd system service',
    description: 'Managed cross-user systemd system units using LoadCredential= via ahpd-systemd-helper.',
    icon: 'server-process',
    capabilities: SYSTEMD_SYSTEM_CAPABILITIES,

    async checkSupervisor(): Promise<SupervisorStatus> {
      const res = await run('sudo', ['-n', helperPath, 'check']);
      let parsed: { ok?: boolean; version?: string; errors?: string[] } | undefined;
      try {
        parsed = JSON.parse(res.stdout) as { ok?: boolean; version?: string; errors?: string[] };
      } catch {
        parsed = undefined;
      }
      if (res.code === 0 && parsed?.ok === true) {
        return {
          reachable: true,
          ...(parsed.version === undefined ? {} : { version: parsed.version }),
        };
      }
      const errors = parsed?.errors?.filter((e) => e.length > 0) ?? [];
      const reasonText = errors.length > 0
        ? errors.join('; ')
        : res.stderr.trim() || res.stdout.trim() || `sudo -n ${helperPath} check exited with code ${String(res.code)}`;
      return {
        reachable: false,
        ...(parsed?.version === undefined ? {} : { version: parsed.version }),
        reason: reasonText,
      };
    },

    guardExecution(operation: string, rowName: string): string | undefined {
      if (options.allowedUsers.length === 0) {
        return `Refusing ${operation} on "${rowName}": systemd-system requires dedicated non-root OS users listed in "allowedUsers" under @ahpd/services in config.json.`;
      }
      if (operation === 'create') return undefined;
      const existing = readUnitRow(rowName);
      if (existing === undefined) return undefined;
      if (existing.record.user === undefined) {
        return `Refusing ${operation} on "${rowName}": systemd-system unit is missing an explicit non-root User= directive.`;
      }
      try {
        validateOsUser(existing.record.user, options.allowedUsers);
        return undefined;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },

    validateRecord(record: ServiceRecord, previous?: ServiceRecord): void {
      if (previous === undefined && cfg.hasSiblingRow?.(record.name) === true) {
        throw new RpcError(
          CONFLICT,
          `service name "${record.name}" is already used by another systemd kind on this host`,
        );
      }
      if (record.user === undefined || record.user === '') {
        throw new RpcError(
          INVALID_PARAMS,
          'systemd-system requires an explicit non-root OS user listed in allowedUsers',
        );
      }
      validateOsUser(record.user, options.allowedUsers);

      // Decision 6A: refuse exec actions, exec health probes, and settings.deliver.file on systemd-system.
      for (const action of record.actions ?? []) {
        if (action.exec !== undefined) {
          throw new RpcError(
            INVALID_PARAMS,
            `systemd-system does not support exec row actions (action "${action.id}"); use http actions instead`,
          );
        }
      }
      if (record.health !== undefined) {
        for (const probe of ['startup', 'readiness', 'liveness'] as const) {
          if (record.health[probe]?.kind === 'exec') {
            throw new RpcError(
              INVALID_PARAMS,
              `systemd-system does not support exec health checks (health.${probe}); use http health checks instead`,
            );
          }
        }
      }
      if (typeof record.settings?.deliver === 'object' && record.settings.deliver !== null) {
        throw new RpcError(
          INVALID_PARAMS,
          'systemd-system does not support settings.deliver.file; use deliver: "env" with LoadCredential= for secrets instead',
        );
      }
    },

    async listRows(): Promise<ServiceAdapterRow[]> {
      const rows: ServiceAdapterRow[] = [];
      for (const name of listManagedNames()) {
        const row = readUnitRow(name);
        if (row !== undefined) rows.push(row);
      }
      return rows;
    },

    async readRow(name: string): Promise<ServiceAdapterRow | undefined> {
      return readUnitRow(name);
    },

    async readDrift(name: string): Promise<ServiceDrift | undefined> {
      return readUnitRow(name)?.drift;
    },

    async writeRow(record: ServiceRecord, previous?: ServiceAdapterRow): Promise<ServiceWriteResult> {
      const otherDrifted: string[] = [];
      for (const name of listManagedNames()) {
        if (name === record.name) continue;
        const other = readUnitRow(name);
        if (other?.drift.drifted === true) otherDrifted.push(name);
      }

      const unitPath = join(unitDir, unitFileName(prefix, record.name));
      const existingText = existsSync(unitPath) ? readFileSync(unitPath, 'utf8') : undefined;
      const prevSidecar = previous === undefined ? undefined : readSidecar(sidecarDir, record.name);
      const preservedRawCwd = previous !== undefined
        && record.cwd !== undefined
        && record.cwd === previous.record.cwd
        && prevSidecar?.acceptedUnit.rawCwd !== undefined
        ? prevSidecar.acceptedUnit.rawCwd
        : undefined;

      const rendered = renderServiceUnit(record, prefix, 'ahpd', existingText, preservedRawCwd, {
        scope: 'system',
        credentialsDir,
      });
      const parsed = parseServiceUnit(rendered, prefix);
      const revision = sha256(rendered);

      // Sync credentials before writing and reloading the unit so PID 1 always finds them.
      await syncCredentials(record);

      if (record.schedule !== undefined) {
        await invokeHelper(['write-timer', record.name], renderTimerUnit(record.name, prefix, record.schedule));
      } else {
        await invokeHelper(['remove-timer', record.name]);
      }

      await invokeHelper(['write-unit', record.name], rendered);

      writeSidecar(sidecarDir, record.name, {
        version: 1,
        acceptedRevision: revision,
        acceptedUnit: parsed,
        record,
      });

      return {
        revision,
        ...(otherDrifted.length === 0 ? {} : { reloadedDriftedUnits: otherDrifted }),
      };
    },

    async removeRow(name: string): Promise<void> {
      await invokeHelper(['remove-unit', name]);
      removeSidecar(sidecarDir, name);
    },

    async acceptDrift(name: string): Promise<ServiceAdapterRow> {
      const unitPath = join(unitDir, unitFileName(prefix, name));
      const text = readFileSync(unitPath, 'utf8');
      const parsed = parseServiceUnit(text, prefix);
      if (parsed.user === undefined) {
        throw new RpcError(INVALID_PARAMS, `cannot adopt ${name}: unit is missing [Service] User=`);
      }
      validateOsUser(parsed.user, options.allowedUsers);
      const revision = sha256(text);
      const prevSidecar = readSidecar(sidecarDir, name);
      const nextRecord = recordFromParsedSystem(name, parsed, prevSidecar);

      writeSidecar(sidecarDir, name, {
        version: 1,
        acceptedRevision: revision,
        acceptedUnit: parsed,
        record: nextRecord,
      });

      return {
        id: name,
        record: nextRecord,
        provenance: 'owned',
        revision,
        drift: { drifted: false, revision, fields: [], requiredGrant: 'service:configure' },
      };
    },

    async readLive(row: ServiceAdapterRow): Promise<ServiceLiveReading> {
      const unit = unitFileName(prefix, row.id);
      const batch = await showSystemBatch([unit], run);
      return batch.get(unit) ?? { status: 'unreachable' };
    },

    async readLiveBatch(rows: readonly ServiceAdapterRow[]): Promise<Map<string, ServiceLiveReading>> {
      const unitToName = new Map<string, string>();
      const units: string[] = [];
      for (const row of rows) {
        const unit = unitFileName(prefix, row.id);
        unitToName.set(unit, row.id);
        units.push(unit);
      }
      const raw = await showSystemBatch(units, run);
      const out = new Map<string, ServiceLiveReading>();
      for (const [unit, reading] of raw) {
        const name = unitToName.get(unit);
        if (name !== undefined) out.set(name, reading);
      }
      return out;
    },

    async runVerb(verb: 'start' | 'stop' | ServiceLifecycleVerb, row: ServiceAdapterRow): Promise<void> {
      if (verb === 'apply') {
        await invokeHelper(['systemctl', 'daemon-reload']);
        return;
      }
      if (verb === 'start' || verb === 'restart') {
        // Re-check vault bindings and refresh credential files before starting/restarting.
        await syncCredentials(row.record);
      }
      await invokeHelper(['systemctl', verb, row.id]);
    },

    readLogs(name: string, lines: number): Promise<string[]> {
      return readSystemUnitLogs(unitFileName(prefix, name), lines, run);
    },
  };
}
