/**
 * A scheduled tool call: an automation whose run calls one host tool.
 *
 * The automation's definition carries the call under `_meta.ahpd.call`, as
 * `{ tool, input, wait }`. Its triggers are the protocol's own, a one-time
 * `runAt` or a cron `schedule`, so the store keeps, lists, fires and catches
 * it up as it does any automation. A run of it starts no session: the host
 * calls the tool as the automation's owner, with the input the definition
 * holds, and settles the run on the call's outcome.
 *
 * `wait` is how long, in seconds, the run waits for the owner's answer when
 * the permission rules ask about the call at run time. `0` fails at once.
 * Softov, 2026-12-26: wait set per call, default 30 minutes, max 24 hours.
 */

/** The key under a definition's `_meta.ahpd` that holds a scheduled call. */
export const CALL_KEY = 'call';

/** The wait a call gets when it names none: 30 minutes, in seconds. */
export const CALL_WAIT_DEFAULT = 1_800;

/** The longest wait a call may name: 24 hours, in seconds. */
export const CALL_WAIT_MAX = 86_400;

/** What one scheduled call runs, as the definition keeps it. */
export interface ScheduledCall {
  /** The host tool's name, as a sessionless caller is offered it. */
  tool: string;
  /** The input the tool is called with. */
  input: Record<string, unknown>;
  /** How long the run waits for an answer, in seconds; `0` fails at once. */
  wait: number;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

/** The raw call a definition holds, or nothing for an automation that is not one. */
const rawCallOf = (definition: unknown): unknown =>
  recordOf(recordOf(recordOf(definition)['_meta'])['ahpd'])[CALL_KEY];

/** Whether `wait` is a whole number of seconds from 0 to the most a call may wait. */
export const isCallWait = (wait: unknown): wait is number =>
  typeof wait === 'number' && Number.isInteger(wait) && wait >= 0 && wait <= CALL_WAIT_MAX;

/** What is wrong with a definition's scheduled call, or nothing. */
export const callProblem = (definition: unknown): string | undefined => {
  const raw = rawCallOf(definition);
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'A scheduled call is an object with tool and input.';
  const call = raw as Record<string, unknown>;
  if (typeof call['tool'] !== 'string' || call['tool'] === '') return 'A scheduled call needs tool, the name of a host tool.';
  if (call['input'] !== undefined && (typeof call['input'] !== 'object' || call['input'] === null || Array.isArray(call['input']))) {
    return 'A scheduled call takes input as a JSON object.';
  }
  if (call['wait'] !== undefined && !isCallWait(call['wait'])) {
    return `A scheduled call takes wait as whole seconds from 0 to ${String(CALL_WAIT_MAX)} (24 hours).`;
  }
  return undefined;
};

/** The scheduled call a definition holds, or nothing for one that holds none or a bad one. */
export const callOf = (definition: unknown): ScheduledCall | undefined => {
  if (rawCallOf(definition) === undefined || callProblem(definition) !== undefined) return undefined;
  const call = recordOf(rawCallOf(definition));
  return {
    tool: call['tool'] as string,
    input: recordOf(call['input']),
    wait: isCallWait(call['wait']) ? call['wait'] : CALL_WAIT_DEFAULT,
  };
};
