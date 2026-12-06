import { idOf } from '../sessions/catalog.js';
import { MEMBERS_KEY } from '../sessions/members.js';
import { GROUP_PROVIDER } from '../groups/agent.js';
import { PARTICIPANTS_KEY, peopleOf } from '../groups/participants.js';
import type { GroupLive } from '../groups/agent.js';
import type { GroupStore, Participant } from '../types/groups.js';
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
}

export function createGroups(ctx: HostContext, store: GroupStore, live: Map<string, GroupLive>): Groups {
  const isGroup = (uri: string): boolean => {
    const provider = ctx.sessions.get(uri)?.agent.provider ?? ctx.owners.get(uri)?.provider ?? ctx.kept.provider(idOf(uri));
    return provider === GROUP_PROVIDER;
  };
  return {
    store,
    live,
    isGroup,
    participants: async (uri) => {
      if (!isGroup(uri)) return undefined;
      const open = live.get(uri);
      if (open !== undefined) return open.participants();
      return (await store.read(idOf(uri)))?.participants;
    },
    setParticipants: async (uri, participants, origin) => {
      const id = idOf(uri);
      const list = participants.map((one) => ({ ...one }));
      await store.setParticipants(id, list);
      const members = peopleOf(list);
      ctx.kept.setConfig(id, { ...ctx.kept.config(id), [PARTICIPANTS_KEY]: list, [MEMBERS_KEY]: members });
      live.get(uri)?.setParticipants(list);
      ctx.dispatch(uri, { type: 'session/configChanged', config: { [PARTICIPANTS_KEY]: list, [MEMBERS_KEY]: members } }, origin);
    },
  };
}
