/**
 * A session's connectors as MCP servers a client reaches: each connector's
 * page, and its tools over the session's `mcp://` channel.
 *
 * A connector is listed in a session as an `mcpServer` customization whose
 * `uri` is `connectors://<adapter>/<id>.json` (`connectorswitches.ts`). A
 * client draws that path and reads it, so a read of it answers the
 * connector's settings file: its settings in the shape `connector/create`
 * takes, under `servers.<id>`, where VS Code's Edit Configuration looks for
 * a server by its name, which is the id. Only a person who may read the
 * connector gets it, by the rule the switches list it by. A save of the file is the connector's
 * `connector/update`, gated, checked and audited as that operation is.
 *
 * Every client is sent the entry's `channel` and
 * `mcpApp.capabilities.serverTools`, as AHP's MCP Apps section has a host
 * advertise a server's tools, whether or not it declared `mcpApps`: VS Code
 * declares none and draws the tools all the same. The channel speaks MCP with no
 * `initialize`, routed by the `channel` each request carries, and serves
 * `tools/list` and `tools/call` alone; any other method is `-32601`. When
 * what `tools/list` answers moves, the channel says
 * `notifications/tools/list_changed`, as `listChanged` promises.
 * https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/specification/mcp-channel.md
 * https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/guide/mcp.md
 *
 * A call over the channel is a person's, not the agent's: it needs `mcp:call`
 * and a read of the session and the connector, it asks where the agent's call
 * of the same tool would ask, on the approvals list, of the people who answer
 * in the session, it runs with the caller's grants, and its audit record names
 * the caller and the session.
 */

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AhpErrorCodes } from '@microsoft/agent-host-protocol';
import { secretRef } from '../access/vault.js';
import { CALL_WAIT_DEFAULT } from '../automations/calls.js';
import { secretFields } from '../channels/owners.js';
import { actionsOf, connectorTool } from '../connectors/actions.js';
import { BINDINGS_SCHEME, bindingTarget } from '../connectors/bindings.js';
import { CONNECTOR_UPDATE_OPERATION, CONNECTORS_OPERATIONS_URI, connectorOperations, readsConnector } from '../connectors/channel.js';
import { OPERATION_COMMAND } from '../kinds/operations.js';
import { INVALID_PARAMS, METHOD_NOT_FOUND, RpcError } from '../rpc.js';
import { idOf } from '../sessions/catalog.js';
import { bag, reason } from '../utils/values.js';
import { parsePermissionGrantOptionId } from '../access/permissionrules.js';
import { accessLine, actorOfConnection } from './accesslines.js';
import { keepGrant } from './chatactions.js';
import { ALLOW_SESSION_OPTION_ID } from './permissions.js';
import { heldToGrants } from './gate.js';
import { methodIn, schemeOf } from './channels.js';
import type { ActionCall, ConnectorRef, ServedAdapter } from '../types/connectors.js';
import type { Bag } from '../types/common.js';
import type { Connection } from '../types/host.js';
import type { Read, ResourceProvider, Write } from '../types/resources.js';
import type { Owner } from '../types/usage.js';
import type { Grant, Principal } from '../types/users.js';
import type { HostContext } from './context.js';

/** The scheme every channel URI is under. */
const MCP_SCHEME = 'mcp://';
/** The authority a connector's channel goes by. */
const CONNECTOR_AUTHORITY = 'connectors';
/** The scheme a connector's page is read under, without its `://`. */
export const CONNECTOR_PAGE_SCHEME = BINDINGS_SCHEME.slice(0, -'://'.length);

/** `-32008`, the protocol's code for something that is not there. */
const NOT_FOUND = -32008;
/** `-32009`, for something this client may not reach. */
const REFUSED = -32009;
/** `-32011`, for a write whose `ifMatch` no longer matches. */
const CONFLICT = -32011;

/** The grant a person's call of a host tool needs, as `/mcp` asks it. */
const CALL_GRANT = 'mcp:call' as Grant;

/** The methods `serverTools` serves. */
const SERVED = new Set(['tools/list', 'tools/call']);

/** What a connector's channel says when its `tools/list` answer moved. */
export const TOOLS_LIST_CHANGED = 'notifications/tools/list_changed';

