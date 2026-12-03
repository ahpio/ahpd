/**
 * `ahpd audit`: read the access decisions the daemon wrote down.
 *
 * Each access decision the host makes is one line in `daemon.log`: `access
 * <allow|deny> actor=... <fields>`, written by the SDK's `accessLine`. This
 * command reads those lines back, from the log and from the file a start moved
 * aside, and answers them by actor, decision, resource and time. It is
 * read-only and needs no running daemon: the log outlives the process that
 * wrote it.
 *
 * The shape of a line is `@ahpd/sdk`'s `parseAccessLine`, the same code the
 * writers format with, so a reader never spells the format its own way.
 */

import { readFileSync } from 'node:fs';
import { isAbsolute, normalize, sep } from 'node:path';
import { output } from '@cofold/commands';
import type { Command, Output, Registry } from '@cofold/commands';
import { formatAccessLine, parseAccessLine } from '@ahpd/sdk';
import type { AccessDecision, AccessRecord } from '@ahpd/sdk';
import { daemonLog } from '../config.js';
import { conflict, stop } from './options.js';

/** What one read was given, after the flags were read as their own shapes. */
interface Filters {
  readonly actor: string | undefined;
  readonly decision: AccessDecision | undefined;
  readonly resource: string | undefined;
  readonly since: Date | undefined;
  readonly limit: number | undefined;
}

/** What the log answered: the decisions, and what could not be read out of it. */
interface AuditRead {
  readonly records: readonly AccessRecord[];
  readonly files: readonly { path: string; lines: number }[];
  readonly accessLines: number;
  readonly unreadable: readonly string[];
  readonly unknownActor: number;
  readonly timeless: number;
  readonly filteredOut: number;
}

const DURATION = /^(\d+)(s|m|h|d)$/u;
const UNIT: Readonly<Record<string, number>> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** The moment `--since` names: a span back from now, or a date. */
export const sinceOf = (said: string, now: number): Date => {
  const span = DURATION.exec(said);
  if (span !== null) return new Date(now - Number(span[1]) * (UNIT[span[2] ?? ''] ?? 0));
  const at = new Date(said);
  if (Number.isNaN(at.getTime())) stop(`--since ${said} is not a span or a date; write 10m, 2h, 1d, or 2026-12-01T00:00:00Z`);
  return at;
};

/** Whether `path` is `folder` or under it, on segment boundaries. */
const under = (path: string, folder: string): boolean => {
  const one = normalize(path);
  const parent = normalize(folder);
  return one === parent || one.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
};

/**
 * Whether one decision's `resource` names what `--resource` asked for.
 *
 * An absolute path asks for itself and what is under it, by segment; anything
 * else is a URI or a name, compared exactly as written.
 */
const reaches = (fields: Readonly<Record<string, string>>, asked: string): boolean => {
  const said = fields['resource'];
  if (said === undefined) return false;
  if (said === asked) return true;
  return isAbsolute(asked) && isAbsolute(said) && under(said, asked);
};

const filtersSaid = (filters: Filters): string => {
  const said = [
    ...(filters.actor === undefined ? [] : [`actor=${filters.actor}`]),
    ...(filters.decision === undefined ? [] : [`decision=${filters.decision}`]),
    ...(filters.resource === undefined ? [] : [`resource=${filters.resource}`]),
    ...(filters.since === undefined ? [] : [`since=${filters.since.toISOString()}`]),
    ...(filters.limit === undefined ? [] : [`limit=${String(filters.limit)}`]),
  ];
  return said.length === 0 ? 'none' : said.join(', ');
};

/** One decision as the plain reading prints it: the log's stamp, then the line. */
const lineOf = (record: AccessRecord): string => {
  const { actor: written, ...rest } = record.fields;
  const line = formatAccessLine(record.decision, { actor: written ?? 'unknown', ...rest });
  return record.stamp === undefined ? line : `${record.stamp} ${line}`;
};

/** One decision as the JSON reading prints it: one flat object per line. */
const jsonOf = (record: AccessRecord): string => {
  const { actor: written, ...rest } = record.fields;
  return JSON.stringify({
    ...(record.at === undefined ? {} : { at: record.at.toISOString() }),
    ...(record.level === undefined ? {} : { level: record.level }),
    decision: record.decision,
    actor: written ?? 'unknown',
    ...rest,
  });
};

