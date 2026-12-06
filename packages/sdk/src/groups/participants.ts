import { SPEAKING } from '../types/groups.js';
import type { Participant, Speaks } from '../types/groups.js';

/** The session config key a group's participants are changed through. */
export const PARTICIPANTS_KEY = 'participants';

/** The `_meta` key on a group message that names its participant. */
export const PARTICIPANT_META = 'ahpd.participant';

/** The `_meta` key on a group message that names the turn it replies to. */
export const REPLY_TO_META = 'ahpd.replyTo';

/** The property a group offers for its participants. */
export const PARTICIPANTS_PROPERTY: Record<string, unknown> = {
  type: 'array',
  title: 'Participants',
  description: 'Who is in this group: people as user:<id>, and what a plugin answers for as <plugin>:<id>. Only the owner changes it.',
  items: {
    type: 'object',
    title: 'Participant',
    properties: {
      id: { type: 'string', title: 'Who' },
      speaks: { type: 'string', title: 'Speaks', enum: [...SPEAKING] },
      reads: { type: 'boolean', title: 'Reads the group' },
      name: { type: 'string', title: 'Name' },
    },
    required: ['id'],
  },
  sessionMutable: true,
};

/** An id a participant may have: `<kind>:<id>`, the kind lowercase. */
const ID = /^[a-z][a-z0-9-]*:[^\s:][^\s]*$/;

/**
 * A list as it was sent, checked: each entry an object with an `id` of
 * `<kind>:<id>`, an optional `speaks` of `SPEAKING`, `reads` a boolean and
 * `name` a line. An entry that is only a string is its id. Each id is kept
 * once, the first entry winning. Or the sentence the list is refused with.
 */
export const checkParticipants = (value: unknown): Participant[] | string => {
  if (!Array.isArray(value)) return `${PARTICIPANTS_KEY} takes a list of participants, such as { "id": "user:<id>" }`;
  const out: Participant[] = [];
  for (const said of value) {
    const one = typeof said === 'string' ? { id: said } : said;
    if (typeof one !== 'object' || one === null || Array.isArray(one)) return `${PARTICIPANTS_KEY} takes entries such as { "id": "user:<id>" }, not ${JSON.stringify(said)}`;
    const { id, speaks, reads, name, ...rest } = one as Record<string, unknown>;
    const extra = Object.keys(rest)[0];
    if (extra !== undefined) return `${extra} is not something a participant has`;
    if (typeof id !== 'string' || !ID.test(id)) return `A participant's id is <kind>:<id>, such as user:<id>, not ${JSON.stringify(id)}`;
    if (speaks !== undefined && !(SPEAKING as readonly unknown[]).includes(speaks)) return `speaks is one of ${SPEAKING.join(', ')}, not ${JSON.stringify(speaks)}`;
    if (reads !== undefined && typeof reads !== 'boolean') return 'reads is true or false';
    if (name !== undefined && (typeof name !== 'string' || name.includes('\n'))) return 'name is a line of text';
    if (out.some((held) => held.id === id)) continue;
    out.push({
      id,
      ...(speaks === undefined ? {} : { speaks: speaks as Speaks }),
      ...(reads === undefined ? {} : { reads }),
      ...(name === undefined || name.trim() === '' ? {} : { name: name.trim() }),
    });
  }
  return out;
};

/** The people a list names, as the session's `members` holds them. */
export const peopleOf = (participants: readonly Participant[]): string[] =>
  participants.filter((one) => one.id.startsWith('user:')).map((one) => one.id);
