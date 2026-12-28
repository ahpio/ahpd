import { randomUUID } from 'node:crypto';
import { AhpErrorCodes } from '@microsoft/agent-host-protocol';
import { INVALID_PARAMS, RpcError, stringParam } from '../rpc.js';
import { idOf } from '../sessions/catalog.js';
import { bag, ownerOfPrincipal } from '../utils/values.js';
import { accessLine, actorOfConnection } from './accesslines.js';
import { createActions } from './actions.js';
import { ROOT } from './channels.js';
import { heldToGrants, ownAgentExcused } from './gate.js';
import type { Bag } from '../types/common.js';
import type { ApprovalEvent } from '../types/events.js';
import type { Connection } from '../types/host.js';
import type { Owner } from '../types/usage.js';
import type { Grant } from '../types/users.js';
import type { ConnectionContext, HostContext } from './context.js';
import type { Peer } from '../types/rpc.js';

/*
 * One list of everything on this host that waits for a person.
 *
 * Three sources put an item here:
 *
 * - a session: each tool confirmation and question its chats wait on. The
 *   item is the session's own `inputNeeded` entry, with the same id, put and
 *   taken down as the catalogue says the entry. An answer from the list is
 *   the client action a chat's answer is, sent as the person who answers, so
 *   the gate, the check that the call still waits and a kept grant are the
 *   chat's own.
 * - a scheduled tool call whose rules ask at run time.
 * - a plugin's call through `toolsFor`, as a flow runs one, that a rule asks
 *   about.
 * - a person's call of a connector's tool over a session's `mcp://` channel,
 *   as an MCP App's View makes one, that the agent's call of it would ask
 *   about. It waits here alone, since no turn holds it, and the people who
 *   answer in the session answer it, with the options the agent's
 *   confirmation of the tool offers.
 *
 * The last three wait here with `wait`: the item stays until its owner answers,
 * the wait runs out, or the caller stops waiting. The first answer wins, from
 * the list, the chat or the alias a scheduled call keeps; any later answer is
 * refused as already answered.
 *
 * `/mcp` puts nothing here: its caller is a signed-in person using their own
 * client, which asks them from the tool's hints.
 */

/** The grant that lists and answers the items a person may answer. */
export const APPROVAL_GRANT: Grant = 'approval:answer';

/** The notification each change is said with, on the root channel. */
export const APPROVALS_CHANGED = 'x-ahpd/approvals/changed';

/** How long a settled item is remembered, so a late answer is told it was already answered. */
const SETTLED_MS = 10 * 60 * 1000;

/** The most settled items remembered at once. */
const SETTLED_KEPT = 1000;

/** Where an item comes from. */
export type ApprovalSource = 'session' | 'plugin' | 'scheduled' | 'channel';

/** One choice an item offers, as a session's confirmation offers its options. */
export interface ApprovalOption {
  id: string;
  label: string;
  kind: 'approve' | 'deny';
}

/** One waiting item, as the list shows it. */
export interface ApprovalItem {
  /** The item's one id: a session's `inputNeeded` id, or the host's own. */
  id: string;
  /** A tool call to allow or deny, or a question to answer. */
  kind: 'tool' | 'question';
  source: ApprovalSource;
  /** Whose the source is: the session's owner, the call's owner. */
  owner?: Owner;
  /** The session and chat, for a session's item; the session alone for a channel's. */
  session?: string;
  chat?: string;
  /** The plugin that made the call, for a plugin's item. */
  plugin?: string;
  /** The automation and run, for a scheduled call's item. */
  automation?: string;
  run?: string;
  /** The tool the call runs. */
  tool?: string;
  /** What a person reads for it. */
  title?: string;
  /** The connector the call names, where it names one. */
  connector?: string;
  /**
   * What a person reads for a sessionless item's connector: the account its
   * adapter's last check named, else its title, as the host knew it when the
   * item started to wait. Absent where it knows neither, and on a session's item.
   */
  connectorLabel?: string;
  /** The input as a confirmation of the call shows it, as a JSON text. */
  input?: string;
  /** The choices a tool item offers. */
  options?: ApprovalOption[];
  /** A question's request, as its chat holds it. */
  request?: Bag;
  /** When it started waiting. */
  since: string;
  /** When its wait runs out, for a sessionless item. */
  until?: string;
}

/** How a sessionless item ended. */
export type WaitAnswer = 'allow' | 'deny' | 'always' | 'late' | 'cancelled';