/** The files a read looks in, oldest first, so the answer is in the order it happened. */
const filesRead = (): { path: string; text: string }[] => {
  const log = daemonLog();
  const read: { path: string; text: string }[] = [];
  for (const path of [`${log}.1`, log]) {
    try { read.push({ path, text: readFileSync(path, 'utf8') }); }
    catch (error) {
      // The moved-aside log is optional: a daemon whose log never outgrew the limit has none.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      stop(`audit cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (read.length === 0) conflict(`No daemon log at ${log} or ${log}.1, so no access decision was ever written here.`);
  return read;
};

/** Every decision in those files, in the order written, filtered by what the flags asked. */
const readAudit = (filters: Filters): AuditRead => {
  const files: { path: string; lines: number }[] = [];
  const records: AccessRecord[] = [];
  const unreadable: string[] = [];
  let accessLines = 0;
  let unknownActor = 0;
  let timeless = 0;
  let filteredOut = 0;
  for (const source of filesRead()) {
    const lines = source.text.split('\n');
    files.push({ path: source.path, lines: lines.at(-1) === '' ? lines.length - 1 : lines.length });
    for (const line of lines) {
      if (line === '') continue;
      const read = parseAccessLine(line);
      if (read === undefined) continue;
      accessLines += 1;
      if (!read.ok) { unreadable.push(read.problem); continue; }
      const record = read.record;
      if ((record.fields['actor'] ?? '') === '') unknownActor += 1;
      if (filters.since !== undefined) {
        if (record.at === undefined) { timeless += 1; continue; }
        if (record.at.getTime() < filters.since.getTime()) { filteredOut += 1; continue; }
      }
      if (filters.actor !== undefined && (record.fields['actor'] ?? 'unknown') !== filters.actor) { filteredOut += 1; continue; }
      if (filters.decision !== undefined && record.decision !== filters.decision) { filteredOut += 1; continue; }
      if (filters.resource !== undefined && !reaches(record.fields, filters.resource)) { filteredOut += 1; continue; }
      records.push(record);
    }
  }
  // A start moves the log aside and writes a new one, so the two files together are in time order.
  const kept = filters.limit === undefined ? records : records.slice(-filters.limit);
  return { records: kept, files, accessLines, unreadable, unknownActor, timeless, filteredOut: filteredOut + records.length - kept.length };
};

/** What the note says about a read: what it looked in, what it was asked, and every line it could not show. */
const noteOf = (read: AuditRead, filters: Filters): string => {
  const files = read.files.map((file) => `${file.path} (${String(file.lines)} lines)`).join(', ');
  const said = [
    read.records.length === 0
      ? `no access decision matched${read.filteredOut === 0 ? '' : ` (${String(read.filteredOut)} line(s) did not)`}.`
      : `${String(read.records.length)} decision(s) matched.`,
    `Read ${files}; ${String(read.accessLines)} access line(s); filters: ${filtersSaid(filters)}.`,
    ...(read.unknownActor === 0 ? [] : [`${String(read.unknownActor)} line(s) carried no actor and print as actor=unknown.`]),
    ...(read.timeless === 0 ? [] : [`${String(read.timeless)} line(s) carried no time and were left out of --since.`]),
    ...(read.unreadable.length === 0 ? [] : [`${String(read.unreadable.length)} access line(s) could not be read and are not shown: ${read.unreadable[0] ?? ''}`]),
  ];
  return `ahpd audit: ${said.join(' ')}`;
};

export const declareAudit = (registry: Registry<object>): Command => registry.action({
  id: 'daemon.audit',
  summary: 'Read the access decisions the daemon wrote down',
  description: 'Reads the allow and deny lines in daemon.log and the file a start moved aside, one per access decision, and answers them by actor, decision, resource and time. Read-only, and no running daemon is needed. --json writes one object per line.',
  surfaces: { cli: { pattern: ['audit'] } },
  effect: 'read',
  scopes: ['config:read'],
  input: {
    actor: { type: 'string', description: 'Only decisions about this actor, by the id the line names. `unknown` answers a line with no actor.' },
    decision: { type: 'string', description: 'Only `allow` or only `deny` decisions.' },
    resource: { type: 'string', description: 'Only decisions about this resource: an absolute path covers itself and what is under it; any other value matches exactly as written.' },
    since: { type: 'string', description: 'Only decisions at or after this moment: 10m, 2h, 1d, or an ISO date like 2026-12-01T00:00:00Z.' },
    limit: { type: 'integer', description: 'Only the newest N decisions that matched.' },
  },
  run: (context): Output | void => {
    const since = context.optional<string>('since');
    const limit = context.optional<number>('limit');
    const decision = context.optional<string>('decision');
    if (limit !== undefined && limit <= 0) stop(`--limit takes a positive count of decisions; it was given ${String(limit)}`);
    if (decision !== undefined && decision !== 'allow' && decision !== 'deny') stop(`--decision takes allow or deny; it was given ${decision}`);
    const filters: Filters = {
      actor: context.optional<string>('actor'),
      decision: decision as AccessDecision | undefined,
      resource: context.optional<string>('resource'),
      since: since === undefined ? undefined : sinceOf(since, Date.now()),
      limit,
    };
    const read = readAudit(filters);
    if (read.records.length === 0 || read.unknownActor > 0 || read.timeless > 0 || read.unreadable.length > 0) context.error(noteOf(read, filters));
    // One object per line, because the answer goes to a pipe.
    if (context.globals['json'] === true) {
      if (read.records.length > 0) context.write(`${read.records.map(jsonOf).join('\n')}\n`);
      return;
    }
    return output(read.records.map(lineOf), `${read.records.map((record) => `${lineOf(record)}\n`).join('')}`);
  },
});
