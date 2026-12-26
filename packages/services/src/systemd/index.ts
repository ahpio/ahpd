/**
 * `systemd` user-manager `ServiceKindAdapter` implementation.
 *
 * Manages `<prefix><name>.service` (and optional `.timer`) files in `unitDir`,
 * sidecar JSON metadata in `<configDir>/services/systemd/<name>.json`, batch
 * live state via `systemctl --user`, and bounded logs via `journalctl --user`.
 *
 * Refuses to create, start, adopt, or mutate rows unless the file-only
 * `allowedUsers` option names `ahpd`'s own OS user, and refuses explicit `user`
 * fields on rows because `systemd --user` cannot switch OS users.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isRecord, secretRef } from '@ahpd/sdk';
import { validateSafePrefix } from '../core/policy.js';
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
} from '../core/types.js';
import {
  classifyUnitDrift,
  readSidecar,
  removeSidecar,
  writeSidecar,
  type SystemdSidecar,
} from './sidecar.js';
import {
  createSystemctlClient,
  defaultRunCommand,
  MIN_SYSTEMD_VERSION,
  type RunCommand,
} from './systemctl.js';
import {
  DEFAULT_SYSTEMD_PREFIX,
  parseServiceUnit,
  renderServiceUnit,
  renderTimerUnit,
  serviceNameFromUnitFile,
  sha256,
  timerFileName,
  unitFileName,
  type ParsedUnit,
} from './units.js';

export const SYSTEMD_CAPABILITIES: ServiceKindCapabilities = {
  verbs: ['restart', 'reload', 'apply', 'enable', 'disable'],
  editTakesEffect: 'apply',
  execModes: ['argv', 'shell'],
  supportsUser: false,
  dependsOnConditions: ['started', 'completed'],
  supportsSchedule: true,
  supportsMemory: true,
  supportsLogs: true,
  supportsBoot: true,
  supportsSecrets: true,
  minVersion: String(MIN_SYSTEMD_VERSION),
};

export const defaultSystemdUnitDir = (): string => {
  const xdg = process.env['XDG_CONFIG_HOME'];
  const base = xdg !== undefined && xdg !== '' ? xdg : join(homedir(), '.config');
  return join(base, 'systemd', 'user');
};

const writeFileAtomic = (file: string, text: string, mode = 0o600): void => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${String(process.pid)}.${String(Date.now())}`;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, file);
};

/** Write `settings.deliver.file` atomically (mode 0600) when configured. */
const writeSettingsFile = (record: ServiceRecord): void => {
  const deliver = record.settings?.deliver;
  if (deliver === undefined || deliver === 'env' || typeof deliver !== 'object') return;
  const values = isRecord(record.settings?.values) ? record.settings!.values! : {};
  const format = deliver.format ?? 'json';
  let content: string;
  if (format === 'env') {
    content = `${Object.entries(values)
      .filter(([, v]) => v !== undefined && v !== null && secretRef(v) === undefined)
      .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join('\n')}\n`;
  } else {
    content = `${JSON.stringify(values, null, 2)}\n`;
  }
  writeFileAtomic(deliver.file, content, 0o600);
};

const recordFromParsed = (name: string, parsed: ParsedUnit, sidecar: SystemdSidecar | undefined): ServiceRecord => {
  if (sidecar !== undefined) {
    return {
      ...sidecar.record,
      name,
      exec: parsed.exec,
      ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
      ...(Object.keys(parsed.envSecrets).length === 0 ? {} : { env: parsed.envSecrets }),
      ...(Object.keys(parsed.plainEnv).length === 0 ? {} : { plainEnv: parsed.plainEnv }),
      ...(parsed.restart === undefined ? {} : { restart: parsed.restart }),
      ...(parsed.dependsOn === undefined ? {} : { dependsOn: parsed.dependsOn }),
      ...(parsed.memory === undefined ? {} : { memory: parsed.memory }),
      ...(parsed.stop === undefined ? {} : { stop: parsed.stop }),
      ...(parsed.reload === undefined ? {} : { reload: parsed.reload }),
      boot: parsed.boot,
      ...(parsed.type === undefined ? {} : { type: parsed.type }),
    };
  }
  return {
    name,
    exec: parsed.exec,
    ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
    ...(Object.keys(parsed.envSecrets).length === 0 ? {} : { env: parsed.envSecrets }),
    ...(Object.keys(parsed.plainEnv).length === 0 ? {} : { plainEnv: parsed.plainEnv }),
    ...(parsed.restart === undefined ? {} : { restart: parsed.restart }),
    ...(parsed.dependsOn === undefined ? {} : { dependsOn: parsed.dependsOn }),
    ...(parsed.memory === undefined ? {} : { memory: parsed.memory }),
    ...(parsed.stop === undefined ? {} : { stop: parsed.stop }),
    ...(parsed.reload === undefined ? {} : { reload: parsed.reload }),
    boot: parsed.boot,
    ...(parsed.type === undefined ? {} : { type: parsed.type }),
  };
};

