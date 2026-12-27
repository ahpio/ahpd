/**
 * `@ahpd/services` plugin entrypoint.
 *
 * Registers the `service` list (`x-ahpd-services://`), `service:*` grants,
 * `services` trigger type, agent tools, periodic monitor, and enabled OS kinds.
 */

import { existsSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { isRecord, reason } from '@ahpd/sdk';
import type { PluginHost } from '@ahpd/sdk';
import { createChangeLog } from './core/changelog.js';
import { createServiceMonitor } from './core/monitor.js';
import { validateSafePrefix } from './core/policy.js';
import { registerServiceKind, type RegisteredServiceKind } from './core/register.js';
import { createServicesTools } from './core/tools.js';
import type {
  ServiceKindAdapter,
  ServicesOptions,
  ServicesToolsOptions,
  ToolsReadMode,
  ToolsWriteMode,
} from './core/types.js';
import { createLaunchdKind } from './launchd/index.js';
import { DEFAULT_LAUNCHD_LABEL_PREFIX } from './launchd/plist.js';
import { createProcessComposeKind } from './process-compose/index.js';
import { createSystemdKind, defaultSystemdUnitDir } from './systemd/index.js';
import {
  createSystemdSystemKind,
  DEFAULT_SYSTEMD_SYSTEM_PREFIX,
} from './systemd/system.js';
import type { RunCommand } from './systemd/systemctl.js';
import { DEFAULT_SYSTEMD_PREFIX, unitFileName } from './systemd/units.js';

export const name = 'services';
export const title = 'Services';
export const defaults: Record<string, unknown> = {
  plainEnv: [],
  remoteCommands: false,
  allowedUsers: [],
  checkEvery: '5m',
  tools: { read: 'on', write: 'optIn' },
  systemd: { prefix: DEFAULT_SYSTEMD_PREFIX },
  launchd: { labelPrefix: DEFAULT_LAUNCHD_LABEL_PREFIX },
};

/** Parse a duration string (`30s`, `5m`, `1h`) or number in ms into milliseconds. */
export const parseDurationMs = (raw: unknown, fallbackMs: number): number => {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw !== 'string') return fallbackMs;
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/iu.exec(raw.trim());
  if (m === null) return fallbackMs;
  const num = Number(m[1]);
  const unit = (m[2] ?? 'ms').toLowerCase();
  if (unit === 'h') return Math.round(num * 3_600_000);
  if (unit === 'm') return Math.round(num * 60_000);
  if (unit === 's') return Math.round(num * 1000);
  return Math.round(num);
};

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.length > 0) : [];

const resolveCurrentUser = (): string => {
  try {
    return userInfo().username;
  } catch {
    return process.env['USER'] ?? process.env['USERNAME'] ?? 'unknown';
  }
};

export interface ServicesRuntimeOverrides {
  /** Override current OS user name (for deterministic tests). */
  currentOsUser?: string;
  /** Override numeric POSIX uid for `launchd` `gui/<uid>` domain (for deterministic tests). */
  uid?: number;
  /** Override platform detection (defaults to `process.platform`). */
  platform?: NodeJS.Platform;
  /** Override command runner for `systemd` and `launchd` (for deterministic tests). */
  runCommand?: RunCommand;
  /** Override `ahpd` binary path for `vault exec` wrappers. */
  vaultExecBin?: string;
  /** Override root helper path for `systemd-system` tests. */
  systemdHelperPath?: string;
  /** Override `fetch` for health checks and HTTP actions. */
  fetchImpl?: typeof fetch;
  /** Extra adapters (for testing kind-agnostic core without systemd). */
  extraAdapters?: ServiceKindAdapter[];
}

const normalizeToolsOptions = (raw: unknown): ServicesToolsOptions => {
  if (raw === undefined) return { read: 'on', write: 'optIn' };
  if (!isRecord(raw)) throw new Error('tools option must be an object with read and write modes');
  const readRaw = raw['read'] ?? 'on';
  const writeRaw = raw['write'] ?? 'optIn';
  if (readRaw !== 'on' && readRaw !== 'optIn' && readRaw !== 'off') {
    throw new Error(`tools.read (${JSON.stringify(readRaw)}) must be "on", "optIn", or "off"`);
  }
  if (writeRaw !== 'optIn' && writeRaw !== 'off') {
    throw new Error(`tools.write (${JSON.stringify(writeRaw)}) must be "optIn" or "off" (write tools can never be "on")`);
  }
  return { read: readRaw as ToolsReadMode, write: writeRaw as ToolsWriteMode };
};

