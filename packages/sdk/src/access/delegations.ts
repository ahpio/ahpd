/**
 * Standing delegation commands: `x-ahpd/delegations/list`, `add` and `remove`.
 *
 * | Command | Params | Answers |
 * | --- | --- | --- |
 * | `x-ahpd/delegations/list` | `{ owner?, plugin?, subject? }` | `{ delegations }` |
 * | `x-ahpd/delegations/add` | `{ plugin, subject, grants, owner?, scope?, agents?, expiresAt? }` | `{ delegation }` |
 * | `x-ahpd/delegations/remove` | `{ id }` | `{ removed }` |
 *
 * A signed-in person (not a plugin, not a minted token) manages their own
 * scoped delegations (`user:<id>`), bounded by their own grants. An admin
 * holding `user:write` bounded by every grant the target person holds may
 * manage another user's delegations. Only root (or `*:*`) may manage
 * `root:<host>` delegations.
 */

import { refusalReason } from '../host/gate.js';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import type { PluginMethod } from '../types/plugin.js';
import type { Owner } from '../types/usage.js';
import type { Grant, Principal, Users } from '../types/users.js';

const NO_DELEGATIONS = 'This host\'s users directory does not store standing delegations.';
const NO_PLUGINS = 'A plugin may not manage standing delegations.';
const NO_MINTED = 'A minted token may not manage standing delegations; sign in as the person.';

const strParam = (command: string, params: Record<string, unknown>, key: string): string | undefined => {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new RpcError(INVALID_PARAMS, `${command} takes ${key} as a string`);
  return value;
};

const listParam = (command: string, params: Record<string, unknown>, key: string): string[] | undefined => {
  const value = params[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) {
    throw new RpcError(INVALID_PARAMS, `${command} takes ${key} as a list of strings`);
  }
  return value as string[];
};

const expiresParam = (command: string, params: Record<string, unknown>): number | undefined => {
  const value = params['expiresAt'];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RpcError(INVALID_PARAMS, `${command} takes expiresAt as epoch milliseconds`);
  }
  return value;
};

