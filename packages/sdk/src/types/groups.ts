import type { Bag } from './common.js';

/**
 * Group chats: sessions of the host's group agent, with no model, whose
 * participants are people, bots and a plugin's contacts.
 *
 * The record of a group is its head, its participants and its messages, kept
 * behind `HostOptions.groups`. `memoryGroups()` keeps them in memory, the
 * daemon keeps them in files, and a plugin takes the port over with
 * `registerGroups` to keep them in a database.
 */

/**
 * When a participant that something answers for speaks, in doop's words for
 * a room: on a mention of it, on a reply to one of its messages, on either,
 * on every message, or never. The host keeps it and does not act on it; the
 * plugin that answers for the participant reads it.
 */
export const SPEAKING = ['mention', 'reply', 'mention-or-reply', 'always', 'observe'] as const;

/** One of `SPEAKING`. */
export type Speaks = (typeof SPEAKING)[number];

/**
 * One participant of a group.
 *
 * `id` is a person's `user:<id>`, or `<plugin>:<id>` for what a plugin answers
 * for: a bot as `bot:<slug>`, a messaging plugin's contact as
 * `messaging:<contact>`. Only a person is let into the session, through its
 * `members`, which the host writes from the people here. `reads` is whether a
 * session that speaks for this participant may read the group, yes where it is
 * absent. `name` is what a client shows for one that is no person.
 */
export interface Participant {
  id: string;
  speaks?: Speaks;
  reads?: boolean;
  name?: string;
}

/**
 * The calls a plugin's group methods end in, which the host fills in, with no
 * check of whose kind a participant is: `PluginHost` asks that before it
 * calls one.
 */
export interface GroupCalls {
  /** A group's participants, or nothing for a session that is no group. */
  participants(uri: string): Promise<Participant[] | undefined>;
  /** A group's last messages, oldest first. */
  messages(uri: string, last?: number): Promise<Bag[]>;
  /** Post as a participant, and say the turn's id. */
  post(uri: string, participant: string, text: string, replyTo?: string): Promise<string>;
  /** Change what a participant's entry says of its speaking and its reading. */
  setParticipant(uri: string, participant: string, fields: Pick<Participant, 'reads' | 'speaks'>): Promise<void>;
  /** The groups whose participants name this one, by session URI. */
  groupsWith(participant: string): Promise<string[]>;
}

/** A group's head: what it is called, and when and where it was made. */
export interface GroupHead {
  /** The group's session id, the id inside its URI. */
  id: string;
  title: string;
  createdAt: string;
  /** The folder its session reports, where it was made with one. */
  workingDirectory?: string;
}

/** A group as the store reads it back, its messages apart. */
export interface Group {
  head: GroupHead;
  participants: Participant[];
}

/**
 * Where groups are kept.
 *
 * A turn is the protocol's `Turn`, whole, as the group agent ends it: a
 * person's message, or a participant's post with its words as the answer.
 * Every call may answer at once or later, so a database is a store as much as
 * a map is.
 */
export interface GroupStore {
  /** Every group's head. */
  list(): Promise<GroupHead[]>;
  /** One group, or nothing where none is kept under the id. */
  read(id: string): Promise<Group | undefined>;
  /** Keep a new group, with its first participants. */
  create(head: GroupHead, participants: readonly Participant[]): Promise<void>;
  /** Replace a group's participants. */
  setParticipants(id: string, participants: readonly Participant[]): Promise<void>;
  /** Add one turn at the end of a group's messages. */
  append(id: string, turn: Bag): Promise<void>;
  /** A group's turns, oldest first: the last `last` of them where it is given. */
  turns(id: string, last?: number): Promise<Bag[]>;
}