/** What a sessionless caller asks to wait for. */
export interface WaitAsked {
  source: Exclude<ApprovalSource, 'session'>;
  tool: string;
  owner?: Owner;
  /** The session a channel's call was made in. */
  session?: string;
  plugin?: string;
  automation?: string;
  run?: string;
  connector?: string;
  input?: string;
  title?: string;
  /** How long to wait, in seconds. */
  seconds: number;
  /** Aborted when the caller stops waiting; the item is withdrawn. */
  signal?: AbortSignal;
  /** Offers Always, and keeps its grant when a person picks it. */
  always?: () => void;
  /**
   * The options the item offers in place of Allow, Always and Deny, as a
   * session's confirmation of the same call would offer them.
   */
  options?: ApprovalOption[];
  /** Told the option an approval picked and who picked it, before the wait ends. */
  approved?: (option: string | undefined, who: Asker) => void;
  /** Whether the rules allow the call now, read again after a grant. */
  allowed?: () => boolean;
}

/** One waiting item, with what ends it. */
interface Held {
  item: ApprovalItem;
  /** A sessionless item's end. */
  done?: (answer: WaitAnswer) => void;
  always?: () => void;
  approved?: (option: string | undefined, who: Asker) => void;
  allowed?: () => boolean;
}

/** Who asks: a connection, or a caller with the same two fields. */
type Asker = Pick<Connection, 'principal' | 'root'>;

/** What a person sends to answer one item. */
export interface ApprovalAnswer {
  /** For a tool item: allowed or not. */
  approved?: boolean;
  /** For a tool item: the option picked, one of its `options`. */
  option?: string;
  /** For a question: `accept`, `decline` or `cancel`. */
  response?: 'accept' | 'decline' | 'cancel';
  /** For a question: the answers, by question id. */
  answers?: Record<string, unknown>;
}

export interface Approvals {
  /** The items `who` may answer, oldest first. */
  list(who: Asker): ApprovalItem[];
  /** Put or replace a session's `inputNeeded` entry. */
  sessionSet(session: string, entry: Bag): void;
  /** A session's entry taken down. */
  sessionRemoved(session: string, id: string): void;
  /** Wait for a person's answer to a sessionless call. Answers the item's id and the answer to come. */
  wait(asked: WaitAsked): { id: string; answer: Promise<WaitAnswer> };
  /** Answer one sessionless item for `who`, or say why not. */
  settle(id: string, who: Asker, answer: ApprovalAnswer): true | string;
  /** Withdraw one sessionless item, as its caller stopped waiting. */
  withdraw(id: string): void;
  /** Allow every waiting sessionless item that the rules now allow. */
  recheck(): void;
  /** The waiting item a scheduled run has, when it has one. */
  ofRun(run: string): ApprovalItem | undefined;
  /** Whether `who` may answer `item`. */
  mayAnswer(who: Asker, item: ApprovalItem): boolean;
  /** Why an id is no longer waiting, while it is remembered. */
  settled(id: string): 'answered' | 'withdrawn' | undefined;
  /** Mark a session item a person answers from the list, so its removal says answered. Answers the unmark. */
  answering(id: string): () => void;
}

/** The choices a sessionless item offers. */
const sessionlessOptions = (always: boolean): ApprovalOption[] => [
  { id: 'allow', label: 'Allow', kind: 'approve' },
  ...(always ? [{ id: 'always', label: 'Always Allow', kind: 'approve' } as const] : []),
  { id: 'deny', label: 'Deny', kind: 'deny' },
];

/** The connector a call's input names, as a JSON text or an object. */
const connectorIn = (input: unknown): string | undefined => {
  let value = input;
  if (typeof input === 'string') {
    try { value = JSON.parse(input); }
    catch { return undefined; }
  }
  const named = bag(value)['connector'];
  return typeof named === 'string' && named !== '' ? named : undefined;
};

/** A session's confirmation's options, as the list offers them. */
const optionsOf = (call: Bag): ApprovalOption[] | undefined => {
  const given = Array.isArray(call.options) ? call.options as Bag[] : undefined;
  if (given === undefined) return undefined;
  return given.flatMap((one) => (typeof one.id === 'string' && (one.kind === 'approve' || one.kind === 'deny')
    ? [{ id: one.id, label: String(one.label ?? one.id), kind: one.kind }]
    : []));
};

/** A text a call's message holds, whether a string or a markdown object. */
const textOf = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value;
  const markdown = bag(value)['markdown'];
  return typeof markdown === 'string' ? markdown : undefined;
};