export const delegationMethods = (directory: Users): Record<string, PluginMethod> => {
  const keeper = () => {
    const { delegationOf, delegations, addDelegation, removeDelegation } = directory;
    if (delegationOf === undefined || delegations === undefined || addDelegation === undefined || removeDelegation === undefined) {
      throw new RpcError(-32009, NO_DELEGATIONS);
    }
    return { delegationOf, delegations, addDelegation, removeDelegation };
  };

  /** Verify the caller is allowed to manage delegations for `target`. */
  const authorizeOwner = async (reader: Principal | undefined, target: Owner): Promise<void> => {
    if (reader === undefined) return;
    if (target === `user:${reader.id}`) return;
    if (target.startsWith('root:')) {
      if (!reader.can('*:*')) throw new RpcError(-32009, refusalReason(reader.id, '*:*'));
      return;
    }
    if (!reader.can('user:write')) throw new RpcError(-32009, refusalReason(reader.id, 'user:write'));
    const userId = target.slice('user:'.length);
    const held = await directory.grantsOfPerson(userId);
    const missing = (held ?? []).find((grant) => !reader.can(grant));
    if (missing !== undefined) throw new RpcError(-32009, refusalReason(reader.id, missing));
  };

  /** Resolve the target owner from params/caller and verify caller authority over it. */
  const resolveTarget = async (
    command: string,
    params: Record<string, unknown>,
    reader: Principal | undefined,
    callerOwner: Owner | undefined,
    allowAll = false,
  ): Promise<Owner | undefined> => {
    if (reader?.plugin !== undefined) throw new RpcError(-32009, NO_PLUGINS);
    if (reader?.token !== undefined) throw new RpcError(-32009, NO_MINTED);

    const asked = strParam(command, params, 'owner');
    if (asked === undefined || asked === '') {
      if (reader !== undefined) return `user:${reader.id}`;
      if (allowAll) return undefined;
      if (callerOwner?.startsWith('root:')) return callerOwner;
      throw new RpcError(INVALID_PARAMS, `${command} needs owner when nobody is signed in`);
    }
    if (!(asked.startsWith('user:') || asked.startsWith('root:')) || asked.length <= asked.indexOf(':') + 1) {
      throw new RpcError(INVALID_PARAMS, `${command} takes owner as user:<id> or root:<host>`);
    }
    const target = asked as Owner;
    await authorizeOwner(reader, target);
    return target;
  };

  const maySelfOrAdmin = (params: Record<string, unknown>, reader: Principal): boolean => {
    if (reader.plugin !== undefined || reader.token !== undefined) return false;
    const asked = typeof params['owner'] === 'string' ? params['owner'] : undefined;
    if (asked === undefined || asked === '' || asked === `user:${reader.id}`) return true;
    return asked.startsWith('root:') ? reader.can('*:*') : reader.can('user:write');
  };

  const fail = (error: unknown): never => {
    if (error instanceof RpcError) throw error;
    throw new RpcError(INVALID_PARAMS, error instanceof Error ? error.message : String(error));
  };

  return {
    'x-ahpd/delegations/list': {
      grant: 'user:get',
      describe: () => ({ title: 'List delegations', description: 'List active standing delegations allowing plugin actors to act for an owner.' }),
      authorize: async (params, reader) => maySelfOrAdmin(params, reader),
      handle: async (params, reader, _client, owner) => {
        const { delegations } = keeper();
        const target = await resolveTarget('x-ahpd/delegations/list', params, reader, owner, true);
        const plugin = strParam('x-ahpd/delegations/list', params, 'plugin');
        const subject = strParam('x-ahpd/delegations/list', params, 'subject');
        return {
          delegations: await delegations({
            ...(target === undefined ? {} : { owner: target }),
            ...(plugin === undefined || plugin === '' ? {} : { plugin }),
            ...(subject === undefined || subject === '' ? {} : { subject }),
          }),
        };
      },
    },
    'x-ahpd/delegations/add': {
      grant: 'user:write',
      describe: () => ({ title: 'Add delegation', description: 'Grant a specific plugin actor narrowed standing authority for an owner.' }),
      authorize: async (params, reader) => maySelfOrAdmin(params, reader),
      handle: async (params, reader, _client, owner) => {
        const { addDelegation } = keeper();
        const target = await resolveTarget('x-ahpd/delegations/add', params, reader, owner);
        const plugin = strParam('x-ahpd/delegations/add', params, 'plugin');
        if (plugin === undefined || plugin.trim() === '') {
          throw new RpcError(INVALID_PARAMS, 'x-ahpd/delegations/add needs plugin as a non-empty string');
        }
        const subject = strParam('x-ahpd/delegations/add', params, 'subject');
        if (subject === undefined || subject.trim() === '') {
          throw new RpcError(INVALID_PARAMS, 'x-ahpd/delegations/add needs subject as a non-empty string');
        }
        const grants = listParam('x-ahpd/delegations/add', params, 'grants') as Grant[] | undefined;
        if (grants === undefined || grants.length === 0) {
          throw new RpcError(INVALID_PARAMS, 'x-ahpd/delegations/add needs grants as a non-empty list');
        }
        if (reader !== undefined) {
          const missing = grants.find((g) => !reader.can(g));
          if (missing !== undefined) throw new RpcError(-32009, refusalReason(reader.id, missing));
        }
        const scope = strParam('x-ahpd/delegations/add', params, 'scope');
        const agents = listParam('x-ahpd/delegations/add', params, 'agents');
        const expiresAt = expiresParam('x-ahpd/delegations/add', params);
        try {
          const delegation = await addDelegation({
            owner: target!,
            plugin,
            subject,
            grants,
            ...(scope === undefined || scope === '' ? {} : { scope }),
            ...(agents === undefined ? {} : { agents }),
            ...(expiresAt === undefined ? {} : { expiresAt }),
          });
          return { delegation };
        } catch (error) {
          fail(error);
        }
      },
    },
    'x-ahpd/delegations/remove': {
      grant: 'user:write',
      describe: () => ({ title: 'Remove delegation', description: 'Revoke one standing delegation by its dlg_ id.' }),
      authorize: async (params, reader) => {
        if (reader.plugin !== undefined || reader.token !== undefined) return false;
        const id = typeof params['id'] === 'string' ? params['id'] : '';
        if (id === '') return false;
        const held = await directory.delegationOf?.(id);
        if (held === undefined) return reader.can('user:write');
        if (held.owner === `user:${reader.id}`) return true;
        return held.owner.startsWith('root:') ? reader.can('*:*') : reader.can('user:write');
      },
      handle: async (params, reader) => {
        if (reader?.plugin !== undefined) throw new RpcError(-32009, NO_PLUGINS);
        if (reader?.token !== undefined) throw new RpcError(-32009, NO_MINTED);
        const { delegationOf, removeDelegation } = keeper();
        const id = strParam('x-ahpd/delegations/remove', params, 'id');
        if (id === undefined || id === '') {
          throw new RpcError(INVALID_PARAMS, 'x-ahpd/delegations/remove needs id as a non-empty string');
        }
        const held = await delegationOf(id);
        if (held === undefined) return { removed: false };
        await authorizeOwner(reader, held.owner);
        return { removed: await removeDelegation(id) };
      },
    },
  };
};
