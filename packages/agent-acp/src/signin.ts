/**
 * An ACP server's own sign-in, as a flow the host keeps for the person who started it.
 *
 * A server may sign a person in by a method of its own. codex-acp 2.18.0
 * offers `chat-gpt-device-code`, and offers it only to a client that says it
 * takes a URL elicitation. The server then sends `elicitation/create` with a
 * page and a one-time code, read on 2027-01-01:
 *
 *     url      https://auth.openai.com/codex/device
 *     message  Sign in to ChatGPT and enter this code: YLHO-0Q4I0
 *
 * and its `authenticate` answers once the person has entered the code there.
 *
 * This file is that client, held open. `begin` starts the server, asks
 * `authenticate` and waits for the elicitation; the flow it answers shows the
 * page and the code, settles when `authenticate` does, and closes the server
 * when it ends. No terminal is run and no output is read.
 *
 * The page comes from the server, so it is shown only when it is `https:` at a
 * host the row names, whole, as a terminal sign-in's link is.
 */

import { spawn } from 'node:child_process';
import { linkAt, RpcError } from '@ahpd/sdk';
import type { AgentSigner, SignInFlow, SignInShown } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import type { AcpOptions } from './types.js';

/** How long the server may take to answer `initialize` and to send the page. */
const START_LIMIT_MS = 30_000;

/** How long a person has to enter the code, a little under the host's own limit for a sign-in. */
export const SIGN_IN_LIMIT_S = 9 * 60;

/** What runs: the server's program, its arguments and environment, and the method it is signed in by. */
export interface AcpSignerInput {
  command: string;
  args?: readonly string[];
  /** The environment the server runs in, a session's: the child allowlist with the record's over it. */
  base?: Record<string, string>;
  env?: Record<string, string>;
  methodId: string;
  /** The hosts the page may be at, each a whole host name. */
  hosts: readonly string[];
}

/** The one-time code inside a server's message, or nothing when it holds none. */
export const codeOf = (message: string): string | undefined => /\b[A-Z0-9]{3,}-[A-Z0-9]{3,}\b/.exec(message)?.[0];

/** A refusal a caller may read: the JSON-RPC code for invalid params, and a sentence that never holds the server's words. */
const refusal = (text: string): RpcError => new RpcError(-32602, text);

/** The signer of a row whose server signs in by an ACP method. */
export const acpSigner = (input: AcpSignerInput): AgentSigner => ({
  begin: async (): Promise<SignInFlow<void>> => {
    let shownIs!: (shown: SignInShown) => void;
    let shownFails!: (error: RpcError) => void;
    const shown = new Promise<SignInShown>((resolve, reject) => { shownIs = resolve; shownFails = reject; });
    shown.catch(() => {});
    let connection: ReturnType<typeof connectAcp>;
    try {
      connection = connectAcp({
        command: input.command,
        ...(input.args === undefined ? {} : { args: [...input.args] }),
        ...(input.base === undefined ? {} : { base: input.base }),
        ...(input.env === undefined ? {} : { env: input.env }),
        handlers: {
          update: () => {},
          elicitation: (request) => {
            // Nobody here can fill in a form, and a page at another host is never shown.
            if (request.mode !== 'url') return Promise.resolve({ action: 'decline' });
            const url = typeof request.url === 'string' ? linkAt(request.url, [...input.hosts]) : undefined;
            if (url === undefined) {
              shownFails(refusal('The sign-in page is not at a host this agent names, so it was not shown'));
              return Promise.resolve({ action: 'decline' });
            }
            const code = codeOf(request.message);
            shownIs({ url, ...(code === undefined ? {} : { code }), message: request.message, expires: SIGN_IN_LIMIT_S });
            return Promise.resolve({ action: 'accept' });
          },
          elicitationComplete: () => {},
        },
      });
    } catch {
      throw refusal('The agent program could not be started');
    }
    const free = (): Promise<void> => connection.close().catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => { resolve('late'); }, START_LIMIT_MS);
      timer.unref?.();
    });
    try {
      const reply = await Promise.race([connection.initialize(), late]);
      if (reply === 'late') throw refusal('The agent did not answer in time');
      const offered = (reply.authMethods ?? []).map((one) => one.id);
      if (!offered.includes(input.methodId)) {
        throw refusal(`The agent offers ${offered.length === 0 ? 'no sign-in method' : offered.join(', ')}, not ${input.methodId}`);
      }
      const done = connection.authenticate({ methodId: input.methodId }).then(() => undefined);
      // An answer before any page means there was nothing to do: the agent is signed in already.
      const first = await Promise.race([shown, done.then(() => 'already' as const), late]);
      if (first === 'late') throw refusal('The agent did not offer a page in time');
      if (first === 'already') {
        await free();
        return { kind: 'wait', shown: { url: '', message: 'The agent is already signed in.', expires: 1 }, done: Promise.resolve() };
      }
      done.then(() => {}, () => {});
      return {
        kind: 'wait',
        shown: first,
        done: done.catch((error: unknown) => {
          throw error instanceof RpcError ? error : refusal('The agent refused the sign-in');
        }),
        close: free,
      };
    } catch (error) {
      await free();
      throw error instanceof RpcError ? error : refusal('The agent refused the sign-in');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  },
});

