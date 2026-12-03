import type { Logger } from '../log.js';
import type { Connection } from '../types/host.js';
import type { Principal } from '../types/users.js';

/**
 * Each access decision the host makes, as one line in the host log.
 *
 * The format and the actor record are beorn's fork's (`f64c574c1`, `3170cd1e6`),
 * kept so his tools read these lines: `access <allow|deny> actor=... principal=...
 * principal-proof=... member=... member-proof=... <fields>`. A value is bare
 * unless it holds a space or a quote, and then it is a JSON string. A line holds
 * ids, paths and the names of rules and grants, never a token, a secret, a
 * header value or a file's contents: the only id read off a principal is its
 * `id`, and no field takes free text from a client.
 */

/** Which way one decision went. */
export type AccessDecision = 'allow' | 'deny';

/** One decision, as the reader reads it back. */
export interface AccessRecord {
  /** The `YYYY-MM-DD HH:MM:SS.mmm [level]` the daemon's log put before the line, when it was read out of that log. */
  readonly stamp: string | undefined;
  /** The log level word the stamp carried: `info`, `warning`, and so on. */
  readonly level: string | undefined;
  /** The stamp as a moment, so a `--since` can compare; nothing when there was none. */
  readonly at: Date | undefined;
  readonly decision: AccessDecision;
  /** Every field as written, in order, with quoted values unquoted. `actor` is missing from a line written before the field existed. */
  readonly fields: Readonly<Record<string, string>>;
}

/** One line read: the decision, or why this looked like one and could not be read. */
export type AccessLineRead =
  | { readonly ok: true; readonly record: AccessRecord }
  | { readonly ok: false; readonly problem: string };

/** How a value is written: bare, or a JSON string when a space would split it. */
export const spellValue = (value: string): string => (value === '' || !/[\s"]/u.test(value) ? value : JSON.stringify(value));

/**
 * One access line as every writer writes it.
 *
 * The fields are written in the order given, and a value that is `undefined` or
 * empty is left out rather than written as `field=undefined`.
 */
export const formatAccessLine = (decision: AccessDecision, fields: Readonly<Record<string, string | undefined>>): string => {
  const said = Object.entries(fields)
    .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '')
    .map(([name, value]) => `${name}=${spellValue(value)}`)
    .join(' ');
  return said === '' ? `access ${decision}` : `access ${decision} ${said}`;
};

/** The daemon log's own prefix, as the server's `logline.ts` writes it. */
const STAMP = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3})(Z?) \[([a-z]+)\] /u;

/** The start of the message the writers write. */
const START = /^access (allow|deny)(?: |$)/u;

/** The moment a stamp names, on the clock the log was written with. */
const momentOf = (day: string, clock: string, utc: boolean): Date | undefined => {
  if (utc) {
    const at = new Date(`${day}T${clock}Z`);
    return Number.isNaN(at.getTime()) ? undefined : at;
  }
  const [hours, minutes, seconds] = clock.split(':');
  const at = new Date(
    Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)),
    Number(hours), Number(minutes), Number((seconds ?? '').slice(0, 2)), Number((seconds ?? '').slice(3).padEnd(3, '0')),
  );
  return Number.isNaN(at.getTime()) ? undefined : at;
};

/** The index of the quote that closes the one at `from`, honouring backslash escapes. */
const closingQuote = (text: string, from: number): number | undefined => {
  for (let at = from + 1; at < text.length; at += 1) {
    if (text[at] === '\\') { at += 1; continue; }
    if (text[at] === '"') return at;
  }
  return undefined;
};

/**
 * Every `name=value` after the verb, or why one chunk is not that.
 *
 * A bare chunk is a space inside an unquoted value, so it folds back into the
 * field it followed. A bare chunk that follows no field names nothing, and that
 * is the one thing refused.
 */
const fieldsOf = (text: string): { readonly fields: Record<string, string> } | { readonly problem: string } => {
  const fields: Record<string, string> = {};
  let at = 0;
  let last: string | undefined;
  while (at < text.length) {
    if (text[at] === ' ') { at += 1; continue; }
    const name = /^[A-Za-z][A-Za-z0-9-]*/u.exec(text.slice(at));
    if (name !== null && text[at + name[0].length] === '=') {
      at += name[0].length + 1;
      if (text[at] === '"') {
        const end = closingQuote(text, at);
        if (end === undefined) return { problem: `${name[0]}= starts a quoted value with no closing quote` };
        const quoted = text.slice(at, end + 1);
        let value: string;
        try { value = JSON.parse(quoted) as string; }
        catch { return { problem: `${name[0]}=${quoted} is not the JSON string it looks like` }; }
        fields[name[0]] = value;
        last = name[0];
        at = end + 1;
        continue;
      }
      const end = text.indexOf(' ', at);
      fields[name[0]] = end === -1 ? text.slice(at) : text.slice(at, end);
      last = name[0];
      at = end === -1 ? text.length : end;
      continue;
    }
    const end = text.indexOf(' ', at);
    const chunk = end === -1 ? text.slice(at) : text.slice(at, end);
    if (last === undefined) return { problem: `${JSON.stringify(chunk)} names no field, so the line is not a decision this host wrote` };
    fields[last] = `${fields[last] ?? ''} ${chunk}`;
    at = end === -1 ? text.length : end;
  }
  return { fields };
};

/**
 * One line read back: the decision, or why it could not be read.
 *
 * A line that is no decision at all gives nothing. A line that says `access` and
 * cannot be read is the reader's to report, never to skip.
 */
