/**
 * The ids a plugin has seen, each kept for a set time.
 *
 * A webhook sender retries a delivery it thinks failed, and a delivery can come
 * twice. A plugin keeps the id of each event in a collection of its records and
 * drops a second one. An id older than `keepMs` is dropped from the collection,
 * so the collection does not grow with every event the plugin ever saw.
 */

import { createHash } from 'node:crypto';
import type { RecordCollection } from '../types/records.js';

/** How long an id is kept, and how often the old ones are dropped. */
export interface SeenIdsOptions {
  /** How long an id is kept, in milliseconds. */
  keepMs: number;
  /** How often the collection is swept for old ids, in milliseconds. A tenth of `keepMs`, at most one hour, unless said. */
  sweepMs?: number;
  /** The clock, for a test. */
  now?: () => number;
}

/** The ids one collection holds. */
export interface SeenIds {
  /**
   * Keep `id`, and say whether it is new.
   *
   * `true` the first time an id comes within `keepMs`, and `false` after.
   */
  first(id: string): Promise<boolean>;
  /** Whether `id` was seen within `keepMs`, without keeping it. */
  has(id: string): Promise<boolean>;
  /** Drop every id older than `keepMs`, and answer how many went. */
  sweep(): Promise<number>;
}

/** The record id an id is kept under: a slug, whatever the id holds. */
const slugOf = (id: string): string => `s${createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 39)}`;

/** Ids kept in `collection` for `keepMs`. */
export const seenIds = (collection: RecordCollection, options: SeenIdsOptions): SeenIds => {
  const now = options.now ?? Date.now;
  const keepMs = options.keepMs;
  const sweepMs = options.sweepMs ?? Math.min(Math.max(Math.floor(keepMs / 10), 1), 3_600_000);
  let swept = now();
  const pending = new Set<string>();

  const fresh = (at: unknown): boolean => typeof at === 'number' && now() - at < keepMs;

  const sweep = async (): Promise<number> => {
    swept = now();
    let gone = 0;
    for (const one of await collection.list()) {
      if (fresh(one['at'])) continue;
      if (await collection.remove(one.id)) gone += 1;
    }
    return gone;
  };

  const has = async (id: string): Promise<boolean> => fresh((await collection.get(slugOf(id)))?.['at']);

  return {
    first: async (id) => {
      const slug = slugOf(id);
      // Two deliveries of one id that arrive together: the second waits for nothing and is not new.
      if (pending.has(slug)) return false;
      pending.add(slug);
      try {
        if (now() - swept >= sweepMs) await sweep();
        if (await has(id)) return false;
        await collection.put({ id: slug, at: now() });
        return true;
      }
      finally {
        pending.delete(slug);
      }
    },
    has,
    sweep,
  };
};
