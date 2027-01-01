/**
 * The sign-ins a host has started and not yet finished, kept for who started them.
 *
 * A person signs in to a service on their own device: they open a page, enter
 * or paste a code, and the host learns it is done. This module holds that wait,
 * whatever it is a sign-in for. A channel starts one with a flow it built, asks
 * for the state to give the client, and later finishes it; the channel decides
 * what a finished sign-in does, and this module never writes a record, a vault
 * or a row.
 *
 * Three flows cover how a sign-in learns it is done:
 *
 * - `poll`: the host asks the vendor every `interval` seconds, as a device-code
 *   sign-in does.
 * - `wait`: a promise the flow keeps, which settles when the person is done, as
 *   a program that holds its own connection does.
 * - `code`: the person pastes a code back, and `exchange` turns it into the
 *   result once.
 *
 * A session belongs to the caller who started it, and only that caller reads
 * it or finishes it: whoever enters a device code signs their own account in.
 * Another caller's finish is refused as not theirs, and the state stays, so a
 * stranger may not burn a sign-in somebody else started.
 * A start the same caller repeats for the same key while it waits answers the
 * same state, so a page that reloaded asks again and gets its code back. A
 * settled sign-in answers the same outcome until its time is over. Nothing here
 * logs or says a code, a handle or a vendor's words; a flow's own `RpcError` is
 * the one message a caller reads.
 */

import { randomBytes } from 'node:crypto';
import { INTERNAL_ERROR, INVALID_PARAMS, RpcError } from '../rpc.js';
import { DENIED } from '../channels/owners.js';

/** What a client shows a person: the page, the code if there is one, and how long it lasts. */
export interface SignInShown {
  /** Where the person signs in. */
  url: string;
  /** The code the person enters there, for a device sign-in. */
  code?: string;
  /** What the vendor said to do, as it said it, for a client that has a place for words. */
  message?: string;
  /** How long the sign-in lasts, in seconds from its start. */
  expires: number;
}

/** One poll's answer: the result, or how long to wait before asking again, in seconds. */
export type SignInStep<R> = { done: R } | { wait: number };

/** How a started sign-in learns it is done. `close` frees what the flow holds, once. */
export type SignInFlow<R> =
  | { kind: 'poll'; shown: SignInShown; interval: number; poll(): Promise<SignInStep<R>>; close?(): void | Promise<void> }
  | { kind: 'wait'; shown: SignInShown; done: Promise<R>; close?(): void | Promise<void> }
  | { kind: 'code'; shown: SignInShown; exchange(code: string): Promise<R>; close?(): void | Promise<void> };

/** What `start` answers: the state the client keeps, and what it shows. */
export interface SignInStarted {
  state: string;
  kind: SignInFlow<unknown>['kind'];
  url: string;
  code?: string;
  message?: string;
  /** Seconds left, counted from now. */
  expires: number;
  /** Whether this answers a sign-in that was already waiting. */
  resumed: boolean;
}

/** Who started a sign-in: a person's key, or nothing for the root connection. */
export type SignInCaller = string | undefined;

/** The sign-ins of one kind of service. */
export interface SignInSessions<R> {
  /**
   * Start a sign-in for `caller` under `key`, or answer the one already waiting.
   *
   * `begin` builds the flow and runs only when none waits. Two starts of one
   * key at once run it once.
   */
  start(caller: SignInCaller, key: string, begin: () => Promise<SignInFlow<R>>): Promise<SignInStarted>;
  /**
   * Wait for the sign-in's outcome, or for a `code` flow, exchange the pasted code.
   *
   * It answers the result or throws the flow's `RpcError`. A state that does
   * not exist is refused as missing, and one that another caller started as
   * not theirs to finish, with `DENIED`, and it stays for its starter.
   */
  finish(caller: SignInCaller, state: string, code?: string): Promise<R>;
  /** What the caller's waiting sign-in under `key` shows, or nothing. */
  shown(caller: SignInCaller, key: string): SignInStarted | undefined;
  /** End every caller's sign-in under `key`, as when the thing they sign in to is removed. */
  drop(key: string): void;
  /** End every sign-in and free what they hold. */
  dispose(): void;
}

