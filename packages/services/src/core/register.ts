/**
 * Generic `registerServiceKind` bridging any `ServiceKindAdapter` to the host's
 * `registerKind` API (`class: 'runtime'`, `controlGrant: 'service:control'`,
 * `stopOnClose: false`, `rowKey`, `secretPaths`, `mayReference`, `rowOperations`,
 * and `processes`).
 *
 * Kind-agnostic: never names any supervisor kind.
 */

import { reason, RpcError } from '@ahpd/sdk';
import type {
  Grant,
  KindOperation,
  ListKindHandle,
  ListRow,
  OperationCaller,
  PluginHost,
  RuntimeState,
} from '@ahpd/sdk';

const INVALID_PARAMS = -32602;
import { createActionProcesses, runServiceAction } from './actions.js';
import { actorFromCaller, secretNamesIn, type ChangeLog } from './changelog.js';
import type { ServiceMonitor } from './monitor.js';
import {
  checkIfVersion,
  classifyChanges,
  CONFLICT,
  DENIED,
  requireRemoteCommands,
  requireRowGrant,
  validateCapabilities,
  validateEnvRules,
} from './policy.js';
import {
  ACCEPT_INPUT_SCHEMA,
  CONFIGURE_INPUT_SCHEMA,
  LOGS_INPUT_SCHEMA,
  SERVICE_RECORD_SCHEMA,
  serviceSecretPaths,
  SET_COMMAND_INPUT_SCHEMA,
} from './schema.js';
import {
  toRuntimeState,
  type ServiceAdapterRow,
  type ServiceKindAdapter,
  type ServiceLifecycleVerb,
  type ServiceLiveReading,
  type ServiceRecord,
  type ServicesOptions,
} from './types.js';

export interface RegisteredServiceKind {
  adapter: ServiceKindAdapter;
  handle: ListKindHandle;
  /** Read lines captured by a `logs` or `action` process id. */
  processLog(processId: string): string[] | undefined;
  /** Latest lines captured by a `logs` invocation for `rowName`. */
  lastLogs(rowName: string): string[] | undefined;
  /** Last output produced by a non-long row action on `rowName` / `actionId`. */
  lastActionOutput(rowName: string, actionId: string): string | undefined;
}

const ACTIVE_STATUSES = new Set(['running', 'starting', 'backoff']);
const STARTABLE_STATUSES = new Set(['stopped', 'failed', 'completed']);

const stripLiveFields = (input: Record<string, unknown>): ServiceRecord => {
  const out: Record<string, unknown> = { ...input };
  for (const live of [
    'provenance', 'version', 'appliedVersion', 'pendingApply', 'drifted', 'driftFields', 'driftKind',
    'status', 'pid', 'restarts', 'startedAt', 'memoryBytes', 'healthResults',
  ]) {
    delete out[live];
  }
  return out as unknown as ServiceRecord;
};

const toListRow = (row: ServiceAdapterRow): ListRow => ({
  id: row.id,
  ...(typeof row.record.owner === 'string' && row.record.owner !== '' ? { owner: row.record.owner as NonNullable<ListRow['owner']> } : {}),
  record: {
    ...row.record,
    provenance: row.provenance,
    version: row.revision,
    drifted: row.drift.drifted,
    ...(row.drift.drifted ? {
      driftFields: row.drift.fields,
      driftKind: row.drift.requiredGrant === 'service:command' ? 'command' : 'configure',
    } : {}),
  },
});

const mergePartial = (
  prev: ServiceRecord,
  patch: Record<string, unknown>,
  allowedFields: readonly string[],
): ServiceRecord => {
  const next: Record<string, unknown> = { ...prev };
  for (const field of allowedFields) {
    if (!(field in patch)) continue;
    if (field === 'settings' && typeof patch['settings'] === 'object' && patch['settings'] !== null) {
      const prevSettings = (prev.settings ?? {}) as Record<string, unknown>;
      const patchSettings = patch['settings'] as Record<string, unknown>;
      next['settings'] = { ...prevSettings, ...patchSettings };
    } else {
      next[field] = patch[field];
    }
  }
  delete next['ifVersion'];
  return next as unknown as ServiceRecord;
};

