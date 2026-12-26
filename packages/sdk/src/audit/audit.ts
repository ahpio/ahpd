/**
 * The host's audit store, and the command that reads it.
 *
 * `fileAudit` is the store: one JSON line per record, in one file per month,
 * as `fileUsage` keeps usage. `auditMethods` serves `x-ahpd/audit/list` over
 * whichever store the host holds, so a plugin that replaces the store with
 * `registerAudit` is read through the same command.
 */

import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { ownerOfPrincipal } from '../utils/values.js';
import type { Audit, AuditFilter, AuditPage, AuditRecord, AuditSelf } from '../types/audit.js';
import type { PluginMethod } from '../types/plugin.js';
import type { Grant, Principal } from '../types/users.js';
import type { ActionCaller } from '../types/connectors.js';

/** The file a month's records are kept in. */
const FILE = /^(\d{4}-\d{2})\.jsonl$/u;

/** A bare date, which a filter reads as a whole day. */
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** How many records a page holds when the filter says nothing. */
const PAGE = 100;

/** How many records a page holds at most. */
const MOST = 500;

/** How long an error is kept, in characters. */
const ERROR_LIMIT = 500;

/** The months of files the default store keeps, when nothing says otherwise. */
export const AUDIT_KEEP_MONTHS = 6;

/** The grant that reads every audit record. In no group, so `*:read` does not hold it. */
export const AUDIT_GRANT: Grant = 'audit:all';

/**
 * The grant that reads a caller's own audit records: their own acts, and the
 * acts of what is theirs. In the read group, and every built-in role holds it.
 */
export const AUDIT_SELF_GRANT: Grant = 'audit:self';

/** Whether one record is the caller's own, as `audit:self` reads it. */
export const isOwnRecord = (record: AuditRecord, self: AuditSelf): boolean =>
  record.actor?.owner === self.owner || (self.person !== undefined && record.actor?.person === self.person);

/** An error as a record keeps it: at most 500 characters. */
export const auditError = (message: string): string =>
  (message.length > ERROR_LIMIT ? message.slice(0, ERROR_LIMIT) : message);

/** The UTC month of an instant, as `YYYY-MM`. */
const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

/** The month `count` months before `month`, as `YYYY-MM`. */
const monthsBefore = (month: string, count: number): string => {
  const [year, number] = month.split('-').map(Number) as [number, number];
  const index = year * 12 + (number - 1) - count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
};

/** An instant as UTC ISO, or nothing when it is not one. */
const instant = (value: string): string | undefined => {
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
};

export interface FileAuditOptions {
  /** The folder the month files go in. The daemon gives `<configDir>/audit`. */
  folder: string;
  /**
   * How many months of files are kept: the current month and the ones before
   * it. `0` keeps every file. Absent is 6.
   */
  keepMonths?: number;
  /** The clock, for a test. */
  now?(): Date;
  /** Somewhere to say that a record could not be kept or a line could not be read. */
  onProblem?(message: string): void;
}

/**
 * Audit records in JSON lines, one file per month, at mode `0600`.
 *
 * Append-only: a record is written once and never edited. Every append is
 * chained behind the one before it, so two records written at once cannot
 * interleave into one line. A read goes through no queue, because one append
 * writes a whole line.
 *
 * A month file older than `keepMonths` is removed when the store is made and
 * when a record lands in a new month.
 */
