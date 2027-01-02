/**
 * The operations a channel lists in its state, and the one command that runs them.
 *
 * A channel whose state carries `operations` offers what a client may do to it,
 * as a changeset's state does: each operation has an `id`, a `label`, the grant
 * a caller needs, the `scopes` it takes and, where it asks for one, an `input`
 * JSON Schema. A tunnel list offers the host's four kinds of operation beside
 * the ones each kind declares, and a computer list may offer its own.
 *
 * One command serves every channel that has operations: `x-ahpd/invokeOperation`
 * takes `{ channel, operationId, target?, input? }`. It copies
 * `invokeChangesetOperation`'s checks - the operation has to be one the channel
 * lists *now*, an operation on one record takes `target: { id }`, a `list`
 * operation takes no target - and adds the two a tunnel needs: the `input` is
 * checked against the operation's own schema, and the operation's status is set
 * while it runs, so every subscriber sees the call.
 *
 * The command's own grant is `operation:invoke`, and a caller who holds the
 * operation's grant is let in without it: a person who may change the tunnels
 * may run a change to one, and needs no second grant to do it. Each operation
 * still needs its own grant, so `operation:invoke` alone runs none of them.
 *
 * The command never runs an operation itself. It finds the channel, checks what
 * the call says, and hands the operation to the channel, which answers with the
 * record, or `{}` for an operation that removed it.
 */

import { narrowPrincipal, type RelayAsk, type RelayOutcome } from '../access/relay.js';
import { canForRow, parseGrant, supportsRowPatterns } from '../access/users.js';
import { secretFields } from '../channels/owners.js';
import { refusalReason } from '../host/gate.js';
import { listedOperations } from '../plugins/validate.js';
import { HOST_CATALOGS, translated, type Catalogs } from '../i18n.js';
import { INTERNAL_ERROR, INVALID_PARAMS, RpcError } from '../rpc.js';
import { ACTS_FOR_META, ACTS_FOR_PROOF_META, DELEGATION_META } from '../sessions/actsfor.js';
import { PARTICIPANT_META } from '../conversations/participants.js';
import { bag, ownerOfPrincipal, reason } from '../utils/values.js';
import type { ChannelOperation, KindOperation, Operation, OperationScope, OperationStatus } from '../types/kinds.js';
import type { RecordsChannel } from '../resources/recordschannel.js';
import type { ChannelHandle, PluginChannel, PluginMethod } from '../types/plugin.js';
import type { Owner } from '../types/usage.js';
import type { Grant, Principal } from '../types/users.js';

/**
 * Where one operation's text is: the field path before `label`,
 * `description` or `confirmation`, and the catalogs read for it, first first.
 */
export interface OperationText {
  path: readonly string[];
  catalogs: readonly (Catalogs | undefined)[];
}

/**
 * The operations as a reader in `locale` reads them.
 *
 * Each label, description and confirmation is looked up at its field path, and
 * keeps its English where no catalog has it. A field an operation does not
 * have stays absent. No locale is English, as for every other text.
 */
export const operationsIn = (
  operations: readonly Operation[],
  locale: string | undefined,
  textOf: (operation: Operation) => OperationText,
): Operation[] => {
  if (locale === undefined) return [...operations];
  return operations.map((operation) => {
    const { path, catalogs } = textOf(operation);
    const text = (field: string, english: string): string => translated([...path, field], english, locale, ...catalogs);
    return {
      ...operation,
      ...(operation.label === undefined ? {} : { label: text('label', operation.label) }),
      ...(operation.description === undefined ? {} : { description: text('description', operation.description) }),
      ...(operation.confirmation === undefined ? {} : { confirmation: text('confirmation', operation.confirmation) }),
    };
  });
};

/**
 * The text of one of the host's own operations: `operations.<row>.<name>` in
 * the host's catalogs, where `<name>` is the id after its kind, so a tunnel's
 * `devtunnel/remove` reads `operations.tunnel.remove`.
 */
export const hostOperationText = (row: string) => (operation: Operation): OperationText => ({
  path: ['operations', row, operation.id.slice(operation.id.lastIndexOf('/') + 1)],
  catalogs: [HOST_CATALOGS],
});