export function createApprovals(ctx: HostContext): Approvals {
  const { options } = ctx;
  const held = new Map<string, Held>();
  const gone = new Map<string, { why: 'answered' | 'withdrawn'; at: number }>();
  /** Session items a person answered from the list, so their removal says answered. */
  const answering = new Set<string>();

  const remember = (id: string, why: 'answered' | 'withdrawn'): void => {
    const now = Date.now();
    for (const [key, one] of gone) {
      if (now - one.at > SETTLED_MS || gone.size >= SETTLED_KEPT) gone.delete(key);
      else break;
    }
    gone.set(id, { why, at: now });
  };

  const settled = (id: string): 'answered' | 'withdrawn' | undefined => {
    const one = gone.get(id);
    if (one === undefined) return undefined;
    if (Date.now() - one.at > SETTLED_MS) {
      gone.delete(id);
      return undefined;
    }
    return one.why;
  };

  /**
   * Whether `who` may answer an item.
   *
   * Nobody is checked on a host with no users, except a plugin's own
   * connection, as every grant there. Otherwise the person holds
   * `approval:answer`, and:
   *
   * - a session's item, and a call over its `mcp://` channel, is theirs to
   *   answer where a client of theirs could send the chat's answer: `chat:answer`, and the session is theirs, they act
   *   for it, they are a member, or they hold `session:others`.
   * - a sessionless item is its owner's. One owned by no person, the host or
   *   a plugin, is answered by a holder of `*:*` alone.
   */
  const mayAnswer = (who: Asker, item: ApprovalItem): boolean => {
    if (!heldToGrants(who, options.users !== undefined)) return true;
    const principal = who.principal;
    if (principal === undefined || principal.standing?.() === false) return false;
    if (!principal.can(APPROVAL_GRANT)) return false;
    // A channel's call is asked as the agent's call in its session is, so the same people answer it.
    if (item.source === 'session' || item.source === 'channel') {
      const chat = item.chat ?? item.session ?? '';
      const session = item.session ?? '';
      const may = (grant: Grant): boolean => principal.can(grant) || ownAgentExcused(ctx, principal, chat, grant);
      if (!may('chat:answer')) return false;
      if (options.users === undefined) return true;
      return ctx.ownsOrActsFor(session, principal) || principal.can('session:others') || ownAgentExcused(ctx, principal, chat, 'session:read');
    }
    if (item.owner?.startsWith('user:') === true) return ownerOfPrincipal(principal) === item.owner;
    return principal.can('*:*');
  };

  /**
   * What a person reads for a sessionless item's connector: its account, else
   * its title. A session's item names an alias, which only its session reads
   * as a connector, so `wait` alone asks this.
   */
  const connectorLabel = (connector: string | undefined): string | undefined => {
    if (connector === undefined) return undefined;
    const ref = options.connectors?.refs().find((one) => one.id === connector);
    if (ref?.account !== undefined && ref.account !== '') return ref.account;
    return ref?.title === undefined || ref.title === '' ? undefined : ref.title;
  };

  /** Say one change on the root, to each connection that may answer the item, and as an event. */
  const said = (item: ApprovalItem, state: ApprovalEvent['state']): void => {
    const params = state === 'waiting'
      ? { channel: ROOT, item }
      : { channel: ROOT, removed: { id: item.id, why: state } };
    ctx.broadcast(ROOT, APPROVALS_CHANGED, params, (connection) => (mayAnswer(connection, item) ? params : undefined));
    const event: ApprovalEvent = {
      type: 'approval',
      id: item.id,
      state,
      source: item.source,
      kind: item.kind,
      ...(item.owner === undefined ? {} : { owner: item.owner }),
      ...(item.session === undefined ? {} : { session: item.session }),
      ...(item.chat === undefined ? {} : { chat: item.chat }),
      ...(item.plugin === undefined ? {} : { plugin: item.plugin }),
      ...(item.automation === undefined ? {} : { automation: item.automation }),
      ...(item.run === undefined ? {} : { run: item.run }),
      ...(item.tool === undefined ? {} : { tool: item.tool }),
      ...(item.connector === undefined ? {} : { connector: item.connector }),
      ...(item.connectorLabel === undefined ? {} : { connectorLabel: item.connectorLabel }),
    };
    void ctx.fire(event);
  };

  /** Take an item off the list, remember why, and say it. */
  const drop = (id: string, why: 'answered' | 'withdrawn'): Held | undefined => {
    const one = held.get(id);
    if (one === undefined) return undefined;
    held.delete(id);
    remember(id, why);
    said(one.item, why);
    return one;
  };

  /** A session's entry as an item, or nothing for an entry that is no person's question. */
  const sessionItem = (session: string, entry: Bag): ApprovalItem | undefined => {
    const id = String(entry.id ?? '');
    const chat = String(entry.chat ?? '');
    if (id === '' || chat === '') return undefined;
    const owner = ctx.kept.owner(idOf(session));
    const base = { id, source: 'session' as const, session, chat, ...(owner === undefined ? {} : { owner }), since: held.get(id)?.item.since ?? new Date().toISOString() };
    if (entry.kind === 'chatInput') {
      const request = bag(entry.request);
      const title = textOf(request['message']) ?? textOf(request['title']);
      return { ...base, kind: 'question', request, ...(title === undefined ? {} : { title }) };
    }
    if (entry.kind !== 'toolConfirmation') return undefined;
    const call = bag(entry.toolCall);
    const tool = typeof call.toolName === 'string' ? call.toolName : undefined;
    const title = textOf(call.confirmationTitle) ?? textOf(call.invocationMessage) ?? (typeof call.displayName === 'string' ? call.displayName : undefined);
    const input = typeof call.toolInput === 'string' ? call.toolInput : undefined;
    const connector = connectorIn(call.toolInput);
    const choices = optionsOf(call);
    return {
      ...base,
      kind: 'tool',
      ...(tool === undefined ? {} : { tool }),
      ...(title === undefined ? {} : { title }),
      ...(input === undefined ? {} : { input }),
      ...(connector === undefined ? {} : { connector }),
      options: choices ?? [{ id: 'allow', label: 'Allow', kind: 'approve' }, { id: 'deny', label: 'Deny', kind: 'deny' }],
    };
  };

  /** Whether a session's entry ended because somebody answered it, read from its chat now. */
  const answeredInChat = (item: ApprovalItem): boolean => {
    if (answering.has(item.id)) return true;
    const turn = ctx.stateOf(item.chat ?? '')?.activeTurn as Bag | undefined;
    if (turn === undefined) return false;
    const parts = Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : [];
    if (item.kind === 'question') {
      const request = String(item.request?.['id'] ?? '');
      return parts.some((part) => part.kind === 'inputRequest' && bag(part.request)['id'] === request && part.response !== undefined);
    }
    const callId = item.id.slice(item.id.lastIndexOf(':') + 1);
    return parts.some((part) => bag(part.toolCall)['toolCallId'] === callId);
  };

  const list = (who: Asker): ApprovalItem[] => {
    const out: ApprovalItem[] = [];
    for (const one of [...held.values()]) {
      // A session that is gone took its questions with it.
      if (one.item.source === 'session' && !ctx.sessions.has(one.item.session ?? '')) {
        drop(one.item.id, 'withdrawn');
        continue;
      }
      if (mayAnswer(who, one.item)) out.push(one.item);
    }
    return out;
  };

  const settle = (id: string, who: Asker, answer: ApprovalAnswer): true | string => {
    const one = held.get(id);
    if (one?.done === undefined) return `${id} is not waiting`;
    if (!mayAnswer(who, one.item)) return `${id} is not waiting`;
    // An option that refuses refuses, whatever `approved` says.
    const refuses = (one.item.options ?? []).some((option) => option.id === answer.option && option.kind === 'deny');
    const picked: WaitAnswer = answer.approved !== true || refuses ? 'deny' : answer.option === 'always' && one.always !== undefined ? 'always' : 'allow';
    drop(id, 'answered');
    if (picked !== 'deny') {
      try { one.approved?.(answer.option, who); }
      catch { /* the grant is the answer's side, and the call still goes */ }
    }
    if (picked === 'always') {
      one.always?.();
      one.done(picked);
      recheck();
      return true;
    }
    one.done(picked);
    return true;
  };

  const recheck = (): void => {
    for (const one of [...held.values()]) {
      if (one.done === undefined || one.allowed === undefined || !held.has(one.item.id)) continue;
      let allowed = false;
      try { allowed = one.allowed(); }
      catch { allowed = false; }
      if (!allowed) continue;
      drop(one.item.id, 'answered');
      one.done('allow');
    }
  };

  return {
    list,
    sessionSet: (session, entry) => {
      const item = sessionItem(session, entry);
      if (item === undefined) return;
      held.set(item.id, { item });
      gone.delete(item.id);
      said(item, 'waiting');
    },
    sessionRemoved: (_session, id) => {
      const one = held.get(id);
      if (one === undefined) return;
      const why = answeredInChat(one.item) ? 'answered' : 'withdrawn';
      answering.delete(id);
      drop(id, why);
    },
    wait: (asked) => {
      const id = `approval:${randomUUID()}`;
      const now = Date.now();
      const label = connectorLabel(asked.connector);
      const item: ApprovalItem = {
        id,
        kind: 'tool',
        source: asked.source,
        ...(asked.owner === undefined ? {} : { owner: asked.owner }),
        ...(asked.session === undefined ? {} : { session: asked.session }),
        ...(asked.plugin === undefined ? {} : { plugin: asked.plugin }),
        ...(asked.automation === undefined ? {} : { automation: asked.automation }),
        ...(asked.run === undefined ? {} : { run: asked.run }),
        tool: asked.tool,
        ...(asked.title === undefined ? {} : { title: asked.title }),
        ...(asked.connector === undefined ? {} : { connector: asked.connector }),
        ...(label === undefined ? {} : { connectorLabel: label }),
        ...(asked.input === undefined ? {} : { input: asked.input }),
        options: asked.options ?? sessionlessOptions(asked.always !== undefined),
        since: new Date(now).toISOString(),
        until: new Date(now + asked.seconds * 1000).toISOString(),
      };
      const answer = new Promise<WaitAnswer>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const aborted = (): void => {
          if (drop(id, 'withdrawn') !== undefined) finish('cancelled');
        };
        const finish = (one: WaitAnswer): void => {
          if (timer !== undefined) clearTimeout(timer);
          asked.signal?.removeEventListener('abort', aborted);
          resolve(one);
        };
        if (asked.seconds <= 0 || asked.signal?.aborted === true) {
          resolve(asked.seconds <= 0 ? 'late' : 'cancelled');
          return;
        }
        timer = setTimeout(() => {
          if (drop(id, 'withdrawn') !== undefined) finish('late');
        }, asked.seconds * 1000);
        timer.unref?.();
        asked.signal?.addEventListener('abort', aborted, { once: true });
        held.set(id, {
          item,
          done: finish,
          ...(asked.always === undefined ? {} : { always: asked.always }),
          ...(asked.allowed === undefined ? {} : { allowed: asked.allowed }),
          ...(asked.approved === undefined ? {} : { approved: asked.approved }),
        });
        said(item, 'waiting');
      });
      return { id, answer };
    },
    settle,
    withdraw: (id) => {
      const one = held.get(id);
      if (one?.done === undefined) return;
      drop(id, 'withdrawn');
      one.done('cancelled');
    },
    recheck,
    ofRun: (run) => [...held.values()].find((one) => one.item.run === run)?.item,
    mayAnswer,
    settled,
    answering: (id) => {
      answering.add(id);
      return () => { answering.delete(id); };
    },
  };
}