export interface SystemdKindOptions {
  configDir: string;
  options: ServicesOptions;
  currentOsUser: string;
  unitDir?: string;
  prefix?: string;
  vaultExecBin?: string;
  runCommand?: RunCommand;
}

export function createSystemdKind(cfg: SystemdKindOptions): ServiceKindAdapter {
  const { configDir, options, currentOsUser } = cfg;
  const unitDir = cfg.unitDir ?? defaultSystemdUnitDir();
  const prefix = cfg.prefix !== undefined ? validateSafePrefix(cfg.prefix, 'systemd.prefix') : DEFAULT_SYSTEMD_PREFIX;
  const sidecarDir = join(configDir, 'services', 'systemd');
  const vaultExecBin = cfg.vaultExecBin ?? 'ahpd';
  const systemctl = createSystemctlClient(cfg.runCommand ?? defaultRunCommand);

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
      ? recordFromParsed(name, parsed, sidecar)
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

  return {
    name: 'systemd',
    title: 'systemd user service',
    description: 'Managed systemd user units under this machine account.',
    icon: 'server-process',
    capabilities: SYSTEMD_CAPABILITIES,

    checkSupervisor: () => systemctl.checkSupervisor(),

    guardExecution(operation: string, rowName: string): string | undefined {
      if (options.allowedUsers.includes(currentOsUser)) return undefined;
      return `systemd --user runs services as ahpd's OS user ("${currentOsUser}"), which can read vault.json, users token files, and the daemon connection token. Refusing ${operation} on "${rowName}" until "${currentOsUser}" is added to "allowedUsers" under @ahpd/services in config.json.`;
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
      // Check other managed units for unaccepted drift before manager-wide daemon-reload.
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
      const rendered = renderServiceUnit(record, prefix, vaultExecBin, existingText, preservedRawCwd);
      const parsed = parseServiceUnit(rendered, prefix);
      const revision = sha256(rendered);

      writeFileAtomic(unitPath, rendered, 0o644);
      writeSettingsFile(record);

      const timerPath = join(unitDir, timerFileName(prefix, record.name));
      if (record.schedule !== undefined) {
        writeFileAtomic(timerPath, renderTimerUnit(record.name, prefix, record.schedule), 0o644);
      } else if (existsSync(timerPath)) {
        unlinkSync(timerPath);
      }

      writeSidecar(sidecarDir, record.name, {
        version: 1,
        acceptedRevision: revision,
        acceptedUnit: parsed,
        record,
      });

      // Decision 2: reload anyway (never restart implicitly), keeping other units' drift alerts.
      await systemctl.daemonReload();
      return {
        revision,
        ...(otherDrifted.length === 0 ? {} : { reloadedDriftedUnits: otherDrifted }),
      };
    },

    async removeRow(name: string): Promise<void> {
      const unitPath = join(unitDir, unitFileName(prefix, name));
      const timerPath = join(unitDir, timerFileName(prefix, name));
      if (existsSync(timerPath)) unlinkSync(timerPath);
      if (existsSync(unitPath)) unlinkSync(unitPath);
      removeSidecar(sidecarDir, name);
      await systemctl.daemonReload();
    },

    async acceptDrift(name: string): Promise<ServiceAdapterRow> {
      const unitPath = join(unitDir, unitFileName(prefix, name));
      const text = readFileSync(unitPath, 'utf8');
      const parsed = parseServiceUnit(text, prefix);
      const revision = sha256(text);
      const prevSidecar = readSidecar(sidecarDir, name);
      const nextRecord = recordFromParsed(name, parsed, prevSidecar);

      writeSidecar(sidecarDir, name, {
        version: 1,
        acceptedRevision: revision,
        acceptedUnit: parsed,
        record: nextRecord,
      });

      // Accept writes the sidecar and reloads unit metadata without restarting.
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
      const batch = await systemctl.showBatch([unit]);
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
      const raw = await systemctl.showBatch(units);
      const out = new Map<string, ServiceLiveReading>();
      for (const [unit, reading] of raw) {
        const name = unitToName.get(unit);
        if (name !== undefined) out.set(name, reading);
      }
      return out;
    },

    async runVerb(verb: 'start' | 'stop' | ServiceLifecycleVerb, row: ServiceAdapterRow): Promise<void> {
      const unit = unitFileName(prefix, row.id);
      if (verb === 'start') { await systemctl.start(unit); return; }
      if (verb === 'stop') { await systemctl.stop(unit); return; }
      if (verb === 'restart') { await systemctl.restart(unit); return; }
      if (verb === 'reload') { await systemctl.reload(unit); return; }
      if (verb === 'apply') { await systemctl.daemonReload(); return; }
      if (verb === 'enable') { await systemctl.enable(unit); return; }
      if (verb === 'disable') { await systemctl.disable(unit); return; }
    },

    readLogs(name: string, lines: number): Promise<string[]> {
      return systemctl.readLogs(unitFileName(prefix, name), lines);
    },
  };
}