/**
 * A records channel whose snapshot lists its operations beside the records, in
 * the reader's locale, as the tunnel and client lists do. A client draws a
 * row's buttons from this list, and the row's `operations` names which apply.
 */
export const withOperations = (
  records: RecordsChannel,
  operations: () => Operation[],
  textOf: (operation: Operation) => OperationText,
): RecordsChannel => {
  let handle: ChannelHandle | undefined;
  return {
    ...records,
    channel: {
      ...records.channel,
      snapshot: async (asked, reader, client) => {
        const state = await records.channel.snapshot(asked, reader, client) as Record<string, unknown>;
        return { ...state, operations: operationsIn(operations(), handle?.localeOf?.(client), textOf) };
      },
    },
    bind: (given) => {
      handle = given;
      records.bind(given);
    },
  };
};

/** What a kind gives `kindOperations` and `kindOffers`: its name, its words, its form and its own verbs. */
export interface KindShape {
  /** The kind's name, the part of each operation id before the slash. */
  name: string;
  /** What a client prints for the kind, and the label of its create. */
  title: string;
  /** One sentence on what a record of the kind is, and the description of its create. */
  description?: string;
  /** The JSON Schema of a record, which create and update take as their input. */
  schema: Record<string, unknown>;
  /** The kind's own verbs. */
  operations?: readonly KindOperation[];
}

/** How a channel's operations of one kind are built: its grants, its scope and its words. */
export interface KindOperationsOptions {
  /** The subject of the grants: `<subject>:put` for every operation but remove, and `<subject>:delete` for remove. */
  subject: string;
  /** The scope of an operation on one record, such as `tunnel` or `todo`. */
  scope: OperationScope;
  /** How the last call of one operation went, by its id. */
  status: (id: string) => { status: OperationStatus; error?: string };
  /** Whether the kind is updated, so `<kind>/update` is listed. */
  update: boolean;
  /** What update and remove say: their descriptions, where the channel has them, and the question before a remove. */
  words: { update?: string; remove?: string; confirmation: string; removeLabel?: string };
}

/**
 * The operations a channel lists for one kind: `<kind>/create`, then
 * `<kind>/update` where the kind is updated, `<kind>/remove`, and each of the
 * kind's own as `<kind>/<id>`. A channel that serves more of its own, as the
 * tunnels' enable and disable, adds them.
 */
export const kindOperations = (kind: KindShape, options: KindOperationsOptions): Operation[] => {
  const named = (name: string): string => `${kind.name}/${name}`;
  const put = `${options.subject}:put`;
  const out: Operation[] = [{
    id: named('create'),
    kind: kind.name,
    label: kind.title,
    ...(kind.description === undefined ? {} : { description: kind.description }),
    input: kind.schema,
    scopes: ['list'],
    grant: put,
    ...options.status(named('create')),
  }];
  if (options.update) {
    out.push({
      id: named('update'),
      kind: kind.name,
      label: 'Edit',
      ...(options.words.update === undefined ? {} : { description: options.words.update }),
      input: kind.schema,
      scopes: [options.scope],
      grant: put,
      ...options.status(named('update')),
    });
  }
  out.push({
    id: named('remove'),
    kind: kind.name,
    label: options.words.removeLabel ?? 'Remove',
    ...(options.words.remove === undefined ? {} : { description: options.words.remove }),
    confirmation: options.words.confirmation,
    danger: true,
    scopes: [options.scope],
    grant: `${options.subject}:delete`,
    ...options.status(named('remove')),
  });
  for (const operation of kind.operations ?? []) {
    out.push({
      id: named(operation.id),
      kind: kind.name,
      label: operation.label ?? operation.id,
      ...(operation.description === undefined ? {} : { description: operation.description }),
      ...(operation.icon === undefined ? {} : { icon: operation.icon }),
      ...(operation.input === undefined ? {} : { input: operation.input }),
      ...(operation.confirmation === undefined ? {} : { confirmation: operation.confirmation }),
      ...(operation.ask === undefined ? {} : { ask: operation.ask }),
      ...(operation.tone === undefined ? {} : { tone: operation.tone }),
      ...(operation.danger === undefined ? {} : { danger: operation.danger }),
      ...(operation.long === true ? { long: true } : {}),
      scopes: [options.scope],
      grant: operation.grant ?? put,
      ...options.status(named(operation.id)),
    });
  }
  return out;
};