/** The commands a connection lists and answers with. */
export interface ApprovalMethods {
  'x-ahpd/approvals/list': (params: Record<string, unknown>) => Promise<unknown>;
  'x-ahpd/approvals/answer': (params: Record<string, unknown>) => Promise<unknown>;
}

/** The refusal of an id that does not wait, saying whether it was already answered. */
const notWaiting = (approvals: Approvals, id: string): RpcError => {
  const why = approvals.settled(id);
  if (why === 'answered') return new RpcError(AhpErrorCodes.NotFound, `${id} is already answered`, { settled: why });
  if (why === 'withdrawn') return new RpcError(AhpErrorCodes.NotFound, `${id} no longer waits: it was withdrawn`, { settled: why });
  return new RpcError(AhpErrorCodes.NotFound, `${id} is not waiting`);
};

/** A client's answer to a session's item, as the chat action it is. */
const chatActionOf = (item: ApprovalItem, answer: ApprovalAnswer): Bag => {
  if (item.kind === 'question') {
    const response = answer.response ?? 'accept';
    return {
      type: 'chat/inputCompleted',
      requestId: String(item.request?.['id'] ?? ''),
      response,
      ...(answer.answers === undefined ? {} : { answers: answer.answers }),
    };
  }
  // `toolConfirmation:<chat>:<turn>:<call>`, where the chat is a URI with colons of its own.
  const call = item.id.slice(item.id.lastIndexOf(':') + 1);
  const rest = item.id.slice(0, item.id.lastIndexOf(':'));
  const turn = rest.slice(rest.lastIndexOf(':') + 1);
  return {
    type: 'chat/toolCallConfirmed',
    turnId: turn,
    toolCallId: call,
    approved: answer.approved === true,
    ...(answer.approved === true && answer.option !== undefined ? { selectedOptionId: answer.option } : {}),
  };
};

