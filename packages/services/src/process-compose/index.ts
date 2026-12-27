/**
 * Opt-in `process-compose` `ServiceKindAdapter` implementation (`@ahpd/services`).
 *
 * - Off by default; registered only when `"process-compose"` is named in `kinds`.
 * - Connects strictly over a Unix domain socket (never TCP), with optional
 *   `tokenFile` (`--token-file`, `X-PC-Token-Key`), requiring `process-compose`
 *   `>= 1.124.0` (older versions are refused by name and made `watchOnly`).
 * - Reads `baseFiles` (rows shown as `provenance: "inherited"`, read-only,
 *   naming their source file) plus `file` (the only file `ahpd` writes, mode
 *   `0600`), preserving YAML comments via `yaml@2.9.0`.
 * - `editTakesEffect: 'apply-and-restart'`: saving writes `file` (`0600`) and
 *   marks running rows `pendingApply: true` without interrupting them.
 * - `apply` and `restart` update ONLY their own row via `POST /process` (never
 *   `project update`). Starting a brand-new row uses `project update` only
 *   after verifying `GET /project/state` `fileNames` matches `baseFiles + file`
 *   (marking `watchOnly` on mismatch) and refusing while any other row in `file`
 *   has `pendingApply` or unaccepted drift.
 * - Enforces the same file-only `allowedUsers` opt-in guard as `launchd` and
 *   refuses explicit `user` fields by name.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isRecord, RpcError, secretRef } from '@ahpd/sdk';
import { CONFLICT, INVALID_PARAMS } from '../core/policy.js';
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
import type { RunCommand } from '../systemd/systemctl.js';
import {
  createProcessComposeClient,
  MIN_PROCESS_COMPOSE_VERSION,
  projectFileNamesMatch,
  resolveCanonicalPath,
  validateComposePath,
  type ProcessComposeClient,
  type ProcessComposeProcessState,
} from './client.js';
import {
  classifyComposeDrift,
  readComposeSidecar,
  removeComposeSidecar,
  writeComposeSidecar,
  type ProcessComposeSidecar,
} from './sidecar.js';
import {
  buildProcessConfigPayload,
  readComposeYaml,
  removeProcessFromYaml,
  upsertProcessInYaml,
  validateProcessComposeRecord,
  type ComposeFileEntry,
  type ParsedComposeProcess,
} from './yaml.js';

const OWNER_ONLY = 0o600;

export const PROCESS_COMPOSE_CAPABILITIES: ServiceKindCapabilities = {
  verbs: ['restart', 'apply'],
  editTakesEffect: 'apply-and-restart',
  execModes: ['argv', 'shell'],
  supportsUser: false,
  dependsOnConditions: ['started', 'ready', 'completed'],
  supportsSchedule: true,
  supportsMemory: false,
  supportsLogs: true,
  supportsBoot: false,
  supportsSecrets: true,
  minVersion: MIN_PROCESS_COMPOSE_VERSION,
};

export const defaultProcessComposeFile = (configDir: string): string =>
  join(configDir, 'services', 'process-compose.yaml');

const writeFileAtomicOwnerOnly = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${String(process.pid)}.${String(Date.now())}`;
  writeFileSync(tmp, text, { mode: OWNER_ONLY });
  try { chmodSync(tmp, OWNER_ONLY); } catch { /* ignore on non-POSIX */ }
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
  writeFileAtomicOwnerOnly(deliver.file, content);
};

const recordFromParsed = (
  name: string,
  parsed: ParsedComposeProcess,
  sidecar: ProcessComposeSidecar | undefined,
  inheritedFromFile?: string,
): ServiceRecord => {
  const base: ServiceRecord = {
    ...(sidecar?.record ?? {}),
    name,
    exec: parsed.exec,
    ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
    ...(Object.keys(parsed.envSecrets).length === 0 ? {} : { env: parsed.envSecrets }),
    ...(Object.keys(parsed.plainEnv).length === 0 ? {} : { plainEnv: parsed.plainEnv }),
    ...(parsed.restart === undefined ? {} : { restart: parsed.restart }),
    ...(parsed.dependsOn === undefined ? {} : { dependsOn: parsed.dependsOn }),
    ...(parsed.health === undefined ? {} : { health: parsed.health }),
    ...(parsed.stop === undefined ? {} : { stop: parsed.stop }),
    ...(parsed.schedule === undefined ? {} : { schedule: parsed.schedule }),
    ...(inheritedFromFile === undefined ? {} : { source: { kind: 'file', id: inheritedFromFile } }),
  };
  if (Object.keys(parsed.envSecrets).length === 0) delete base.env;
  if (Object.keys(parsed.plainEnv).length === 0) delete base.plainEnv;
  return base;
};

