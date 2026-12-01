import type { AcpConnection } from '../types.js';

/*
 * A wait on a server that may go quiet.
 *
 * ACP sets no time limit on any call, so a server that is alive and says
 * nothing holds a turn for as long as its process lives. Each wait here is
 * bounded by the server's silence, not by its total time: every message the
 * server sends starts the wait again, so a long replay or a long answer that
 * streams is never cut. What holds a wait - an open tool call, a person who
 * has to answer - is the caller's to say, and a held wait has no bound.
 */

/** The bound on an opening call and on a prompt before its first output. */
export const OPENING_QUIET_MS = 60_000;
/** The bound on a prompt that has answered, ten times the opening's. */
export const PROMPT_QUIET_MS = 600_000;
/** The bound while one of the server's tool calls is open. */
export const TOOL_QUIET_MS = 900_000;

/** How long a stopped prompt waits for its server's answer before the turn ends here. */
export const STOP_GRACE_MS = 10_000;

/** How long a turn the agent opened of its own runs on with no word from the server. */
export const OWN_TURN_QUIET_MS = 30_000;

/** The failure a stopped prompt's grace ends with, which ends the turn as cancelled. */
export class StopGraceEnded extends Error {}

/** What a look at a wait answers: look again after `again` ms, or fail with `fail`. */
export type Look = { again: number } | { fail: string | Error };

/** How a bound reads in a sentence. */
export const seconds = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s`);

/**
 * `call`, failed with the reason `look` gives when it says to fail.
 *
 * `look` is asked at once and then again when it says. The timer is let go
 * when the call settles either way, and does not hold the process open.
 */
export const watched = <T>(call: Promise<T>, look: () => Look): Promise<T> => new Promise<T>((resolve, reject) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const check = (): void => {
    if (done) return;
    const said = look();
    if ('fail' in said) {
      done = true;
      reject(typeof said.fail === 'string' ? new Error(said.fail) : said.fail);
      return;
    }
    timer = setTimeout(check, Math.max(said.again, 25));
    timer.unref?.();
  };
  call.then(
    (value) => { done = true; clearTimeout(timer); resolve(value); },
    (why: unknown) => { done = true; clearTimeout(timer); reject(why); },
  );
  check();
});

/** A wait's bound right now, and what to name when it runs out. */
export interface Bound {
  /** The bound in ms; zero or less is no limit. */
  ms: number;
  /** What waited, as the reason names it: `initialize`, `the prompt`, a tool call. */
  what: string;
}

/**
 * The look for a wait on `connection` that began at `since`, on the
 * `performance.now()` clock `heardAt` uses.
 *
 * `bound` is asked at each look, because a prompt's bound grows at its first
 * output and a tool call changes what it is. `held` holds the wait while it
 * answers true, and the silence is counted again from when it let go.
 */
export const silence = (connection: Pick<AcpConnection, 'heardAt'>, since: number, bound: () => Bound, held: () => boolean = () => false): (() => Look) => {
  let from = since;
  return () => {
    const now = performance.now();
    if (held()) {
      from = now;
      return { again: 1_000 };
    }
    const { ms, what } = bound();
    if (!(ms > 0)) return { again: 60_000 };
    const quiet = now - Math.max(connection.heardAt(), from);
    if (quiet >= ms) return { fail: `${what} had no word from the server for ${seconds(quiet)}, past its bound of ${seconds(ms)}` };
    return { again: ms - quiet };
  };
};

/**
 * One call to a server, failed by name when the server says nothing for longer
 * than `ms`, which is no bound at zero.
 *
 * `what` is what the failure names, the provider's own prefix included, and
 * `held` says when the wait is not the server's silence, as `silence` reads it.
 */
export const quietly = <T>(
  connection: Pick<AcpConnection, 'heardAt'>,
  ms: number,
  what: string,
  call: Promise<T>,
  held: () => boolean = () => false,
): Promise<T> => watched(call, silence(connection, performance.now(), () => ({ ms, what }), held));