export function registerServiceKind(deps: {
  host: PluginHost;
  adapter: ServiceKindAdapter;
  options: ServicesOptions;
  changeLog: ChangeLog;
  monitor: ServiceMonitor;
  currentOsUser: string;
  vaultExecBin?: string;
  fetchImpl?: typeof fetch;
}): RegisteredServiceKind {
  const { host, adapter, options, changeLog, monitor, currentOsUser } = deps;
  const actionProcesses = createActionProcesses();
  const actionOutputs = new Map<string, string>();
  const lastLogsMap = new Map<string, string[]>();
  let handle!: ListKindHandle;

  const cap = adapter.capabilities;
  const kindOps: KindOperation[] = [
    {
      id: 'configure',
      label: 'Configure',
      description: 'Edit non-command settings, restart/schedule/memory/stop, allowlisted plainEnv, and values of existing env secrets (send full env with "" for kept secrets).',
      grant: 'service:configure',
      input: CONFIGURE_INPUT_SCHEMA,
      offered: (rec) => rec['provenance'] === 'owned' && rec['status'] !== 'unreachable',
    },
    {
      id: 'setCommand',
      label: 'Set command',
      description: 'Edit exec, cwd, user, actions, settings schema/file delivery, deploy declaration, or add new env keys.',
      grant: 'service:command',
      input: SET_COMMAND_INPUT_SCHEMA,
      offered: (rec) => rec['provenance'] === 'owned' && rec['status'] !== 'unreachable',
    },
  ];

  const verbMeta: Record<ServiceLifecycleVerb, { label: string; icon?: string; offered: (rec: Record<string, unknown>) => boolean }> = {
    restart: {
      label: 'Restart',
      icon: 'debug-restart',
      offered: (rec) => rec['status'] === 'running',
    },
    reload: {
      label: 'Reload',
      icon: 'refresh',
      offered: (rec) => rec['status'] === 'running',
    },
    apply: {
      label: 'Apply',
      icon: 'check',
      offered: (rec) => (cap.editTakesEffect === 'apply'
        ? rec['status'] === 'running' || STARTABLE_STATUSES.has(String(rec['status'] ?? 'stopped'))
        : rec['status'] !== 'unreachable'
          && (ACTIVE_STATUSES.has(String(rec['status'] ?? 'stopped')) || rec['appliedVersion'] !== undefined || rec['pendingApply'] === true)),
    },
    enable: {
      label: 'Enable at boot',
      offered: (rec) => rec['status'] !== 'unreachable' && rec['boot'] !== true,
    },
    disable: {
      label: 'Disable at boot',
      offered: (rec) => rec['status'] !== 'unreachable' && rec['boot'] === true,
    },
  };

  for (const verb of cap.verbs) {
    const meta = verbMeta[verb];
    kindOps.push({
      id: verb,
      label: meta.label,
      ...(meta.icon === undefined ? {} : { icon: meta.icon }),
      grant: 'service:control',
      offered: meta.offered,
    });
  }

  if (cap.supportsLogs) {
    kindOps.push({
      id: 'logs',
      label: 'Logs',
      icon: 'output',
      grant: 'service:logs',
      long: true,
      input: LOGS_INPUT_SCHEMA,
      offered: (rec) => rec['status'] !== 'unreachable',
    });
  }

  const checkGuard = (operation: string, rowName: string, caller?: OperationCaller): void => {
    const refusal = adapter.guardExecution?.(operation, rowName);
    if (refusal !== undefined) {
      changeLog.append({
        kind: adapter.name,
        service: rowName,
        operation,
        outcome: 'refused',
        actor: actorFromCaller(caller),
        detail: refusal,
      });
      throw new RpcError(DENIED, refusal);
    }
  };

  const checkSupervisorWritable = async (operation: string, rowName: string, caller?: OperationCaller): Promise<void> => {
    const sup = await adapter.checkSupervisor();
    if (!sup.reachable) {
      const msg = sup.reason ?? `supervisor for ${adapter.name} is unreachable; writes are refused`;
      changeLog.append({
        kind: adapter.name,
        service: rowName,
        operation,
        outcome: 'refused',
        actor: actorFromCaller(caller),
        detail: msg,
      });
      throw new RpcError(INVALID_PARAMS, msg);
    }
    if (sup.watchOnly === true) {
      const msg = sup.reason ?? `${adapter.name} supervisor version ${sup.version ?? 'unknown'} is outside supported range; rows are watch-only`;
      changeLog.append({
        kind: adapter.name,
        service: rowName,
        operation,
        outcome: 'refused',
        actor: actorFromCaller(caller),
        detail: msg,
      });
      throw new RpcError(INVALID_PARAMS, msg);
    }
  };

  const rowOperations = async (row: ListRow): Promise<KindOperation[]> => {
    const out: KindOperation[] = [];
    const drift = await monitor.cachedDrift(adapter, row.id);
    if (drift?.drifted === true) {
      out.push({
        id: 'accept',
        label: drift.unadopted === true ? 'Adopt unit' : 'Accept drift',
        description: drift.summary ?? `Accept on-disk changes (${drift.fields.join(', ')}) at revision ${drift.revision}.`,
        icon: 'check-all',
        grant: drift.requiredGrant,
        input: ACCEPT_INPUT_SCHEMA,
      });
    }
    const actions = (row.record as unknown as ServiceRecord).actions ?? [];
    for (const action of actions) {
      out.push({
        id: action.id,
        label: action.label ?? action.id,
        ...(action.description === undefined ? {} : { description: action.description }),
        ...(action.icon === undefined ? {} : { icon: action.icon }),
        ...(action.confirmation === undefined ? {} : { confirmation: action.confirmation }),
        ...(action.input === undefined ? {} : { input: action.input }),
        ...(action.long === true ? { long: true } : {}),
        grant: action.grant ?? 'service:action',
      });
    }
    return out;
  };

  const enrichLive = (row: ServiceAdapterRow, rawLive: ServiceLiveReading): RuntimeState => {
    const live = toRuntimeState(rawLive);
    const health = monitor.healthOf(adapter.name, row.id);
    const loaded = rawLive.loaded === true || ACTIVE_STATUSES.has(rawLive.status);
    const appliedVersion = cap.editTakesEffect === 'apply'
      ? row.appliedRevision
      : (loaded ? (row.appliedRevision ?? row.revision) : undefined);
    const pendingApply = cap.editTakesEffect === 'apply'
      ? row.pendingApply
      : (loaded && appliedVersion !== undefined && appliedVersion !== row.revision);
    return {
      ...live,
      fields: {
        ...live.fields,
        provenance: row.provenance,
        version: row.revision,
        ...(appliedVersion === undefined ? {} : { appliedVersion }),
        ...(pendingApply === undefined ? {} : { pendingApply }),
        drifted: row.drift.drifted,
        ...(row.drift.drifted ? {
          driftFields: row.drift.fields,
          driftKind: row.drift.requiredGrant === 'service:command' ? 'command' : 'configure',
        } : {}),
        ...(health === undefined ? {} : { healthResults: health }),
      },
    };
  };

  handle = host.registerKind({
    channel: 'x-ahpd-services',
    name: adapter.name,
    title: adapter.title,
    description: adapter.description,
    ...(adapter.icon === undefined ? {} : { icon: adapter.icon }),
    class: 'runtime',
    controlGrant: 'service:control',
    stopOnClose: false,
    schema: SERVICE_RECORD_SCHEMA,
    operations: kindOps,
    rowOperations,
    rowKey: (input) => (typeof input['name'] === 'string' && input['name'] !== '' ? input['name'] : undefined),
    secretPaths: serviceSecretPaths,
    mayReference: async (row, secretName) => {
      const label = `service:${row.id}`;
      const allowed = (await host.vaultBindingAllows?.(label, secretName)) === true;
      if (allowed) return true;
      const msg = `secret ${secretName} is not bound to ${label}; run: ahpd vault bind ${label} ${secretName}`;
      changeLog.append({
        kind: adapter.name,
        service: row.id,
        operation: 'secret_ref',
        outcome: 'refused',
        actor: {},
        secrets: [secretName],
        detail: msg,
      });
      return msg;
    },
    processes: actionProcesses.asListProcesses(),
    rows: {
      list: async () => {
        const rows = await adapter.listRows();
        for (const row of rows) monitor.rememberDrift(adapter.name, row.id, row.drift);
        return rows.map(toListRow);
      },
      read: async (id) => {
        const found = await adapter.readRow(id);
        if (found !== undefined) monitor.rememberDrift(adapter.name, found.id, found.drift);
        return found === undefined ? undefined : toListRow(found);
      },
    },
    state: async (row) => {
      const found = await adapter.readRow(row.id);
      if (found === undefined) return { status: 'stopped' };
      const live = await adapter.readLive(found);
      return enrichLive(found, live);
    },
    states: async (listRows) => {
      const all = await adapter.listRows();
      const byName = new Map(all.map((one) => [one.id, one]));
      const subset = listRows.map((r) => byName.get(r.id)).filter((one): one is ServiceAdapterRow => one !== undefined);
      const liveMap = await adapter.readLiveBatch(subset);
      const out = new Map<string, RuntimeState>();
      for (const one of subset) {
        const live = liveMap.get(one.id) ?? { status: 'unreachable' };
        out.set(one.id, enrichLive(one, live));
      }
      return out;
    },
    invoke: async (operation, row, input, work, caller) => {
      const actor = actorFromCaller(caller);

      if (operation === 'create') {
        const raw = stripLiveFields(input ?? {});
        const rowName = raw.name;
        checkGuard('create', rowName, caller);
        await checkSupervisorWritable('create', rowName, caller);
        checkIfVersion('create', typeof input?.['ifVersion'] === 'string' ? input['ifVersion'] : undefined, undefined);
        const existing = await adapter.readRow(rowName);
        if (existing !== undefined) {
          throw new RpcError(CONFLICT, `service ${rowName} already exists`);
        }
        // Create always writes `exec`, so it requires service:command + remoteCommands.
        requireRowGrant(caller, 'service:command', rowName, 'create writes exec');
        requireRemoteCommands(options, 'create');
        const classified = classifyChanges(raw, undefined);
        if (classified.needsConfigure) {
          requireRowGrant(caller, 'service:configure', rowName, 'create sets configuration fields');
        }
        validateEnvRules(raw, options);
        validateCapabilities(raw, cap, adapter.name, options, currentOsUser);
        adapter.validateRecord?.(raw, undefined);
        const written = await adapter.writeRow(raw, undefined);
        monitor.invalidateDrift(adapter.name, rowName);
        await monitor.checkRow(adapter, rowName);
        handle.changed(undefined, rowName);
        changeLog.append({
          kind: adapter.name,
          service: rowName,
          operation: 'create',
          outcome: 'ok',
          actor,
          fields: Object.keys(raw),
          ...(secretNamesIn(raw as unknown as Record<string, unknown>).length === 0 ? {} : { secrets: secretNamesIn(raw as unknown as Record<string, unknown>) }),
          revision: written.revision,
          ...(written.reloadedDriftedUnits === undefined || written.reloadedDriftedUnits.length === 0 ? {} : { reloadedDriftedUnits: written.reloadedDriftedUnits }),
        });
        return rowName;
      }

      if (row === undefined) {
        throw new RpcError(INVALID_PARAMS, `${operation} requires a target service`);
      }
      const existing = await adapter.readRow(row.id);
      if (existing === undefined) {
        throw new RpcError(INVALID_PARAMS, `service ${row.id} not found`);
      }

      if (operation === 'logs') {
        const requested = typeof input?.['lines'] === 'number' ? input['lines'] : 200;
        const lines = Math.max(1, Math.min(1000, Math.floor(requested)));
        const abort = new AbortController();
        const tracked = work === undefined ? undefined : actionProcesses.track(existing.id, 'logs', work, abort);
        try {
          const out = await adapter.readLogs(existing.id, lines);
          lastLogsMap.set(existing.id, out);
          for (const line of out) tracked?.appendLine(line);
          tracked?.finish('completed');
          if (work !== undefined) handle.processChanged(work.id);
        } catch (error) {
          tracked?.finish('failed', reason(error));
          if (work !== undefined) handle.processChanged(work.id);
          throw error;
        }
        return undefined;
      }

      if (operation === 'start' || operation === 'stop' || (cap.verbs as readonly string[]).includes(operation)) {
        // Stop is allowed even before allowedUsers opt-in so an operator can stop a running unit;
        // start and all other mutating lifecycle verbs require allowedUsers opt-in.
        if (operation !== 'stop') checkGuard(operation, existing.id, caller);
        await checkSupervisorWritable(operation, existing.id, caller);
        await adapter.runVerb(operation as 'start' | 'stop' | ServiceLifecycleVerb, existing);
        monitor.invalidateDrift(adapter.name, existing.id);
        await monitor.checkRow(adapter, existing.id);
        handle.changed(undefined, existing.id);
        changeLog.append({
          kind: adapter.name,
          service: existing.id,
          operation,
          outcome: 'ok',
          actor,
        });
        return undefined;
      }

      if (operation === 'accept') {
        if (existing.drift.unadopted === true) {
          checkGuard('adopt', existing.id, caller);
        }
        if (!existing.drift.drifted) {
          throw new RpcError(INVALID_PARAMS, `service ${existing.id} has no drift to accept`);
        }
        const ifVersion = typeof input?.['ifVersion'] === 'string' ? input['ifVersion'] : undefined;
        checkIfVersion('accept', ifVersion, existing.drift.revision);
        requireRowGrant(caller, existing.drift.requiredGrant, existing.id, `accept drift (${existing.drift.fields.join(', ')})`);
        // `accept` never requires `remoteCommands` and never restarts.
        const accepted = await adapter.acceptDrift(existing.id, ifVersion!);
        monitor.invalidateDrift(adapter.name, existing.id);
        await monitor.checkRow(adapter, existing.id);
        handle.changed(undefined, existing.id);
        changeLog.append({
          kind: adapter.name,
          service: existing.id,
          operation: 'accept',
          outcome: 'ok',
          actor,
          fields: existing.drift.fields,
          revision: accepted.revision,
        });
        return undefined;
      }

      if (operation === 'remove') {
        if (existing.provenance !== 'owned') {
          throw new RpcError(DENIED, `service ${existing.id} has provenance ${existing.provenance} and cannot be removed`);
        }
        checkGuard('remove', existing.id, caller);
        await checkSupervisorWritable('remove', existing.id, caller);
        const live = await adapter.readLive(existing);
        if (ACTIVE_STATUSES.has(live.status)) {
          await adapter.runVerb('stop', existing);
        }
        await adapter.removeRow(existing.id);
        monitor.invalidateDrift(adapter.name, existing.id);
        await monitor.checkRow(adapter, existing.id);
        handle.changed(undefined, existing.id);
        changeLog.append({
          kind: adapter.name,
          service: existing.id,
          operation: 'remove',
          outcome: 'ok',
          actor,
          ...(secretNamesIn(existing.record as unknown as Record<string, unknown>).length === 0 ? {} : { secrets: secretNamesIn(existing.record as unknown as Record<string, unknown>) }),
        });
        return undefined;
      }

      if (operation === 'update' || operation === 'configure' || operation === 'setCommand') {
        if (existing.provenance !== 'owned') {
          throw new RpcError(DENIED, `service ${existing.id} has provenance ${existing.provenance} and is read-only`);
        }
        if (existing.drift.drifted) {
          throw new RpcError(CONFLICT, `service ${existing.id} has unaccepted drift (revision ${existing.drift.revision}); run accept before editing`);
        }
        checkGuard(operation, existing.id, caller);
        await checkSupervisorWritable(operation, existing.id, caller);
        checkIfVersion(operation, typeof input?.['ifVersion'] === 'string' ? input['ifVersion'] : undefined, existing.revision);

        let next: ServiceRecord;
        if (operation === 'update') {
          next = stripLiveFields(input ?? {});
          if (next.name !== existing.id) {
            throw new RpcError(INVALID_PARAMS, `cannot rename service ${existing.id} to ${next.name} in update`);
          }
        } else if (operation === 'configure') {
          next = mergePartial(existing.record, input ?? {}, [
            'env', 'plainEnv', 'restart', 'dependsOn', 'health', 'schedule', 'memory', 'stop', 'reload', 'boot', 'owner', 'settings',
          ]);
        } else {
          next = mergePartial(existing.record, input ?? {}, [
            'exec', 'cwd', 'user', 'type', 'env', 'health', 'reload', 'actions', 'settings', 'deploy',
          ]);
        }

        const classified = classifyChanges(next, existing.record);
        if (operation === 'configure' && classified.needsCommand) {
          throw new RpcError(
            DENIED,
            `configure cannot modify command fields (${classified.commandReasons.join(', ')}); use setCommand with service:command`,
          );
        }
        if (classified.needsCommand) {
          requireRowGrant(caller, 'service:command', existing.id, classified.commandReasons.join(', '));
          requireRemoteCommands(options, operation);
        }
        if (classified.needsConfigure) {
          requireRowGrant(caller, 'service:configure', existing.id, 'configuration fields changed');
        }

        validateEnvRules(next, options);
        validateCapabilities(next, cap, adapter.name, options, currentOsUser, existing.record);
        adapter.validateRecord?.(next, existing.record);
        const written = await adapter.writeRow(next, existing);
        monitor.invalidateDrift(adapter.name, existing.id);
        await monitor.checkRow(adapter, existing.id);
        handle.changed(undefined, existing.id);
        const secretNames = secretNamesIn(next as unknown as Record<string, unknown>);
        changeLog.append({
          kind: adapter.name,
          service: existing.id,
          operation,
          outcome: 'ok',
          actor,
          fields: classified.changedFields,
          ...(secretNames.length === 0 ? {} : { secrets: secretNames }),
          revision: written.revision,
          ...(written.reloadedDriftedUnits === undefined || written.reloadedDriftedUnits.length === 0 ? {} : { reloadedDriftedUnits: written.reloadedDriftedUnits }),
        });
        return undefined;
      }

      // Row-declared actions.
      const declaredAction = (existing.record.actions ?? []).find((one) => one.id === operation);
      if (declaredAction !== undefined) {
        checkGuard(`action:${declaredAction.id}`, existing.id, caller);
        const grant: Grant = declaredAction.grant ?? 'service:action';
        requireRowGrant(caller, grant, existing.id, `run action ${declaredAction.id}`);
        try {
          const output = await runServiceAction(
            {
              row: existing.record,
              action: declaredAction,
              input: input ?? {},
              ...(caller === undefined ? {} : { caller }),
              ...(work === undefined ? {} : { work }),
            },
            actionProcesses,
            {
              ...(deps.vaultExecBin === undefined ? {} : { vaultExecBin: deps.vaultExecBin }),
              ...(deps.fetchImpl === undefined ? {} : { fetchImpl: deps.fetchImpl }),
              onChanged: (procId) => { handle.processChanged(procId); },
            },
          );
          actionOutputs.set(`${existing.id}/${declaredAction.id}`, output);
          changeLog.append({
            kind: adapter.name,
            service: existing.id,
            operation: `action:${declaredAction.id}`,
            outcome: 'ok',
            actor,
          });
          return undefined;
        } catch (error) {
          changeLog.append({
            kind: adapter.name,
            service: existing.id,
            operation: `action:${declaredAction.id}`,
            outcome: 'error',
            actor,
            detail: reason(error),
          });
          throw error;
        }
      }

      throw new RpcError(INVALID_PARAMS, `unknown operation ${operation} on service ${existing.id}`);
    },
  });

  return {
    adapter,
    handle,
    processLog: (processId) => actionProcesses.read(processId, undefined)?.log,
    lastLogs: (rowName) => lastLogsMap.get(rowName),
    lastActionOutput: (rowName, actionId) => actionOutputs.get(`${rowName}/${actionId}`),
  };
}