/** What a channel that is not open answers `tools/list` with, as a listing compares it. */
const CLOSED = 'closed';

const toBase64Url = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');
const fromBase64Url = (text: string): string | undefined => {
  if (!/^[A-Za-z0-9_-]+$/u.test(text)) return undefined;
  return Buffer.from(text, 'base64url').toString('utf8');
};

/**
 * The channel one connector has in one session:
 * `mcp://connectors/<session, base64url>/<adapter>/<id>`.
 *
 * Opaque to a client, and the same for as long as the session and the
 * connector are, so a client that reads it again finds the one it had.
 */
export const connectorChannelUri = (session: string, ref: Pick<ConnectorRef, 'adapter' | 'id'>): string =>
  `${MCP_SCHEME}${CONNECTOR_AUTHORITY}/${toBase64Url(session)}/${encodeURIComponent(ref.adapter)}/${encodeURIComponent(ref.id)}`;

/** The session and the connector a channel URI names, or nothing for one this host did not make. */
export const parseConnectorChannel = (uri: string): { session: string; adapter: string; id: string; target: string } | undefined => {
  if (!uri.startsWith(`${MCP_SCHEME}${CONNECTOR_AUTHORITY}/`)) return undefined;
  const parts = uri.slice(`${MCP_SCHEME}${CONNECTOR_AUTHORITY}/`.length).split('/');
  if (parts.length !== 3) return undefined;
  const [encoded, adapterPart, idPart] = parts as [string, string, string];
  const session = fromBase64Url(encoded);
  let adapter: string;
  let id: string;
  try {
    adapter = decodeURIComponent(adapterPart);
    id = decodeURIComponent(idPart);
  }
  catch { return undefined; }
  if (session === undefined || session === '' || adapter === '' || id === '') return undefined;
  return { session, adapter, id, target: `${BINDINGS_SCHEME}${adapter}/${id}` };
};

/** The `channel` a request names, when it names an `mcp://` one. */
export const mcpChannelOf = (params: unknown): string | undefined => {
  const named = bag(params).channel;
  return typeof named === 'string' && named.toLowerCase().startsWith(MCP_SCHEME) ? named : undefined;
};

/**
 * The extension of a connector's page, which names its format: a client such
 * as VS Code picks how to show a file by its name, not by its content type.
 * JSON for now; YAML or Markdown may come later, or be configurable.
 */
export const CONNECTOR_PAGE_EXTENSION = '.json';

/**
 * The URI a connector's entry names as its page: `connectors://<adapter>/<id>.json`.
 * Its `id`, its bindings and its channel keep the plain `connectors://<adapter>/<id>`.
 */
export const connectorPageUri = (ref: Pick<ConnectorRef, 'adapter' | 'id'>): string =>
  `${BINDINGS_SCHEME}${ref.adapter}/${ref.id}${CONNECTOR_PAGE_EXTENSION}`;

/**
 * What a client shows for a connector's entry: its title, or its id, with the
 * account after it where its check named one, so two connectors of one
 * service read apart. Said as the entry's display name; the entry's `name`,
 * and the settings file's key, is the id, which never changes.
 */
export const connectorDisplayName = (ref: Pick<ConnectorRef, 'id' | 'title' | 'account'>): string => {
  const title = ref.title ?? ref.id;
  return ref.account === undefined ? title : `${title} · ${ref.account}`;
};

/**
 * The key the settings file holds its one server under, as VS Code's Edit
 * Configuration looks up `servers.<name>` in a server's source file, and the
 * entry's `name` is the connector's id.
 * https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/workbench/contrib/chat/browser/aiCustomization/embeddedMcpServerDetail.ts#L842-L855
 */
const SERVERS_KEY = 'servers';

/** The fields the file names a connector by and a save may not change. */
const FIXED_FIELDS = ['id', 'adapter'] as const;

/** The field of `connector/update` a save sends, which the file does not hold. */
const REPLACE = 'replace';

/**
 * The fields a connector's settings file holds: the id and the adapter, and
 * every field `connector/update` takes, as `--from-file` holds them, but
 * `replace`, which a save sends itself.
 */