export function fileAudit(options: FileAuditOptions): Audit {
  const folder = options.folder;
  const keep = options.keepMonths ?? AUDIT_KEEP_MONTHS;
  const now = options.now ?? (() => new Date());
  const told = (message: string): void => { options.onProblem?.(message); };

  try { mkdirSync(folder, { recursive: true, mode: 0o700 }); }
  catch (error) { told(`Could not make ${folder} for audit records: ${error instanceof Error ? error.message : String(error)}`); }

  /** Every month file, oldest first. */
  const files = (): string[] => {
    let names: string[];
    try { names = readdirSync(folder); }
    catch { return []; }
    return names.filter((name) => FILE.test(name)).sort();
  };

  /** The month the last removal ran for, so a removal runs once a month. */
  let pruned: string | undefined;

  /** Remove the month files older than `keep` months before `month`. */
  const prune = (month: string): void => {
    pruned = month;
    if (keep <= 0) return;
    const oldest = monthsBefore(month, keep - 1);
    for (const name of files()) {
      if (name.slice(0, 7) >= oldest) continue;
      try { rmSync(join(folder, name), { force: true }); }
      catch (error) { told(`Could not remove audit file ${name}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  };

  prune(monthOf(now()));

  /** The queue every append is chained behind, kept on its settled tail. */
  let queue: Promise<void> = Promise.resolve();

  /** One month file's records, each with its line, skipping a line that is not a record. */
  const recordsIn = (name: string): { line: number; record: AuditRecord }[] => {
    let text: string;
    try { text = readFileSync(join(folder, name), 'utf8'); }
    catch (error) { told(`Could not read audit file ${name}: ${error instanceof Error ? error.message : String(error)}`); return []; }
    const out: { line: number; record: AuditRecord }[] = [];
    for (const [index, line] of text.split('\n').entries()) {
      if (line.trim() === '') continue;
      let record: unknown;
      try { record = JSON.parse(line); }
      catch { told(`Skipping line ${String(index + 1)} of audit file ${name}: it is not JSON.`); continue; }
      if (typeof record !== 'object' || record === null || typeof (record as AuditRecord).at !== 'string') {
        told(`Skipping line ${String(index + 1)} of audit file ${name}: it is not an audit record.`);
        continue;
      }
      out.push({ line: index, record: record as AuditRecord });
    }
    return out;
  };

  return {
    append: (record) => {
      const run = queue.then(() => {
        const at = instant(record.at);
        if (at === undefined) {
          told(`Not keeping an audit record with no readable time: ${String(record.at)}`);
          return;
        }
        const month = at.slice(0, 7);
        if (pruned === undefined || month > pruned) prune(month);
        const file = join(folder, `${month}.jsonl`);
        try { appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 }); }
        catch (error) { told(`Could not write ${file}: ${error instanceof Error ? error.message : String(error)}`); }
      });
      queue = run.then(() => {}, () => {});
      return run;
    },
    list: async (filter) => {
      const limit = Math.min(Math.max(1, Math.floor(filter.limit ?? PAGE)), MOST);
      const from = filter.from === undefined ? undefined : DATE.test(filter.from) ? filter.from : instant(filter.from);
      const untilDay = filter.until !== undefined && DATE.test(filter.until) ? filter.until : undefined;
      const until = filter.until === undefined || untilDay !== undefined ? undefined : instant(filter.until);
      const [afterMonth, afterLine] = cursorOf(filter.cursor);
      const found: AuditRecord[] = [];
      let next: string | undefined;
      // The line of the last record put on the page, which the next page starts before.
      let lastMonth = '';
      let lastLine = 0;
      for (const name of files().reverse()) {
        const month = name.slice(0, 7);
        if (afterMonth !== undefined && month > afterMonth) continue;
        if (from !== undefined && month < from.slice(0, 7)) break;
        if (untilDay !== undefined && month > untilDay.slice(0, 7)) continue;
        if (until !== undefined && month > until.slice(0, 7)) continue;
        for (const { line, record } of recordsIn(name).reverse()) {
          if (month === afterMonth && afterLine !== undefined && line >= afterLine) continue;
          if (!matches(record, filter, from, until, untilDay)) continue;
          if (found.length === limit) {
            next = `${lastMonth}:${String(lastLine)}`;
            break;
          }
          found.push(record);
          lastMonth = month;
          lastLine = line;
        }
        if (next !== undefined) break;
      }
      const page: AuditPage = { records: found };
      if (next !== undefined) page.next = next;
      return page;
    },
  };
}

/** A cursor as its month and line, or nothing when there is none. */
const cursorOf = (cursor: string | undefined): [string | undefined, number | undefined] => {
  if (cursor === undefined) return [undefined, undefined];
  const match = /^(\d{4}-\d{2}):(\d+)$/u.exec(cursor);
  if (match === null) throw new RpcError(INVALID_PARAMS, 'cursor is not one this store gave');
  return [match[1], Number(match[2])];
};

/** Whether one record is one the filter asks for. */
const matches = (
  record: AuditRecord,
  filter: AuditFilter,
  from: string | undefined,
  until: string | undefined,
  untilDay: string | undefined,
): boolean => {
  const at = instant(record.at);
  if (at === undefined) return false;
  if (from !== undefined && at < from) return false;
  if (until !== undefined && at > until) return false;
  if (untilDay !== undefined && at.slice(0, 10) > untilDay) return false;
  if (filter.kind !== undefined && record.kind !== filter.kind) return false;
  if (filter.connector !== undefined && record.connector !== filter.connector) return false;
  if (filter.adapter !== undefined && record.adapter !== filter.adapter) return false;
  if (filter.action !== undefined && record.action !== filter.action) return false;
  if (filter.actor !== undefined && record.actor?.owner !== filter.actor && record.actor?.person !== filter.actor) return false;
  if (filter.self !== undefined && !isOwnRecord(record, filter.self)) return false;
  return true;
};

/** A string param, or nothing; anything else is refused naming the param. */
const textParam = (params: Record<string, unknown>, name: string): string | undefined => {
  const value = params[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value === '') throw new RpcError(INVALID_PARAMS, `x-ahpd/audit/list takes ${name} as a string`);
  return value;
};

/**
 * The audit command, by name.
 *
 * | Command | Params | Answers |
 * | --- | --- | --- |
 * | `x-ahpd/audit/list` | `from?`, `until?`, `kind?`, `connector?`, `adapter?`, `action?`, `actor?`, `limit?`, `cursor?` | `{ records, next? }`, newest first |
 *
 * `audit:all` reads every record, and nobody holds it unless a role names it.
 * `audit:self`, which every built-in role holds, reads the caller's own: the
 * records whose actor person is them or whose actor owner is `user:<id>`, as
 * their bots' and their scheduled calls' are. A team's records are not among
 * them. The store is read when the command is sent, so a store a plugin
 * brought is the one read.
 */
export const auditMethods = (store: () => Audit | undefined): Record<string, PluginMethod> => ({
  'x-ahpd/audit/list': {
    grant: AUDIT_SELF_GRANT,
    // A role that names `audit:all` and not `audit:self` still reads every record.
    authorize: async (_params, reader) => reader.can(AUDIT_GRANT),
    describe: () => ({ title: 'Audit records', description: 'What was done through this host, newest first: every record with audit:all, and your own with audit:self.' }),
    handle: async (params, reader) => {
      const audit = store();
      if (audit === undefined) return { records: [] } satisfies AuditPage;
      const limit = params.limit;
      if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1)) {
        throw new RpcError(INVALID_PARAMS, 'x-ahpd/audit/list takes limit as a whole number of 1 or more');
      }
      const filter: AuditFilter = {};
      for (const name of ['from', 'until', 'kind', 'connector', 'adapter', 'action', 'actor', 'cursor'] as const) {
        const value = textParam(params, name);
        if (value !== undefined) filter[name] = value;
      }
      if (limit !== undefined) filter.limit = limit;
      // No reader is a host with no users directory, whose one caller is its operator.
      const self = reader === undefined || reader.can(AUDIT_GRANT) ? undefined : selfOf(reader);
      if (self === undefined) return await audit.list(filter);
      filter.self = self;
      const page = await audit.list(filter);
      // Checked again, so a store that does not know `self` answers no other person's record.
      return { ...page, records: page.records.filter((record) => isOwnRecord(record, self)) } satisfies AuditPage;
    },
  },
});

/** Whose records a caller reads with `audit:self`: a person's id and owner, or a plugin's owner. */
const selfOf = (reader: Principal): AuditSelf => (reader.plugin !== undefined
  ? { owner: ownerOfPrincipal(reader) }
  : { owner: ownerOfPrincipal(reader), person: reader.id });

/** How many target ids one record keeps at most. */
export const TARGETS_KEPT = 50;

/** How long one target id is kept, in characters. */
export const TARGET_LENGTH = 200;

/** What `actionAuditRecord` is built from. */
export interface ActionAuditFacts {
  id: string;
  adapter: string;
  action: string;
  ok: boolean;
  ms: number;
  targets: readonly string[];
  /** The caller the call carried, when it carried one. */
  caller?: ActionCaller;
  /** The reader the channel checked, which names the actor when the call carried no caller. */
  reader?: Pick<Principal, 'id' | 'plugin'> | undefined;
  effect?: AuditRecord['effect'];
  error?: string;
}

/**
 * The audit record of one action call.
 *
 * The actor is the caller's owner and person. A call that carried no caller
 * is the host's own, or the reader's where the channel checked one.
 */
export const actionAuditRecord = (facts: ActionAuditFacts): AuditRecord => {
  const caller = facts.caller;
  const actor: AuditRecord['actor'] = caller === undefined
    ? (facts.reader === undefined ? { owner: 'host' } : { owner: ownerOfPrincipal(facts.reader), person: facts.reader.id })
    : {
      ...(caller.owner === undefined ? {} : { owner: caller.owner }),
      ...(caller.person === undefined ? {} : { person: caller.person }),
    };
  return {
    at: new Date().toISOString(),
    kind: 'action',
    actor,
    via: caller?.via ?? 'host',
    ...(caller?.plugin === undefined ? {} : { plugin: caller.plugin }),
    ...(caller?.session === undefined ? {} : { session: caller.session }),
    ...(caller?.chat === undefined ? {} : { chat: caller.chat }),
    ...(caller?.toolCall === undefined ? {} : { toolCall: caller.toolCall }),
    connector: facts.id,
    adapter: facts.adapter,
    action: facts.action,
    ...(facts.effect === undefined ? {} : { effect: facts.effect }),
    ...(facts.targets.length === 0 ? {} : { targets: [...facts.targets] }),
    ok: facts.ok,
    ...(facts.error === undefined ? {} : { error: auditError(facts.error) }),
    ms: facts.ms,
  };
};