/** The answer a request's params carry, checked. */
const answerOf = (params: Record<string, unknown>): ApprovalAnswer => {
  const { approved, option, response, answers } = params;
  if (approved !== undefined && typeof approved !== 'boolean') throw new RpcError(INVALID_PARAMS, 'approved must be true or false');
  if (option !== undefined && (typeof option !== 'string' || option === '')) throw new RpcError(INVALID_PARAMS, 'option must be a non-empty string');
  if (response !== undefined && response !== 'accept' && response !== 'decline' && response !== 'cancel') {
    throw new RpcError(INVALID_PARAMS, 'response must be accept, decline or cancel');
  }
  if (answers !== undefined && (typeof answers !== 'object' || answers === null || Array.isArray(answers))) {
    throw new RpcError(INVALID_PARAMS, 'answers must be an object');
  }
  if (approved === undefined && response === undefined) throw new RpcError(INVALID_PARAMS, 'Give approved, for a tool, or response, for a question');
  return {
    ...(approved === undefined ? {} : { approved }),
    ...(option === undefined ? {} : { option }),
    ...(response === undefined ? {} : { response }),
    ...(answers === undefined ? {} : { answers: answers as Record<string, unknown> }),
  };
};

/**
 * `x-ahpd/approvals/list` and `x-ahpd/approvals/answer`, for one connection.
 *
 * Both need `approval:answer`, which the gate asks. A list answers the items
 * this connection may answer. An answer to a session's item is the chat's own
 * action, sent as this connection, so the gate refuses what it would refuse
 * in the chat and a kept grant is kept as it would be there.
 */