export const normalizeOptions = (
  host: PluginHost,
  rawOptions: Record<string, unknown>,
): ServicesOptions => ({
  machine: typeof rawOptions['machine'] === 'string' && rawOptions['machine'] !== ''
    ? rawOptions['machine']
    : host.hostName,
  ...(Array.isArray(rawOptions['kinds']) ? { kinds: stringList(rawOptions['kinds']) } : {}),
  plainEnv: stringList(rawOptions['plainEnv']),
  remoteCommands: rawOptions['remoteCommands'] === true,
  allowedUsers: stringList(rawOptions['allowedUsers']),
  changeLog: typeof rawOptions['changeLog'] === 'string' && rawOptions['changeLog'] !== ''
    ? rawOptions['changeLog']
    : join(host.configDir, 'services', 'changes.jsonl'),
  checkEveryMs: parseDurationMs(rawOptions['checkEvery'], 5 * 60_000),
  tools: normalizeToolsOptions(rawOptions['tools']),
});

export function apply(
  host: PluginHost,
  rawOptions: Record<string, unknown> = {},
  overrides: ServicesRuntimeOverrides = {},
): void {
  const systemdRaw = isRecord(rawOptions['systemd']) ? rawOptions['systemd'] : {};
  const systemdSystemRaw = isRecord(rawOptions['systemdSystem']) ? rawOptions['systemdSystem'] : {};
  const launchdRaw = isRecord(rawOptions['launchd']) ? rawOptions['launchd'] : {};
  const processComposeRaw = isRecord(rawOptions['processCompose']) ? rawOptions['processCompose'] : {};
  const systemdPrefix = systemdRaw['prefix'] !== undefined
    ? validateSafePrefix(systemdRaw['prefix'], 'systemd.prefix')
    : DEFAULT_SYSTEMD_PREFIX;
  const systemdSystemPrefix = systemdSystemRaw['prefix'] !== undefined
    ? validateSafePrefix(systemdSystemRaw['prefix'], 'systemdSystem.prefix')
    : DEFAULT_SYSTEMD_SYSTEM_PREFIX;
  const launchdLabelPrefix = launchdRaw['labelPrefix'] !== undefined
    ? validateSafePrefix(launchdRaw['labelPrefix'], 'launchd.labelPrefix')
    : DEFAULT_LAUNCHD_LABEL_PREFIX;

  const options = normalizeOptions(host, rawOptions);
  const currentOsUser = overrides.currentOsUser ?? resolveCurrentUser();
  const platform = overrides.platform ?? process.platform;
  const changeLog = createChangeLog(options.changeLog, options.machine);

  // Register `service` subject grants (`service:secrets` intentionally omitted).
  host.registerGrants('service', {
    title: 'Services',
    description: 'View, control, configure, and run actions on supervised machine services.',
    operations: ['get', 'put', 'delete', 'logs', 'control', 'configure', 'command', 'action'],
  });

  // Register the single-machine `service` list (`instances: false`).
  host.registerList({
    name: 'service',
    channel: 'x-ahpd-services',
    title: 'Services',
    description: `Supervised services running on ${options.machine}.`,
    icon: 'server-process',
    instances: false,
    acceptsFields: true,
    filters: [
      { field: 'status', type: 'enum' },
      { field: 'provenance', type: 'enum' },
      { field: 'drifted', type: 'boolean' },
    ],
    search: ['name'],
    sorts: ['name', 'status'],
    defaultSort: 'name',
    display: {
      placement: 'manage',
      title: 'name',
      badge: 'status',
      meta: ['provenance', 'version'],
    },
    open: { kind: 'detail' },
  });

  // Register trigger type for service failure and health transitions.
  host.registerTriggerType({
    type: 'services',
    title: 'Services',
    description: 'Fires when a supervised service fails or its health check status changes.',
    events: [
      { id: 'failed', title: 'Service failed', description: 'A service transitioned to failed state.' },
      { id: 'health_changed', title: 'Health changed', description: 'A service health check transitioned between healthy and unhealthy.' },
    ],
  });

  const registeredKinds: RegisteredServiceKind[] = [];
  const monitor = createServiceMonitor({
    host,
    machine: options.machine,
    adapters: () => registeredKinds.map((one) => one.adapter),
    onRowChanged: (kindName, rowName) => {
      const found = registeredKinds.find((one) => one.adapter.name === kindName);
      found?.handle.changed(undefined, rowName);
    },
    ...(overrides.fetchImpl === undefined ? {} : { fetchImpl: overrides.fetchImpl }),
  });

  const enabledKinds = options.kinds ?? (
    platform === 'linux' ? ['systemd']
      : platform === 'darwin' ? ['launchd']
        : []
  );
  const adaptersToRegister: ServiceKindAdapter[] = [...(overrides.extraAdapters ?? [])];

  let systemdUserAdapter: ServiceKindAdapter | undefined;
  if (enabledKinds.includes('systemd')) {
    const unitDir = typeof systemdRaw['unitDir'] === 'string' && systemdRaw['unitDir'] !== ''
      ? systemdRaw['unitDir']
      : undefined;
    systemdUserAdapter = createSystemdKind({
      configDir: host.configDir,
      options,
      currentOsUser,
      ...(unitDir === undefined ? {} : { unitDir }),
      prefix: systemdPrefix,
      ...(overrides.vaultExecBin === undefined ? {} : { vaultExecBin: overrides.vaultExecBin }),
      ...(overrides.runCommand === undefined ? {} : { runCommand: overrides.runCommand }),
    });
    adaptersToRegister.push(systemdUserAdapter);
  }

  if (enabledKinds.includes('systemd-system')) {
    const unitDir = typeof systemdSystemRaw['unitDir'] === 'string' && systemdSystemRaw['unitDir'] !== ''
      ? systemdSystemRaw['unitDir']
      : undefined;
    const credentialsDir = typeof systemdSystemRaw['credentialsDir'] === 'string' && systemdSystemRaw['credentialsDir'] !== ''
      ? systemdSystemRaw['credentialsDir']
      : undefined;
    const helperPath = overrides.systemdHelperPath
      ?? (typeof systemdSystemRaw['helperPath'] === 'string' && systemdSystemRaw['helperPath'] !== ''
        ? systemdSystemRaw['helperPath']
        : undefined);
    const siblingUnitDir = typeof systemdRaw['unitDir'] === 'string' && systemdRaw['unitDir'] !== ''
      ? systemdRaw['unitDir']
      : defaultSystemdUnitDir();
    adaptersToRegister.push(createSystemdSystemKind({
      host,
      configDir: host.configDir,
      options,
      ...(unitDir === undefined ? {} : { unitDir }),
      ...(credentialsDir === undefined ? {} : { credentialsDir }),
      prefix: systemdSystemPrefix,
      ...(helperPath === undefined ? {} : { helperPath }),
      ...(systemdUserAdapter === undefined ? {} : {
        hasSiblingRow: (rowName) => existsSync(join(siblingUnitDir, unitFileName(systemdPrefix, rowName))),
      }),
      ...(overrides.runCommand === undefined ? {} : { runCommand: overrides.runCommand }),
    }));
  }

  if (enabledKinds.includes('launchd')) {
    const agentDir = typeof launchdRaw['agentDir'] === 'string' && launchdRaw['agentDir'] !== ''
      ? launchdRaw['agentDir']
      : undefined;
    const logDir = typeof launchdRaw['logDir'] === 'string' && launchdRaw['logDir'] !== ''
      ? launchdRaw['logDir']
      : undefined;
    adaptersToRegister.push(createLaunchdKind({
      configDir: host.configDir,
      options,
      currentOsUser,
      ...(overrides.uid === undefined ? {} : { uid: overrides.uid }),
      ...(agentDir === undefined ? {} : { agentDir }),
      labelPrefix: launchdLabelPrefix,
      ...(logDir === undefined ? {} : { logDir }),
      ...(overrides.vaultExecBin === undefined ? {} : { vaultExecBin: overrides.vaultExecBin }),
      ...(overrides.runCommand === undefined ? {} : { runCommand: overrides.runCommand }),
    }));
  }

  if (enabledKinds.includes('process-compose')) {
    const pcFile = typeof processComposeRaw['file'] === 'string' && processComposeRaw['file'] !== ''
      ? processComposeRaw['file']
      : undefined;
    const pcBaseFiles = stringList(processComposeRaw['baseFiles']);
    const pcSocket = typeof processComposeRaw['socket'] === 'string' && processComposeRaw['socket'] !== ''
      ? processComposeRaw['socket']
      : undefined;
    const pcTokenFile = typeof processComposeRaw['tokenFile'] === 'string' && processComposeRaw['tokenFile'] !== ''
      ? processComposeRaw['tokenFile']
      : undefined;
    const pcBinary = typeof processComposeRaw['binary'] === 'string' && processComposeRaw['binary'] !== ''
      ? processComposeRaw['binary']
      : undefined;
    const siblingUnitDir = typeof systemdRaw['unitDir'] === 'string' && systemdRaw['unitDir'] !== ''
      ? systemdRaw['unitDir']
      : defaultSystemdUnitDir();
    adaptersToRegister.push(createProcessComposeKind({
      configDir: host.configDir,
      options,
      currentOsUser,
      ...(pcFile === undefined ? {} : { file: pcFile }),
      ...(pcBaseFiles.length === 0 ? {} : { baseFiles: pcBaseFiles }),
      ...(pcSocket === undefined ? {} : { socket: pcSocket }),
      ...(pcTokenFile === undefined ? {} : { tokenFile: pcTokenFile }),
      ...(pcBinary === undefined ? {} : { binary: pcBinary }),
      ...(overrides.vaultExecBin === undefined ? {} : { vaultExecBin: overrides.vaultExecBin }),
      ...(systemdUserAdapter === undefined ? {} : {
        hasSiblingRow: (rowName) => existsSync(join(siblingUnitDir, unitFileName(systemdPrefix, rowName))),
      }),
      ...(overrides.runCommand === undefined ? {} : { runCommand: overrides.runCommand }),
    }));
  }

  for (const adapter of adaptersToRegister) {
    registeredKinds.push(registerServiceKind({
      host,
      adapter,
      options,
      changeLog,
      monitor,
      currentOsUser,
      ...(overrides.vaultExecBin === undefined ? {} : { vaultExecBin: overrides.vaultExecBin }),
      ...(overrides.fetchImpl === undefined ? {} : { fetchImpl: overrides.fetchImpl }),
    }));
  }

  // Register grouped agent tools according to `tools.read` and `tools.write`.
  const toolsHandle = createServicesTools({
    host,
    kinds: () => registeredKinds,
    ...(options.tools === undefined ? {} : { modes: options.tools }),
  });
  for (const tool of toolsHandle.tools) {
    host.registerTool(tool);
  }

  // Run startup supervisor version check + initial drift/health check without starting any service.
  const boot = async (): Promise<void> => {
    for (const reg of registeredKinds) {
      try {
        const sup = await reg.adapter.checkSupervisor();
        if (!sup.reachable) {
          host.alert({
            level: 'warning',
            ref: `services-supervisor:${reg.adapter.name}`,
            text: `[${options.machine}] ${reg.adapter.name} supervisor unreachable: ${sup.reason ?? 'not available'}`,
          });
        } else if (sup.watchOnly === true) {
          host.alert({
            level: 'warning',
            ref: `services-supervisor:${reg.adapter.name}`,
            text: `[${options.machine}] ${sup.reason ?? `${reg.adapter.name} is watch-only`}`,
          });
        } else {
          host.clearAlert(`services-supervisor:${reg.adapter.name}`);
        }
      } catch (error) {
        host.log.warn(`services: supervisor check for ${reg.adapter.name} failed: ${reason(error)}`);
      }
    }
    await monitor.checkAll();
    monitor.start(options.checkEveryMs);
  };

  host.on('listening', () => { void boot(); });
  const bootTimer = setTimeout(() => { void boot(); }, 0);
  bootTimer.unref?.();

  host.registerClose(async () => {
    clearTimeout(bootTimer);
    monitor.stop();
    toolsHandle.close();
    for (const reg of registeredKinds) {
      await reg.adapter.close?.();
    }
  });
}
