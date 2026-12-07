import { idOf } from '../sessions/catalog.js';
import { MEMBERS_KEY } from '../sessions/members.js';
import { GROUP_PROVIDER } from '../groups/agent.js';
import { PARTICIPANTS_KEY, peopleOf } from '../groups/participants.js';
import type { GroupLive } from '../groups/agent.js';
import type { GroupCalls, GroupStore, Participant } from '../types/groups.js';
import type { HostContext } from './context.js';
import type { Origin } from './state.js';

/**
 * The host's side of its group chats: which sessions are groups, and the one
 * writer of a group's participants and its `members`.
 *
 * The participants are the group store's. `members` is the session's, which
 * the gate reads, and holds the people among them. Both move in one change,
 * here, so the two lists never drift: a person added as a participant is let
 * in, and one removed is let in no more.
 */
export interface Groups {
  store: GroupStore;
  /** Each open group, by its session URI. */
  live: Map<string, GroupLive>;
  /** Whether a session is one of the host's groups. */
  isGroup(uri: string): boolean;
  /** A group's participants, from the open group or else from the store. */
  participants(uri: string): Promise<Participant[] | undefined>;
  /** Replace a group's participants and its `members`, and say the change. */
  setParticipants(uri: string, participants: readonly Participant[], origin?: Origin): Promise<void>;
  /** What a plugin asks of the groups; the plugin host checks the kind first. */
  calls: GroupCalls;
  /**
   * Whether a group is shut to the participant a session speaks for: the
   * group names no entry for it, or its entry says `reads: false`. Read at
   * once, from the open group or else from the session's own config, which
   * the host writes beside the store.
   */
  shutTo(uri: string, participant: string): boolean;
}


export function createGroups(ctx: HostContext, store: GroupStore, live: Map<string, GroupLive>): Groups {
  const isGroup = (uri: string): boolean => {
    // An open group is one, also while the host is still recording the session it is.
    if (live.has(uri)) return true;
    const provider = ctx.sessions.get(uri)?.agent.provider ?? ctx.owners.get(uri)?.provider ?? ctx.kept.provider(idOf(uri));
    return provider === GROUP_PROVIDER;
  };
  const participants = async (uri: string): Promise<Participant[] | undefined> => {
    if (!isGroup(uri)) return undefined;
    const open = live.get(uri);
    if (open !== undefined) return open.participants();
    return (await store.read(idOf(uri)))?.participants;
  };
  const setParticipants = async (uri: string, given: readonly Participant[], origin?: Origin): Promise<void> => {
    const id = idOf(uri);
    const list = given.map((one) => ({ ...one }));
    await store.setParticipants(id, list);
    const members = peopleOf(list);
    ctx.kept.setConfig(id, { ...ctx.kept.config(id), [PARTICIPANTS_KEY]: list, [MEMBERS_KEY]: members });
    live.get(uri)?.setParticipants(list);
    ctx.dispatch(uri, { type: 'session/configChanged', config: { [PARTICIPANTS_KEY]: list, [MEMBERS_KEY]: members } }, origin);
    void ctx.fire({ type: 'participants_changed', session: uri, participants: list });
  };
  /** The open group at `uri`, the host bringing it back where it does not hold it. */
  const opened = async (uri: string): Promise<GroupLive> => {
    if (!isGroup(uri)) throw new Error(`${uri} is no group`);
    if (!live.has(uri)) await ctx.restoreSession(idOf(uri));
    const open = live.get(uri);
    if (open === undefined) throw new Error(`${uri} could not be opened`);
    return open;
  };
  /*
   * Only its own groups: a session that speaks for a participant reads a
   * group where that participant is in it with `reads` on, and no other,
   * whatever its owner may read. A list the host cannot read shuts it too.
   */
  const shutTo = (uri: string, participant: string): boolean => {
    if (!isGroup(uri)) return false;
    const kept = live.get(uri)?.participants() ?? ctx.kept.config(idOf(uri))?.[PARTICIPANTS_KEY];
    if (!Array.isArray(kept)) return true;
    return !kept.some((one: Participant) => one?.id === participant && one.reads !== false);
  };
  return {
    store,
    live,
    isGroup,
    shutTo,
    participants,
    setParticipants,
    calls: {
      participants,
      messages: async (uri, last) => (isGroup(uri) ? await store.turns(idOf(uri), last) : []),
      post: async (uri, participant, text, replyTo) => (await opened(uri)).post(participant, text, replyTo),
      setParticipant: async (uri, participant, fields) => {
        const list = await participants(uri);
        if (list === undefined || !list.some((one) => one.id === participant)) throw new Error(`${participant} is no participant of ${uri}`);
        await setParticipants(uri, list.map((one) => {
          if (one.id !== participant) return one;
          const next: Participant = { id: one.id, ...(one.name === undefined ? {} : { name: one.name }) };
          const speaks = Object.hasOwn(fields, 'speaks') ? fields.speaks : one.speaks;
          const reads = Object.hasOwn(fields, 'reads') ? fields.reads : one.reads;
          return { ...next, ...(speaks === undefined ? {} : { speaks }), ...(reads === undefined ? {} : { reads }) };
        }));
      },
      groupsWith: async (participant) => {
        const found: string[] = [];
        for (const head of await store.list()) {
          const group = await store.read(head.id);
          if (group?.participants.some((one) => one.id === participant) === true) found.push(ctx.nameOf(head.id));
        }
        return found;
      },
    },
  };
}
