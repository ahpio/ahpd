/**
 * macOS `launchd` user-agent `ServiceKindAdapter` implementation.
 *
 * Manages `<labelPrefix><name>.plist` files in `agentDir` (default
 * `~/Library/LaunchAgents`), sidecar JSON metadata in
 * `<configDir>/services/launchd/<name>.json`, combined logs in
 * `<logDir>/<name>.log`, and lifecycle via `launchctl` in `gui/<uid>`.
 *
 * - Enforces file-only `allowedUsers` opt-in naming `ahpd`'s own OS user before
 *   creating, starting, adopting, mutating, or running actions (stop remains
 *   allowed so a running agent can be stopped).
 * - `editTakesEffect: 'apply-and-restart'`: saving a plist never runs `bootout`
 *   or `bootstrap` implicitly. Loaded rows show `appliedVersion` vs `version`
 *   and `pendingApply: true` until an explicit `apply` or `restart`.
 * - `apply` is offered only on loaded agents (Decision 2B) so it never starts a
 *   stopped service; stopped agents show `start`, which bootstraps the saved plist.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isRecord, RpcError, secretRef } from '@ahpd/sdk';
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
import { defaultRunCommand, type RunCommand } from '../systemd/systemctl.js';
import { createLaunchctlClient } from './launchctl.js';
import {
  DEFAULT_LAUNCHD_LABEL_PREFIX,
  launchdLabel,
  launchdLogFile,
  parseLaunchdPlist,
  plistFileName,
  plistSha256,
  renderLaunchdPlist,
  serviceNameFromPlistFile,
  validateLaunchdRecord,
  type ParsedPlist,
} from './plist.js';
import {
  classifyPlistDrift,
  readLaunchdSidecar,
  removeLaunchdSidecar,
  writeLaunchdSidecar,
  type LaunchdSidecar,
} from './sidecar.js';

const INVALID_PARAMS = -32602;

export const LAUNCHD_CAPABILITIES: ServiceKindCapabilities = {
  verbs: ['restart', 'reload', 'apply', 'enable', 'disable'],
  editTakesEffect: 'apply-and-restart',
  execModes: ['argv', 'shell'],
  supportsUser: false,
  dependsOnConditions: [],
  supportsSchedule: true,
  supportsMemory: false,
  supportsLogs: true,
  supportsBoot: true,
  supportsSecrets: true,
};

export const defaultLaunchdAgentDir = (): string => join(homedir(), 'Library', 'LaunchAgents');

export const defaultLaunchdLogDir = (configDir: string): string => join(configDir, 'services', 'logs');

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

const recordFromParsed = (name: string, parsed: ParsedPlist, sidecar: LaunchdSidecar | undefined): ServiceRecord => ({
  ...(sidecar?.record ?? {}),
  name,
  exec: parsed.exec,
  ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
  ...(Object.keys(parsed.envSecrets).length === 0 ? {} : { env: parsed.envSecrets }),
  ...(Object.keys(parsed.plainEnv).length === 0 ? {} : { plainEnv: parsed.plainEnv }),
  ...(parsed.restart === undefined ? {} : { restart: parsed.restart }),
  ...(parsed.schedule === undefined ? {} : { schedule: parsed.schedule }),
  ...(parsed.stop === undefined ? {} : { stop: parsed.stop }),
  boot: parsed.boot,
});

export interface LaunchdKindOptions {
  configDir: string;
  options: ServicesOptions;
  currentOsUser: string;
  uid?: number;
  agentDir?: string;
  labelPrefix?: string;
  logDir?: string;
  vaultExecBin?: string;
  runCommand?: RunCommand;
}

export function createLaunchdKind(cfg: LaunchdKindOptions): ServiceKindAdapter {
  const { configDir, options, currentOsUser } = cfg;
  const agentDir = cfg.agentDir ?? defaultLaunchdAgentDir();
  const labelPrefix = cfg.labelPrefix !== undefined
    ? validateSafePrefix(cfg.labelPrefix, 'launchd.labelPrefix')
    : DEFAULT_LAUNCHD_LABEL_PREFIX;
  const logDir = cfg.logDir ?? defaultLaunchdLogDir(configDir);
  const sidecarDir = join(configDir, 'services', 'launchd');
  const vaultExecBin = cfg.vaultExecBin ?? 'ahpd';
  const uid = cfg.uid ?? process.getuid?.() ?? 501;
  const launchctl = createLaunchctlClient(cfg.runCommand ?? defaultRunCommand, uid);

  const readPlistRow = (name: string): ServiceAdapterRow | undefined => {
    const file = join(agentDir, plistFileName(labelPrefix, name));
    if (!existsSync(file)) return undefined;
    const text = readFileSync(file, 'utf8');
    const sidecar = readLaunchdSidecar(sidecarDir, name);
    let parsed: ParsedPlist | undefined;
    try {
      parsed = parseLaunchdPlist(text);
    } catch {
      parsed = undefined;
    }
    const revision = plistSha256(text);
    const drift = classifyPlistDrift(text, parsed, sidecar);
    const record: ServiceRecord = parsed !== undefined
      ? recordFromParsed(name, parsed, sidecar)
      : (sidecar?.record ?? { name, exec: { argv: ['(unparseable)'] } });

    const appliedRevision = sidecar?.appliedRevision;
    const pendingApply = appliedRevision !== undefined && appliedRevision !== revision;

    return {
      id: name,
      record,
      provenance: 'owned',
      revision,
      ...(appliedRevision === undefined ? {} : { appliedRevision }),
      pendingApply,
      drift,
    };
  };

  const listManagedNames = (): string[] => {
    if (!existsSync(agentDir)) return [];
    const names: string[] = [];
    for (const entry of readdirSync(agentDir)) {
      const name = serviceNameFromPlistFile(labelPrefix, entry);
      if (name !== undefined) names.push(name);
    }
    return names.sort();
  };

  const persistAppliedRevision = (name: string, appliedRevision: string | undefined): void => {
    const existing = readLaunchdSidecar(sidecarDir, name);
    if (existing === undefined) return;
    const next: LaunchdSidecar = {
      version: 1,
      acceptedRevision: existing.acceptedRevision,
      ...(appliedRevision === undefined ? {} : { appliedRevision }),
      acceptedPlist: existing.acceptedPlist,
      record: existing.record,
    };
    writeLaunchdSidecar(sidecarDir, name, next);
  };

  return {
    name: 'launchd',
    title: 'launchd user agent',
    description: 'Managed macOS LaunchAgents under ~/Library/LaunchAgents.',
    icon: 'server-process',
    capabilities: LAUNCHD_CAPABILITIES,

    checkSupervisor: () => launchctl.checkSupervisor(),

    guardExecution(operation: string, rowName: string): string | undefined {
      if (options.allowedUsers.includes(currentOsUser)) return undefined;
      return `launchd LaunchAgents (~/Library/LaunchAgents) run services as ahpd's OS user ("${currentOsUser}"), which can read vault.json, users token files, and the daemon connection token. Refusing ${operation} on "${rowName}" until "${currentOsUser}" is added to "allowedUsers" under @ahpd/services in config.json.`;
    },

    validateRecord(record: ServiceRecord): void {
      validateLaunchdRecord(record);
    },

    async listRows(): Promise<ServiceAdapterRow[]> {
      const rows: ServiceAdapterRow[] = [];
      for (const name of listManagedNames()) {
        const row = readPlistRow(name);
        if (row !== undefined) rows.push(row);
      }
      return rows;
    },

    async readRow(name: string): Promise<ServiceAdapterRow | undefined> {
      return readPlistRow(name);
    },

    async readDrift(name: string): Promise<ServiceDrift | undefined> {
      return readPlistRow(name)?.drift;
    },

    async writeRow(record: ServiceRecord, previous?: ServiceAdapterRow): Promise<ServiceWriteResult> {
      validateLaunchdRecord(record);
      const plistPath = join(agentDir, plistFileName(labelPrefix, record.name));
      const existingText = existsSync(plistPath) ? readFileSync(plistPath, 'utf8') : undefined;
      const rendered = renderLaunchdPlist(record, labelPrefix, logDir, vaultExecBin, existingText);
      const parsed = parseLaunchdPlist(rendered);
      const revision = plistSha256(rendered);

      mkdirSync(logDir, { recursive: true, mode: 0o700 });
      writeFileAtomic(plistPath, rendered, 0o644);
      writeSettingsFile(record);

      // Save never interrupts a running launchd agent (`editTakesEffect: 'apply-and-restart'`).
      // Keep the previously loaded `appliedRevision` intact when the agent is currently loaded.
      const prevSidecar = previous === undefined ? undefined : readLaunchdSidecar(sidecarDir, record.name);
      let appliedRevision = prevSidecar?.appliedRevision;
      if (appliedRevision === undefined && previous !== undefined) {
        if (await launchctl.isLoaded(launchdLabel(labelPrefix, record.name))) {
          appliedRevision = previous.revision;
        }
      }

      writeLaunchdSidecar(sidecarDir, record.name, {
        version: 1,
        acceptedRevision: revision,
        ...(appliedRevision === undefined ? {} : { appliedRevision }),
        acceptedPlist: parsed,
        record,
      });

      return { revision };
    },

    async removeRow(name: string): Promise<void> {
      const label = launchdLabel(labelPrefix, name);
      await launchctl.bootout(label, true);
      const plistPath = join(agentDir, plistFileName(labelPrefix, name));
      if (existsSync(plistPath)) unlinkSync(plistPath);
      removeLaunchdSidecar(sidecarDir, name);
    },

    async acceptDrift(name: string): Promise<ServiceAdapterRow> {
      const plistPath = join(agentDir, plistFileName(labelPrefix, name));
      const text = readFileSync(plistPath, 'utf8');
      const parsed = parseLaunchdPlist(text);
      const revision = plistSha256(text);
      const prevSidecar = readLaunchdSidecar(sidecarDir, name);
      const nextRecord = recordFromParsed(name, parsed, prevSidecar);

      const loaded = await launchctl.isLoaded(launchdLabel(labelPrefix, name));
      const appliedRevision = prevSidecar?.appliedRevision ?? (loaded ? revision : undefined);

      writeLaunchdSidecar(sidecarDir, name, {
        version: 1,
        acceptedRevision: revision,
        ...(appliedRevision === undefined ? {} : { appliedRevision }),
        acceptedPlist: parsed,
        record: nextRecord,
      });

      return {
        id: name,
        record: nextRecord,
        provenance: 'owned',
        revision,
        ...(appliedRevision === undefined ? {} : { appliedRevision }),
        pendingApply: appliedRevision !== undefined && appliedRevision !== revision,
        drift: { drifted: false, revision, fields: [], requiredGrant: 'service:configure' },
      };
    },

    async readLive(row: ServiceAdapterRow): Promise<ServiceLiveReading> {
      const label = launchdLabel(labelPrefix, row.id);
      const batch = await launchctl.listBatch([label]);
      return batch.get(label) ?? { status: 'unreachable' };
    },

    async readLiveBatch(rows: readonly ServiceAdapterRow[]): Promise<Map<string, ServiceLiveReading>> {
      const labelToName = new Map<string, string>();
      const labels: string[] = [];
      for (const row of rows) {
        const label = launchdLabel(labelPrefix, row.id);
        labelToName.set(label, row.id);
        labels.push(label);
      }
      const raw = await launchctl.listBatch(labels);
      const out = new Map<string, ServiceLiveReading>();
      for (const [label, reading] of raw) {
        const name = labelToName.get(label);
        if (name !== undefined) out.set(name, reading);
      }
      return out;
    },

    async runVerb(verb: 'start' | 'stop' | ServiceLifecycleVerb, row: ServiceAdapterRow): Promise<void> {
      const label = launchdLabel(labelPrefix, row.id);
      const plistPath = join(agentDir, plistFileName(labelPrefix, row.id));

      if (verb === 'start') {
        const loaded = await launchctl.isLoaded(label);
        if (!loaded) {
          await launchctl.bootstrap(plistPath);
        }
        if (row.record.schedule === undefined) {
          await launchctl.kickstart(label, false);
        }
        persistAppliedRevision(row.id, row.revision);
        return;
      }

      if (verb === 'stop') {
        await launchctl.bootout(label, true);
        persistAppliedRevision(row.id, undefined);
        return;
      }

      if (verb === 'apply') {
        // Decision 2B: apply is offered and allowed only on loaded agents so it never starts a stopped service.
        const live = (await launchctl.listBatch([label])).get(label);
        if (live?.loaded !== true) {
          throw new RpcError(
            INVALID_PARAMS,
            `launchd service ${row.id} is not loaded; use start to load and start the saved plist`,
          );
        }
        const wasRunning = live.status === 'running';
        await launchctl.bootout(label, true);
        await launchctl.bootstrap(plistPath);
        if (wasRunning && row.record.schedule === undefined) {
          await launchctl.kickstart(label, false);
        }
        persistAppliedRevision(row.id, row.revision);
        return;
      }

      if (verb === 'restart') {
        const loaded = await launchctl.isLoaded(label);
        const needsRebootstrap = !loaded || (row.appliedRevision !== undefined && row.appliedRevision !== row.revision);
        if (needsRebootstrap) {
          await launchctl.bootout(label, true);
          await launchctl.bootstrap(plistPath);
          if (row.record.schedule === undefined) {
            await launchctl.kickstart(label, false);
          }
        } else {
          await launchctl.kickstart(label, true);
        }
        persistAppliedRevision(row.id, row.revision);
        return;
      }

      if (verb === 'reload') {
        const sig = row.record.reload?.signal ?? 'SIGHUP';
        await launchctl.kill(label, sig);
        return;
      }

      if (verb === 'enable') {
        await launchctl.enable(label);
        return;
      }

      if (verb === 'disable') {
        await launchctl.disable(label);
        return;
      }
    },

    async readLogs(name: string, lines: number): Promise<string[]> {
      return launchctl.readLogLines(launchdLogFile(logDir, name), lines);
    },
  };
}
