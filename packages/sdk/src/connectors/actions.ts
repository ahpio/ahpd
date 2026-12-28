/**
 * An adapter's actions, offered to a session as host tools.
 *
 * One tool for each `action` capability of each adapter that can run one, and
 * one tool for every connector of that adapter: the adapter is the kind, and a
 * connector of it is which account a call uses. So the model names an action
 * and, where it has more than one, a binding alias - never a connector's id,
 * which is the host's to resolve and the model's never to see.
 *
 * A tool is offered only to a session that binds a connector of its adapter,
 * and its shape is that session's: one binding means the session has already
 * said whose account this is, so the schema has no `connector` at all and the
 * host fills it in; two or more make it a required choice from the aliases.
 * Every call reads the bindings again, so a binding removed since the list was
 * built is refused rather than run.
 */

import { isRecordSlug } from '../resources/records.js';
import { teamsOf } from '../usage/scopes.js';
import { isRecord, ownerOfPrincipal, reason } from '../utils/values.js';
import { bindingTarget } from './bindings.js';
import { readsConnector, type ConnectorsChannel } from './channel.js';
import type { ToolDefinition, ToolResultContent } from '@microsoft/agent-host-protocol';
import type { ActionCall, ActionCaller, Capability, ConnectorRef, ServedAdapter } from '../types/connectors.js';
import type { HostTool, ToolCaller } from '../types/host.js';
import type { BoundTool, ToolEffects } from '../types/agent.js';
import type { OnWire } from '../types/wire.js';
import type { Principal } from '../types/users.js';

/** The input schema a tool definition carries, as the protocol declares it. */
type InputSchema = NonNullable<ToolDefinition['inputSchema']>;

/** What a tool built here needs from the host that offers it. */
export interface ActionHost {
  /** The connectors one session may use, by alias, read live. */
  bindings(uri: string): Record<string, string>;
  /**
   * The principal of one session's owner, which its calls run as.
   *
   * `undefined` is a session nobody owns, or the host's own, which runs as the
   * daemon. `'nobody'` is a person this process has not seen sign in since it
   * started: their grants cannot be read, so the call is refused rather than
   * run unchecked.
   */
  principalOf(uri: string): Principal | 'nobody' | undefined;
  /**
   * Whose work one session's calls are, as an audit record names it:
   * `user:<id>`, `team:<team>`, or nothing for the host's own.
   */
  ownerOf?(uri: string): string | undefined;
  /**
   * Where one session's attachments are kept, or nothing where its store
   * keeps no files.
   *
   * The folder travels with each call, so an adapter's action reads a file
   * the session holds and writes a file the session keeps.
   */
  attachmentsDir(uri: string): string | undefined;
  /** Where a tool name two actions claim is reported. */
  onProblem(message: string): void;
  /**
   * The connector one binding names, as the host knows it now: its title, its
   * account and its state. Nothing for one this host does not have.
   */
  connector?(adapter: string, id: string): ConnectorRef | undefined;
  /**
   * What bound each alias of one session: a switch, the `connectors` map it
   * started with, or a plugin, such as a bot. An alias it does not name is
   * read as bound by a switch.
   */
  boundBy?(uri: string): Record<string, BoundBy>;
  /**
   * Whether one connector runs one action, as its adapter's `actions` says.
   * Absent, every connector runs every action of its adapter.
   */
  supports?(id: string, action: string): boolean;
}

/** What bound one alias to a session. */
export type BoundBy = 'switch' | 'start' | 'plugin';

/** A connector's state, in the words the model reads. */
const STATE_WORDS: Record<string, string> = {
  ready: 'ready',
  disabled: 'switched off',
  failed: 'could not be opened',
  invalid: 'not open',
  unauthorized: 'its credential was refused',
  unavailable: 'no plugin serves its adapter',
};

/** A state in plain words, `not found` for a connector the host does not have. */
const stateWords = (ref: ConnectorRef | undefined): string =>
  ref === undefined ? 'not found' : STATE_WORDS[ref.state ?? 'ready'] ?? String(ref.state);

