/**
 * `@ahpd/deploy` plugin entrypoint.
 *
 * Registers:
 * - Grants: `service:deploy`, `service:rollback`, `deployment:get`, `release:get`, `release:put`.
 * - Instance lists: `deployment` (`x-ahpd-deployments://`) and `release` (`x-ahpd-releases://`),
 *   each with one host-owned instance per service (`<service>/<id>`), dynamically
 *   synced as services appear and go on `x-ahpd-services://`.
 * - Long operation `deploy` attached onto service kinds (`<kind>/deploy`) under `service:deploy`.
 * - Release operations `rollback` (`service:rollback`), `pin` (`release:put`), `unpin` (`release:put`).
 * - Trigger type `deploy` (`succeeded`, `failed`, `rolled_back`).
 * - Configurable agent tools (`tools.read` and `tools.write`).
 */

import { userInfo } from 'node:os';
import { canForRow, isRecord, reason, RpcError } from '@ahpd/sdk';
import type {
  Grant,
  ListFieldsHandle,
  ListKindHandle,
  ListOperationHandle,
  ListProcess,
  ListRow,
  PluginHost,
  PluginPeer,
  Principal,
} from '@ahpd/sdk';
import {
  DEFAULT_IMAGE_RUNTIME,
  DEFAULT_KINDS,
  DEFAULT_PASS_ENV,
  DEFAULT_STRATEGIES,
  INVALID_PARAMS,
  normalizeDeployOptions,
} from './options.js';
import { executeDeploy, executeRollback, type PipelineDeps } from './pipeline.js';
import { createDeployStore, type DeployStore } from './store.js';
import { createDeployTools } from './tools.js';
import type { DeploymentRecord, ReleaseRecord, TargetServiceInfo } from './types.js';

export const name = 'deploy';
export const title = 'Deploy';
export const defaults: Record<string, unknown> = {
  allowedUsers: [],
  strategies: DEFAULT_STRATEGIES,
  kinds: DEFAULT_KINDS,
  passEnv: DEFAULT_PASS_ENV,
  keep: 3,
  timeouts: { fetch: '5m', build: '10m', beforeSwitch: '5m', check: '1m' },
  git: { allowedRepos: [] },
  artifact: { allowedSources: [] },
  image: { runtime: DEFAULT_IMAGE_RUNTIME, allowedImages: [], allowRootfulDaemon: false },
  tools: { read: 'on', write: 'optIn' },
};

const SERVICES_CHANNEL = 'x-ahpd-services://';

const resolveCurrentUser = (): string => {
  try {
    return userInfo().username;
  } catch {
    return process.env['USER'] ?? process.env['USERNAME'] ?? 'unknown';
  }
};

export interface DeployRuntimeOverrides {
  /** Override current OS user name (for deterministic tests). */
  currentOsUser?: string;
  /** Override `git` executable path (defaults to `'git'`). */
  gitBin?: string;
  /** Override OCI container runtime executable path or argv prefix for tests (`docker` or `podman`). */
  imageBin?: string | readonly string[];
  /** Override `ahpd` executable path or argv prefix for `vault exec` wrappers (defaults to `'ahpd'`). */
  vaultExecBin?: string | readonly string[];
  /** Extra env passed only when running `vault exec` (for tests pointing at temp configDir). */
  vaultExecEnv?: Record<string, string>;
  /** Override base host environment used to project `passEnv` (for deterministic tests). */
  baseEnv?: NodeJS.ProcessEnv;
  /** Override `fetch` for artifact downloads and HTTP health checks. */
  fetchImpl?: typeof fetch;
  /** Override reading a service row (defaults to `resourceRead service://<name>` via plugin peer). */
  readService?: (name: string) => Promise<TargetServiceInfo | undefined>;
  /** Override restarting a service row (defaults to `x-ahpd/invokeOperation` as `plugin:deploy`). */
  restartService?: (service: TargetServiceInfo, verb: 'restart' | 'reload') => Promise<void>;
  /** Skip subscribing to `x-ahpd-services://` automatically (useful in isolated unit tests). */
  disableServiceWatcher?: boolean;
}

