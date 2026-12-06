import { Status, idOf } from '../sessions/catalog.js';
import { uriOf } from '../resources/fileuri.js';
import { checkParticipants, PARTICIPANT_META, PARTICIPANTS_KEY, PARTICIPANTS_PROPERTY, REPLY_TO_META } from './participants.js';
import type { Agent, Listed, Start } from '../types/agent.js';
import type { Bag } from '../types/common.js';
import type { GroupHead, GroupStore, Participant } from '../types/groups.js';
import type { MessageAttachment, MessageFrom, Session, TurnOptions } from '../types/session.js';

/** The provider id of the host's group agent. */
export const GROUP_PROVIDER = 'group';

/**
 * One open group, as the host reaches it: its participants, which the host
 * changes, and its turns.
 */
export interface GroupLive {
  participants(): Participant[];
  setParticipants(participants: readonly Participant[]): void;
  /** Post `text` as a turn of a participant's own, and say its turn id. */
  post(participant: string, text: string, replyTo?: string): string;
}

/** What the group agent tells the host. */
export interface GroupHooks {
  /** Each open group, by its session URI. */
  live: Map<string, GroupLive>;
  /** Say what went wrong with the store, for the operator to read. */
  problem(line: string): void;
  /** Hear each message a group keeps, a person's or a post. */
  heard?(message: { session: string; chat: string; turn: string; text: string; participant?: string; replyTo?: string }): void;
  /** Hear a group made with its first participants. */
  made?(session: string, participants: Participant[]): void;
}

/** One group turn's state, as the protocol's reducer keeps one that ended. */
type GroupTurn = Bag & { id: string; startedAt: string };

/** What `Agent.transcript` answers, named by query rather than imported twice. */
type Transcript = NonNullable<Awaited<ReturnType<NonNullable<Agent['transcript']>>>>;

/** The title a group is listed under where it was made with none. */
const UNTITLED = 'Group';

/**
 * The host's group agent: a session with no model, which declares members.
 *
 * The host writes a group's `members` from the people among its participants,
 * so a person participant sees and writes in the group, and nothing else is
 * let in. A message is a turn that ends as it begins, kept in the store with
 * the participant the host recorded as its sender, never a client's word, and
 * with the turn it replies to where its message names one. A plugin's post is
 * a turn of its participant's own, whose words are the turn's answer.
 *
 * The record is the store's: the agent reads a group's head and participants
 * when it opens, keeps the turns of an open group in memory, and writes each
 * new one through.
 */