/**
 * The ids of the operations one row of a kind offers now: `<kind>/update`
 * where the kind is updated, `<kind>/remove`, and each of the kind's own whose
 * `offered` answers true for the row, or that declares none.
 */
export const kindOffers = (kind: KindShape, row: Record<string, unknown>, update: boolean): string[] => {
  const named = (name: string): string => `${kind.name}/${name}`;
  const ids: string[] = [];
  if (update) ids.push(named('update'));
  ids.push(named('remove'));
  for (const operation of kind.operations ?? []) {
    if (operation.offered === undefined || operation.offered(row)) ids.push(named(operation.id));
  }
  return ids;
};

/** The grant the one command needs, and the name it is served under. */
export const OPERATION_COMMAND = 'x-ahpd/invokeOperation';
export const OPERATION_GRANT = 'operation:invoke' as Grant;

/** The command that answers one operation's form as the caller would fill it. */
export const OPERATION_FORM_COMMAND = 'x-ahpd/operationForm';

/** Relay provenance and per-call proof minting passed into `OperationChannel.run`. */
export interface OperationRelayContext {
  /** The plugin relaying this operation on `owner`'s behalf, when verified. */
  readonly actor?: `plugin:${string}`;
  /** The specific actor subject inside the relaying plugin, when delegated. */
  readonly subject?: string;
  /** The standing delegation id (`dlg_...`) authorizing this call, when delegated. */
  readonly delegationId?: string;
  /** Mint a short-lived per-call relay proof bound to `(plugin, owner)`. */
  readonly mintProof?: (plugin: string, owner: Owner) => string | undefined;
}

/**
 * One channel that lists operations, as the command reads it.
 *
 * The host keeps who may run what: `begin` and `settle` are where a list
 * operation's status lives, and a tunnel operation's `operation` field, so a
 * caller is never told more than the channel's readers are.
 */
export interface OperationChannel {
  /** The channel URI the state is read at, such as `x-ahpd-tunnels://`. */
  uri: string;
  /** Every operation the channel offers now, each with its status. */
  operations(): ChannelOperation[];
  /**
   * Resolve one operation for an invocation, optionally scoped to `target`.
   *
   * Used by both `authorize` and `handle` in `x-ahpd/invokeOperation` so
   * row-specific operations whose schema, confirmation and grant vary per row
   * run through the same checks as channel-level operations. Absent, falls back
   * to `operations().find(...)`.
   */
  operation?(
    operationId: string,
    target: string | undefined,
    reader?: Principal,
  ): ChannelOperation | undefined | Promise<ChannelOperation | undefined>;
  /** Say one operation has started, on a record or on the list when there is none. */
  begin(operationId: string, target: string | undefined): void;
  /** Say one operation is done, or failed with its error. */
  settle(operationId: string, target: string | undefined, error?: string): void;
  /**
   * Whether one record offers an operation now, as its `operations` says.
   *
   * Asked after the target is read and before the input is checked or the call
   * begins. `reader` is who called, so a record that is not theirs is refused
   * here; it is nobody on the root connection and on a host with no users
   * directory. Absent, a channel takes every operation it lists on any target.
   */
  offers?(target: string, operationId: string, reader?: Principal): boolean | Promise<boolean>;
  /**
   * One operation's form as `reader` fills it: the operation, with an input
   * whose choices are the ones this reader may make, such as the owners a
   * connector of theirs may name. A list's rows are the same for every
   * reader, so a choice that depends on who asks is answered here.
   *
   * Asked by `x-ahpd/operationForm` once the caller passed the checks a run
   * passes. Absent, the operation is answered as the list lists it.
   */
  form?(
    operation: ChannelOperation,
    target: string | undefined,
    reader: Principal | undefined,
  ): ChannelOperation | Promise<ChannelOperation>;
  /**
   * Whether the channel holds a record by this id.
   *
   * Asked before `offers`, so a call on an id that is not there is refused as
   * not found rather than as not offered. A channel that hides a record from a
   * reader answers false for them too, as `offers` would. Absent, every target
   * is taken as held.
   */
  holds?(target: string, reader?: Principal): boolean | Promise<boolean>;
  /**
   * Optional view of `input` to validate against `operation.input`'s JSON
   * Schema (for example, substituting `<set>` at secret paths for valid
   * `$secret` / `fromEnv` references and kept `""` values) while still handing
   * the unmasked `input` to `run`.
   */
  checkedInput?(
    operation: ChannelOperation,
    target: string | undefined,
    input: Record<string, unknown>,
    reader?: Principal,
  ): Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * Do what the operation says, and answer the caller with the record or `{}`.
   *
   * `client` is the id the caller's connection gave, for work that opens
   * something the caller holds, such as a terminal. `owner` is whose work the
   * call is (`user:<id>`, `plugin:<name>` or `root:<host>`), or undefined on a
   * host with no users directory. `relay` carries the relaying plugin's `actor`
   * name and per-call proof minter when present.
   */
  run(
    operation: ChannelOperation,
    target: string | undefined,
    input: Record<string, unknown> | undefined,
    reader: Principal | undefined,
    client?: string,
    owner?: Owner,
    relay?: OperationRelayContext,
  ): Promise<unknown>;
}