const DEPLOYMENT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    id: { type: 'string', readOnly: true },
    service: { type: 'string', readOnly: true },
    machine: { type: 'string', readOnly: true },
    strategy: { type: 'string', enum: ['git', 'artifact', 'image'], readOnly: true },
    versionAsked: { type: 'string', readOnly: true },
    versionResolved: { type: 'string', readOnly: true },
    from: { type: 'string', readOnly: true },
    to: { type: 'string', readOnly: true },
    whoAsked: { type: 'string', readOnly: true },
    startedAt: { type: 'string', readOnly: true },
    finishedAt: { type: 'string', readOnly: true },
    outcome: { type: 'string', readOnly: true },
    rollbackOf: { type: 'string', readOnly: true },
    error: { type: 'string', readOnly: true },
    steps: { type: 'array', items: { type: 'object' }, readOnly: true },
  },
};

const RELEASE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    id: { type: 'string', readOnly: true },
    service: { type: 'string', readOnly: true },
    sha: { type: 'string', readOnly: true },
    version: { type: 'string', readOnly: true },
    strategy: { type: 'string', enum: ['git', 'artifact', 'image'], readOnly: true },
    folder: { type: 'string', readOnly: true },
    createdAt: { type: 'string', readOnly: true },
    current: { type: 'boolean', readOnly: true },
    previous: { type: 'boolean', readOnly: true },
    pinned: { type: 'boolean', readOnly: true },
    pruned: { type: 'boolean', readOnly: true },
    deploymentId: { type: 'string', readOnly: true },
  },
};

const DEPLOY_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['version'],
  additionalProperties: false,
  properties: {
    version: {
      type: 'string',
      minLength: 1,
      title: 'Version',
      description: 'Git branch/tag/commit or artifact version to deploy.',
    },
  },
};

const DEPLOYED_FIELD_SCHEMA: Record<string, unknown> = {
  type: 'object',
  title: 'Deployed release',
  description: 'Currently active release on disk for this service.',
  readOnly: true,
  additionalProperties: false,
  properties: {
    releaseId: { type: 'string', readOnly: true },
    version: { type: 'string', readOnly: true },
    sha: { type: 'string', readOnly: true },
    strategy: { type: 'string', enum: ['git', 'artifact', 'image'], readOnly: true },
    deployedAt: { type: 'string', readOnly: true },
    deploymentId: { type: 'string', readOnly: true },
  },
};

const DEPLOYING_FIELD_SCHEMA: Record<string, unknown> = {
  type: 'object',
  title: 'Active deployment',
  description: 'In-progress deployment or rollback currently running for this service.',
  readOnly: true,
  additionalProperties: false,
  properties: {
    deploymentId: { type: 'string', readOnly: true },
    versionAsked: { type: 'string', readOnly: true },
    step: { type: 'string', readOnly: true },
    startedAt: { type: 'string', readOnly: true },
    rollbackOf: { type: 'string', readOnly: true },
  },
};

const activeStepOf = (row: DeploymentRecord): string => {
  for (let i = row.steps.length - 1; i >= 0; i -= 1) {
    const step = row.steps[i];
    if (step?.status === 'running') return step.name;
  }
  return row.steps.at(-1)?.name ?? 'resolve';
};

const isSwitchedOutcome = (outcome: string): boolean =>
  outcome === 'switched, checked' || outcome === 'switched, unchecked';

const compareFinishedDesc = (left: DeploymentRecord, right: DeploymentRecord): number => {
  const byTime = (right.finishedAt ?? right.startedAt).localeCompare(left.finishedAt ?? left.startedAt);
  if (byTime !== 0) return byTime;
  return right.id.localeCompare(left.id);
};

/**
 * Compute read-only live `deployed` and `deploying` fields for one service row.
 *
 * Intentionally omits `whoAsked` so deployer identity stays behind `deployment:get`.
 * `deployed.deployedAt` and `deployed.deploymentId` reflect the most recent finished
 * deployment that switched `current` to that release (including rollbacks), falling
 * back to `release.createdAt` and `release.deploymentId` when no matching deployment
 * row exists.
 */
export const readServiceDeployFields = (
  store: DeployStore,
  service: string,
): Record<string, unknown> | undefined => {
  const deployments = store.listDeployments(service);
  const current = store.currentRelease(service);
  const active = deployments.find((d) => d.outcome === 'running');
  if (current === undefined && active === undefined) return undefined;

  const out: Record<string, unknown> = {};
  if (current !== undefined) {
    const switched = deployments
      .filter((d) => d.to === current.id && isSwitchedOutcome(d.outcome))
      .sort(compareFinishedDesc)[0];
    out['deployed'] = {
      releaseId: current.id,
      version: current.version,
      sha: current.sha,
      strategy: current.strategy,
      deployedAt: switched?.finishedAt ?? switched?.startedAt ?? current.createdAt,
      deploymentId: switched?.id ?? current.deploymentId,
    };
  }
  if (active !== undefined) {
    out['deploying'] = {
      deploymentId: active.id,
      versionAsked: active.versionAsked,
      step: activeStepOf(active),
      startedAt: active.startedAt,
      ...(active.rollbackOf === undefined ? {} : { rollbackOf: active.rollbackOf }),
    };
  }
  return out;
};