export function groupAgent(store: GroupStore, hooks: GroupHooks): Agent<Promise<Session>> {
  /** Write one turn through, said as a problem where the store refuses it. */
  const kept = (id: string, turn: GroupTurn): void => {
    store.append(id, turn).catch((error: unknown) => {
      hooks.problem(`group ${id}: a message was not kept: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  function group(start: Start, head: GroupHead, first: Participant[], turns: GroupTurn[]): Session {
    let participants = first;
    let modified = turns.at(-1)?.startedAt ?? head.createdAt;
    const folders = head.workingDirectory === undefined ? [] : [uriOf(head.workingDirectory)];
    const settings = (): Record<string, unknown> => ({ ...start.settings, title: head.title, [PARTICIPANTS_KEY]: participants });

    const keep = (turn: GroupTurn): void => {
      turns.push(turn);
      modified = turn.startedAt;
      kept(head.id, turn);
    };

    hooks.live.set(start.uri, {
      participants: () => participants,
      setParticipants: (next) => { participants = next.map((one) => ({ ...one })); },
      post: (participant, text, replyTo) => {
        const turnId = `post-${crypto.randomUUID()}`;
        const startedAt = new Date().toISOString();
        // A turn of the participant's own, as a bot's Front draws one: its message is the agent's, and its words are the answer.
        const message = { text: '', origin: { kind: 'agent' }, _meta: { [PARTICIPANT_META]: participant, ...(replyTo === undefined ? {} : { [REPLY_TO_META]: replyTo }) } };
        const part = { id: `${turnId}:reply`, kind: 'markdown', content: text };
        keep({ id: turnId, startedAt, duration: 0, message, responseParts: [part], state: 'complete', usage: undefined });
        start.emit('chat', { type: 'chat/turnStarted', turnId, startedAt, message });
        start.emit('chat', { type: 'chat/responsePart', turnId, part });
        start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
        hooks.heard?.({ session: start.uri, chat: start.chatUri, turn: turnId, text, participant, ...(replyTo === undefined ? {} : { replyTo }) });
        return turnId;
      },
    });

    return {
      uri: start.uri,
      chatUri: start.chatUri,
      models: () => [],
      agentId: () => head.id,
      customizations: () => start.seedCustomizations ?? [],
      allTurns: () => turns,
      status: () => Status.Idle,
      activity: () => undefined,
      title: () => head.title,
      modifiedAt: () => modified,
      workingDirectories: () => folders,
      sessionState: () => ({
        provider: GROUP_PROVIDER,
        title: head.title,
        status: Status.Idle,
        lifecycle: 'ready',
        defaultChat: start.chatUri,
        chats: [{ resource: start.chatUri, title: head.title }],
        workingDirectories: folders,
        customizations: start.seedCustomizations ?? [],
        config: { schema: start.schema(), values: settings() },
      }),
      chatState: () => ({ resource: start.chatUri, title: head.title, status: Status.Idle, modifiedAt: modified, turns }),

      /**
       * A person's message: kept with the participant the host recorded,
       * with the turn it replies to, and ended at once, since no model
       * answers it.
       */
      sendMessage: (turnId: string, text: string, from?: MessageFrom, attachments?: MessageAttachment[], options?: TurnOptions) => {
        const said = { ...from?._meta };
        // A participant a client wrote is not the participant.
        delete said[PARTICIPANT_META];
        if (typeof said[REPLY_TO_META] !== 'string') delete said[REPLY_TO_META];
        const sender = options?.sender;
        const message: Bag = {
          text,
          origin: from?.origin ?? { kind: 'user' },
          _meta: { ...said, ...(sender === undefined ? {} : { [PARTICIPANT_META]: sender }) },
          ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
        };
        keep({ id: turnId, startedAt: new Date().toISOString(), duration: 0, message, responseParts: [], state: 'complete', usage: undefined });
        start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
        const replyTo = said[REPLY_TO_META];
        hooks.heard?.({
          session: start.uri, chat: start.chatUri, turn: turnId, text,
          ...(sender === undefined ? {} : { participant: sender }),
          ...(typeof replyTo === 'string' ? { replyTo } : {}),
        });
      },
      changeModel: () => {},
      changeAgent: () => {},
      abort: () => {},
      setDraft: () => {},
      confirm: () => false,
      answer: () => false,
      settings,
      setCustomizationEnabled: async () => false,
      startMcpServer: async () => false,
      stopMcpServer: async () => false,
      close: () => { hooks.live.delete(start.uri); },
    };
  }

  /** A group's row for a list. */
  const rowOf = (head: GroupHead): Listed => ({
    id: head.id,
    title: head.title,
    createdAt: head.createdAt,
    modifiedAt: head.createdAt,
    workingDirectories: head.workingDirectory === undefined ? [] : [uriOf(head.workingDirectory)],
  });

  return {
    provider: GROUP_PROVIDER,
    displayName: 'Group',
    description: 'A group chat: people, bots and contacts in one conversation, with no model of its own.',
    members: true,
    schema: () => ({
      properties: {
        title: { type: 'string', title: 'Title', description: 'What the group is called.', sessionMutable: false },
        [PARTICIPANTS_KEY]: PARTICIPANTS_PROPERTY,
      },
    }),
    defaults: () => ({}),

    list: async () => (await store.list()).map(rowOf),
    find: async (id) => {
      const found = await store.read(id);
      return found === undefined ? undefined : rowOf(found.head);
    },
    transcript: async (id) => (await store.read(id) === undefined ? undefined : await store.turns(id) as Transcript),

    create: async (start) => {
      const id = start.resume ?? idOf(start.uri);
      const found = await store.read(id);
      if (found !== undefined) return group(start, found.head, found.participants, await store.turns(id) as GroupTurn[]);
      const asked = checkParticipants(start.settings[PARTICIPANTS_KEY] ?? []);
      // A plain sentence: the host answers what `create` throws as its own refusal.
      if (typeof asked === 'string') throw new Error(asked);
      const named = typeof start.settings['title'] === 'string' ? start.settings['title'].trim() : '';
      const head: GroupHead = {
        id,
        title: named === '' ? UNTITLED : named,
        createdAt: new Date().toISOString(),
        ...(start.workingDirectory === undefined ? {} : { workingDirectory: start.workingDirectory }),
      };
      await store.create(head, asked);
      const made = group(start, head, asked, []);
      hooks.made?.(start.uri, asked);
      return made;
    },
  };
}