/** How the command finds a channel and checks what it was sent. */
export interface InvokeOperationOptions {
  /** Every channel that offers operations, by URI, read at each call. */
  channels(): Record<string, OperationChannel>;
  /**
   * Check one value against an operation's schema, throwing the first finding.
   *
   * Taken as an option rather than imported: the sdk takes no third-party
   * runtime, and the schema checker the daemon uses belongs to the server.
   */
  check(value: unknown, schema: Record<string, unknown>, label: string): void;
  /** Where a failed operation is said, as one line. */
  onProblem?(message: string): void;
  /**
   * Host relay hooks used to verify `ahpd.actsFor` on a plugin's relayed
   * operation and to mint per-call proofs for receiving list kinds.
   */
  relay?: {
    resolve(ask: RelayAsk): Promise<RelayOutcome>;
    actingFor(owner: Owner): Promise<{ root: true } | { principal: Principal } | undefined>;
    mint?(plugin: string, owner: Owner): string | undefined;
  };
}

/** Extract `target.id` when `asked` is a target object with a non-empty string id. */
const targetIdOf = (asked: unknown): string | undefined => {
  if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) return undefined;
  const id = (asked as Record<string, unknown>).id;
  return typeof id === 'string' && id !== '' ? id : undefined;
};

/** Return `targetId` only when `operation` targets a row rather than the list as a whole. */
const rowTargetOf = (operation: ChannelOperation, targetId: string | undefined): string | undefined =>
  targetId !== undefined && operation.scopes.some((one) => one !== 'list') ? targetId : undefined;

/** Build the effective row-scoped grant string for relays and refusals when targeting a row. */
const scopedGrantOf = (grant: Grant, rowTarget: string | undefined): Grant => {
  if (rowTarget === undefined) return grant;
  const parsed = parseGrant(grant);
  if (parsed === undefined || parsed.pattern !== undefined || !supportsRowPatterns(parsed.subject)) return grant;
  return `${grant}:${rowTarget}` as Grant;
};

/** Resolve an operation on a channel, preferring its target-aware lookup when present. */
const resolveOperation = async (
  channel: OperationChannel,
  operationId: string,
  targetId: string | undefined,
  reader: Principal | undefined,
): Promise<ChannelOperation | undefined> => {
  if (channel.operation !== undefined) return await channel.operation(operationId, targetId, reader);
  return channel.operations().find((one) => one.id === operationId);
};

/**
 * The target an operation takes, or a refusal saying which scope it has.
 *
 * Every scope but `list` names one thing, so any of them takes `target: { id }`
 * and no scope is special-cased here: a `tunnel` operation and a `client` one
 * are checked the same way, and the refusal says which it was.
 */