export function createApprovalMethods(ctx: HostContext, conn: ConnectionContext): ApprovalMethods {
  const { connection } = conn;
  let seq = 0;
  return {
    'x-ahpd/approvals/list': async () => ({ items: ctx.approvals.list(connection) }),
    'x-ahpd/approvals/answer': async (params) => {
      const id = stringParam(params, 'id', 'an approval id');
      const answer = answerOf(params);
      const approvals = ctx.approvals;
      const item = approvals.list(connection).find((one) => one.id === id);
      if (item === undefined) throw notWaiting(approvals, id);
      if ((item.kind === 'question') !== (answer.response !== undefined)) {
        throw new RpcError(INVALID_PARAMS, item.kind === 'question' ? `${id} is a question: answer it with response` : `${id} is a tool call: answer it with approved`);
      }
      if (item.source !== 'session') {
        if (answer.option !== undefined && !(item.options ?? []).some((one) => one.id === answer.option)) {
          throw new RpcError(INVALID_PARAMS, `${answer.option} is not an option of ${id}`);
        }
        const done = approvals.settle(id, connection, answer);
        if (done !== true) throw notWaiting(approvals, id);
        return { answered: true };
      }
      /*
       * The chat's own answer, sent as this connection. A refusal is caught on
       * a peer of this command's own rather than told to the client as an
       * action it never sent, and is this command's error.
       */
      let refusal: string | undefined;
      const catching: Peer = {
        ...connection.peer,
        notify: (method: string, said: unknown) => {
          if (method === 'action') refusal = String(bag(said)['rejectionReason'] ?? 'refused');
        },
      };
      const as = Object.create(connection, { peer: { value: catching } }) as Connection;
      const { applyDispatch } = createActions(ctx, { ...conn, connection: as });
      const unmark = approvals.answering(id);
      seq += 1;
      try {
        await applyDispatch({ channel: item.chat, action: chatActionOf(item, answer) }, { clientId: `x-ahpd/approvals:${connection.clientId}`, clientSeq: seq });
      }
      finally {
        unmark();
      }
      if (refusal !== undefined) {
        // Another answer got there first: the chat no longer waits on it.
        if (approvals.settled(id) !== undefined && !approvals.list(connection).some((one) => one.id === id)) throw notWaiting(approvals, id);
        accessLine(ctx.log, 'deny', actorOfConnection(connection), { action: APPROVAL_GRANT, method: 'x-ahpd/approvals/answer', session: item.session ?? '', reason: 'refused' });
        throw new RpcError(AhpErrorCodes.PermissionDenied, refusal);
      }
      return { answered: true };
    },
  };
}
