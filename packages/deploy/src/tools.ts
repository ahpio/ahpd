/**
 * Configurable agent-facing host tools for `@ahpd/deploy`.
 *
 * - `tools.read` (`on` | `optIn` | `off`, default `on`): `deploy_list`, `deploy_releases`.
 * - `tools.write` (`optIn` | `off`, default `optIn`, never `on`): `deploy_run`, `deploy_rollback`, `deploy_pin`.
 *
 * Read tools enforce BOTH the list grant (`deployment:get` / `release:get`) AND
 * `service:get` on the row's service (Decision 7A). Mutating tools relay the
 * session owner's grants through `x-ahpd/invokeOperation`.
 */

import { ACTS_FOR_META, ACTS_FOR_PROOF_META, canForRow, isRecord } from '@ahpd/sdk';
import type { Grant, HostTool, Owner, PluginHost, PluginPeer, ToolCall } from '@ahpd/sdk';
import type { DeployStore } from './store.js';
import type { DeployToolsOptions, TargetServiceInfo } from './types.js';

const SERVICES_CHANNEL = 'x-ahpd-services://';
const RELEASES_CHANNEL = 'x-ahpd-releases://';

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

const canReadScopedRow = async (
  host: PluginHost,
  at: ToolCall,
  listGrant: 'deployment:get' | 'release:get',
  service: string,
  rowId: string,
): Promise<boolean> => {
  if (host.hasUsers !== true) return true;
  if (host.ownerGrants === undefined) return false;
  const owner = await ownerOfCall(host, at);
  if (owner === undefined) {
    return at.may(listGrant as Grant) && at.may('service:get' as Grant);
  }
  const grants = await host.ownerGrants(owner);
  if (grants === 'host') return true;
  if (grants === undefined) return false;
  const rowKey = `${service}/${rowId}`;
  return canForRow(grants, listGrant as Grant, rowKey)
    && canForRow(grants, 'service:get' as Grant, service);
};

export interface DeployToolsHandle {
  tools: HostTool[];
  close(): void;
}