const targetOf = (operation: ChannelOperation, asked: unknown): string | undefined => {
  const scope = operation.scopes.find((one) => one !== 'list');
  if (asked === undefined) {
    if (scope !== undefined) throw new RpcError(INVALID_PARAMS, `${operation.id} runs on one ${scope}, so it needs target.id`);
    return undefined;
  }
  if (scope === undefined) throw new RpcError(INVALID_PARAMS, `${operation.id} runs on the list, so it takes no target`);
  const raw = typeof asked === 'object' && asked !== null && !Array.isArray(asked)
    ? asked as Record<string, unknown>
    : undefined;
  const id = raw?.id;
  if (typeof id !== 'string' || id === '') {
    throw new RpcError(INVALID_PARAMS, `${operation.id} runs on one ${scope}, so it takes target: { id }`);
  }
  return id;
};

/** The input an operation takes, checked against its schema, or a refusal. */
const inputOf = async (
  channel: OperationChannel,
  operation: ChannelOperation,
  target: string | undefined,
  asked: unknown,
  reader: Principal | undefined,
  check: InvokeOperationOptions['check'],
): Promise<Record<string, unknown> | undefined> => {
  if (asked === undefined) {
    // A schema's own required fields are asked of a form with nothing filled in.
    if (operation.input !== undefined) check({}, operation.input, `${operation.id}'s input`);
    return undefined;
  }
  if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) {
    throw new RpcError(INVALID_PARAMS, `${operation.id} takes input as a JSON object`);
  }
  const input = operation.input === undefined
    ? asked as Record<string, unknown>
    : withoutEmptied(asked as Record<string, unknown>, operation.input, check);
  if (operation.input !== undefined) {
    const toCheck = channel.checkedInput === undefined
      ? input
      : await channel.checkedInput(operation, target, input, reader);
    check(toCheck, operation.input, `${operation.id}'s input`);
  }
  return input;
};

/**
 * The input without each optional top-level field that is `""` where its own
 * schema refuses `""`: a form sends an emptied field as `""`, and such a field
 * holds no value then. A required field keeps its `""`, so its refusal stands.
 * A secret keeps it too: a blank secret means the stored one stays.
 */
const withoutEmptied = (
  input: Record<string, unknown>,
  schema: Record<string, unknown>,
  check: InvokeOperationOptions['check'],
): Record<string, unknown> => {
  const properties = typeof schema.properties === 'object' && schema.properties !== null
    ? schema.properties as Record<string, unknown>
    : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  const secrets = secretFields(schema);
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const field = properties[key];
    if (value === '' && !required.includes(key) && !secrets.includes(key) && typeof field === 'object' && field !== null && !takes(field as Record<string, unknown>, check)) continue;
    kept[key] = value;
  }
  return kept;
};

/** Whether a field's schema takes `""`. */
const takes = (field: Record<string, unknown>, check: InvokeOperationOptions['check']): boolean => {
  try {
    check('', field, 'field');
    return true;
  } catch {
    return false;
  }
};

/**
 * The `x-ahpd/invokeOperation` command over the channels that offer operations.
 *
 * The command is synchronous in what it refuses: the channel, the operation and
 * the target are all read before anything runs. The operation's own work is
 * awaited, and its status is `running` from the moment it starts to the moment
 * it answers, or to `error` with its message when it throws.
 */
