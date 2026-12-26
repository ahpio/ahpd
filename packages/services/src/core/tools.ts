/**
 * Agent-facing host tools for `@ahpd/services`.
 *
 * Always on: `service_list`, `service_get`, `service_logs`, `service_control`,
 * `service_actions`, `service_action`.
 * Opt-in per session (`optIn: true`): `service_configure`,
 * `service_set_command`, `service_create`, `service_remove`.
 *
 * All operations go through `x-ahpd/invokeOperation` relaying the session
 * owner's grants (and short-lived relay proof), so row-narrowed grants,
 * `remoteCommands`, secrets, and audit logging apply identically to AHP calls.
 */

import { ACTS_FOR_META, ACTS_FOR_PROOF_META, canForRow, isRecord } from '@ahpd/sdk';
import type { Grant, HostTool, Owner, PluginHost, PluginPeer, ToolCall } from '@ahpd/sdk';
import type { RegisteredServiceKind } from './register.js';
import type { ServiceAdapterRow, ServiceRecord, ServicesToolsOptions } from './types.js';

const CHANNEL_URI = 'x-ahpd-services://';

const ownerOfCall = async (host: PluginHost, at: ToolCall): Promise<Owner | undefined> => {
  if (at.session !== undefined && at.session !== '') {
    const direct = await host.sessionOwner(at.session);
    if (direct !== undefined) return direct;
    const acted = await host.sessionActsFor?.(at.session);
    if (acted !== undefined) return acted;
  }
  const person = at.person();
  if (person === undefined || person === 'host' || person === 'nobody') return undefined;
  return (person.includes(':') ? person : `user:${person}`) as Owner;
};

const buildRelayMeta = async (host: PluginHost, at: ToolCall): Promise<Record<string, unknown> | undefined> => {
  const owner = await ownerOfCall(host, at);
  if (owner === undefined) return undefined;
  if (owner.startsWith('user:')) {
    return {
      [ACTS_FOR_META]: owner,
      ...(at.proof === undefined ? {} : { [ACTS_FOR_PROOF_META]: at.proof }),
    };
  }
  return undefined;
};

const canReadRow = async (
  host: PluginHost,
  at: ToolCall,
  rowName: string,
): Promise<boolean> => {
  if (host.hasUsers !== true) return true;
  if (host.ownerGrants === undefined) return false;
  const owner = await ownerOfCall(host, at);
  if (owner === undefined) return at.may('service:get' as Grant);
  const grants = await host.ownerGrants(owner);
  if (grants === 'host') return true;
  if (grants === undefined) return false;
  return canForRow(grants, 'service:get' as Grant, rowName);
};

export interface ServicesToolsHandle {
  tools: HostTool[];
  close(): void;
}

