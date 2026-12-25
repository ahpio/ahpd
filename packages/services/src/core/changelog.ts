/**
 * Append-only JSONL audit log for `@ahpd/services` (mode 0600).
 *
 * Records every write, lifecycle verb, secret edit, missing-binding refusal,
 * `accept`, and `daemon-reload` that loaded drifted units — naming keys and
 * `$secret` references, never secret values.
 */

import { appendFileSync, chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRecord, secretRef } from '@ahpd/sdk';
import type { OperationCaller } from '@ahpd/sdk';

const OWNER_ONLY = 0o600;

export interface ChangeLogActor {
  owner?: string;
  id?: string;
  actor?: string;
  subject?: string;
  delegationId?: string;
}

export interface ChangeLogEntry {
  at: string;
  machine: string;
  kind: string;
  service: string;
  operation: string;
  outcome: 'ok' | 'refused' | 'error';
  actor: ChangeLogActor;
  fields?: string[];
  secrets?: string[];
  revision?: string;
  reloadedDriftedUnits?: string[];
  detail?: string;
}

export const actorFromCaller = (caller: OperationCaller | undefined): ChangeLogActor => {
  if (caller === undefined) return { owner: 'root' };
  return {
    ...(caller.owner === undefined ? {} : { owner: caller.owner }),
    ...(caller.id === undefined ? {} : { id: caller.id }),
    ...(caller.actor === undefined ? {} : { actor: caller.actor }),
    ...(caller.subject === undefined ? {} : { subject: caller.subject }),
    ...(caller.delegationId === undefined ? {} : { delegationId: caller.delegationId }),
  };
};

/** Extract every secret reference name from an `env` or `settings.values` object (never values). */
export const secretNamesIn = (record: Record<string, unknown> | undefined): string[] => {
  if (record === undefined) return [];
  const names = new Set<string>();
  const scan = (val: unknown): void => {
    const ref = secretRef(val);
    if (ref !== undefined) { names.add(ref); return; }
    if (Array.isArray(val)) { for (const one of val) scan(one); return; }
    if (isRecord(val)) { for (const one of Object.values(val)) scan(one); }
  };
  scan(record['env']);
  const settings = isRecord(record['settings']) ? record['settings'] : undefined;
  if (settings !== undefined) scan(settings['values']);
  return [...names].sort();
};

export interface ChangeLog {
  readonly path: string;
  append(entry: Omit<ChangeLogEntry, 'at' | 'machine'>): void;
}

/** Create an append-only mode-0600 JSONL change log. */
export function createChangeLog(filePath: string, machine: string): ChangeLog {
  const ensure = (): void => {
    mkdirSync(dirname(filePath), { recursive: true });
    if (!existsSync(filePath)) {
      appendFileSync(filePath, '', { mode: OWNER_ONLY });
    }
    try { chmodSync(filePath, OWNER_ONLY); } catch { /* Windows ignores POSIX chmod */ }
  };

  return {
    path: filePath,
    append(entry) {
      ensure();
      const line: ChangeLogEntry = {
        at: new Date().toISOString(),
        machine,
        ...entry,
      };
      appendFileSync(filePath, `${JSON.stringify(line)}\n`, { mode: OWNER_ONLY });
    },
  };
}