export const invokeOperation = (options: InvokeOperationOptions): PluginMethod => {
  /**
   * Resolve and verify `ahpd.actsFor` on a plugin's relayed operation.
   *
   * Returns `undefined` when no relay was requested. Throws when a non-plugin
   * names `ahpd.actsFor`, when the owner is invalid, when neither a valid
   * per-call proof nor a standing delegation authorizes the plugin, or when
   * the named person does not stand on this host.
   */
  const resolveRelay = async (
    params: Record<string, unknown>,
    reader: Principal | undefined,
    grant: Grant,
  ): Promise<{
    owner: Owner;
    reader: Principal | undefined;
    actor: `plugin:${string}`;
    subject?: string;
    delegationId?: string;
    isDelegated: boolean;
  } | undefined> => {
    const meta = bag(params._meta);
    const named = meta[ACTS_FOR_META];
    const delegationId = meta[DELEGATION_META];
    if (named === undefined && delegationId === undefined) return undefined;
    if (reader?.plugin === undefined) {
      throw new RpcError(INVALID_PARAMS, `Only a plugin's own connection may relay an operation (${ACTS_FOR_META} / ${DELEGATION_META}).`);
    }
    if (options.relay === undefined) {
      throw new RpcError(-32009, `This host cannot verify relayed operations (${ACTS_FOR_META} / ${DELEGATION_META}).`);
    }
    const proof = meta[ACTS_FOR_PROOF_META];
    const subject = typeof meta[PARTICIPANT_META] === 'string' && meta[PARTICIPANT_META] !== '' ? meta[PARTICIPANT_META] : undefined;
    const outcome = await options.relay.resolve({
      plugin: reader.plugin,
      ...(delegationId === undefined ? {} : { delegationId }),
      ...(named === undefined ? {} : { owner: named }),
      ...(proof === undefined ? {} : { proof }),
      subject,
      grant,
    });
    if (!outcome.ok) {
      throw new RpcError(-32009, outcome.reason);
    }
    const targetOwner = outcome.relay.owner;
    const acting = await options.relay.actingFor(targetOwner);
    if (acting === undefined) {
      throw new RpcError(-32009, `${targetOwner} is not in this host's users directory, so no operation may act for them.`);
    }
    if ('principal' in acting && acting.principal.standing?.() === false) {
      throw new RpcError(-32009, `${targetOwner} no longer stands on this host, so no operation may act for them.`);
    }
    const rawPrincipal = 'principal' in acting ? acting.principal : undefined;
    if (outcome.relay.mode === 'delegation') {
      const del = outcome.relay.delegation;
      return {
        owner: targetOwner,
        reader: narrowPrincipal(rawPrincipal, del),
        actor: outcome.relay.actor,
        subject: del.subject,
        delegationId: del.id,
        isDelegated: true,
      };
    }
    return {
      owner: targetOwner,
      reader: rawPrincipal,
      actor: outcome.relay.actor,
      isDelegated: false,
    };
  };

  return {
    grant: OPERATION_GRANT,
    authorize: async (params, reader) => {
      const uri = typeof params.channel === 'string' ? params.channel : '';
      const channel = options.channels()[uri];
      if (channel === undefined) return false;
      const operationId = typeof params.operationId === 'string' ? params.operationId : '';
      const targetId = targetIdOf(params.target);
      const meta = bag(params._meta);
      const hasRelay = meta[ACTS_FOR_META] !== undefined || meta[DELEGATION_META] !== undefined;
      let offered: ChannelOperation | undefined;
      // A list that cannot be read lets nobody in. The channel has said why.
      try { offered = await resolveOperation(channel, operationId, targetId, hasRelay ? undefined : reader); }
      catch { return false; }
      if (offered === undefined) return false;
      const baseGrant = offered.grant as Grant;
      const rowTarget = rowTargetOf(offered, targetId);
      const effectiveGrant = scopedGrantOf(baseGrant, rowTarget);
      if (hasRelay) {
        try {
          const relayed = await resolveRelay(params, reader, effectiveGrant);
          if (relayed === undefined) return false;
          return relayed.reader === undefined ? true : canForRow(relayed.reader, baseGrant, rowTarget);
        } catch {
          return false;
        }
      }
      return canForRow(reader, baseGrant, rowTarget);
    },
    describe: () => ({
      title: 'Invoke an operation',
      description: 'Runs one operation a channel offers now, with the input it asks for.',
    }),
    handle: async (params, reader, client, owner) => {
      const uri = typeof params.channel === 'string' ? params.channel : '';
      const channel = options.channels()[uri];
      if (channel === undefined) throw new RpcError(-32001, `No channel with operations at ${uri}`);
      const operationId = typeof params.operationId === 'string' ? params.operationId : '';
      const targetId = targetIdOf(params.target);
      const meta = bag(params._meta);
      const hasRelay = meta[ACTS_FOR_META] !== undefined || meta[DELEGATION_META] !== undefined;
      const operation = await resolveOperation(channel, operationId, targetId, hasRelay ? undefined : reader);
      if (operation === undefined) {
        throw new RpcError(INVALID_PARAMS, `No operation called ${operationId} on ${uri}; one the list offers now can be run`);
      }
      const baseGrant = operation.grant as Grant;
      const rowTarget = rowTargetOf(operation, targetId);
      const effectiveGrant = scopedGrantOf(baseGrant, rowTarget);
      const relayed = await resolveRelay(params, reader, effectiveGrant);
      const effectiveReader = relayed !== undefined ? relayed.reader : reader;
      const resolvedOwner = relayed !== undefined
        ? relayed.owner
        : (owner ?? (reader === undefined ? undefined : ownerOfPrincipal(reader)));
      // The gate admitted the command; the operation is checked here. No reader
      // is the root connection or a host with no users directory.
      if (effectiveReader !== undefined && !canForRow(effectiveReader, baseGrant, rowTarget)) {
        throw new RpcError(-32009, refusalReason(effectiveReader.id, effectiveGrant), {});
      }
      const target = targetOf(operation, params.target);
      if (target !== undefined && channel.holds !== undefined && !(await channel.holds(target, effectiveReader))) {
        throw new RpcError(-32001, `No ${target} on ${uri}`);
      }
      if (target !== undefined && channel.offers !== undefined && !(await channel.offers(target, operationId, effectiveReader))) {
        throw new RpcError(INVALID_PARAMS, `${operationId} is not offered on ${target} now`);
      }
      const input = await inputOf(channel, operation, target, params.input, effectiveReader, options.check);
      // Never mint an un-narrowed per-call user proof from a narrowed standing delegation.
      const allowMint = relayed === undefined || !relayed.isDelegated;
      const relayContext: OperationRelayContext | undefined = relayed !== undefined || (allowMint && options.relay?.mint !== undefined)
        ? {
          ...(relayed === undefined ? {} : { actor: relayed.actor }),
          ...(relayed?.subject === undefined ? {} : { subject: relayed.subject }),
          ...(relayed?.delegationId === undefined ? {} : { delegationId: relayed.delegationId }),
          ...(allowMint && options.relay?.mint !== undefined ? { mintProof: options.relay.mint } : {}),
        }
        : undefined;
      channel.begin(operationId, target);
      try {
        const answer = await channel.run(operation, target, input, effectiveReader, client, resolvedOwner, relayContext);
        channel.settle(operationId, target);
        return answer;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        channel.settle(operationId, target, message);
        options.onProblem?.(`${operationId} on ${uri} failed: ${message}`);
        // With the channel's code and data when it chose them: a refusal a
        // client branches on is more than its message.
        const chosen = error as { code?: unknown; data?: unknown };
        if (typeof chosen.code === 'number') throw new RpcError(chosen.code, message, chosen.data);
        throw new RpcError(INTERNAL_ERROR, message);
      }
    },
  };
};