/** What a program that signs in by itself runs, and how its page is known. */
export interface ProgramSignerInput {
  program: string;
  args: readonly string[];
  base?: Record<string, string>;
  env?: Record<string, string>;
  /** The hosts the page may be at, each a whole host name. */
  hosts: readonly string[];
}

/** The longest code or address a person may paste, as the terminal sign-in allows. */
const PASTE_MAX_CHARS = 8192;

const windows = process.platform === 'win32';

/**
 * A program that prints its own sign-in link and reads the code the page shows
 * from its input, as `agy acp --login` does, as a `code` flow.
 *
 * `begin` starts it with its input held open and waits for a link at a host
 * the row names. `exchange` types the pasted code as one line and waits for
 * the program to exit: zero is signed in. The code goes only to the program's
 * input, and nothing the program prints is kept, logged or said. A program
 * that prints its link only to a terminal needs one, and this does not give it
 * one.
 */
export const programSigner = (input: ProgramSignerInput): AgentSigner => ({
  begin: async (): Promise<SignInFlow<void>> => {
    const child = spawn(input.program, [...input.args], {
      env: { ...input.base, ...input.env },
      stdio: ['pipe', 'pipe', 'ignore'],
      ...(windows ? {} : { detached: true }),
      windowsHide: true,
    });
    let output = '';
    const exited = new Promise<number | null>((resolve) => {
      child.once('exit', (code) => { resolve(code); });
      child.once('error', () => { resolve(null); });
    });
    const end = (): void => {
      try {
        if (child.pid !== undefined && !windows) process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
      } catch { /* it was gone already */ }
    };
    child.stdin.on('error', () => {});
    let found!: (link: string | undefined) => void;
    const linked = new Promise<string | undefined>((resolve) => { found = resolve; });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output = (output + chunk).slice(-16_384);
      const link = linkAt(output, [...input.hosts]);
      if (link !== undefined) found(link);
    });
    void exited.then(() => { found(undefined); });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => { resolve('late'); }, START_LIMIT_MS);
      timer.unref?.();
    });
    const link = await Promise.race([linked, late]);
    if (timer !== undefined) clearTimeout(timer);
    if (link === undefined || link === 'late') {
      end();
      throw refusal(link === 'late' ? 'The agent did not offer a page in time' : 'The agent program ended without a sign-in page');
    }
    return {
      kind: 'code',
      shown: { url: link, expires: SIGN_IN_LIMIT_S },
      exchange: async (code: string): Promise<void> => {
        if (code.length > PASTE_MAX_CHARS || /[\u0000-\u001f\u007f]/.test(code)) throw refusal('The code is not one line of text, so it was not sent');
        child.stdin.write(`${code}\n`);
        const status = await exited;
        if (status !== 0) throw refusal('The sign-in was refused');
      },
      close: end,
    };
  },
});