const mapComposeLiveStatus = (state: ProcessComposeProcessState | undefined): ServiceLiveReading => {
  if (state === undefined) return { status: 'stopped', loaded: false };
  const raw = state.status.toLowerCase();
  let status: ServiceLiveReading['status'] = 'stopped';
  if (raw === 'running' || state.is_running === true) {
    status = 'running';
  } else if (raw === 'launching' || raw === 'pending') {
    status = 'starting';
  } else if (raw === 'restarting') {
    status = 'backoff';
  } else if (raw === 'completed') {
    status = (state.exit_code ?? 0) === 0 ? 'completed' : 'failed';
  } else if (raw === 'error' || raw === 'failed' || raw === 'crashed') {
    status = 'failed';
  } else if (raw === 'terminating' || raw === 'stopping' || raw === 'disabled' || raw === 'skipped' || raw === 'stopped') {
    status = 'stopped';
  }
  const gaveUp = status === 'failed' && (state.restarts ?? 0) > 0;
  return {
    status,
    loaded: true,
    ...(typeof state.pid === 'number' && state.pid > 0 ? { pid: state.pid } : {}),
    ...(typeof state.restarts === 'number' ? { restarts: state.restarts } : {}),
    ...(typeof state.mem === 'number' && state.mem > 0 ? { memoryBytes: state.mem } : {}),
    ...(gaveUp ? { gaveUp: true } : {}),
  };
};

export interface ProcessComposeKindOptions {
  configDir: string;
  options: ServicesOptions;
  currentOsUser: string;
  file?: string;
  baseFiles?: readonly string[];
  socket?: string;
  tokenFile?: string;
  binary?: string;
  vaultExecBin?: string;
  hasSiblingRow?: (name: string) => boolean;
  runCommand?: RunCommand;
}