/**
 * The plugin channels that offer operations, as `invokeOperation` reads them.
 *
 * Each is served at `<scheme>://`, the URI its snapshot is read at, with the
 * plugin's own operations side; a channel without one is not listed, so the
 * command refuses it as a channel with no operations.
 *
 * A plugin cannot take one of the daemon's own URIs: the fold already refuses a
 * channel on a scheme the daemon registered. The list is read at each call;
 * an entry that cannot be served is left out and said once through
 * `onProblem`, and a list that throws refuses the call naming the plugin, with
 * what it threw in `onProblem` alone. A `begin` or `settle` that throws or
 * rejects is a line too: the caller gets what `run` answered.
 */
export const pluginOperationChannels = (
  channels: Record<string, { by?: string; channel: PluginChannel }> | undefined,
  onProblem?: (message: string) => void,
): Record<string, OperationChannel> => {
  const served: Record<string, OperationChannel> = {};
  const said = new Set<string>();
  const say = (line: string): void => {
    if (said.has(line)) return;
    said.add(line);
    onProblem?.(line);
  };
  for (const [scheme, one] of Object.entries(channels ?? {})) {
    const side = one.channel.operations;
    if (side === undefined) continue;
    const uri = `${scheme}://`;
    const by = one.by ?? 'unknown';
    /** Tell the plugin of a call, where nothing it does reaches the caller. */
    const tell = (member: 'begin' | 'settle', call: () => unknown): void => {
      const failed = (error: unknown): void => {
        onProblem?.(`plugin ${by} failed in ${member} at ${uri}: ${reason(error)}`);
      };
      try { void Promise.resolve(call()).catch(failed); }
      catch (error) { failed(error); }
    };
    served[uri] = {
      uri,
      operations: () => {
        const { operations, problems, failed } = listedOperations(by, uri, () => side.operations());
        for (const problem of problems) say(problem);
        if (failed !== undefined) throw new RpcError(INTERNAL_ERROR, failed);
        return operations;
      },
      ...(side.operation === undefined ? {} : { operation: (operationId: string, target: string | undefined, reader?: Principal) => side.operation!(operationId, target, reader) }),
      begin: (operationId, target) => { tell('begin', () => side.begin?.(operationId, target)); },
      settle: (operationId, target, error) => { tell('settle', () => side.settle?.(operationId, target, error)); },
      ...(side.offers === undefined ? {} : { offers: (target: string, operationId: string, reader?: Principal) => side.offers!(target, operationId, reader) }),
      ...(side.checkedInput === undefined ? {} : { checkedInput: (operation: ChannelOperation, target: string | undefined, input: Record<string, unknown>, reader?: Principal) => side.checkedInput!(operation, target, input, reader) }),
      run: (operation, target, input, reader, client, owner, relay) => side.run(operation, target, input, reader, client, owner, relay),
    };
  }
  return served;
};