export function createServicesTools(deps: {
  host: PluginHost;
  kinds(): RegisteredServiceKind[];
  modes?: ServicesToolsOptions;
}): ServicesToolsHandle {
  const { host, kinds } = deps;
  const readMode = deps.modes?.read ?? 'on';
  const writeMode = deps.modes?.write ?? 'optIn';
  let peer: PluginPeer | undefined;

  const getPeer = (): PluginPeer => {
    if (peer === undefined) peer = host.connect();
    return peer;
  };

  const findRow = async (
    name: string,
  ): Promise<{ reg: RegisteredServiceKind; row: ServiceAdapterRow } | undefined> => {
    for (const reg of kinds()) {
      const row = await reg.adapter.readRow(name);
      if (row !== undefined) return { reg, row };
    }
    return undefined;
  };

  const invokeOp = async (
    at: ToolCall,
    operationId: string,
    target: string | undefined,
    input: Record<string, unknown> | undefined,
  ): Promise<unknown> => {
    const meta = await buildRelayMeta(host, at);
    return await getPeer().request('x-ahpd/invokeOperation', {
      channel: CHANNEL_URI,
      operationId,
      ...(target === undefined ? {} : { target: { id: target } }),
      ...(input === undefined ? {} : { input }),
      ...(meta === undefined ? {} : { _meta: meta }),
    });
  };

  const defaultKindName = (asked?: unknown): string => {
    if (typeof asked === 'string' && asked !== '') return asked;
    const all = kinds();
    if (all.length === 0) throw new Error('No service kinds are enabled on this host');
    if (all.length === 1) return all[0]!.adapter.name;
    throw new Error(`Multiple service kinds are enabled (${all.map((k) => k.adapter.name).join(', ')}); specify "kind"`);
  };

  const serviceList: HostTool = {
    definition: {
      name: 'service_list',
      title: 'List Services',
      description: 'List supervised services on this machine with their live status, provenance, and drift state.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'List Services', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (_input, at) => {
      const out: Record<string, unknown>[] = [];
      for (const reg of kinds()) {
        const rows = await reg.adapter.listRows();
        const liveMap = await reg.adapter.readLiveBatch(rows);
        for (const row of rows) {
          if (!(await canReadRow(host, at, row.id))) continue;
          const live = liveMap.get(row.id);
          out.push({
            name: row.id,
            kind: reg.adapter.name,
            status: live?.status ?? 'unreachable',
            provenance: row.provenance,
            drifted: row.drift.drifted,
            version: row.revision,
            ...(row.appliedRevision === undefined ? {} : { appliedVersion: row.appliedRevision }),
            ...(row.pendingApply === undefined ? {} : { pendingApply: row.pendingApply }),
            ...(live?.pid === undefined ? {} : { pid: live.pid }),
            ...(live?.restarts === undefined ? {} : { restarts: live.restarts }),
          });
        }
      }
      return JSON.stringify(out, null, 2);
    },
  };

  const serviceGet: HostTool = {
    definition: {
      name: 'service_get',
      title: 'Get Service',
      description: 'Read one service record, live status, provenance, drift details, and available actions.',
      inputSchema: {
        type: 'object',
        required: ['service'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
        },
      },
      annotations: { title: 'Get Service', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      if (!(await canReadRow(host, at, name))) {
        throw new Error(`Not authorized to read service ${name} (requires service:get)`);
      }
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const live = await found.reg.adapter.readLive(found.row);
      return JSON.stringify({
        kind: found.reg.adapter.name,
        provenance: found.row.provenance,
        version: found.row.revision,
        ...(found.row.appliedRevision === undefined ? {} : { appliedVersion: found.row.appliedRevision }),
        ...(found.row.pendingApply === undefined ? {} : { pendingApply: found.row.pendingApply }),
        drift: found.row.drift,
        live,
        record: found.row.record,
      }, null, 2);
    },
  };

  const serviceLogs: HostTool = {
    definition: {
      name: 'service_logs',
      title: 'Service Logs',
      description: 'Read bounded recent log lines (1–1000) for a service.',
      inputSchema: {
        type: 'object',
        required: ['service'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
          lines: { type: 'integer', minimum: 1, maximum: 1000, description: 'Number of lines to return (default 200, max 1000).' },
        },
      },
      annotations: { title: 'Service Logs', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const lines = typeof input['lines'] === 'number' ? input['lines'] : 200;
      const res = await invokeOp(at, `${found.reg.adapter.name}/logs`, name, { lines });
      const procField = isRecord(res) ? res['process'] : undefined;
      const procUri = typeof procField === 'string'
        ? procField
        : isRecord(procField) && typeof procField['uri'] === 'string'
          ? procField['uri']
          : undefined;
      if (procUri !== undefined) {
        const procId = procUri.slice(procUri.lastIndexOf('/') + 1);
        // Allow microtask tick for the in-process log reader to settle.
        for (let i = 0; i < 20; i++) {
          const log = found.reg.processLog(procId);
          if (log !== undefined && log.length > 0) return log.join('\n');
          await new Promise((r) => setTimeout(r, 15));
        }
        return (found.reg.processLog(procId) ?? found.reg.lastLogs(name) ?? []).join('\n');
      }
      return (found.reg.lastLogs(name) ?? []).join('\n');
    },
  };

  const serviceControl: HostTool = {
    definition: {
      name: 'service_control',
      title: 'Control Service',
      description: 'Run a lifecycle verb (start, stop, restart, reload, apply, enable, disable) on a service.',
      inputSchema: {
        type: 'object',
        required: ['service', 'action'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
          action: { type: 'string', enum: ['start', 'stop', 'restart', 'reload', 'apply', 'enable', 'disable'] },
        },
      },
      annotations: { title: 'Control Service', readOnlyHint: false, destructiveHint: false },
    },
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      const verb = String(input['action'] ?? '');
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const res = await invokeOp(at, `${found.reg.adapter.name}/${verb}`, name, undefined);
      return JSON.stringify(res, null, 2);
    },
  };

  const serviceActions: HostTool = {
    definition: {
      name: 'service_actions',
      title: 'List Service Actions',
      description: 'List declared row actions available on a service, with their input schemas and grants.',
      inputSchema: {
        type: 'object',
        required: ['service'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
        },
      },
      annotations: { title: 'List Service Actions', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      if (!(await canReadRow(host, at, name))) {
        throw new Error(`Not authorized to read service ${name} (requires service:get)`);
      }
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const actions = (found.row.record as ServiceRecord).actions ?? [];
      return JSON.stringify(actions.map((one) => ({
        id: one.id,
        label: one.label ?? one.id,
        ...(one.description === undefined ? {} : { description: one.description }),
        grant: one.grant ?? 'service:action',
        ...(one.confirmation === undefined ? {} : { confirmation: one.confirmation }),
        ...(one.long === true ? { long: true } : {}),
        ...(one.input === undefined ? {} : { input: one.input }),
      })), null, 2);
    },
  };

  const serviceAction: HostTool = {
    definition: {
      name: 'service_action',
      title: 'Run Service Action',
      description: 'Run a declared row action on a service with validated input.',
      inputSchema: {
        type: 'object',
        required: ['service', 'action'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
          action: { type: 'string', description: 'Action id declared on the service.' },
          input: { type: 'object', description: 'Input arguments matching the action schema.' },
        },
      },
      annotations: { title: 'Run Service Action', readOnlyHint: false, destructiveHint: false },
    },
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      const actionId = String(input['action'] ?? '');
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const actionInput = isRecord(input['input']) ? input['input'] : {};
      const res = await invokeOp(at, `${found.reg.adapter.name}/${actionId}`, name, actionInput);
      const out = found.reg.lastActionOutput(name, actionId);
      if (out !== undefined) return out;
      return JSON.stringify(res, null, 2);
    },
  };

  // Opt-in write tools (`optIn: true`).
  const serviceConfigure: HostTool = {
    definition: {
      name: 'service_configure',
      title: 'Configure Service',
      description: 'Update non-command configuration (restart, schedule, memory, stop, settings.values, plainEnv, existing env secret values). When sending env, send the full map using "" for kept secrets.',
      inputSchema: {
        type: 'object',
        required: ['service', 'input'],
        properties: {
          service: { type: 'string' },
          input: { type: 'object' },
        },
      },
      annotations: { title: 'Configure Service', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const patch = isRecord(input['input']) ? input['input'] : {};
      const res = await invokeOp(at, `${found.reg.adapter.name}/configure`, name, patch);
      return JSON.stringify(res, null, 2);
    },
  };

  const serviceSetCommand: HostTool = {
    definition: {
      name: 'service_set_command',
      title: 'Set Service Command',
      description: 'Update command fields (exec, cwd, actions, settings schema/file delivery, deploy, new env keys). Requires service:command and remoteCommands: true.',
      inputSchema: {
        type: 'object',
        required: ['service', 'input'],
        properties: {
          service: { type: 'string' },
          input: { type: 'object' },
        },
      },
      annotations: { title: 'Set Service Command', readOnlyHint: false, destructiveHint: true },
    },
    optIn: true,
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const patch = isRecord(input['input']) ? input['input'] : {};
      const res = await invokeOp(at, `${found.reg.adapter.name}/setCommand`, name, patch);
      return JSON.stringify(res, null, 2);
    },
  };

  const serviceCreate: HostTool = {
    definition: {
      name: 'service_create',
      title: 'Create Service',
      description: 'Create a new managed service. Requires service:put, service:command, remoteCommands: true, and allowedUsers opt-in.',
      inputSchema: {
        type: 'object',
        required: ['record'],
        properties: {
          kind: { type: 'string', description: 'Supervisor kind (optional when only one kind is enabled).' },
          record: { type: 'object', description: 'Service record including name and exec.' },
        },
      },
      annotations: { title: 'Create Service', readOnlyHint: false, destructiveHint: true },
    },
    optIn: true,
    run: async (input, at) => {
      const kind = defaultKindName(input['kind']);
      const record = isRecord(input['record']) ? input['record'] : {};
      const res = await invokeOp(at, `${kind}/create`, undefined, record);
      return JSON.stringify(res, null, 2);
    },
  };

  const serviceRemove: HostTool = {
    definition: {
      name: 'service_remove',
      title: 'Remove Service',
      description: 'Stop and remove a managed service and its own vault secrets.',
      inputSchema: {
        type: 'object',
        required: ['service'],
        properties: {
          service: { type: 'string' },
        },
      },
      annotations: { title: 'Remove Service', readOnlyHint: false, destructiveHint: true },
    },
    optIn: true,
    run: async (input, at) => {
      const name = String(input['service'] ?? '');
      const found = await findRow(name);
      if (found === undefined) throw new Error(`Service ${name} not found`);
      const res = await invokeOp(at, `${found.reg.adapter.name}/remove`, name, undefined);
      return JSON.stringify(res, null, 2);
    },
  };

  const readTools: HostTool[] = [
    serviceList,
    serviceGet,
    serviceLogs,
    serviceControl,
    serviceActions,
    serviceAction,
  ];
  const writeTools: HostTool[] = [
    serviceConfigure,
    serviceSetCommand,
    serviceCreate,
    serviceRemove,
  ];
  const tools: HostTool[] = [
    ...(readMode === 'off' ? [] : readTools.map((tool) => (readMode === 'optIn' ? { ...tool, optIn: true } : tool))),
    ...(writeMode === 'off' ? [] : writeTools.map((tool) => ({ ...tool, optIn: true }))),
  ];

  return {
    tools,
    close: () => {
      peer?.close();
      peer = undefined;
    },
  };
}
