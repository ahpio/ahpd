/**
 * The verification an agent's account waits on, as its shipped row reads it.
 *
 * Antigravity can sign in and still refuse every turn until Google verifies the
 * account: its ACP turn answers one `agent_message_chunk` of
 * `"\n⚠ Verification Required\n"` and `end_turn`, with no link, and only
 * `agy usage --json` prints the page to open, on stderr, exiting 1. Read from a
 * run on 2026-12-08:
 *
 *     Error: Eligibility check failed: Your current account is not eligible
 *     for Antigravity. Verify your account to continue.
 *     ...
 *     Please verify your account in your browser to continue:
 *     https://accounts.google.com/v3/signin/continue?plt=...&continue=...
 *
 * The row names the command, the hosts the page may be at and the words that
 * say the page is a verification. The link is answered to who asked and never
 * kept, logged or put in an error's message, because its query holds a value
 * tied to the account.
 *
 * What is kept is whether each program, by its absolute path, last said its
 * account waits: the sign-in is the daemon user's, so every record that runs
 * the same program waits on the same verification.
 */

import { execFile } from 'node:child_process';
import { linkAt, onPath, removeAnsiEscapeCodes } from '@ahpd/sdk';
import type { AgentVerificationShape, AgentVerifyRead } from '@ahpd/sdk';
import type { AcpOptions } from './types.js';

/**
 * How long one read a row names may run, a verification's or a model list's.
 * Under the host's 10 seconds for a check's probe, which runs them side by side.
 */
export const VERIFY_READ_MS = 8_000;

/** The programs whose last word was that their account waits on a verification. */
const waiting = new Set<string>();

/** Who hears a program's verification move, each told the program it moved for. */
const listeners = new Set<(program: string) => void>();

/** Hear each program whose verification moves; the function returned stops it. */
export const watchVerification = (onChange: (program: string) => void): (() => void) => {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
};

/** Whether a program last said its account waits on a verification. */
export const verificationWaits = (program: string): boolean => waiting.has(program);

/** Note whether a program's account waits, and tell each listener when that moved. */
export const noteVerification = (program: string, waits: boolean): void => {
  if (waiting.has(program) === waits) return;
  if (waits) waiting.add(program);
  else waiting.delete(program);
  for (const one of [...listeners]) {
    try { one(program); }
    catch { /* a listener's failure is its own */ }
  }
};

/** Forget every program's verification, for a test. */
export const forgetVerifications = (): void => { waiting.clear(); };

/**
 * Run the row's command once and read what it says.
 *
 * An exit 0 is `verified`. Any other end is read for the row's words and a
 * link at one of its hosts, as the login's link is read; output without the
 * words answers no link, so a sign-in page at the same host is never taken
 * for a verification. Never rejects, and never says what it read anywhere.
 */
export const readVerification = (
  program: string,
  shape: AgentVerificationShape,
  env: Readonly<Record<string, string>>,
  limitMs: number = VERIFY_READ_MS,
): Promise<AgentVerifyRead> => new Promise((resolve) => {
  try {
    execFile(program, [...shape.args], {
      env: env as NodeJS.ProcessEnv,
      timeout: limitMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ verified: true });
        return;
      }
      // The error's own message quotes stderr, so it is never read or said.
      const text = removeAnsiEscapeCodes(`${String(stdout)}\n${String(stderr)}`);
      if (!text.toLowerCase().includes(shape.says.toLowerCase())) {
        resolve({ verified: false });
        return;
      }
      const link = linkAt(text, shape.link.hosts);
      resolve(link === undefined ? { verified: false } : { verified: false, link });
    });
  } catch {
    resolve({ verified: false });
  }
});

/** The program a read the row names runs: the record's command, found on the PATH its sessions run with. */
export const rowProgramOf = (options: Pick<AcpOptions, 'command' | 'env'>): string | undefined =>
  onPath(options.command, options.env?.PATH ?? process.env.PATH ?? '');

/** The program a record's verification runs, where its row names one. */
export const verifyProgramOf = (options: Pick<AcpOptions, 'command' | 'env' | 'verify'>): string | undefined =>
  options.verify === undefined ? undefined : rowProgramOf(options);

/** The environment a read the row names runs with: a session's, the child allowlist with the record's `env` over it. */
export const verifyEnvOf = (options: Pick<AcpOptions, 'childEnv' | 'env'>): Record<string, string> =>
  ({ ...(options.childEnv?.() ?? {}), ...options.env });

/**
 * Read one record's verification and note it: a link says the account waits,
 * an exit 0 says it does not, and anything else leaves what was noted.
 */
export const readAndNote = async (options: AcpOptions): Promise<AgentVerifyRead> => {
  const program = verifyProgramOf(options);
  if (program === undefined || options.verify === undefined) return { verified: false };
  const read = await readVerification(program, options.verify, verifyEnvOf(options));
  if (read.verified) noteVerification(program, false);
  else if (read.link !== undefined) noteVerification(program, true);
  return read;
};

/** The sentence an agent's row and a turn's error say while its account waits. */
export const verificationSentence = (name: string): string =>
  `${name} cannot answer until the account it signs in as is verified. Open the verification page, then send the message again.`;