/** The most sign-ins one caller keeps; the oldest goes first. */
const KEPT = 10;

type Outcome<R> = { ok: true; value: R } | { ok: false; error: RpcError };

interface Entry<R> {
  state: string;
  key: string;
  caller: SignInCaller;
  flow: SignInFlow<R>;
  expires: number;
  outcome: Outcome<R> | undefined;
  waiting: Array<(outcome: Outcome<R>) => void>;
  timer: ReturnType<typeof setTimeout> | undefined;
  expiry: ReturnType<typeof setTimeout> | undefined;
  exchanging: Promise<Outcome<R>> | undefined;
}

const gone = (): RpcError => new RpcError(INVALID_PARAMS, 'This host has no such sign-in, or it has already finished');
const notYours = (): RpcError => new RpcError(DENIED, 'This sign-in is not yours to finish');
const expired = (): RpcError => new RpcError(INVALID_PARAMS, 'This sign-in has expired; start it again');
const failed = (error: unknown): RpcError => (error instanceof RpcError ? error : new RpcError(INTERNAL_ERROR, 'The sign-in did not finish'));
const slot = (caller: SignInCaller, key: string): string => `${caller === undefined ? '' : `u:${caller}`}\u0000${key}`;

/** A table of sign-ins, for one channel. */
export function createSignInSessions<R>(options: { kept?: number } = {}): SignInSessions<R> {
  const kept = options.kept ?? KEPT;
  const entries = new Map<string, Entry<R>>();
  const byKey = new Map<string, string>();
  const starting = new Map<string, Promise<SignInStarted>>();

  const shownOf = (entry: Entry<R>, resumed: boolean): SignInStarted => ({
    state: entry.state,
    kind: entry.flow.kind,
    url: entry.flow.shown.url,
    ...(entry.flow.shown.code === undefined ? {} : { code: entry.flow.shown.code }),
    ...(entry.flow.shown.message === undefined ? {} : { message: entry.flow.shown.message }),
    expires: Math.max(0, Math.ceil((entry.expires - Date.now()) / 1000)),
    resumed,
  });

  const release = (entry: Entry<R>): void => {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
    const close = entry.flow.close;
    if (close === undefined) return;
    try { void Promise.resolve(close.call(entry.flow)).catch(() => {}); } catch { /* a close that throws frees nothing more */ }
  };

  /** Settle on one outcome: stop polling, free the flow, tell the waiters. It stays until it expires. */
  const settle = (entry: Entry<R>, outcome: Outcome<R>): void => {
    if (entry.outcome !== undefined) return;
    entry.outcome = outcome;
    release(entry);
    for (const done of entry.waiting.splice(0)) done(outcome);
  };

  const forget = (entry: Entry<R>): void => {
    if (entry.expiry !== undefined) clearTimeout(entry.expiry);
    entry.expiry = undefined;
    settle(entry, { ok: false, error: gone() });
    entries.delete(entry.state);
    const place = slot(entry.caller, entry.key);
    if (byKey.get(place) === entry.state) byKey.delete(place);
  };

  const poll = (entry: Entry<R>): void => {
    const flow = entry.flow;
    if (flow.kind !== 'poll' || entry.outcome !== undefined) return;
    entry.timer = undefined;
    void flow.poll().then((step) => {
      if (entry.outcome !== undefined) return;
      if ('done' in step) { settle(entry, { ok: true, value: step.done }); return; }
      schedule(entry, step.wait);
    }, (error: unknown) => { settle(entry, { ok: false, error: failed(error) }); });
  };

  const schedule = (entry: Entry<R>, seconds: number): void => {
    if (entry.outcome !== undefined) return;
    if (!(Number.isFinite(seconds) && seconds > 0)) {
      settle(entry, { ok: false, error: new RpcError(INTERNAL_ERROR, 'The sign-in answered no wait') });
      return;
    }
    entry.timer = setTimeout(() => { poll(entry); }, Math.min(seconds * 1000, Math.max(0, entry.expires - Date.now())));
    entry.timer.unref?.();
  };

  const room = (caller: SignInCaller): void => {
    const mine = [...entries.values()].filter((one) => one.caller === caller);
    while (mine.length >= kept) forget(mine.shift()!);
  };

  const find = (caller: SignInCaller, state: string): Entry<R> => {
    const entry = entries.get(state);
    if (entry === undefined) throw gone();
    if (entry.caller !== caller) throw notYours();
    return entry;
  };

  const begun = async (caller: SignInCaller, key: string, begin: () => Promise<SignInFlow<R>>): Promise<SignInStarted> => {
    const place = slot(caller, key);
    const before = byKey.get(place);
    const held = before === undefined ? undefined : entries.get(before);
    if (held !== undefined) {
      if (held.outcome === undefined) return shownOf(held, true);
      forget(held);
    }
    const flow = await begin();
    room(caller);
    const entry: Entry<R> = {
      state: randomBytes(24).toString('base64url'),
      key,
      caller,
      flow,
      expires: Date.now() + flow.shown.expires * 1000,
      outcome: undefined,
      waiting: [],
      timer: undefined,
      expiry: undefined,
      exchanging: undefined,
    };
    entries.set(entry.state, entry);
    byKey.set(place, entry.state);
    entry.expiry = setTimeout(() => {
      entry.expiry = undefined;
      settle(entry, { ok: false, error: expired() });
      forget(entry);
    }, Math.max(0, flow.shown.expires * 1000));
    entry.expiry.unref?.();
    if (flow.kind === 'wait') {
      flow.done.then((value) => { settle(entry, { ok: true, value }); }, (error: unknown) => { settle(entry, { ok: false, error: failed(error) }); });
    } else if (flow.kind === 'poll') {
      schedule(entry, flow.interval);
    }
    return shownOf(entry, false);
  };

  const start = (caller: SignInCaller, key: string, begin: () => Promise<SignInFlow<R>>): Promise<SignInStarted> => {
    const place = slot(caller, key);
    const running = starting.get(place);
    if (running !== undefined) return running.then((one) => ({ ...one, resumed: true }));
    const made = begun(caller, key, begin).finally(() => { starting.delete(place); });
    starting.set(place, made);
    return made;
  };

  const finish = async (caller: SignInCaller, state: string, code?: string): Promise<R> => {
    const entry = find(caller, state);
    const flow = entry.flow;
    if (flow.kind === 'code' && entry.outcome === undefined) {
      const pasted = typeof code === 'string' ? code.trim() : '';
      if (pasted === '') throw new RpcError(INVALID_PARAMS, 'This sign-in needs the code the page showed');
      // A pasted code is used once; a second finish waits for the first.
      entry.exchanging ??= flow.exchange(pasted).then(
        (value): Outcome<R> => ({ ok: true, value }),
        (error: unknown): Outcome<R> => ({ ok: false, error: failed(error) }),
      ).then((outcome) => { settle(entry, outcome); return outcome; });
      const outcome = await entry.exchanging;
      if (outcome.ok) return outcome.value;
      throw outcome.error;
    }
    if (flow.kind !== 'code' && code !== undefined && code !== '') {
      throw new RpcError(INVALID_PARAMS, 'This sign-in takes its state alone');
    }
    const outcome = entry.outcome ?? await new Promise<Outcome<R>>((done) => { entry.waiting.push(done); });
    if (outcome.ok) return outcome.value;
    throw outcome.error;
  };

  return {
    start,
    finish,
    shown: (caller, key) => {
      const state = byKey.get(slot(caller, key));
      const entry = state === undefined ? undefined : entries.get(state);
      return entry === undefined || entry.outcome !== undefined ? undefined : shownOf(entry, true);
    },
    drop: (key) => {
      for (const entry of [...entries.values()]) if (entry.key === key) forget(entry);
    },
    dispose: () => {
      for (const entry of [...entries.values()]) forget(entry);
      starting.clear();
    },
  };
}