export function createProcessComposeKind(cfg: ProcessComposeKindOptions): ServiceKindAdapter {
  const { configDir, options, currentOsUser } = cfg;
  const managedFile = cfg.file !== undefined
    ? validateComposePath(cfg.file, 'processCompose.file')
    : defaultProcessComposeFile(configDir);
  const managedCanonical = resolveCanonicalPath(managedFile);
  const baseFiles: string[] = [];
  for (const bf of cfg.baseFiles ?? []) {
    const validated = validateComposePath(bf, 'processCompose.baseFiles');
    if (resolveCanonicalPath(validated) === managedCanonical) {
      throw new Error(`processCompose.baseFiles must not include the managed file (${managedFile})`);
    }
    baseFiles.push(validated);
  }
  const allConfiguredFiles = [...baseFiles, managedFile];
  const sidecarDir = join(configDir, 'services', 'process-compose');
  const vaultExecBin = cfg.vaultExecBin ?? 'ahpd';

  const client: ProcessComposeClient | undefined = cfg.socket !== undefined
    ? createProcessComposeClient({
        socket: cfg.socket,
        ...(cfg.tokenFile === undefined ? {} : { tokenFile: cfg.tokenFile }),
        ...(cfg.binary === undefined ? {} : { binary: cfg.binary }),
        ...(cfg.runCommand === undefined ? {} : { runCommand: cfg.runCommand }),
      })
    : undefined;

  let pinnedWatchOnlyReason: string | undefined;

  const requireClient = (): ProcessComposeClient => {
    if (client === undefined) {
      throw new RpcError(
        INVALID_PARAMS,
        'processCompose.socket is not configured; set an absolute Unix domain socket path in config.json',
      );
    }
    return client;
  };

  const readBaseEntries = (): Map<string, { sourceFile: string; entry: ComposeFileEntry }> => {
    const map = new Map<string, { sourceFile: string; entry: ComposeFileEntry }>();
    for (const bf of baseFiles) {
      if (!existsSync(bf)) continue;
      const text = readFileSync(bf, 'utf8');
      const entries = readComposeYaml(text);
      for (const [name, entry] of entries) {
        map.set(name, { sourceFile: bf, entry });
      }
    }
    return map;
  };

  const readOwnedEntries = (): Map<string, ComposeFileEntry> => {
    if (!existsSync(managedFile)) return new Map();
    const text = readFileSync(managedFile, 'utf8');
    return readComposeYaml(text);
  };

  const buildOwnedRow = (entry: ComposeFileEntry): ServiceAdapterRow => {
    const sidecar = readComposeSidecar(sidecarDir, entry.name);
    const drift = classifyComposeDrift(entry.revision, entry.parsed, sidecar);
    const record: ServiceRecord = entry.parsed !== undefined
      ? recordFromParsed(entry.name, entry.parsed, sidecar)
      : (sidecar?.record ?? { name: entry.name, exec: { argv: ['(unparseable)'] } });
    const appliedRevision = sidecar?.appliedRevision;
    const pendingApply = appliedRevision !== undefined && appliedRevision !== entry.revision;
    return {
      id: entry.name,
      record,
      provenance: 'owned',
      revision: entry.revision,
      ...(appliedRevision === undefined ? {} : { appliedRevision }),
      pendingApply,
      drift,
    };
  };

  const buildInheritedRow = (sourceFile: string, entry: ComposeFileEntry): ServiceAdapterRow => {
    const record: ServiceRecord = entry.parsed !== undefined
      ? recordFromParsed(entry.name, entry.parsed, undefined, sourceFile)
      : { name: entry.name, exec: { argv: ['(unparseable)'] }, source: { kind: 'file', id: sourceFile } };
    return {
      id: entry.name,
      record,
      provenance: 'inherited',
      revision: entry.revision,
      drift: {
        drifted: false,
        revision: entry.revision,
        fields: [],
        requiredGrant: 'service:configure',
      },
    };
  };

  const readAllRows = (): ServiceAdapterRow[] => {
    const baseEntries = readBaseEntries();
    const ownedEntries = readOwnedEntries();
    const names = new Set<string>([...baseEntries.keys(), ...ownedEntries.keys()]);
    const rows: ServiceAdapterRow[] = [];
    for (const name of [...names].sort()) {
      const owned = ownedEntries.get(name);
      if (owned !== undefined) {
        rows.push(buildOwnedRow(owned));
      } else {
        const inherited = baseEntries.get(name)!;
        rows.push(buildInheritedRow(inherited.sourceFile, inherited.entry));
      }
    }
    return rows;
  };

  const readSingleRow = (name: string): ServiceAdapterRow | undefined => {
    const owned = readOwnedEntries().get(name);
    if (owned !== undefined) return buildOwnedRow(owned);
    const inherited = readBaseEntries().get(name);
    if (inherited !== undefined) return buildInheritedRow(inherited.sourceFile, inherited.entry);
    return undefined;
  };

  const persistAppliedRevision = (name: string, appliedRevision: string | undefined): void => {
    const existing = readComposeSidecar(sidecarDir, name);
    if (existing === undefined) return;
    writeComposeSidecar(sidecarDir, name, {
      version: 1,
      acceptedRevision: existing.acceptedRevision,
      ...(appliedRevision === undefined ? {} : { appliedRevision }),
      acceptedProcess: existing.acceptedProcess,
      record: existing.record,
    });
  };

  /**
   * Verify `GET /project/state` `fileNames` matches configured `baseFiles + file`
   * (resolved absolute paths). On mismatch, mark the kind `watchOnly` and return
   * the detailed reason string.
   */
  const verifyProjectFileNames = async (c: ProcessComposeClient): Promise<string | undefined> => {
    const state = await c.getProjectState();
    const cmp = projectFileNamesMatch(state.fileNames, allConfiguredFiles);
    if (!cmp.match) {
      const msg = `process-compose active fileNames [${cmp.activeResolved.join(', ')}] do not match configured files [${cmp.expectedResolved.join(', ')}]; refusing mutations (kind is watch-only)`;
      pinnedWatchOnlyReason = msg;
      return msg;
    }
    pinnedWatchOnlyReason = undefined;
    return undefined;
  };

  /** Push a single row's saved YAML `ProcessConfig` via `POST /process` (never `project update`). */
  const applySingleRow = async (c: ProcessComposeClient, name: string): Promise<void> => {
    const owned = readOwnedEntries().get(name);
    if (owned === undefined) {
      throw new RpcError(INVALID_PARAMS, `service "${name}" is not declared in managed file ${managedFile}`);
    }
    const payload = buildProcessConfigPayload(name, owned.raw);
    await c.updateProcess(payload);
    persistAppliedRevision(name, owned.revision);
  };

  return {
    name: 'process-compose',
    title: 'process-compose service',
    description: 'Managed process-compose processes over a local Unix domain socket.',
    icon: 'server-process',
    capabilities: PROCESS_COMPOSE_CAPABILITIES,

    async checkSupervisor(): Promise<SupervisorStatus> {
      if (client === undefined) {
        return {
          reachable: false,
          reason: 'processCompose.socket is not configured; set an absolute Unix domain socket path in config.json',
        };
      }
      const ver = await client.checkVersion();
      const verPart = ver.version === undefined ? {} : { version: ver.version };
      if (!ver.ok) {
        const reasonPart = ver.reason === undefined ? {} : { reason: ver.reason };
        if (ver.version !== undefined) {
          return { reachable: true, ...verPart, watchOnly: true, ...reasonPart };
        }
        return { reachable: false, ...reasonPart };
      }
      try {
        client.readToken();
      } catch (error) {
        return {
          reachable: false,
          ...verPart,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      try {
        await client.listProcesses();
      } catch (error) {
        return {
          reachable: false,
          ...verPart,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      try {
        const mismatch = await verifyProjectFileNames(client);
        if (mismatch !== undefined) {
          return { reachable: true, ...verPart, watchOnly: true, reason: mismatch };
        }
      } catch (error) {
        return {
          reachable: true,
          ...verPart,
          watchOnly: true,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      if (pinnedWatchOnlyReason !== undefined) {
        return { reachable: true, ...verPart, watchOnly: true, reason: pinnedWatchOnlyReason };
      }
      const dry = await client.dryRun(allConfiguredFiles);
      if (!dry.ok) {
        return {
          reachable: true,
          ...verPart,
          watchOnly: true,
          ...(dry.reason === undefined ? {} : { reason: dry.reason }),
        };
      }
      return { reachable: true, ...verPart };
    },

    guardExecution(operation: string, rowName: string): string | undefined {
      if (options.allowedUsers.includes(currentOsUser)) return undefined;
      return `process-compose runs services as ahpd's OS user ("${currentOsUser}"), which can read vault.json, users token files, and the daemon connection token. Refusing ${operation} on "${rowName}" until "${currentOsUser}" is added to "allowedUsers" under @ahpd/services in config.json.`;
    },

    validateRecord(record: ServiceRecord, previous?: ServiceRecord): void {
      if (previous === undefined && cfg.hasSiblingRow?.(record.name) === true) {
        throw new RpcError(
          CONFLICT,
          `service name "${record.name}" is already used by another service kind on this host`,
        );
      }
      validateProcessComposeRecord(record);
    },

    async listRows(): Promise<ServiceAdapterRow[]> {
      return readAllRows();
    },

    async readRow(name: string): Promise<ServiceAdapterRow | undefined> {
      return readSingleRow(name);
    },

    async readDrift(name: string): Promise<ServiceDrift | undefined> {
      return readSingleRow(name)?.drift;
    },

    async writeRow(record: ServiceRecord, previous?: ServiceAdapterRow): Promise<ServiceWriteResult> {
      validateProcessComposeRecord(record);
      const existingText = existsSync(managedFile) ? readFileSync(managedFile, 'utf8') : undefined;
      const { yamlText, entry } = upsertProcessInYaml(existingText, record, vaultExecBin);

      // Validate candidate YAML with `--dry-run` before atomically replacing `managedFile` (mode 0600).
      if (client !== undefined) {
        mkdirSync(dirname(managedFile), { recursive: true });
        const checkTmp = `${managedFile}.check.${String(process.pid)}.${String(Date.now())}.yaml`;
        try {
          writeFileSync(checkTmp, yamlText, { mode: OWNER_ONLY });
          try { chmodSync(checkTmp, OWNER_ONLY); } catch { /* ignore */ }
          const dry = await client.dryRun([...baseFiles, checkTmp]);
          if (!dry.ok) {
            throw new RpcError(INVALID_PARAMS, dry.reason ?? 'process-compose --dry-run rejected updated YAML');
          }
        } finally {
          if (existsSync(checkTmp)) {
            try { unlinkSync(checkTmp); } catch { /* ignore */ }
          }
        }
      }

      writeFileAtomicOwnerOnly(managedFile, yamlText);
      writeSettingsFile(record);

      // Save never interrupts a running process (`editTakesEffect: 'apply-and-restart'`).
      const prevSidecar = previous === undefined ? undefined : readComposeSidecar(sidecarDir, record.name);
      let appliedRevision = prevSidecar?.appliedRevision;
      if (appliedRevision === undefined && previous !== undefined && client !== undefined) {
        try {
          const live = await client.listProcesses();
          if (live.some((p) => p.name === record.name)) {
            appliedRevision = previous.revision;
          }
        } catch {
          // Supervisor unreachable; leave appliedRevision unset.
        }
      }

      writeComposeSidecar(sidecarDir, record.name, {
        version: 1,
        acceptedRevision: entry.revision,
        ...(appliedRevision === undefined ? {} : { appliedRevision }),
        acceptedProcess: entry.parsed!,
        record,
      });

      return { revision: entry.revision };
    },

    async removeRow(name: string): Promise<void> {
      if (existsSync(managedFile)) {
        const text = readFileSync(managedFile, 'utf8');
        const next = removeProcessFromYaml(text, name);
        writeFileAtomicOwnerOnly(managedFile, next);
      }
      removeComposeSidecar(sidecarDir, name);
    },

    async acceptDrift(name: string, expectedRevision: string): Promise<ServiceAdapterRow> {
      const owned = readOwnedEntries().get(name);
      if (owned === undefined) {
        throw new RpcError(INVALID_PARAMS, `service "${name}" does not exist in ${managedFile}`);
      }
      if (owned.revision !== expectedRevision) {
        throw new RpcError(
          CONFLICT,
          `service ${name} changed on disk (expected revision ${expectedRevision}, found ${owned.revision})`,
        );
      }
      if (owned.parsed === undefined) {
        throw new RpcError(INVALID_PARAMS, `service ${name} in ${managedFile} could not be parsed`);
      }
      if (owned.parsed.malformedVaultWrapper === true) {
        throw new RpcError(
          INVALID_PARAMS,
          `service ${name} uses a malformed or foreign vault exec wrapper and cannot be accepted`,
        );
      }
      const prevSidecar = readComposeSidecar(sidecarDir, name);
      const record = recordFromParsed(name, owned.parsed, prevSidecar);
      writeComposeSidecar(sidecarDir, name, {
        version: 1,
        acceptedRevision: owned.revision,
        ...(prevSidecar?.appliedRevision === undefined ? {} : { appliedRevision: prevSidecar.appliedRevision }),
        acceptedProcess: owned.parsed,
        record,
      });
      return buildOwnedRow(owned);
    },

    async readLive(row: ServiceAdapterRow): Promise<ServiceLiveReading> {
      if (client === undefined) return { status: 'unreachable' };
      try {
        const list = await client.listProcesses();
        const found = list.find((p) => p.name === row.id);
        return mapComposeLiveStatus(found);
      } catch {
        return { status: 'unreachable' };
      }
    },

    async readLiveBatch(rows: readonly ServiceAdapterRow[]): Promise<Map<string, ServiceLiveReading>> {
      const out = new Map<string, ServiceLiveReading>();
      if (client === undefined) {
        for (const row of rows) out.set(row.id, { status: 'unreachable' });
        return out;
      }
      try {
        const list = await client.listProcesses();
        const byName = new Map(list.map((p) => [p.name, p]));
        for (const row of rows) {
          out.set(row.id, mapComposeLiveStatus(byName.get(row.id)));
        }
      } catch {
        for (const row of rows) out.set(row.id, { status: 'unreachable' });
      }
      return out;
    },

    async runVerb(verb: 'start' | 'stop' | ServiceLifecycleVerb, row: ServiceAdapterRow): Promise<void> {
      const c = requireClient();

      if (verb === 'stop') {
        await c.stopProcess(row.id);
        return;
      }

      if (verb === 'apply') {
        // Per-row `POST /process` ONLY — never calls `project update`.
        await applySingleRow(c, row.id);
        return;
      }

      if (verb === 'restart') {
        // Per-row `POST /process` already stops and re-runs the process; when pendingApply ran an update, skip `POST /process/restart` to avoid restarting twice.
        if (row.pendingApply === true) {
          await applySingleRow(c, row.id);
          return;
        }
        await c.restartProcess(row.id);
        persistAppliedRevision(row.id, row.revision);
        return;
      }

      if (verb === 'start') {
        const live = await c.listProcesses();
        const known = live.find((p) => p.name === row.id);
        if (known !== undefined) {
          if (row.pendingApply === true) {
            // `POST /process` updates and runs the process; only call `/process/start` if it is not yet running.
            await applySingleRow(c, row.id);
            const afterApply = await c.listProcesses();
            const afterApplyRow = afterApply.find((p) => p.name === row.id);
            if (afterApplyRow === undefined || (afterApplyRow.status.toLowerCase() !== 'running' && afterApplyRow.is_running !== true)) {
              await c.startProcess(row.id);
            }
            return;
          }
          await c.startProcess(row.id);
          persistAppliedRevision(row.id, row.revision);
          return;
        }

        // Brand-new row not yet registered in process-compose: requires `project update`.
        // 1. Verify `GET /project/state` `fileNames` matches configured `baseFiles + file` before calling `project update`.
        const mismatch = await verifyProjectFileNames(c);
        if (mismatch !== undefined) {
          throw new RpcError(CONFLICT, mismatch);
        }

        // 2. Refuse `project update` while ANY other row in `file` has `pendingApply`, unaccepted drift, or is unregistered (saved, never started).
        const liveNames = new Set(live.map((p) => p.name));
        const ownedRows = [...readOwnedEntries().values()].map(buildOwnedRow);
        const blockingPending: string[] = [];
        const blockingDrifted: string[] = [];
        const blockingUnregistered: string[] = [];
        for (const sibling of ownedRows) {
          if (sibling.id === row.id) continue;
          if (sibling.pendingApply === true) blockingPending.push(sibling.id);
          if (sibling.drift.drifted === true) blockingDrifted.push(sibling.id);
          if (!liveNames.has(sibling.id)) blockingUnregistered.push(sibling.id);
        }
        if (blockingPending.length > 0 || blockingDrifted.length > 0 || blockingUnregistered.length > 0) {
          const parts: string[] = [];
          if (blockingPending.length > 0) parts.push(`pendingApply: ${blockingPending.join(', ')}`);
          if (blockingDrifted.length > 0) parts.push(`unaccepted drift: ${blockingDrifted.join(', ')}`);
          if (blockingUnregistered.length > 0) parts.push(`never-started: ${blockingUnregistered.join(', ')}`);
          throw new RpcError(
            CONFLICT,
            `cannot register new process "${row.id}" via project update while sibling rows have unapplied, drifted, or never-started edits (${parts.join('; ')}); apply, accept, or remove those rows first`,
          );
        }

        await c.projectUpdate(allConfiguredFiles);
        persistAppliedRevision(row.id, row.revision);

        // Ensure the newly added process is started if project update did not auto-start it.
        const after = await c.listProcesses();
        const afterRow = after.find((p) => p.name === row.id);
        if (afterRow === undefined || (afterRow.status.toLowerCase() !== 'running' && afterRow.is_running !== true)) {
          await c.startProcess(row.id);
        }
        return;
      }

      throw new RpcError(INVALID_PARAMS, `process-compose does not support verb "${verb}"`);
    },

    async readLogs(name: string, lines: number): Promise<string[]> {
      const c = requireClient();
      return await c.readLogs(name, lines);
    },
  };
}
