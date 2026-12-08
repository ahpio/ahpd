/**
 * What an ACP agent's program said of itself, kept for the agent's view.
 *
 * The reads a shipped row names run at the agent's probe, as the daemon user,
 * so what they find is the program's and not one record's: every record that
 * runs the same program, by its absolute path, shows the same facts, as it
 * shares one sign-in state. Kept in memory, so a restart knows nothing until
 * the probe at a start has read.
 *
 * Nothing here is said in a log. A fact moving tells the listeners of
 * `watchFacts`, which only draw it: a listener never asks the probe again, or
 * a read would start the probe that reads it.
 */

import type { QuotaSnapshots } from '@ahpd/sdk';
import { NAME_CHARS, plainText, readInitialize, INITIALIZE_READ_MS, type AgentAbout } from './initialize.js';
import { maskedEmail } from './views.js';
import type { AcpOptions, AcpUsageShape } from './types.js';
import { rowProgramOf, runRead, verifyEnvOf, type RowRun, type RowRuns } from './verification.js';

/** What one program said of itself, each fact once something read it. */
export interface ProgramFacts {
  /** The usage windows the row's usage command last read. */
  usage?: QuotaSnapshots;
  /** What the program's last `initialize` answer said of itself. */
  about?: AgentAbout;
  /**
   * The account the daemon user's own sign-in runs on, as the last session on
   * it reported: the plan type, and the email masked. Never a connector's.
   */
  account?: { email?: string; plan?: string };
}

/** The facts of each program, by its absolute path. */
const facts = new Map<string, ProgramFacts>();

/** Who hears a program's facts move, each told the program they moved for. */
const listeners = new Set<(program: string) => void>();

/** Hear each program whose facts move; the function returned stops it. */
export const watchFacts = (onChange: (program: string) => void): (() => void) => {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
};

/** What a program has said of itself so far, or nothing while nothing has read it. */
export const factsOf = (program: string): ProgramFacts | undefined => facts.get(program);

/** Keep one fact of a program, and tell each listener when it moved. */
const keep = <K extends keyof ProgramFacts>(program: string, key: K, value: ProgramFacts[K]): void => {
  const held = facts.get(program) ?? {};
  if (JSON.stringify(held[key]) === JSON.stringify(value)) return;
  facts.set(program, { ...held, [key]: value });
  for (const one of [...listeners]) {
    try { one(program); }
    catch { /* a listener's failure is its own */ }
  }
};

/** Keep the usage windows a program's usage command read. */
export const noteUsage = (program: string, usage: QuotaSnapshots): void => { keep(program, 'usage', usage); };

/** Keep what a program's `initialize` answer said of itself. */
export const noteAbout = (program: string, about: AgentAbout): void => { keep(program, 'about', about); };

/**
 * Keep the account a session on the daemon user's own sign-in reported, with
 * its email masked before it is kept. An answer with neither keeps nothing.
 */
export const noteAccount = (program: string, account: { email?: string | undefined; plan?: string | undefined }): void => {
  const email = maskedEmail(account.email);
  const plan = plainText(account.plan, NAME_CHARS);
  if (email === undefined && plan === undefined) return;
  const held = facts.get(program)?.account ?? {};
  keep(program, 'account', { ...held, ...(email === undefined ? {} : { email }), ...(plan === undefined ? {} : { plan }) });
};

/** Forget every program's facts, for a test. */
export const forgetFacts = (): void => { facts.clear(); };

/** The windows one run of a row's usage command names: only an exit 0 is read. */
export const usageIn = (shape: AcpUsageShape, run: RowRun | undefined): QuotaSnapshots | undefined => {
  if (run === undefined || run.code !== 0) return undefined;
  try { return shape.parse(run.stdout); }
  catch { return undefined; }
};

/** Run a row's usage command once and answer the windows it names, or nothing. Never rejects. */
export const readUsage = async (
  program: string,
  shape: AcpUsageShape,
  env: Readonly<Record<string, string>>,
  limitMs?: number,
): Promise<QuotaSnapshots | undefined> => usageIn(shape, await runRead(program, shape.args, env, limitMs));

/**
 * Read one record's usage with the probe's runs and keep its windows for the
 * program. A read that names no windows keeps what was read before.
 */
export const readAndKeepUsage = async (options: AcpOptions, runs: RowRuns): Promise<void> => {
  const program = rowProgramOf(options);
  if (program === undefined || options.usage === undefined) return;
  const usage = usageIn(options.usage, await runs(options.usage.args));
  if (usage !== undefined) noteUsage(program, usage);
};

/**
 * Ask one record's program what it is, where the record runs its row's own
 * command, and keep the answer for the program. A read that found nothing
 * keeps what was read before, and writes one line naming the agent and the
 * reason - a start whose read missed is otherwise a view with a hole in it and
 * no word of why. Nothing the program wrote is ever in that line.
 */
export const readAndKeepAbout = async (options: AcpOptions, limitMs: number = INITIALIZE_READ_MS): Promise<void> => {
  const program = rowProgramOf(options);
  if (program === undefined || options.rowArgs === undefined) return;
  const name = options.displayName ?? options.command;
  const read = await readInitialize(program, options.rowArgs, verifyEnvOf(options), limitMs, (reason) => {
    options.log?.(`${name}: the initialize read missed: ${reason}`);
  });
  if (read.about !== undefined) noteAbout(program, read.about);
};