/**
 * Whether the session may be told about a connector: its owner reads it, or
 * the session is the host's own. A binding to anything else is named by its
 * alias alone, and its call is refused.
 */
const shownTo = (ref: ConnectorRef | undefined, reader: Principal | 'nobody' | undefined): ref is ConnectorRef =>
  ref !== undefined && reader !== 'nobody' && (reader === undefined || readsConnector(ref.owner, reader));

/**
 * One alias as the model reads it: the alias, the title in quotes, the
 * adapter, the account where its check named one, and the state where it is
 * not ready. The id is never in it.
 *
 * `wpb: "WPB" (whatsapp), +55 67 99999-6777 · Shop`
 */
export const bindingLine = (alias: string, adapter: string, ref: ConnectorRef | undefined, reader: Principal | 'nobody' | undefined): string => {
  if (!shownTo(ref, reader)) return `${alias}: (${adapter}), ${ref === undefined ? 'not found' : 'not one this session may use'}`;
  const title = ref.title === undefined || ref.title === '' ? '' : ` "${ref.title}"`;
  const account = ref.account === undefined ? '' : `, ${ref.account}`;
  const state = ref.state === undefined || ref.state === 'ready' ? '' : `, ${stateWords(ref)}`;
  return `${alias}:${title} (${adapter})${account}${state}`;
};

/** Every character a tool name may not hold, written as `_` instead. */
const UNSAFE = /[^A-Za-z0-9_]/gu;

/**
 * The name an action's tool goes by: `<adapter>_<action>`.
 *
 * A tool name is a word the model spells back, and the protocol's names hold
 * letters, digits and underscores, so an adapter or an action whose own name
 * has anything else - `ap-resend`, `send email` - is written with `_` in its
 * place. Two actions that still meet on one name are the caller's to report.
 */
export const actionToolName = (adapter: string, action: string): string =>
  `${adapter}_${action}`.replace(UNSAFE, '_');

/**
 * The action tools one connector serves: each `action` of its adapter that the
 * connector runs, as the adapter's `actions` says. None for an adapter with no
 * `run`, or a connector whose `actions` lists none.
 */
export const toolsOf = (
  adapter: ServedAdapter | undefined,
  id: string,
  supports?: (id: string, action: string) => boolean,
): string[] => actionsOf(adapter, id, supports).map((one) => one.name);

/**
 * The actions one connector runs, each with the tool name it goes by: what
 * `toolsOf` names, with the capability behind each name.
 */
export const actionsOf = (
  adapter: ServedAdapter | undefined,
  id: string,
  supports?: (id: string, action: string) => boolean,
): { name: string; capability: Capability }[] => adapter === undefined || typeof adapter.run !== 'function'
  ? []
  : adapter.capabilities
    .filter((one) => one.type === 'action' && supports?.(id, one.name) !== false)
    .map((capability) => ({ name: actionToolName(adapter.name, capability.name), capability }));

/**
 * The aliases a session binds for one adapter, in the order they were declared.
 *
 * With `runs`, only the aliases whose connector runs the action: a connector
 * whose adapter's `actions` leaves it out is not offered for it.
 */
const aliasesFor = (
  bindings: Record<string, string> | undefined,
  adapter: string,
  runs?: (id: string) => boolean,
): string[] => {
  if (bindings === undefined) return [];
  return Object.entries(bindings)
    .filter(([alias, value]) => {
      if (!isRecordSlug(alias)) return false;
      const target = bindingTarget(value);
      return target?.adapter === adapter && (runs === undefined || runs(target.id));
    })
    .map(([alias]) => alias);
};

/** The connector one alias names, when it names one of this adapter. */
const targetFor = (bindings: Record<string, string> | undefined, alias: unknown, adapter: string): string | undefined => {
  if (typeof alias !== 'string' || bindings === undefined) return undefined;
  const target = bindingTarget(bindings[alias]);
  return target?.adapter === adapter ? target.id : undefined;
};

