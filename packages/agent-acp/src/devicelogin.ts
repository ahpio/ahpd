/**
 * A sign-in through ACP's own `authenticate`, run as a program in a host
 * terminal, so the `login` operation runs it as it runs any other.
 *
 * A server may sign a person in by a method of its own: codex-acp 2.18.0
 * offers `chat-gpt-device-code`, offered only to a client that says it takes a
 * URL elicitation. The server then sends `elicitation/create` with the page
 * and a one-time code, and its `authenticate` answers once the person has
 * entered the code there. Read on 2027-01-01:
 *
 *     url      https://auth.openai.com/codex/device
 *     message  Sign in to ChatGPT and enter this code: YLHO-0Q4I0
 *
 * This program is that client. It prints the page and the server's own
 * message, a line each, and waits for `authenticate`. The host's terminal
 * shows the lines, the `login` operation offers the page as its link when it
 * is at a host the row names, and a zero exit is a signed-in agent. The code
 * is a one-time code the page asks for, and is of no use without the person's
 * own account, so it is printed as the server said it.
 *
 * Run as `node devicelogin.js --command <program> [--arg <a>]... --method <id>`.
 */

import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentLoginShape } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import type { AcpOptions } from './types.js';

/** The line that holds the code alone, and the expression the host reads it by. */
const CODE_LINE = 'Code: ';
export const CODE_PATTERN = '^Code: ([A-Z0-9-]+)\\s*$';

/** How long a sign-in may wait for the person, a little under the host's own limit for a sign-in. */
export const DEVICE_LOGIN_LIMIT_MS = 9 * 60_000;

/** What a sign-in runs: the server's program and arguments, and the method it is signed in by. */
export interface DeviceLoginInput {
  command: string;
  args?: readonly string[];
  methodId: string;
}

/** How a sign-in ended: signed in, or one sentence on why not, never the program's own output. */
export type DeviceLoginResult = { ok: true } | { ok: false; reason: string };

/**
 * Sign in to an ACP server by `methodId`, saying each line a person needs.
 *
 * Never rejects. A server that does not offer the method is a failure that
 * names the methods it does offer. A form elicitation is declined, because
 * nobody here can fill one in.
 */
export const deviceLogin = async (
  input: DeviceLoginInput,
  say: (line: string) => void,
  limitMs: number = DEVICE_LOGIN_LIMIT_MS,
): Promise<DeviceLoginResult> => {
  let connection: ReturnType<typeof connectAcp>;
  try {
    connection = connectAcp({
      command: input.command,
      ...(input.args === undefined ? {} : { args: [...input.args] }),
      handlers: {
        update: () => {},
        elicitation: (request) => {
          if (request.mode !== 'url') return Promise.resolve({ action: 'decline' });
          // The code goes before the page, so the frame that first offers the page already carries it.
          say(request.message);
          const code = /\b[A-Z0-9]{3,}-[A-Z0-9]{3,}\b/.exec(request.message)?.[0];
          if (code !== undefined) say(`${CODE_LINE}${code}`);
          say(`Open this page in a browser: ${request.url}`);
          return Promise.resolve({ action: 'accept' });
        },
        elicitationComplete: () => {},
      },
    });
  }
  catch {
    return { ok: false, reason: `${input.command} could not be started` };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => { resolve('late'); }, limitMs);
    timer.unref?.();
  });
  try {
    const reply = await Promise.race([connection.initialize(), late]);
    if (reply === 'late') return { ok: false, reason: 'the server did not answer in time' };
    const offered = (reply.authMethods ?? []).map((one) => one.id);
    if (!offered.includes(input.methodId)) {
      return { ok: false, reason: `the server offers ${offered.length === 0 ? 'no sign-in method' : offered.join(', ')}, not ${input.methodId}` };
    }
    const done = await Promise.race([connection.authenticate({ methodId: input.methodId }).then(() => 'done' as const), late]);
    if (done === 'late') return { ok: false, reason: 'the page was not finished in time' };
    say('Signed in.');
    return { ok: true };
  }
  catch (why) {
    return { ok: false, reason: why instanceof Error && why.message !== '' ? why.message : 'the server refused the sign-in' };
  }
  finally {
    if (timer !== undefined) clearTimeout(timer);
    await connection.close().catch(() => {});
  }
};

/**
 * The flags the daemon itself runs with that a program it starts needs too:
 * the loaders of a run from source, so `devicelogin.ts` resolves its imports
 * as the daemon's own do, with a relative loader path made absolute. A watch
 * or an inspector is the daemon's own, and is left out.
 */
const nodeFlags = (): string[] => {
  const out: string[] = [];
  const flags = process.execArgv;
  for (let at = 0; at < flags.length; at += 1) {
    const flag = flags[at] ?? '';
    if (flag.startsWith('--watch') || flag.startsWith('--inspect')) continue;
    const loader = flag === '--import' || flag === '--require' || flag === '-r';
    const value = loader ? flags[at + 1] : undefined;
    if (loader && value !== undefined) {
      out.push(flag, isAbsolute(value) || !value.startsWith('.') ? value : resolve(value));
      at += 1;
      continue;
    }
    out.push(flag);
  }
  return out;
};

/** This program's file: the built one, or the source's when the daemon runs from source. */
const helperPath = (): string => {
  const built = fileURLToPath(new URL('./devicelogin.js', import.meta.url));
  return existsSync(built) ? built : fileURLToPath(new URL('./devicelogin.ts', import.meta.url));
};

/**
 * The `login` a row names by an `authenticate` method, as the channel runs a
 * program: this one, with the method and the page's hosts. The agent adds the
 * server's own command.
 */
export const deviceLoginOf = (options: Pick<AcpOptions, 'loginMethod'>): AgentLoginShape | undefined => {
  const method = options.loginMethod;
  if (method === undefined) return undefined;
  return { args: [...nodeFlags(), helperPath(), '--method', method.methodId], link: { hosts: [...method.link.hosts] }, userCode: CODE_PATTERN };
};

/** The flags of a run, or nothing for a line that is not one. */
export const inputOf = (argv: readonly string[]): DeviceLoginInput | undefined => {
  let command: string | undefined;
  let methodId: string | undefined;
  const args: string[] = [];
  for (let at = 0; at < argv.length; at += 2) {
    const value = argv[at + 1];
    if (value === undefined) return undefined;
    if (argv[at] === '--command') command = value;
    else if (argv[at] === '--method') methodId = value;
    else if (argv[at] === '--arg') args.push(value);
    else return undefined;
  }
  return command === undefined || command === '' || methodId === undefined || methodId === '' ? undefined : { command, args, methodId };
};

const main = async (): Promise<void> => {
  const input = inputOf(process.argv.slice(2));
  if (input === undefined) {
    process.stderr.write('usage: devicelogin --command <program> [--arg <a>]... --method <id>\n');
    process.exit(2);
  }
  const result = await deviceLogin(input, (line) => { process.stdout.write(`${line}\n`); });
  if (result.ok) process.exit(0);
  process.stderr.write(`${result.reason}\n`);
  process.exit(1);
};

// Only when run as a program: a test or the agent imports `deviceLogin` and runs nothing.
const entry = process.argv[1];
if (entry !== undefined && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) void main();
