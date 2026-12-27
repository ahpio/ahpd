/**
 * How many calls each key made over a window of any length.
 *
 * The minute meter in `minute.ts` sums what a pool used in the minute of the
 * clock. A vendor's rate limit is counted over a window that slides and has
 * its own length: 100 sends a second, 50 likes in 5 seconds, 750 replies an
 * hour. This limiter keeps the time of each call a key made in the window, so
 * a call is refused when the window already holds the limit, and the answer
 * says how long until one more fits.
 *
 * It is in memory, so a restart clears it, and a second daemon keeps its own.
 * A key holds at most `limit` times for each window it is asked about.
 */

/** One limit: at most `limit` calls in any `windowMs`. */
export interface LimitRule {
  /** The most calls the window holds. */
  limit: number;
  /** The window's length, in milliseconds. */
  windowMs: number;
}

/** What `take` answers. */
export interface LimitAnswer {
  /** Whether the call fits, and was counted. */
  ok: boolean;
  /** The calls in the window, this one included when it fit. */
  used: number;
  /** How long until one more call fits, in milliseconds. Zero when it fits now. */
  retryAfterMs: number;
}

/** Calls counted per key, each over the windows its rules name. */
export interface Limiter {
  /**
   * Count one call of `key` against every rule, or refuse it.
   *
   * The call is counted only when every rule has room, so a refused call
   * takes nothing from any window.
   */
  take(key: string, rules: LimitRule | readonly LimitRule[], at?: number): LimitAnswer;
  /** What `take` would answer, without counting a call. */
  peek(key: string, rules: LimitRule | readonly LimitRule[], at?: number): LimitAnswer;
  /** Forget every call of `key`. */
  reset(key: string): void;
}

/** A limiter with no calls counted yet. */
export const createLimiter = (clock: () => number = Date.now): Limiter => {
  /** The times of the calls in each key's window, oldest first, by `<windowMs>\u0000<key>`. */
  const held = new Map<string, number[]>();

  const slotOf = (key: string, rule: LimitRule): string => `${String(rule.windowMs)}\u0000${key}`;

  /** The calls still in the window at `at`, with the older ones dropped. */
  const inWindow = (slot: string, rule: LimitRule, at: number): number[] => {
    const times = held.get(slot) ?? [];
    const from = at - rule.windowMs;
    let drop = 0;
    while (drop < times.length && times[drop]! <= from) drop += 1;
    const kept = drop === 0 ? times : times.slice(drop);
    if (kept.length === 0) held.delete(slot);
    else if (drop > 0) held.set(slot, kept);
    return kept;
  };

  const judge = (key: string, rules: readonly LimitRule[], at: number): { answer: LimitAnswer; slots: string[] } => {
    let used = 0;
    let retryAfterMs = 0;
    const slots: string[] = [];
    for (const rule of rules) {
      const slot = slotOf(key, rule);
      slots.push(slot);
      const times = inWindow(slot, rule, at);
      used = Math.max(used, times.length);
      if (times.length >= rule.limit) {
        const freeAt = (times[times.length - rule.limit] ?? at) + rule.windowMs;
        retryAfterMs = Math.max(retryAfterMs, Math.max(freeAt - at, 1));
      }
    }
    return { answer: { ok: retryAfterMs === 0, used, retryAfterMs }, slots };
  };

  const listOf = (rules: LimitRule | readonly LimitRule[]): readonly LimitRule[] =>
    (Array.isArray(rules) ? rules : [rules as LimitRule]).filter((one) => one.limit > 0 && one.windowMs > 0);

  return {
    take: (key, rules, at = clock()) => {
      const list = listOf(rules);
      const { answer, slots } = judge(key, list, at);
      if (!answer.ok) return answer;
      for (const slot of slots) {
        const times = held.get(slot) ?? [];
        times.push(at);
        held.set(slot, times);
      }
      return { ok: true, used: answer.used + 1, retryAfterMs: 0 };
    },
    peek: (key, rules, at = clock()) => judge(key, listOf(rules), at).answer,
    reset: (key) => {
      for (const slot of [...held.keys()]) {
        if (slot.slice(slot.indexOf('\u0000') + 1) === key) held.delete(slot);
      }
    },
  };
};