/**
 * The input schema one session sees.
 *
 * The capability's own `input`, and what this session says about `connector`:
 * none of it when one binding is all, an `enum` of the aliases and required
 * when there are more, and a plain string property on the unshaped form.
 */
const formOf = (capability: Capability, aliases: string[] | undefined, lines: string[] = []): InputSchema => {
  const held = isRecord(capability.input) ? capability.input : {};
  const base = isRecord(held.properties) ? held.properties as Record<string, object> : {};
  const required = Array.isArray(held.required)
    ? held.required.filter((one): one is string => typeof one === 'string' && one !== 'connector')
    : [];
  if (aliases !== undefined && aliases.length < 2) {
    return { ...held, type: 'object', properties: { ...base }, required } as InputSchema;
  }
  return {
    ...held,
    type: 'object',
    properties: {
      ...base,
      connector: {
        type: 'string',
        ...(aliases === undefined ? {} : { enum: aliases }),
        description: lines.length === 0
          ? 'The connector to run on, by the name this session gave it.'
          : `The connector to run on, by the name this session gave it:\n${lines.join('\n')}`,
      },
    },
    required: aliases === undefined ? required : [...required, 'connector'],
  } as InputSchema;
};

/**
 * One line for each alias, read now, for the session's owner: a connector
 * the owner may not read is named by its alias alone.
 */
const linesFor = (uri: string | undefined, bindings: Record<string, string> | undefined, aliases: string[], adapter: string, host: ActionHost): string[] => {
  if (host.connector === undefined || bindings === undefined || uri === undefined) return [];
  const reader = host.principalOf(uri);
  return aliases.map((alias) => {
    const target = bindingTarget(bindings[alias]);
    return bindingLine(alias, adapter, target === undefined ? undefined : host.connector?.(target.adapter, target.id), reader);
  });
};

/**
 * What a tool says about itself, from its capability's `effect`.
 *
 * `read` is `readOnlyHint: true`, `write` is `destructiveHint: false`, and
 * `destructive` is `destructiveHint: true` with `effects.destructive`, which
 * a backend asks on. No effect is the tool as it was before effects: only
 * `readOnlyHint: false`, and no `effects`.
 */
const hintsOf = (capability: Capability): { annotations: NonNullable<ToolDefinition['annotations']>; effects?: ToolEffects } => {
  const base = { title: capability.title, openWorldHint: true };
  switch (capability.effect) {
    case 'read':
      return { annotations: { ...base, readOnlyHint: true }, effects: { reads: true, network: true } };
    case 'write':
      return { annotations: { ...base, readOnlyHint: false, destructiveHint: false }, effects: { writes: true, network: true } };
    case 'destructive':
      return { annotations: { ...base, readOnlyHint: false, destructiveHint: true }, effects: { writes: true, network: true, destructive: true } };
    default:
      return { annotations: { ...base, readOnlyHint: false } };
  }
};

/**
 * One action as a tool of one connector's own MCP server, as its `mcp://`
 * channel lists it.
 *
 * The name, the description, the hints and the input the agent's tool has for
 * a session that binds this connector alone: the channel is one connector's,
 * so its schema has no `connector`.
 */
export const connectorTool = (name: string, capability: Capability): { definition: ToolDefinition; destructive: boolean } => {
  const { annotations, effects } = hintsOf(capability);
  return {
    definition: {
      name,
      title: capability.title,
      description: capability.description,
      inputSchema: formOf(capability, []),
      annotations,
    },
    destructive: effects?.destructive === true,
  };
};