export function createDeployTools(deps: {
  host: PluginHost;
  store: DeployStore;
  modes: DeployToolsOptions;
  readService(name: string): Promise<TargetServiceInfo | undefined>;
}): DeployToolsHandle {
  const { host, store, modes, readService } = deps;
  let peer: PluginPeer | undefined;

  const getPeer = (): PluginPeer => {
    if (peer === undefined) peer = host.connect();
    return peer;
  };

  const invokeOp = async (
    at: ToolCall,
    channel: string,
    operationId: string,
    target: string | undefined,
    input: Record<string, unknown> | undefined,
  ): Promise<unknown> => {
    const meta = await buildRelayMeta(host, at);
    return await getPeer().request('x-ahpd/invokeOperation', {
      channel,
      operationId,
      ...(target === undefined ? {} : { target: { id: target } }),
      ...(input === undefined ? {} : { input }),
      ...(meta === undefined ? {} : { _meta: meta }),
    });
  };

  const deployList: HostTool = {
    definition: {
      name: 'deploy_list',
      title: 'List Deployments',
      description: 'List recent deployments on this machine, optionally filtered by service name.',
      inputSchema: {
        type: 'object',
        properties: {
          service: { type: 'string', description: 'Optional service name filter.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Maximum rows to return (default 20).' },
        },
      },
      annotations: { title: 'List Deployments', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const service = typeof input['service'] === 'string' && input['service'] !== '' ? input['service'] : undefined;
      const limit = typeof input['limit'] === 'number' && Number.isInteger(input['limit']) && input['limit'] > 0
        ? Math.min(input['limit'], 100)
        : 20;
      const all = store.listDeployments(service);
      const visible = [];
      for (const row of all) {
        if (!(await canReadScopedRow(host, at, 'deployment:get', row.service, row.id))) continue;
        visible.push(row);
        if (visible.length >= limit) break;
      }
      return JSON.stringify(visible, null, 2);
    },
  };

  const deployReleases: HostTool = {
    definition: {
      name: 'deploy_releases',
      title: 'List Releases',
      description: 'List releases on this machine with current, previous, pinned, and pruned flags.',
      inputSchema: {
        type: 'object',
        properties: {
          service: { type: 'string', description: 'Optional service name filter.' },
        },
      },
      annotations: { title: 'List Releases', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const service = typeof input['service'] === 'string' && input['service'] !== '' ? input['service'] : undefined;
      const all = store.listReleases(service);
      const visible = [];
      for (const row of all) {
        if (!(await canReadScopedRow(host, at, 'release:get', row.service, row.id))) continue;
        visible.push({ key: `${row.service}/${row.id}`, ...row });
      }
      return JSON.stringify(visible, null, 2);
    },
  };

  const deployRun: HostTool = {
    definition: {
      name: 'deploy_run',
      title: 'Deploy Service',
      description: 'Start a versioned deploy of a service using its declared deploy strategy. Requires service:deploy.',
      inputSchema: {
        type: 'object',
        required: ['service', 'version'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
          version: { type: 'string', description: 'Git ref/SHA or artifact version to deploy.' },
        },
      },
      annotations: { title: 'Deploy Service', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    run: async (input, at) => {
      const service = String(input['service'] ?? '');
      const version = String(input['version'] ?? '');
      const found = await readService(service);
      if (found === undefined) throw new Error(`Service ${service} not found`);
      const res = await invokeOp(at, SERVICES_CHANNEL, `${found.kind}/deploy`, service, { version });
      return JSON.stringify(res, null, 2);
    },
  };

  const deployRollback: HostTool = {
    definition: {
      name: 'deploy_rollback',
      title: 'Rollback Release',
      description: 'Roll back a service to an existing unpruned release (<service>/<release>). Requires service:rollback.',
      inputSchema: {
        type: 'object',
        required: ['service', 'release'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
          release: { type: 'string', description: 'Release id (or full <service>/<release> key).' },
        },
      },
      annotations: { title: 'Rollback Release', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    run: async (input, at) => {
      const service = String(input['service'] ?? '');
      const rawRelease = String(input['release'] ?? '');
      const target = rawRelease.includes('/') ? rawRelease : `${service}/${rawRelease}`;
      const res = await invokeOp(at, RELEASES_CHANNEL, 'release/rollback', target, undefined);
      return JSON.stringify(res, null, 2);
    },
  };

  const deployPin: HostTool = {
    definition: {
      name: 'deploy_pin',
      title: 'Pin or Unpin Release',
      description: 'Pin or unpin a release so pruning keeps or frees it. Requires release:put.',
      inputSchema: {
        type: 'object',
        required: ['service', 'release', 'pinned'],
        properties: {
          service: { type: 'string', description: 'Service name.' },
          release: { type: 'string', description: 'Release id (or full <service>/<release> key).' },
          pinned: { type: 'boolean', description: 'True to pin, false to unpin.' },
        },
      },
      annotations: { title: 'Pin or Unpin Release', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    run: async (input, at) => {
      const service = String(input['service'] ?? '');
      const rawRelease = String(input['release'] ?? '');
      const pinned = isRecord(input) && input['pinned'] === true;
      const target = rawRelease.includes('/') ? rawRelease : `${service}/${rawRelease}`;
      const op = pinned ? 'release/pin' : 'release/unpin';
      const res = await invokeOp(at, RELEASES_CHANNEL, op, target, undefined);
      return JSON.stringify(res, null, 2);
    },
  };

  const readTools: HostTool[] = [deployList, deployReleases];
  const writeTools: HostTool[] = [deployRun, deployRollback, deployPin];
  const tools: HostTool[] = [
    ...(modes.read === 'off' ? [] : readTools.map((t) => (modes.read === 'optIn' ? { ...t, optIn: true } : t))),
    ...(modes.write === 'off' ? [] : writeTools.map((t) => ({ ...t, optIn: true }))),
  ];

  return {
    tools,
    close: () => {
      peer?.close();
      peer = undefined;
    },
  };
}