const fileFields = (): string[] => {
  const update = connectorOperations().find((one) => one.id === CONNECTOR_UPDATE_OPERATION);
  return [...FIXED_FIELDS, ...Object.keys(bag(bag(update?.input).properties)).filter((one) => one !== REPLACE)];
};

/**
 * The file a read of `connectors://<adapter>/<id>.json` answers: the
 * connector's settings, `{ "servers": { "<id>": { ...settings } } }`, keyed by
 * the id, which the entry's `name` is too. `settings` is the record as the connectors
 * channel says it, a secret as its reference; without one, the id and the
 * adapter alone.
 */
export const connectorPage = (ref: ConnectorRef, settings: Record<string, unknown> | undefined): string => {
  const body = settings ?? { id: ref.id, adapter: ref.adapter };
  return `${JSON.stringify({ [SERVERS_KEY]: { [ref.id]: body } }, undefined, 2)}\n`;
};

/** The version of a file's text, as `resourceResolve` says it and `ifMatch` reads it. */
const etagOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('base64url').slice(0, 22);

/** What the rest of the host reads of the connectors' channels. */
export interface ConnectorChannel {
  /** The provider of `connectors://` pages, or nothing on a host that serves no connector. */
  page(): ResourceProvider | undefined;
  /**
   * What a `resourceWrite` of a connector's settings file is asked as: the
   * `x-ahpd/invokeOperation` params of its `connector/update`, without the
   * input. Nothing for any other URI, or where this host serves no such
   * command, so the write is gated as any other is.
   */
  updateAsked(uri: string): Record<string, unknown> | undefined;
  /**
   * Answer one request on an `mcp://` channel.
   *
   * `readsSession` is the gate's answer to whether this connection may read
   * the session, as a subscribe to it is asked: it throws the refusal.
   */
  handle(connection: Connection, channel: string, method: string, params: Bag, readsSession: (session: string) => void | Promise<void>): Promise<unknown>;
  /**
   * Take a session's connector entries as they were just listed, and say
   * `notifications/tools/list_changed` on each channel whose `tools/list`
   * answer moved since the last listing: to every connection subscribed to the
   * session that may read the connector. A connector gone from the list is
   * one whose channel closed. The first listing of a session, or of a
   * connector in it, is what the next is compared with, and says nothing.
   */
  listed(session: string, entries: readonly Bag[]): void;
  /** Forget what a session's channels last answered, once the session is gone. */
  forget(session: string): void;
}