/** One tool, for one action of one adapter. */
const actionTool = (
  adapter: ServedAdapter,
  capability: Capability,
  name: string,
  run: ConnectorsChannel['run'],
  host: ActionHost,
): HostTool => {
  const action = capability.name;
  const { annotations, effects } = hintsOf(capability);
  // Whether one connector runs this action, as its adapter's `actions` says.
  const runs = host.supports === undefined ? undefined : (id: string) => host.supports?.(id, action) !== false;
  return {
    definition: {
      name,
      title: capability.title,
      description: capability.description,
      inputSchema: formOf(capability, undefined),
      annotations,
    },
    ...(effects === undefined ? {} : { effects }),
    /*
     * Offered to the sessions that bind at least one connector of this
     * adapter, and shaped by which and how many. Read at each list, so a
     * binding that arrived since the last one reaches it.
     */
    isEnabledForSession: ({ bindings }) => aliasesFor(bindings, adapter.name, runs).length > 0,
    forSession: ({ bindings, uri }) => {
      const aliases = aliasesFor(bindings, adapter.name, runs);
      const lines = linesFor(uri, bindings, aliases, adapter.name, host);
      // One binding has no `connector` to describe, so the tool says which it runs on.
      return {
        definition: {
          inputSchema: formOf(capability, aliases, lines),
          ...(aliases.length === 1 && lines[0] !== undefined ? { description: `${capability.description}\n\nRuns on ${lines[0]}` } : {}),
        },
      };
    },
    run: async (input, at) => {
      // Read now, not when the list was built: a binding removed since is a
      // connector this call may not use, whatever the model was offered.
      const held = host.bindings(at.session);
      const aliases = aliasesFor(held, adapter.name, runs);
      const asked = typeof input.connector === 'string' ? input.connector : undefined;
      if (asked === undefined && aliases.length !== 1) {
        throw new Error(aliases.length === 0
          ? `This session binds no ${adapter.name} connector, so ${name} cannot run.`
          : `${name} needs connector, one of ${aliases.join(', ')}.`);
      }
      // A schema with no `connector` is a session with one binding, and the
      // host is what fills it in.
      const alias = asked ?? aliases[0] as string;
      const id = targetFor(held, alias, adapter.name);
      if (id === undefined) {
        throw new Error(`${alias} is not a ${adapter.name} connector this session binds.`);
      }
      if (runs !== undefined && !runs(id)) throw new Error(`${alias} does not offer ${name}.`);
      const { connector: _asked, ...rest } = input;
      const reader = host.principalOf(at.session);
      if (reader === 'nobody') {
        throw new Error(`${alias}: this session's owner has to sign in once before ${name} can run.`);
      }
      // The folder is read now, as the bindings are: it belongs to the session
      // this call came from, and a call names no folder of its own.
      const files = host.attachmentsDir(at.session);
      const owner = host.ownerOf?.(at.session);
      const person = at.person();
      const call: ActionCall = {
        caller: {
          via: 'session',
          owner: owner ?? 'host',
          ...(person === undefined ? {} : { person }),
          session: at.session,
          ...(at.chat === undefined ? {} : { chat: at.chat }),
          ...(at.toolCallId === undefined ? {} : { toolCall: at.toolCallId }),
        },
        ...(files === undefined ? {} : { files }),
        ...(at.setContent === undefined ? {} : { setContent: (content: OnWire<ToolResultContent>[]) => { at.setContent?.(content); } }),
      };
      try {
        const answer = await run(id, reader, action, rest, call);
        return typeof answer === 'string' ? answer : JSON.stringify(answer) ?? 'Done.';
      }
      catch (error) {
        /*
         * The alias and the reason, and the reason in the model's own words:
         * a channel sentence that names the connector says the alias instead,
         * so the id is not something a model is ever handed.
         */
        throw new Error(`${alias}: ${reason(error).split(id).join(alias)}`);
      }
    },
  };
};

/**
 * One tool for each `action` capability of each adapter that can run one.
 *
 * Built once, when the host starts: the adapters are the fold's and do not
 * change while the daemon runs. An adapter with no `run` offers no tool, and
 * so does one whose `action` has no `input` the host can describe. The first
 * of two actions that meet on one name is the one offered, and the second is
 * said in the host's problem log rather than silently dropped.
 */