export const parseAccessLine = (line: string): AccessLineRead | undefined => {
  const text = line.replace(/\r$/u, '').trimEnd();
  let stamp: string | undefined;
  let level: string | undefined;
  let at: Date | undefined;
  let rest = text;
  const head = STAMP.exec(text);
  if (head !== null) {
    stamp = text.slice(0, head[0].length - 1);
    level = head[4];
    at = momentOf(head[1] ?? '', head[2] ?? '', head[3] === 'Z');
    rest = text.slice(head[0].length);
  }
  const start = START.exec(rest);
  if (start === null) return undefined;
  const read = fieldsOf(rest.slice(start[0].length));
  if ('problem' in read) return { ok: false, problem: read.problem };
  return { ok: true, record: { stamp, level, at, decision: start[1] as AccessDecision, fields: read.fields } };
};

/** What kind of thing a decision is about. */
export type ActorKind = 'person' | 'agent-instance' | 'plugin';

/** The verifiers this host runs itself: a credential it issued, and a plugin it bound at load. */
export type ProvenBy = 'ahpd-auth' | 'plugin-binding';

/** How one id came to be known, and by whom. */
export type Provenance =
  | { readonly state: 'proven'; readonly by: ProvenBy; readonly keyId?: string }
  | { readonly state: 'claimed'; readonly by: string }
  | { readonly state: 'absent' };

/** What an identity token names: the launch, its actor, and the generation it is. */
export interface HabInstance {
  readonly sid: string;
  readonly actor: string;
  readonly gen?: number;
}

/** One actor, as a line keeps it. */
export interface ActorRecord {
  readonly kind: ActorKind;
  /** The primary id, and the `actor=` value of every line. */
  readonly id: string;
  readonly memberId?: string;
  readonly principalId?: string;
  readonly habInstance?: HabInstance;
  readonly provenance: Readonly<{ member: Provenance; principal: Provenance; habInstance: Provenance }>;
}

/** Nobody said. */
export const absent: Provenance = Object.freeze({ state: 'absent' as const });

/** How one provenance is written: `absent`, `claimed:<surface>`, `proven:<verifier>[:<key>]`. */
export const proofText = (proof: Provenance): string =>
  (proof.state === 'absent'
    ? 'absent'
    : proof.state === 'claimed'
      ? `claimed:${proof.by}`
      : proof.keyId === undefined ? `proven:${proof.by}` : `proven:${proof.by}:${proof.keyId}`);

/**
 * One actor from what this host knows, every unknown spelled `absent`.
 *
 * A principal this host admitted is `proven: ahpd-auth`, or `plugin-binding`
 * for a plugin. A principal is a plugin when its `plugin` field says so; root
 * is the host itself.
 */
export const actorOf = (id: string, known: Readonly<{ principal?: Principal; kind?: ActorKind }> = {}): ActorRecord => ({
  kind: known.kind ?? (known.principal?.plugin === undefined ? 'person' : 'plugin'),
  id,
  ...(known.principal === undefined ? {} : { principalId: known.principal.id }),
  provenance: {
    member: absent,
    principal: known.principal === undefined
      ? absent
      : { state: 'proven', by: known.principal.plugin === undefined ? 'ahpd-auth' : 'plugin-binding' },
    habInstance: absent,
  },
});

/** The actor of a connection or a tool's caller: the host (`root`), a person or plugin, or `nobody`. */
export const actorOfConnection = (who: Pick<Connection, 'root' | 'principal'> | undefined): ActorRecord =>
  (who?.root === true
    ? actorOf('root', { kind: 'agent-instance' })
    : who?.principal === undefined ? actorOf('nobody') : actorOf(who.principal.id, { principal: who.principal }));

/** The ids every access line carries: who, what this host proved about them, and the member asserted. */
export const actorFields = (record: ActorRecord): Readonly<Record<string, string>> => ({
  actor: record.id,
  principal: record.principalId ?? 'absent',
  'principal-proof': proofText(record.provenance.principal),
  member: record.memberId ?? 'absent',
  'member-proof': proofText(record.provenance.member),
});

/** The instance fields, for the one line that names the instance a turn ran as. */
export const habFields = (record: ActorRecord): Readonly<Record<string, string>> => ({
  'hab-sid': record.habInstance?.sid ?? 'absent',
  'hab-actor': record.habInstance?.actor ?? 'absent',
  'hab-gen': record.habInstance?.gen === undefined ? 'absent' : String(record.habInstance.gen),
  'hab-proof': proofText(record.provenance.habInstance),
});

/**
 * One turn's start, as `turn <fields>` with the actor's three ids.
 *
 * A turn start is not a decision, so it is not an `access` line and `ahpd audit`
 * does not count it as unreadable.
 */
export const formatTurnLine = (record: ActorRecord, fields: Readonly<Record<string, string | undefined>>): string => {
  const said = Object.entries({ ...fields, ...actorFields(record), ...habFields(record) })
    .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '')
    .map(([name, value]) => `${name}=${spellValue(value)}`)
    .join(' ');
  return said === '' ? 'turn' : `turn ${said}`;
};

/**
 * Write one decision to the host log: a refusal at `warn`, an allow at `info`.
 *
 * Written before the caller answers, and never throws: a log that fails must not
 * change what the client is told.
 */
export const accessLine = (
  log: Logger | undefined,
  decision: AccessDecision,
  who: ActorRecord,
  fields: Readonly<Record<string, string | undefined>>,
): void => {
  if (log === undefined) return;
  try { log(formatAccessLine(decision, { ...actorFields(who), ...fields }), decision === 'deny' ? 'warn' : 'info'); }
  catch { /* the answer to the client does not depend on the log */ }
};