export function createConnectorChannel(ctx: HostContext): ConnectorChannel {
  const { options } = ctx;

  /** The connector one page or channel names, as the host knows it now. */
  const refOf = (adapter: string, id: string): ConnectorRef | undefined =>
    options.connectors?.refs().find((one) => one.adapter === adapter && one.id === id);

  /** Whether a reader may see a connector: the rule a session's switches list it by. */
  const mayRead = (ref: ConnectorRef, reader: Principal | undefined): boolean =>
    reader === undefined || readsConnector(ref.owner, reader);

  /**
   * Whether this host knows a session: running, listed in the catalogue, or
   * recorded in the store, as a subscribe finds one. A session this host
   * disposed is not one.
   */
  const knownSession = (session: string): boolean => {
    if (ctx.sessions.has(session)) return true;
    const id = idOf(session);
    if (ctx.kept.marked?.(id) === true) return false;
    return ctx.owners.has(session) || ctx.kept.provider(id) !== undefined;
  };

  /**
   * The adapter and id a page's URI names: `<id>.json`, or the plain `<id>`
   * a binding names, which answers the same page.
   */
  const pageTarget = (uri: string): { adapter: string; id: string } | undefined =>
    bindingTarget(uri.endsWith(CONNECTOR_PAGE_EXTENSION) ? uri.slice(0, -CONNECTOR_PAGE_EXTENSION.length) : uri);

  /** The connector a page's URI names, or the refusal for one that is not there. */
  const pageRef = (uri: string): ConnectorRef => {
    const target = pageTarget(uri);
    const ref = target === undefined ? undefined : refOf(target.adapter, target.id);
    if (ref === undefined) throw new RpcError(NOT_FOUND, `${uri} is not a connector this host has`);
    return ref;
  };

  /** One connector's file as it is now. */
  const fileOf = async (ref: ConnectorRef): Promise<{ text: string; settings: Record<string, unknown> | undefined }> => {
    const settings = await options.connectors?.settings?.(ref.id);
    return { text: connectorPage(ref, settings), settings };
  };

  /** The page one URI names, as this reader may read it, or the refusal. */
  const pageText = async (uri: string, reader: Principal | undefined): Promise<string> => {
    const target = pageTarget(uri);
    const ref = target === undefined ? undefined : refOf(target.adapter, target.id);
    // One a reader may not see is refused as one that is not there is, so a
    // read says nothing of a connector the reader may not know of.
    if (ref === undefined || !mayRead(ref, reader)) throw new RpcError(NOT_FOUND, `${uri} is not a connector this host has`);
    return (await fileOf(ref)).text;
  };

  /** The `connector/update` command this host serves, if it serves one. */
  const updateCommand = () => methodIn(options.methods, OPERATION_COMMAND);

  /** Whether the host serves `connectors://` itself rather than a plugin. */
  const ownsScheme = (uri: string): boolean =>
    schemeOf(uri) === CONNECTOR_PAGE_SCHEME && options.resourceProviders?.[CONNECTOR_PAGE_SCHEME] === undefined && options.connectors !== undefined;

  const updateAsked = (uri: string): Record<string, unknown> | undefined => {
    if (!ownsScheme(uri) || updateCommand() === undefined) return undefined;
    const target = pageTarget(uri);
    return {
      channel: CONNECTORS_OPERATIONS_URI,
      operationId: CONNECTOR_UPDATE_OPERATION,
      // A URI that names no connector asks for none, and the write refuses it.
      target: { id: target?.id ?? '' },
    };
  };

  /** A save's text, decoded as it was sent. */
  const textOf = (content: Write): string =>
    (content.encoding === 'base64' ? Buffer.from(content.data, 'base64').toString('utf8') : content.data);

  /**
   * The input a save of the file makes of its text: the settings under
   * `servers.<name>`, without the id and the adapter, which stay. Every
   * refusal names what to do instead.
   */
  const editOf = (uri: string, ref: ConnectorRef, text: string, shown: Record<string, unknown> | undefined): Record<string, unknown> => {
    const refuse = (why: string): never => { throw new RpcError(INVALID_PARAMS, `${uri}: ${why}`); };
    let parsed: unknown;
    try { parsed = JSON.parse(text); }
    catch (error) { return refuse(`the file is not JSON: ${reason(error)}`); }
    const isObject = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value);
    if (!isObject(parsed) || Object.keys(parsed).some((key) => key !== SERVERS_KEY) || !isObject(parsed[SERVERS_KEY])) {
      return refuse(`the file holds one key, ${SERVERS_KEY}, with the connector under its id, ${ref.id}`);
    }
    const names = Object.keys(parsed[SERVERS_KEY]);
    if (names.length !== 1 || names[0] !== ref.id) {
      return refuse(`${SERVERS_KEY} holds this one connector under its id, ${ref.id}, which never changes; found ${names.length === 0 ? 'none' : names.join(', ')}`);
    }
    const body = parsed[SERVERS_KEY][ref.id];
    if (!isObject(body)) return refuse('the connector\'s settings are a JSON object');
    const takes = fileFields();
    const unknown = Object.keys(body).filter((key) => !takes.includes(key));
    if (unknown.length > 0) return refuse(`${unknown.join(', ')} ${unknown.length === 1 ? 'is not a field' : 'are not fields'} of a connector; the file takes ${takes.join(', ')}`);
    if (body.id !== undefined && body.id !== ref.id) {
      return refuse(`id stays ${ref.id}: it is the name the connector is kept and bound by, and a connector of another id is another connector, made with connector/create`);
    }
    if (body.adapter !== undefined && body.adapter !== ref.adapter) {
      return refuse(`adapter stays ${ref.adapter}: a connector of another adapter is another connector; remove this one and create one from ${String(body.adapter)}`);
    }
    /*
     * A secret field holds a `$secret` reference, which the update asks
     * whether the person may name, or what the file said for it unchanged,
     * such as `<set>` for a value the record keeps. A value typed in is
     * refused: a file is no place for a secret's value.
     */
    const schema = options.adapters?.[ref.adapter]?.schema;
    if (schema !== undefined && isObject(body.config)) {
      const before = bag(shown?.config);
      for (const field of secretFields(schema)) {
        const value = body.config[field];
        if (value === undefined || secretRef(value) !== undefined || isDeepStrictEqual(value, before[field])) continue;
        refuse(`config.${field} is a secret, and the file holds no secret's value: put the value in the vault with ahpd vault set <name>, and write { "$secret": "<name>" } here`);
      }
    }
    const { id: _id, adapter: _adapter, ...input } = body;
    // The file is the whole record: what it leaves out is cleared.
    return { ...input, [REPLACE]: true };
  };

  /**
   * A save of the file: the connector's `connector/update`, through the same
   * `x-ahpd/invokeOperation` a client runs, so the gate, the checks and the
   * record of it are that command's. The file is written whole, and an
   * `ifMatch` is read against the file as it is now.
   */
  const write = async (uri: string, content: Write, owner?: Owner, client?: string, reader?: Principal): Promise<void> => {
    const command = updateCommand();
    if (command === undefined) throw new RpcError(AhpErrorCodes.NotFound, `Resource operation 'write' is not supported for: ${uri}`);
    if ((content.mode !== undefined && content.mode !== 'truncate') || content.position !== undefined) {
      throw new RpcError(INVALID_PARAMS, `${uri} is written whole: its settings are read from all of it`);
    }
    if (content.createOnly === true) throw new RpcError(INVALID_PARAMS, `${uri} is there already: a connector is made with connector/create`);
    const ref = pageRef(uri);
    const now = await fileOf(ref);
    if (content.ifMatch !== undefined && content.ifMatch !== etagOf(now.text)) {
      throw new RpcError(CONFLICT, `${uri} has changed since ${content.ifMatch}`);
    }
    const input = editOf(uri, ref, textOf(content), now.settings);
    const params = { ...updateAsked(uri), target: { id: ref.id }, input };
    const proof = command.by !== 'ahpd' && owner !== undefined ? ctx.mintRelayProof(command.by, owner) : undefined;
    try {
      await command.method.handle(params, reader, client ?? '', owner, proof);
    } catch (error) {
      // A grant the command's own check refuses is said as the dispatcher says one.
      if (error instanceof RpcError && error.code === REFUSED) {
        accessLine(ctx.log, 'deny', actorOfConnection(reader === undefined ? undefined : { principal: reader }), { action: 'method', method: OPERATION_COMMAND, resource: uri, rule: 'grant', reason: error.message });
      }
      throw error;
    }
  };

  let provider: ResourceProvider | undefined;
  const page = (): ResourceProvider | undefined => {
    if (options.connectors === undefined) return undefined;
    provider ??= {
      authorize: async (uri, reader) => {
        const target = pageTarget(uri);
        const ref = target === undefined ? undefined : refOf(target.adapter, target.id);
        return ref !== undefined && mayRead(ref, reader);
      },
      read: async (uri, wanted, reader): Promise<Read> => {
        const text = await pageText(uri, reader);
        return wanted === 'base64'
          ? { data: Buffer.from(text, 'utf8').toString('base64'), encoding: 'base64', contentType: 'application/json' }
          : { data: text, encoding: 'utf-8', contentType: 'application/json' };
      },
      /*
       * What the file is without reading it: a file the size of its bytes, as
       * VS Code stats a resource before it opens one and again after a save,
       * and an `etag` of its text, which a write's `ifMatch` is read against.
       * Refused as the read is. No time is said: the file is made at each
       * read, and nothing records when what it says last moved. VS Code reads
       * a missing time as 0, and its check before a save says a file is newer
       * only when its time moved, so a save never meets "file is newer".
       * https://github.com/microsoft/vscode/blob/f5b2b95f/src/vs/platform/files/common/fileService.ts#L538-L555
       */
      resolve: async (uri, _followSymlinks, reader) => {
        const text = await pageText(uri, reader);
        return { uri, type: 'file', size: Buffer.byteLength(text, 'utf8'), etag: etagOf(text) };
      },
      write,
      describe: () => ({ title: 'Connectors', description: "A connector's settings, as connector/create takes them." }),
    };
    return provider;
  };

  /** The tools one connector's channel lists: one for each action its adapter runs for it. */
  const toolsOf = (adapter: string, id: string) =>
    actionsOf(options.adapters?.[adapter], id, options.connectors?.supports)
      .map(({ name, capability }) => connectorTool(name, capability).definition);

  /**
   * What each session's channels answered `tools/list` with when its
   * connectors were last listed, by channel, with the owner each connector had.
   */
  const lastListed = new Map<string, Map<string, { tools: string; owner: ConnectorRef['owner'] | undefined }>>();

  /** Send one channel's `list_changed` to each connection on the session that may read the connector. */
  const sayListChanged = (session: string, channel: string, owner: ConnectorRef['owner'] | undefined): void => {
    for (const connection of ctx.connections) {
      // A subscription to the session was gated as a read of it.
      if (!connection.activeSubscriptions.has(session)) continue;
      const gated = heldToGrants(connection, options.users !== undefined);
      if (gated && (connection.principal === undefined || owner === undefined || !readsConnector(owner, connection.principal))) continue;
      connection.peer.notify(TOOLS_LIST_CHANGED, { channel });
    }
  };

  const listed = (session: string, entries: readonly Bag[]): void => {
    const now = new Map<string, { tools: string; owner: ConnectorRef['owner'] | undefined }>();
    for (const entry of entries) {
      const target = bindingTarget(entry.id);
      if (target === undefined) continue;
      const channel = connectorChannelUri(session, target);
      // Open as its entry says, which is when `handle` answers a list.
      const tools = entry.channel === channel ? JSON.stringify(toolsOf(target.adapter, target.id)) : CLOSED;
      now.set(channel, { tools, owner: refOf(target.adapter, target.id)?.owner });
    }
    const was = lastListed.get(session);
    lastListed.set(session, now);
    if (was === undefined) return;
    // A channel the last listing had: one listed for the first time is one no client has a list of.
    const moved = [...was].filter(([channel, one]) => one.tools !== (now.get(channel)?.tools ?? CLOSED)).map(([channel]) => channel);
    if (moved.length === 0) return;
    // After the listing is dispatched, so a client re-lists against the entry that changed.
    queueMicrotask(() => {
      for (const channel of moved) sayListChanged(session, channel, now.get(channel)?.owner ?? was.get(channel)?.owner);
    });
  };

  const forget = (session: string): void => { lastListed.delete(session); };

  /** A refusal said in the access log as the gate says one, and thrown. */
  const refuse = (connection: Connection, method: string, why: string, rule: string): never => {
    accessLine(ctx.log, 'deny', actorOfConnection(connection), { action: 'mcp', method, rule, reason: why });
    throw new RpcError(REFUSED, why);
  };

  const handle = async (connection: Connection, channel: string, method: string, params: Bag, readsSession: (session: string) => void | Promise<void>): Promise<unknown> => {
    const named = parseConnectorChannel(channel);
    if (named === undefined) throw new RpcError(NOT_FOUND, `${channel} is not a channel of this host`);
    // The one capability set a connector advertises is `serverTools`.
    if (!SERVED.has(method)) throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`);
    const { session, adapter, id, target } = named;
    // The session first, as a subscribe to it is gated, so a channel tells
    // nothing about a session this person may not read. Any session the host
    // knows, running or not, as a subscribe opens one that is idle: nothing
    // here needs its agent.
    if (!knownSession(session)) throw new RpcError(NOT_FOUND, `${channel} is not open: no such session`);
    await readsSession(session);
    const ref = refOf(adapter, id);
    const gated = heldToGrants(connection, options.users !== undefined);
    if (ref === undefined || (gated && (connection.principal === undefined || !readsConnector(ref.owner, connection.principal)))) {
      refuse(connection, method, `${channel} is not a connector this person may read`, 'connector');
    }
    // Open while the connector is on in this session and ready, as its entry says.
    const entry = ctx.connectorCustomizationsOf(session).find((one) => one.id === target);
    if (entry?.channel !== channel) {
      throw new RpcError(NOT_FOUND, `${channel} is not open: the connector is off or not ready in this session`);
    }
    const actions = actionsOf(options.adapters?.[adapter], id, options.connectors?.supports);
    if (method === 'tools/list') return { tools: toolsOf(adapter, id) };

    // `tools/call`: a person's call, which needs what a call at `/mcp` needs.
    if (gated && connection.principal?.can(CALL_GRANT) !== true) {
      refuse(connection, method, `${connection.principal?.id ?? 'This connection'} may not ${CALL_GRANT}`, 'grant');
    }
    const name = params.name;
    if (typeof name !== 'string') throw new RpcError(INVALID_PARAMS, 'tools/call needs name, the tool to call');
    const found = actions.find((one) => one.name === name);
    if (found === undefined) throw new RpcError(INVALID_PARAMS, `Unknown tool: ${name}`);
    const given = bag(params.arguments);
    // The channel is one connector's, so a `connector` the arguments name is not the caller's to pick.
    const { connector: _named, ...input } = given;
    const { destructive } = connectorTool(found.name, found.capability);
    const caller = ctx.ownerFor(connection);
    const sessionId = idOf(session);
    const callerOwns = caller !== undefined && (caller === ctx.kept.owner(sessionId) || caller === ctx.actingOwner(session));

    /*
     * Asked as the agent's call of the same tool is asked: a deny refuses, an
     * allow rule, a kept grant or Allow All runs it, and the rest waits on the
     * approvals list alone, since no turn holds it. The people who answer in
     * the session answer it, with the options the agent's confirmation of the
     * tool offers, and a grant one of them picks is kept as the chat keeps it.
     */
    const asked = ctx.hostToolCallAsks(session, name, destructive, callerOwns);
    if (asked.decision === 'deny') refuse(connection, method, `A permission rule refuses ${name}`, 'permissions');
    if (asked.decision === 'ask') {
      const owner = ctx.kept.owner(sessionId);
      const { answer } = ctx.approvals.wait({
        source: 'channel',
        tool: name,
        session,
        ...(owner === undefined ? {} : { owner }),
        connector: id,
        input: JSON.stringify(input),
        title: `Run ${found.capability.title}`,
        seconds: CALL_WAIT_DEFAULT,
        options: asked.options.flatMap((one) => (typeof one.id === 'string' && (one.kind === 'approve' || one.kind === 'deny')
          ? [{ id: one.id, label: String(one.label ?? one.id), kind: one.kind }]
          : [])),
        approved: (option, who) => {
          const grant = option === undefined ? undefined
            : parsePermissionGrantOptionId(option) ?? (option === ALLOW_SESSION_OPTION_ID ? { scope: 'session' as const, rules: [name] } : undefined);
          if (grant !== undefined) keepGrant(ctx, session, grant, who);
        },
        allowed: () => ctx.hostToolCallAsks(session, name, destructive, callerOwns).decision === 'allow',
      });
      const said = await answer;
      if (said !== 'allow' && said !== 'always') {
        refuse(connection, method, said === 'deny' ? `${name} was refused` : `Nobody answered ${name}`, 'approval');
      }
    }

    const person = connection.root === true ? 'host' : connection.principal?.id;
    const files = ctx.kept.attachmentsDir?.(sessionId);
    const call: ActionCall = {
      caller: {
        via: 'channel',
        owner: caller ?? 'host',
        ...(person === undefined ? {} : { person }),
        session,
      },
      ...(files === undefined ? {} : { files }),
    };
    ctx.noteConnectorCall(session, name);
    const run = options.connectors?.run;
    if (run === undefined) throw new RpcError(NOT_FOUND, `${channel} is not open: this host runs no connector`);
    try {
      const answer = await run(id, connection.principal, found.capability.name, input, call);
      const text = typeof answer === 'string' ? answer : JSON.stringify(answer) ?? 'Done.';
      return { content: [{ type: 'text', text }] };
    }
    catch (error) {
      // A call that ran and failed is the tool's own answer, as MCP says a tool's error.
      return { content: [{ type: 'text', text: reason(error) }], isError: true };
    }
  };

  return { page, updateAsked, handle, listed, forget };
}
