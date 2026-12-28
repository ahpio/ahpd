/**
 * What the host keeps about the acts done through it, as records.
 *
 * A record is not a line of log text: it is read back, filtered and counted.
 * The first kind is `action`, one record for each connector action call, on
 * every path a call can take. A record holds no secret, no token and none of
 * the call's input: who, where, what, the ids the adapter named, and the
 * outcome.
 */

import type { ActionEffect } from './connectors.js';

/**
 * The path a call came in through.
 *
 * `session` is a tool a session's agent called, `mcp` a tool a person called
 * at `/mcp`, and `plugin` a tool a plugin ran through `toolsFor`, as a flow
 * does. `channel` is a tool a person called in a session over its `mcp://`
 * channel, as an MCP App's View does. `automation` and `bot` are kept for the paths that name themselves
 * that way. `host` is a call made by the host itself, with no caller behind it.
 * A value this version does not know is kept as it is.
 */
export type AuditVia = 'session' | 'mcp' | 'channel' | 'plugin' | 'automation' | 'bot' | 'host' | (string & {});

/** Whose work one act was. */
export interface AuditActor {
  /**
   * Who the work belongs to: `user:<id>`, `team:<team>`, `root:<host>`,
   * `plugin:<name>`, or `host` for the daemon's own work.
   */
  owner?: string;
  /** The person who acted, when one did: a person's id, or `host`. */
  person?: string;
}

/** One act, as the audit store keeps it. */
export interface AuditRecord {
  /** When the act ended, as an ISO time. */
  at: string;
  /** What kind of act it was: `action` now. */
  kind: 'action' | (string & {});
  /** Whose work it was. */
  actor: AuditActor;
  /** The path the call came in through. */
  via: AuditVia;
  /** The plugin that made the call, on `via: 'plugin'`. */
  plugin?: string;
  /** The session channel URI the call was made in, when a session made it. */
  session?: string;
  /** The chat channel URI the call was made from, when a session made it. */
  chat?: string;
  /** The call's own id, when the backend named it. */
  toolCall?: string;
  /** The connector the action ran on, by id. */
  connector: string;
  /** The connector's adapter. Empty when the call was refused before the connector was found. */
  adapter: string;
  /** The action's name. */
  action: string;
  /** What the action does to the world, when its capability says. */
  effect?: ActionEffect;
  /** The ids the adapter named, such as a comment id or a media id. */
  targets?: string[];
  /** Whether the call succeeded. */
  ok: boolean;
  /** Why it failed, cut to 500 characters. */
  error?: string;
  /** How long the call took, in milliseconds. */
  ms: number;
}

/** Whose records a caller with `audit:self` reads. */
export interface AuditSelf {
  /** Their owner: `user:<id>` for a person, `plugin:<name>` for a plugin. */
  owner: string;
  /** Their id, for a person. */
  person?: string;
}

/** What one read of the audit store asks for. Every field narrows; none is required. */
export interface AuditFilter {
  /** The earliest `at`, as a date or an ISO time, inclusive. */
  from?: string;
  /** The latest `at`, as a date or an ISO time, inclusive. A bare date covers its whole day. */
  until?: string;
  /** Only this kind. */
  kind?: string;
  /** Only this connector, by id. */
  connector?: string;
  /** Only this adapter. */
  adapter?: string;
  /** Only this action. */
  action?: string;
  /** Only records whose actor's owner or person is this. */
  actor?: string;
  /**
   * Only the records of one caller's own: those whose actor owner is
   * `owner`, or whose actor person is `person`.
   *
   * `x-ahpd/audit/list` sets it for a caller that holds `audit:self` and not
   * `audit:all`, and checks each record again, so a store that does not know
   * this field answers fewer records on a page and never more.
   */
  self?: AuditSelf;
  /** How many records one page holds: 100 by default, 500 at most. */
  limit?: number;
  /** Where the page starts: the `next` of the page before. */
  cursor?: string;
}

/** One page of records, newest first. */
export interface AuditPage {
  /** The records, newest first. */
  records: AuditRecord[];
  /** The cursor of the next, older page. Absent on the last page. */
  next?: string;
}

/**
 * Where the host keeps its audit records.
 *
 * `fileAudit` keeps them in monthly JSON lines files, and a plugin replaces it
 * with `registerAudit(store, 'replace')`, as a database store does.
 */
export interface Audit {
  /** Keep one record. A store that cannot keeps nothing and does not throw. */
  append(record: AuditRecord): Promise<void>;
  /** One page of the records the filter matches, newest first. */
  list(filter: AuditFilter): Promise<AuditPage>;
}