export const actionTools = (
  adapters: Record<string, ServedAdapter>,
  run: ConnectorsChannel['run'],
  host: ActionHost,
): HostTool[] => {
  const tools: HostTool[] = [];
  const named = new Set<string>();
  for (const adapter of Object.values(adapters).sort((one, two) => one.name.localeCompare(two.name))) {
    if (typeof adapter.run !== 'function') continue;
    for (const capability of adapter.capabilities) {
      if (capability.type !== 'action') continue;
      const name = actionToolName(adapter.name, capability.name);
      if (named.has(name)) {
        host.onProblem(`${adapter.name}'s ${capability.name} is offered as ${name}, and another action already is - the first is kept`);
        continue;
      }
      named.add(name);
      tools.push(actionTool(adapter, capability, name, run, host));
    }
  }
  return tools;
};

/** The name the tool that lists a session's connectors goes by. */
export const LIST_CONNECTORS = 'list_connectors';

/**
 * The tool that lists a session's connectors: what the model reads to tell one
 * account from another before it picks an alias.
 *
 * Offered to a session that binds at least one connector, and read-only. It
 * answers what the session binds and nothing else: each alias, the title, the
 * adapter, the account, the state in plain words, what bound it, and the
 * action tools it serves. A connector the session's owner may not read is
 * named by its alias alone. The id is never in the answer.
 */
export const listConnectorsTool = (adapters: () => Record<string, ServedAdapter>, host: ActionHost): HostTool => {
  /** The valid bindings of one map, in the order they were declared. */
  const bound = (bindings: Record<string, string> | undefined): { alias: string; adapter: string; id: string }[] =>
    Object.entries(bindings ?? {}).flatMap(([alias, value]) => {
      const target = isRecordSlug(alias) ? bindingTarget(value) : undefined;
      return target === undefined ? [] : [{ alias, ...target }];
    });
  return {
    definition: {
      name: LIST_CONNECTORS,
      title: 'List connectors',
      description: 'Lists the connectors this session may use: for each, the alias a connector argument takes, its title, its adapter, the account it is, its state, what bound it, and the tools it serves. Call it to tell two accounts of one service apart before you pick one.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'List connectors', readOnlyHint: true, openWorldHint: false },
    },
    isEnabledForSession: ({ bindings }) => bound(bindings).length > 0,
    run: (_input, at) => {
      const reader = host.principalOf(at.session);
      const by = host.boundBy?.(at.session) ?? {};
      const served = adapters();
      const connectors = bound(host.bindings(at.session)).map(({ alias, adapter, id }) => {
        const ref = host.connector?.(adapter, id);
        const shown = shownTo(ref, reader);
        const tools = toolsOf(served[adapter], id, host.supports);
        return {
          alias,
          ...(shown && ref.title !== undefined ? { title: ref.title } : {}),
          adapter,
          ...(shown && ref.account !== undefined ? { account: ref.account } : {}),
          state: shown ? stateWords(ref) : ref === undefined ? 'not found' : 'not one this session may use',
          boundBy: by[alias] ?? 'switch',
          tools,
        };
      });
      return JSON.stringify({ connectors });
    },
  };
};

/** Whether a `/mcp` caller can read a stored connector ref. */
const callerCanReadRef = (ref: ConnectorRef, caller: ToolCaller): boolean => {
  if (caller.root === true) return true;
  const principal = caller.principal;
  if (principal === undefined) return true;
  if (ref.owner === undefined || ref.owner === 'host') return true;
  if (ref.owner === `user:${principal.id}`) return true;
  if (ref.owner.startsWith('team:') && teamsOf(principal).includes(ref.owner.slice(5))) return true;
  return principal.can('connector:read') === true;
};

/**
 * The ids of the connectors a call with no session may run one action on: the
 * ones of `adapter` the caller reads, that run `action`, as their adapter's
 * `actions` says.
 */
export const sessionlessConnectorIds = (
  connectors: Pick<ConnectorsChannel, 'refs'> & Partial<Pick<ConnectorsChannel, 'supports'>>,
  caller: ToolCaller,
  adapter: string,
  action: string,
): string[] => connectors.refs()
  .filter((one) => one.adapter === adapter && callerCanReadRef(one, caller) && connectors.supports?.(one.id, action) !== false)
  .map((one) => one.id);

