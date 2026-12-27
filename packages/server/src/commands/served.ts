/**
 * The registry a daemon serves over HTTP.
 *
 * It is the same declarations the terminal renders, built against the facts of
 * the process answering: a served command reads the daemon's own configuration
 * file, user directory, plugins and directories, and never the request's idea
 * of them. The four fields that name those - `configFile`, `users`, `plugins`
 * and `paths` - are therefore absent from the served declarations, and so from
 * the manifest a `--remote` client reads.
 */

import { createRegistry } from '@cofold/commands';
import type { Registry } from '@cofold/commands';
import { randomUUID } from 'node:crypto';
import { bag, OPERATION_GRANT, ownerOfPrincipal, RpcError } from '@ahpd/sdk';
import type { AutomationStore, LiveNodes, PluginChannel, PluginMethod, Principal, Usage, Users, Vault } from '@ahpd/sdk';
import { isRoot } from './authorize.js';
import type { DaemonRootConfigPort } from '../rootconfig.js';
import type { VaultBindings } from '../vault.js';
import type { Options } from './options.js';
import type { Held } from '../service.js';
import { declareAutomation } from './automation.js';
import { declareConfig, declareConfigWrite } from './config.js';
import { declareKinds } from './kinds.js';
import { declarePaths } from './paths.js';
import { declareNodes } from './nodes.js';
import { declarePlugin } from './plugin.js';
import { declareProxy } from './proxy.js';
import { declareRestart } from './restart.js';
import type { RestartOutcome } from './restart.js';
import { declareStatus } from './status.js';
import { declareUpdate } from './update.js';
import { declareTeams } from './teams.js';
import { declareUsage } from './usage.js';
import { declareVault } from './vault.js';
import { declareUser } from './user.js';
import { declareToken } from './token.js';
import { checkScopes } from './scopes.js';

/** The running daemon, as a served command describes it. */
export interface ServedRunning {
  pid: number;
  /** The origin AHP is served on. */
  url: string;
  /** The address the daemon's own listener is bound to. */
  host: string;
  /** The port the daemon's own listener is bound to. */
  port: number;
  paths: string[];
  /** The folder the daemon was started in, when it serves that folder because nothing names one. */
  startFolder?: string;
  startedAt: string;
  /**
   * The plugins the live load skipped, each as `<plugin>: <line>`: what a local
   * status reads from the record beside the configuration.
   */
  skipped?: string[];
  /** Where automations are kept and whether their schedules fire. */
  automations?: string;
  /** The kind that started this daemon and holds it, when one did. */
  service?: Held;
}

/** What `x-ahpd/invokeOperation` takes: the channel, the operation, and its target and input. */
export interface InvokeParams {
  channel: string;
  operationId: string;
  target?: { id: string };
  input?: Record<string, unknown>;
}

/** One record of a list, as its snapshot answers it. */
export interface ListedRecord {
  id: string;
  record: Record<string, unknown>;
}

/**
 * `ServedFacts.invoke` and `ServedFacts.records` over the daemon's one
 * operation command and its lists.
 *
 * The deployment token is the root connection, which AHP hands no reader.
 * Anyone else is let in as the gate lets a client in: with `operation:invoke`,
 * or with what the command's own `authorize` asks, which is the operation's
 * grant. A list is read under a one-time client, so the read leaves nothing the
 * list keeps for a client.
 */
export const servedOperations = (
  command: PluginMethod,
  lists: Record<string, PluginChannel>,
  methods: Record<string, PluginMethod> = {},
): Required<Pick<ServedFacts, 'invoke' | 'records' | 'call'>> => ({
  invoke: async (params, actor) => {
    const reader = isRoot(actor) ? undefined : actor;
    const asked = params as unknown as Record<string, unknown>;
    if (reader !== undefined && !reader.can(OPERATION_GRANT) && !(await command.authorize?.(asked, reader))) {
      throw new RpcError(-32009, `${reader.id} may not run ${params.operationId} on ${params.channel}`);
    }
    return await command.handle(asked, reader, `api:${randomUUID()}`);
  },
  /*
   * The owner is the one `x-ahpd/invokeOperation` works out for the same
   * caller, so a sign-in an operation started is finished by its starter.
   */
  call: async (method, params, actor) => {
    const reader = isRoot(actor) ? undefined : actor;
    const served = methods[method];
    if (served === undefined) throw new RpcError(-32601, `No method ${method}`);
    if (reader !== undefined && !reader.can(served.grant) && !(await served.authorize?.(params, reader))) {
      throw new RpcError(-32009, `${reader.id} may not send ${method}`);
    }
    return await served.handle(params, reader, `api:${randomUUID()}`, reader === undefined ? undefined : ownerOfPrincipal(reader));
  },
  records: async (uri, actor) => {
    const reader = isRoot(actor) ? undefined : actor;
    const list = lists[uri];
    if (list === undefined) throw new RpcError(-32001, `No list at ${uri}`);
    const client = `api:${randomUUID()}`;
    try {
      const state = bag(await list.snapshot(uri, reader, client));
      return Array.isArray(state.records) ? state.records as ListedRecord[] : [];
    } finally {
      list.left?.(client);
    }
  },
});