const canReadService = (reader: Principal | undefined, service: string): boolean => {
  if (reader === undefined) return true;
  return canForRow(reader, 'service:get' as Grant, service);
};

export function apply(
  host: PluginHost,
  rawOptions: Record<string, unknown> = {},
  overrides: DeployRuntimeOverrides = {},
): void {
  const options = normalizeDeployOptions(host, rawOptions);
  const currentOsUser = overrides.currentOsUser ?? resolveCurrentUser();
  const store = createDeployStore(options.stateDir);
  const gitBin = overrides.gitBin ?? 'git';
  const vaultExecBin = overrides.vaultExecBin ?? 'ahpd';
  const fetchImpl = overrides.fetchImpl ?? fetch;

  // Recover any unfinished deploy from a prior crash immediately (`outcome unknown at <step>`).
  const recovered = store.recoverIncomplete();
  for (const row of recovered) {
    host.log.warn(`deploy: settled interrupted run ${row.service}/${row.id} as "${row.outcome}"`);
  }

  // Register grants on `service` (merged with `@ahpd/services`), `deployment`, and `release`.
  host.registerGrants('service', {
    title: 'Services',
    description: 'Deploy declared versions and roll back releases of supervised services.',
    operations: ['deploy', 'rollback'],
  });
  host.registerGrants('deployment', {
    title: 'Deployments',
    description: 'View persistent deployment run history.',
    operations: ['get'],
  });
  host.registerGrants('release', {
    title: 'Releases',
    description: 'View releases, pin or unpin releases, and roll back to releases on disk.',
    operations: ['get', 'put'],
  });

  // Register `deployments` and `releases` as instance lists (`<service>/<id>`).
  host.registerList({
    name: 'deployment',
    channel: 'x-ahpd-deployments',
    title: 'Deployments',
    description: `Deployment runs recorded on ${options.machine}.`,
    icon: 'rocket',
    instances: true,
    filters: [
      { field: 'strategy', type: 'enum' },
    ],
    search: ['service', 'versionAsked', 'versionResolved', 'outcome', 'whoAsked'],
    sorts: ['startedAt', 'service', 'outcome'],
    defaultSort: '-startedAt',
    display: {
      placement: 'manage',
      title: 'versionAsked',
      subtitle: 'service',
      badge: 'outcome',
      timestamp: 'startedAt',
      meta: ['strategy', 'whoAsked'],
    },
    open: { kind: 'detail' },
  });

  host.registerList({
    name: 'release',
    channel: 'x-ahpd-releases',
    title: 'Releases',
    description: `Releases built or unpacked on ${options.machine}.`,
    icon: 'package',
    instances: true,
    filters: [
      { field: 'current', type: 'boolean' },
      { field: 'previous', type: 'boolean' },
      { field: 'pinned', type: 'boolean' },
      { field: 'pruned', type: 'boolean' },
    ],
    search: ['service', 'version', 'sha'],
    sorts: ['createdAt', 'service'],
    defaultSort: '-createdAt',
    display: {
      placement: 'manage',
      title: 'version',
      subtitle: 'service',
      timestamp: 'createdAt',
      meta: ['current', 'pinned', 'pruned'],
    },
    open: { kind: 'detail' },
  });

  // Register trigger type for deploy completion events.
  host.registerTriggerType({
    type: 'deploy',
    title: 'Deploy',
    description: 'Fires when a deployment or rollback finishes.',
    events: [
      { id: 'succeeded', title: 'Deploy succeeded', description: 'A service deployment completed.' },
      { id: 'failed', title: 'Deploy failed', description: 'A deployment or rollback failed or switched back.' },
      { id: 'rolled_back', title: 'Service rolled back', description: 'A service rolled back to an earlier release.' },
    ],
  });

  const activeInstances = new Set<string>();
  let deploymentHandle: ListKindHandle | undefined;
  let releaseHandle: ListKindHandle | undefined;
  let serviceFieldsHandle: ListFieldsHandle | undefined;

  const ensureInstance = (serviceName: string): void => {
    if (serviceName === '' || serviceName.includes('/')) return;
    if (activeInstances.has(serviceName)) return;
    activeInstances.add(serviceName);
    const inst = { id: serviceName, title: serviceName, owner: 'host' as const };
    deploymentHandle?.addInstance(inst);
    releaseHandle?.addInstance(inst);
  };

  const dropInstance = (serviceName: string): void => {
    if (!activeInstances.delete(serviceName)) return;
    deploymentHandle?.removeInstance(serviceName);
    releaseHandle?.removeInstance(serviceName);
  };

  let peer: PluginPeer | undefined;
  let peerReady: Promise<PluginPeer> | undefined;
  const getPeer = async (): Promise<PluginPeer> => {
    if (peerReady === undefined) {
      peerReady = (async () => {
        const conn = host.connect();
        peer = conn;
        conn.onMessage((msg) => {
          if (msg['method'] !== 'action' || !isRecord(msg['params'])) return;
          if (msg['params']['channel'] !== SERVICES_CHANNEL) return;
          const action = isRecord(msg['params']['action']) ? msg['params']['action'] : undefined;
          if (action === undefined) return;
          const type = action['type'];
          const id = action['id'];
          if (typeof id !== 'string' || id === '') return;
          if (type === 'x-ahpd-services/added') {
            ensureInstance(id);
          } else if (type === 'x-ahpd-services/removed') {
            dropInstance(id);
          }
        });
        await conn.request('initialize', { clientId: 'plugin-deploy', protocolVersions: ['0.9.0'] });
        return conn;
      })().catch((err) => {
        peerReady = undefined;
        peer?.close();
        peer = undefined;
        throw err;
      });
    }
    return await peerReady;
  };

  const readService = overrides.readService ?? (async (serviceName: string): Promise<TargetServiceInfo | undefined> => {
    try {
      const p = await getPeer();
      const res = await p.request('resourceRead', { uri: `service://${serviceName}` }) as { data?: string };
      if (typeof res?.data !== 'string') return undefined;
      const parsed = JSON.parse(res.data) as { id?: string; kind?: string; record?: Record<string, unknown> };
      if (typeof parsed.kind !== 'string' || !isRecord(parsed.record)) return undefined;
      return { name: parsed.id ?? serviceName, kind: parsed.kind, record: parsed.record };
    } catch {
      return undefined;
    }
  });

  const restartService = overrides.restartService ?? (async (
    service: TargetServiceInfo,
    verb: 'restart' | 'reload',
  ): Promise<void> => {
    const p = await getPeer();
    await p.request('x-ahpd/invokeOperation', {
      channel: SERVICES_CHANNEL,
      operationId: `${service.kind}/${verb}`,
      target: { id: service.name },
    });
  });

  const emitTrigger = (
    event: 'succeeded' | 'failed' | 'rolled_back',
    payload: Record<string, unknown>,
  ): void => {
    try {
      host.fireTrigger('deploy', event, payload);
    } catch (error) {
      host.log.warn(`deploy: trigger ${event} failed: ${reason(error)}`);
    }
  };

  const pipelineDeps: PipelineDeps = {
    options,
    store,
    currentOsUser,
    gitBin,
    ...(overrides.imageBin === undefined ? {} : { imageBin: overrides.imageBin }),
    vaultExecBin,
    ...(overrides.vaultExecEnv === undefined ? {} : { vaultExecEnv: overrides.vaultExecEnv }),
    ...(overrides.baseEnv === undefined ? {} : { baseEnv: overrides.baseEnv }),
    fetchImpl,
    readService,
    restartService,
    ensureInstance,
    onDeploymentChanged: (service, id) => {
      deploymentHandle?.changed(service, id);
      serviceFieldsHandle?.changed(undefined, service);
    },
    onReleaseChanged: (service, id) => {
      releaseHandle?.changed(service, id);
      serviceFieldsHandle?.changed(undefined, service);
    },
    emitTrigger,
  };

  // Register `deployment` kind (read-only history rows).
  const toDeploymentRow = (row: DeploymentRecord): ListRow => ({
    id: row.id,
    instance: row.service,
    record: row as unknown as Record<string, unknown>,
  });

  deploymentHandle = host.registerKind({
    channel: 'x-ahpd-deployments',
    name: 'deployment',
    title: 'Deployment',
    description: 'Persistent record of one deploy or rollback run.',
    schema: DEPLOYMENT_SCHEMA,
    rows: {
      list: (_query, instance, reader) => {
        if (instance === undefined || !canReadService(reader, instance)) return [];
        return store.listDeployments(instance).map(toDeploymentRow);
      },
      read: (id, instance, reader) => {
        if (instance === undefined || !canReadService(reader, instance)) return undefined;
        const found = store.readDeployment(instance, id);
        return found === undefined ? undefined : toDeploymentRow(found);
      },
    },
    invoke: (operation) => {
      throw new RpcError(INVALID_PARAMS, `deployment rows are read-only (${operation} is not supported)`);
    },
  });

  // Register `release` kind with `rollback`, `pin`, and `unpin`.
  const toReleaseRow = (row: ReleaseRecord): ListRow => ({
    id: row.id,
    instance: row.service,
    record: row as unknown as Record<string, unknown>,
  });

  releaseHandle = host.registerKind({
    channel: 'x-ahpd-releases',
    name: 'release',
    title: 'Release',
    description: 'Versioned release unpacked on disk with rollback and pin controls.',
    schema: RELEASE_SCHEMA,
    operations: [
      {
        id: 'rollback',
        label: 'Rollback',
        description: 'Switch the service back to this release, restart it, and run its health check.',
        icon: 'history',
        confirmation: 'Roll back this service to the selected release?',
        grant: 'service:rollback' as Grant,
        offered: (record) => record['pruned'] !== true && record['current'] !== true,
      },
      {
        id: 'pin',
        label: 'Pin',
        description: 'Pin this release so pruning keeps its folder on disk.',
        icon: 'pin',
        grant: 'release:put' as Grant,
        offered: (record) => record['pruned'] !== true && record['pinned'] !== true,
      },
      {
        id: 'unpin',
        label: 'Unpin',
        description: 'Unpin this release so pruning may remove it when older than keep.',
        icon: 'pin-off',
        grant: 'release:put' as Grant,
        offered: (record) => record['pinned'] === true,
      },
    ],
    rows: {
      list: (_query, instance, reader) => {
        if (instance === undefined || !canReadService(reader, instance)) return [];
        return store.listReleases(instance).map(toReleaseRow);
      },
      read: (id, instance, reader) => {
        if (instance === undefined || !canReadService(reader, instance)) return undefined;
        const found = store.readRelease(instance, id);
        return found === undefined ? undefined : toReleaseRow(found);
      },
    },
    invoke: async (operation, row, _input, _work, caller) => {
      if (row === undefined || row.instance === undefined) {
        throw new RpcError(INVALID_PARAMS, `release/${operation} requires a target release row`);
      }
      if (operation === 'rollback') {
        await executeRollback(pipelineDeps, row.instance, row.id, caller);
        return undefined;
      }
      if (operation === 'pin' || operation === 'unpin') {
        const updated = store.setReleasePinned(row.instance, row.id, operation === 'pin');
        if (updated === undefined) {
          throw new RpcError(INVALID_PARAMS, `release ${row.instance}/${row.id} not found`);
        }
        releaseHandle?.changed(row.instance, row.id);
        return undefined;
      }
      throw new RpcError(INVALID_PARAMS, `release/${operation} is not supported (releases are managed by deploy)`);
    },
  });

  // Track long deploy processes for `x-ahpd-processes://`.
  const trackedProcesses = new Map<string, { proc: ListProcess; abort: AbortController; service: string }>();
  let deployOpHandle: ListOperationHandle | undefined;

  deployOpHandle = host.registerOperation({
    channel: 'x-ahpd-services',
    ...(options.kinds.length > 0 ? { kinds: options.kinds } : {}),
    operation: {
      id: 'deploy',
      label: 'Deploy',
      description: 'Deploy a declared version of this service.',
      icon: 'rocket',
      input: DEPLOY_INPUT_SCHEMA,
      grant: 'service:deploy' as Grant,
      long: true,
      offered: (record) => isRecord(record['deploy']),
    },
    processes: {
      list: (reader) => {
        const out: ListProcess[] = [];
        for (const entry of trackedProcesses.values()) {
          if (!canReadService(reader, entry.service)) continue;
          out.push(entry.proc);
        }
        return out;
      },
      read: (id, reader) => {
        const entry = trackedProcesses.get(id);
        if (entry === undefined || !canReadService(reader, entry.service)) return undefined;
        return entry.proc;
      },
      stop: (id) => {
        const entry = trackedProcesses.get(id);
        if (entry !== undefined) entry.abort.abort();
      },
    },
    invoke: async (row, input, work, caller) => {
      if (row === undefined) {
        throw new RpcError(INVALID_PARAMS, 'deploy requires a target service row');
      }
      const abort = new AbortController();
      const onWorkAbort = (): void => { abort.abort(); };
      work?.signal.addEventListener('abort', onWorkAbort, { once: true });

      const procId = work?.id ?? `deploy-${Date.now().toString(36)}`;
      const lines: string[] = [];
      const proc: ListProcess = {
        id: procId,
        origin: { row: row.id, operation: 'deploy' },
        title: `Deploy ${row.id}`,
        lifecycle: 'running',
        startedAt: new Date().toISOString(),
        progress: 0,
        log: lines,
      };
      if (work !== undefined) {
        trackedProcesses.set(procId, { proc, abort, service: row.id });
        deployOpHandle?.processChanged(procId);
      }

      const wrappedWork = work === undefined
        ? undefined
        : {
            ...work,
            signal: abort.signal,
            report: (r: Parameters<typeof work.report>[0]) => {
              if (r.progress !== undefined) proc.progress = r.progress;
              if (r.line !== undefined) lines.push(r.line);
              if (r.error !== undefined) proc.error = r.error;
              work.report(r);
              deployOpHandle?.processChanged(procId);
            },
          };

      try {
        await executeDeploy(pipelineDeps, row.id, input?.['version'], caller, wrappedWork);
        proc.lifecycle = 'completed';
        proc.endedAt = new Date().toISOString();
        proc.progress = 1;
        if (work !== undefined) deployOpHandle?.processChanged(procId);
      } catch (error) {
        proc.lifecycle = abort.signal.aborted ? 'stopped' : 'failed';
        proc.endedAt = new Date().toISOString();
        proc.error = reason(error);
        if (work !== undefined) deployOpHandle?.processChanged(procId);
        throw error;
      } finally {
        work?.signal.removeEventListener('abort', onWorkAbort);
      }
    },
  });

  // Attach read-only live `deployed` and `deploying` fields onto `x-ahpd-services://` rows.
  serviceFieldsHandle = host.registerListFields({
    channel: 'x-ahpd-services',
    ...(options.kinds.length > 0 ? { kinds: options.kinds } : {}),
    schema: {
      deployed: DEPLOYED_FIELD_SCHEMA,
      deploying: DEPLOYING_FIELD_SCHEMA,
    },
    read: (rows) => {
      const out: Record<string, Record<string, unknown>> = {};
      for (const row of rows) {
        const fields = readServiceDeployFields(store, row.id);
        if (fields !== undefined) out[row.id] = fields;
      }
      return out;
    },
  });

  // Register configurable agent tools (`tools.read` and `tools.write`).
  const toolsHandle = createDeployTools({
    host,
    store,
    modes: options.tools,
    readService,
  });
  for (const tool of toolsHandle.tools) {
    host.registerTool(tool);
  }

  // Subscribe to `x-ahpd-services://` to dynamically add/remove host-owned instances as services appear/go.
  let closed = false;
  let watcherStarted = false;
  const startWatcher = async (): Promise<void> => {
    if (closed || watcherStarted || overrides.disableServiceWatcher === true) return;
    watcherStarted = true;
    try {
      const p = await getPeer();
      const res = await p.request('subscribe', { channel: SERVICES_CHANNEL }) as {
        snapshot?: { state?: { records?: { id?: string }[] } };
      };
      const records = res?.snapshot?.state?.records ?? [];
      for (const rec of records) {
        if (typeof rec?.id === 'string' && rec.id !== '') ensureInstance(rec.id);
      }
    } catch {
      // `@ahpd/services` may not be installed or host may not be listening yet; retry on `listening`.
      watcherStarted = false;
    }
  };

  host.on('listening', () => { void startWatcher(); });
  const bootTimer = setTimeout(() => { void startWatcher(); }, 0);
  bootTimer.unref?.();

  host.registerClose(() => {
    closed = true;
    clearTimeout(bootTimer);
    for (const entry of trackedProcesses.values()) {
      entry.abort.abort();
    }
    toolsHandle.close();
    peer?.close();
    peer = undefined;
  });
}