/**
 * The `x-ahpd/operationForm` command: one operation's form as the caller would
 * fill it, `{ operation }`, its input's choices filled for them through the
 * channel's `form`.
 *
 * Who may ask is who may run it: the same grant, the same record, the same
 * offer, as `x-ahpd/invokeOperation` asks before it runs. A relayed call is not
 * taken, since a form is drawn for the person who reads it.
 */
export const operationForm = (options: Pick<InvokeOperationOptions, 'channels'>): PluginMethod => {
  /** The channel and the operation a call names, or undefined when there is none. */
  const resolve = async (params: Record<string, unknown>, reader: Principal | undefined) => {
    const uri = typeof params.channel === 'string' ? params.channel : '';
    const channel = options.channels()[uri];
    if (channel === undefined) return { uri, channel, operation: undefined };
    const operationId = typeof params.operationId === 'string' ? params.operationId : '';
    const operation = await resolveOperation(channel, operationId, targetIdOf(params.target), reader);
    return { uri, channel, operation, operationId };
  };
  const mayRun = (operation: ChannelOperation, params: Record<string, unknown>, reader: Principal | undefined): boolean =>
    reader === undefined || canForRow(reader, operation.grant as Grant, rowTargetOf(operation, targetIdOf(params.target)));

  return {
    grant: OPERATION_GRANT,
    authorize: async (params, reader) => {
      try {
        const { operation } = await resolve(params, reader);
        return operation !== undefined && mayRun(operation, params, reader);
      } catch {
        return false;
      }
    },
    describe: () => ({
      title: 'Read an operation form',
      description: 'Answers one operation a channel offers, with the choices its input takes filled for the caller.',
    }),
    handle: async (params, reader) => {
      const { uri, channel, operation, operationId } = await resolve(params, reader);
      if (channel === undefined) throw new RpcError(-32001, `No channel with operations at ${uri}`);
      if (operation === undefined) {
        throw new RpcError(INVALID_PARAMS, `No operation called ${operationId ?? ''} on ${uri}; one the list offers now can be read`);
      }
      if (!mayRun(operation, params, reader)) {
        throw new RpcError(-32009, refusalReason(reader!.id, scopedGrantOf(operation.grant as Grant, rowTargetOf(operation, targetIdOf(params.target)))), {});
      }
      const target = targetOf(operation, params.target);
      if (target !== undefined && channel.holds !== undefined && !(await channel.holds(target, reader))) {
        throw new RpcError(-32001, `No ${target} on ${uri}`);
      }
      if (target !== undefined && channel.offers !== undefined && !(await channel.offers(target, operation.id, reader))) {
        throw new RpcError(INVALID_PARAMS, `${operation.id} is not offered on ${target} now`);
      }
      return { operation: channel.form === undefined ? operation : await channel.form(operation, target, reader) };
    },
  };
};