/**
 * Who a call with no session is, as an action call carries it: the path it
 * came in through, the owner and the person.
 */
const callerOf = (caller: ToolCaller): ActionCaller => {
  const owner = caller.root === true ? 'host' : caller.principal === undefined ? undefined : ownerOfPrincipal(caller.principal);
  const person = caller.root === true ? 'host' : caller.principal?.id;
  return {
    via: caller.via ?? 'mcp',
    ...(owner === undefined ? {} : { owner }),
    ...(person === undefined ? {} : { person }),
    ...(caller.plugin === undefined ? {} : { plugin: caller.plugin }),
  };
};

/**
 * Connector `action` tools served on `/mcp` (sessionless) for the connectors
 * the caller can read. When the caller has exactly one connector of an adapter,
 * `connector` is optional and filled automatically; when more than one, it is a
 * required enum of those connector IDs.
 */
export const sessionlessActionTools = (
  adapters: Record<string, ServedAdapter>,
  connectors: Pick<ConnectorsChannel, 'refs' | 'run'> & Partial<Pick<ConnectorsChannel, 'supports'>>,
  caller: ToolCaller,
  onProblem: (message: string) => void,
): BoundTool[] => {
  const refs = connectors.refs().filter((one) => callerCanReadRef(one, caller));
  if (refs.length === 0) return [];
  const byAdapter = new Map<string, ConnectorRef[]>();
  for (const ref of refs) {
    const list = byAdapter.get(ref.adapter);
    if (list === undefined) byAdapter.set(ref.adapter, [ref]);
    else list.push(ref);
  }
  const tools: BoundTool[] = [];
  const named = new Set<string>();
  for (const adapter of Object.values(adapters).sort((one, two) => one.name.localeCompare(two.name))) {
    if (typeof adapter.run !== 'function') continue;
    const owned = byAdapter.get(adapter.name);
    if (owned === undefined || owned.length === 0) continue;
    for (const capability of adapter.capabilities) {
      if (capability.type !== 'action') continue;
      // Only the connectors that run this action, as their adapter's `actions` says.
      const runs = (id: string): boolean => connectors.supports?.(id, capability.name) !== false;
      const ids = owned.map((one) => one.id).filter(runs);
      if (ids.length === 0) continue;
      const name = actionToolName(adapter.name, capability.name);
      if (named.has(name)) {
        onProblem(`${adapter.name}'s ${capability.name} is offered as ${name}, and another action already is - the first is kept`);
        continue;
      }
      named.add(name);
      const action = capability.name;
      const schema = formOf(capability, ids);
      const { annotations, effects } = hintsOf(capability);
      tools.push({
        definition: {
          name,
          title: capability.title,
          description: capability.description,
          inputSchema: schema,
          annotations,
        },
        ...(effects === undefined ? {} : { effects }),
        run: async (input: Record<string, unknown>): Promise<string> => {
          const asked = typeof input['connector'] === 'string' ? input['connector'] : undefined;
          const liveIds = sessionlessConnectorIds(connectors, caller, adapter.name, action);
          if (asked === undefined && liveIds.length !== 1) {
            throw new Error(liveIds.length === 0
              ? `No ${adapter.name} connector is available, so ${name} cannot run.`
              : `${name} needs connector, one of ${liveIds.join(', ')}.`);
          }
          const id = asked ?? liveIds[0] as string;
          if (!liveIds.includes(id)) {
            throw new Error(`${id} is not an accessible ${adapter.name} connector.`);
          }
          const { connector: _asked, ...rest } = input;
          const answer = await connectors.run(id, caller.principal, action, rest, { caller: callerOf(caller) });
          return typeof answer === 'string' ? answer : JSON.stringify(answer) ?? 'Done.';
        },
      });
    }
  }
  return tools;
};
