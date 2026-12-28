/**
 * What a platform exchanged for a message, kept for the inbox's raw view.
 *
 * A platform plugin hands the vendor's payload with an event (`raw` on a message, an echo, a
 * status or a reaction) and with the answer of a send. The hub keeps it beside the message, cut
 * to a size, and drops it after an age. A plugin hands only what the vendor sent in a body:
 * never request headers, tokens or URLs that carry one.
 */

/** Which payloads are kept: none, what the platform sent us, or that and the answers to our sends. */
export type RawKeep = 'off' | 'incoming' | 'all';

/** The `raw` option of `@ahpd/messaging`. */
export interface RawOptions {
  /** Which payloads are kept (default `all`). */
  keep: RawKeep;
  /** The most bytes one payload keeps, as JSON; a larger one is kept cut (default 16 KiB). */
  maxBytes: number;
  /** Days a payload is kept; the message stays when its payloads go. Kept forever when unset. */
  maxAgeDays?: number;
}

export const RAW_DEFAULTS: RawOptions = { keep: 'all', maxBytes: 16 * 1024 };

/** The fewest bytes a cap may be, so a cut payload still shows its ids. */
const MIN_BYTES = 256;

/** The most payloads one message keeps: its own, and the latest statuses and reactions after it. */
export const RAW_ENTRIES_PER_MESSAGE = 20;

/** The `raw` option as given, over the defaults; a value of the wrong kind is the default. */
export const rawOptionsOf = (value: unknown): RawOptions => {
  const given = typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const keep = given['keep'] === 'off' || given['keep'] === 'incoming' || given['keep'] === 'all' ? given['keep'] : RAW_DEFAULTS.keep;
  const bytes = given['maxBytes'];
  const maxBytes = typeof bytes === 'number' && Number.isFinite(bytes) ? Math.max(MIN_BYTES, Math.floor(bytes)) : RAW_DEFAULTS.maxBytes;
  const days = given['maxAgeDays'];
  const maxAgeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : undefined;
  return { keep, maxBytes, ...(maxAgeDays === undefined ? {} : { maxAgeDays }) };
};

/** Whether a payload that went this way is kept. */
export const keepsRaw = (options: RawOptions, direction: RawDirection): boolean =>
  options.keep === 'all' || (options.keep === 'incoming' && direction === 'incoming');

/** `incoming`: the platform sent it to us, as a webhook. `outgoing`: the platform's answer to our send. */
export type RawDirection = 'incoming' | 'outgoing';

/** What the payload was: the message itself, its echo, a status, a reaction, or the answer to a send. */
export type RawEventKind = 'message' | 'echo' | 'status' | 'reaction' | 'send';

/** One payload kept for a message. */
export interface RawEntry {
  /** When it was kept (ISO). */
  at: string;
  direction: RawDirection;
  event: RawEventKind;
  /** The payload as the platform sent it, when it fit. */
  payload?: unknown;
  /** The payload's JSON, cut to the cap, when it did not fit. */
  text?: string;
  /** Set when the payload was cut. */
  cut?: true;
  /** The payload's size as JSON, in bytes, before any cut. */
  bytes: number;
}

/** The payloads kept for one message (`messaging-raw` record). */
export interface RawRecord {
  id: string;
  messageId: string;
  conversationId: string;
  entries: RawEntry[];
}

/** One payload as it is kept: whole when it fits the cap, else its JSON cut to the cap. */
export const rawEntryOf = (
  payload: unknown,
  direction: RawDirection,
  event: RawEventKind,
  maxBytes: number,
  at: string = new Date().toISOString(),
): RawEntry | undefined => {
  let json: string | undefined;
  try { json = JSON.stringify(payload); }
  catch { return undefined; }
  if (json === undefined) return undefined;
  const whole = Buffer.from(json, 'utf8');
  if (whole.byteLength <= maxBytes) return { at, direction, event, payload, bytes: whole.byteLength };
  // A cut in the middle of a character leaves a replacement character, which is dropped.
  const text = whole.subarray(0, maxBytes).toString('utf8').replace(/�+$/, '');
  return { at, direction, event, text, cut: true, bytes: whole.byteLength };
};

/** The entries younger than the age limit, or all of them when there is none. */
export const freshEntries = (entries: readonly RawEntry[], maxAgeDays: number | undefined, now: number = Date.now()): RawEntry[] => {
  if (maxAgeDays === undefined) return [...entries];
  const since = now - maxAgeDays * 86_400_000;
  return entries.filter((one) => Date.parse(one.at) >= since);
};

/** The entries with one more, the first kept and the latest after it, at most `RAW_ENTRIES_PER_MESSAGE`. */
export const withEntry = (entries: readonly RawEntry[], entry: RawEntry): RawEntry[] => {
  const next = [...entries, entry];
  if (next.length <= RAW_ENTRIES_PER_MESSAGE) return next;
  return [next[0]!, ...next.slice(next.length - (RAW_ENTRIES_PER_MESSAGE - 1))];
};