/** What a served command reads instead of the request. */
export interface ServedFacts {
  /** The options the daemon was started with. */
  readonly options: Options;
  /** The configuration file the daemon reads. */
  readonly configFile: string;
  /** The people directory the daemon built, when it has one. */
  readonly users?: Users;
  /** The daemon as it is now, read per request because the listener is bound after this is built. */
  running(): ServedRunning;
  /** The sessions with a turn running, read per request because the host is built after this is. */
  turning(): string[];
  /** The nodes that may join this daemon and the ones that have, when it has a users file. */
  readonly nodes?: LiveNodes;
  /**
   * Where this host's usage records were written, read per request because a
   * plugin may have replaced the store the host was built over. Absent, this
   * daemon was started with none.
   */
  usage?(): Usage;
  /**
   * Where this host's secrets were written, read per request because a plugin
   * may have replaced the vault the host was built over. Absent, this daemon
   * was started with none.
   */
  vault?(): Vault;
  /** Where per-name secret bindings for `ahpd vault exec` are kept (`vault.bindings.json`). */
  vaultBindings?(): VaultBindings;
  /**
   * Where this host's automations are kept, read per request because a plugin
   * may have replaced the store the host was built over. Absent, or answering
   * nothing, before the host is built.
   */
  automations?(): AutomationStore | undefined;
  /**
   * Load, unload or reconfigure the plugins the configuration file now names,
   * and answer whether this daemon must restart for the change to take.
   *
   * Called by a command that wrote the file itself - an install, a remove, an
   * update, a plugin option, an enable or a disable - inside the turn that
   * wrote it, so what is applied is exactly what the file now holds. A daemon
   * that has not loaded its plugins yet, or one built without a live apply,
   * has none, and its commands answer `restart: true` as they always did.
   *
   * `reload` names the plugins to import again, for a change the file cannot
   * show: the code a plugin points at moved and its entry did not.
   */
  apply?(reload?: string[]): Promise<{ restart: boolean; changed: boolean }>;
  /**
   * Tell the host's root the daemon values a command wrote to the file, with
   * the `root/configChanged` that moves them.
   *
   * Called by a command that wrote one of the daemon's keys itself, inside the
   * turn that wrote it: no client's `root/configChanged` made that write, so
   * nothing else says it to the clients watching the root. Absent before the
   * host is built, when there is no root to tell.
   */
  valuesMoved?(): Promise<void>;
  /**
   * Run one operation a channel lists, as the caller of a served command, with
   * the checks `x-ahpd/invokeOperation` asks over AHP. The deployment's token
   * is the root connection. Throws the channel's own error, with its code.
   * Absent before the host is built.
   */
  invoke?(params: InvokeParams, actor: Principal): Promise<unknown>;
  /**
   * The records of one of the daemon's lists that the caller may read, as a
   * snapshot over AHP answers them. Throws for a list the daemon does not serve.
   */
  records?(channel: string, actor: Principal): Promise<ListedRecord[]>;
  /**
   * Send one of the daemon's own methods, such as
   * `x-ahpd/connectors/signin-finish`, as the caller of a served command, with
   * the grant and the `authorize` the gate asks over AHP.
   */
  call?(method: string, params: Record<string, unknown>, actor: Principal): Promise<unknown>;
  /** Shared daemon root config port used by both WS and HTTP config writes. */
  rootConfig?(): DaemonRootConfigPort | undefined;
  /** Mark the running host as needing a restart after a non-live HTTP config write. */
  markRestart?(): void;
  /** Emit a daemon warning line (e.g. when turning people off remotely). */
  warn?(message: string): void;
  /**
   * Read that line over the configuration as it is now, then stop this daemon
   * once the answer has gone and start it again with it, or, unless forced,
   * park that until the running turns end; answers which. Throws, or rejects,
   * with why the line cannot run, and the daemon runs on.
   */
  restart(argv: string[], force: boolean): RestartOutcome | Promise<RestartOutcome>;
  /**
   * Take this daemon down without a successor, once the answer in hand has
   * gone: what the Windows update does, because the helper it starts runs npm
   * only after this process is gone and starts the next daemon itself. Absent
   * before the daemon is up.
   */
  down?(): void;
}

/** The declarations a daemon serves, bound to the daemon's own facts. */
export const servedRegistry = (facts: ServedFacts): Registry<object> => {
  const registry = createRegistry({ authorize: checkScopes });
  declareStatus(registry, facts);
  declareConfig(registry, facts);
  declareConfigWrite(registry, facts);
  declareUser(registry, facts);
  declareToken(registry, facts);
  declareTeams(registry, facts);
  declarePaths(registry, facts);
  declareNodes(registry, facts);
  declarePlugin(registry, facts);
  declareProxy(registry, facts);
  declareUsage(registry, facts);
  declareVault(registry, facts);
  declareAutomation(registry, facts);
  declareRestart(registry, facts);
  declareUpdate(registry, facts);
  declareKinds(registry, facts);
  return registry;
};
