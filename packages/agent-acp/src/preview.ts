/**
 * The models an ACP server offers a session, read with no session.
 *
 * ACP names models on `session/new`, and a row whose program has a command of
 * its own that lists them names it. A server may also advertise
 * `sessionCapabilities.options`, and then `session/options` answers what a new
 * session would offer, its config options and modes, and creates nothing. The
 * agent's probe asks it at a start, after a sign-in and at an edit, so a page
 * shows the models before any session, and again after a restart.
 *
 * codex-acp 2.18.0 advertises it and answered on 2027-01-01, signed out and
 * signed in alike, with four modes and a `model` option of 12 values, the same
 * 12 ids a `session/new` listed. A server that answers `auth_required` is
 * signed in with the record's own sign-in, if it has one, and asked once more.
 *
 * Nothing the program writes is logged or kept beyond the models' ids and
 * names. Never rejects.
 */

import { homedir } from 'node:os';
import { RequestError } from '@agentclientprotocol/sdk';
import { bag, isRecord } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import { goneReason, INITIALIZE_READ_MS } from './initialize.js';
import type { ListedModel } from './models.js';
import type { AcpConnection, AcpOptions } from './types.js';

const AUTH_REQUIRED = RequestError.authRequired().code;

/** What a read found: the models it lists, or why it found none. */
export interface OptionsRead {
  models: ListedModel[];
  /** Set when the server was asked and could not answer; absent when it does not offer the method. */
  missed?: string;
}

/** The reads running, by record, so a probe that starts while one runs is that read. */
const running = new WeakMap<AcpOptions, Promise<OptionsRead>>();

/** The `model` option's values as models, in the server's order. */
export const modelsInOptions = (answer: unknown): ListedModel[] => {
  const options = bag(answer)['configOptions'];
  if (!Array.isArray(options)) return [];
  const option = options.find((one): one is Record<string, unknown> => isRecord(one) && one['type'] === 'select' && one['category'] === 'model');
  const entries = Array.isArray(option?.['options']) ? option['options'] as unknown[] : [];
  const seen = new Set<string>();
  const found: ListedModel[] = [];
  for (const entry of entries.flatMap((one) => (isRecord(one) && Array.isArray(one['options']) ? one['options'] as unknown[] : [one]))) {
    if (!isRecord(entry)) continue;
    const id = typeof entry['value'] === 'string' ? entry['value'].trim() : '';
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    const said = typeof entry['name'] === 'string' ? entry['name'].trim() : '';
    found.push({ id, name: said === '' ? id : said });
  }
  return found;
};

const advertises = (reply: { agentCapabilities?: unknown }): boolean =>
  isRecord(bag(bag(reply.agentCapabilities)['sessionCapabilities'])['options']);

const readOnce = async (options: AcpOptions, limitMs: number): Promise<OptionsRead> => {
  let connection: AcpConnection;
  try {
    // Spelled as a session spells it, and with no `log`: nothing the program writes is said.
    connection = connectAcp({
      command: options.command,
      ...(options.args === undefined ? {} : { args: options.args }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.childEnv === undefined ? {} : { base: options.childEnv() }),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.installHint === undefined ? {} : { installHint: options.installHint }),
      handlers: { update: () => {} },
      ...(options.exitGraceMs === undefined ? {} : { exitGraceMs: options.exitGraceMs }),
      ...(options.killGraceMs === undefined ? {} : { killGraceMs: options.killGraceMs }),
    });
  }
  catch {
    return { models: [], missed: 'could not start' };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => { resolve('late'); }, limitMs);
    timer.unref?.();
  });
  const cwd = options.cwd ?? homedir();
  const run = async (): Promise<OptionsRead> => {
    const reply = await connection.initialize();
    if (!advertises(reply)) return { models: [] };
    const ask = (): Promise<unknown> => connection.sessionOptions({ cwd });
    try {
      return { models: modelsInOptions(await ask()) };
    }
    catch (why) {
      const wanted = options.authenticate;
      const offered = (reply.authMethods ?? []).some((one) => one.id === wanted?.methodId);
      if (!(why instanceof RequestError) || why.code !== AUTH_REQUIRED || wanted === undefined || !offered) throw why;
      await connection.authenticate({ methodId: wanted.methodId });
      return { models: modelsInOptions(await ask()) };
    }
  };
  try {
    const answer = await Promise.race([run().then((read) => ({ read }), (why: unknown) => ({ why })), limit]);
    if (answer === 'late') return { models: [], missed: 'timed out' };
    if ('why' in answer) {
      const signIn = answer.why instanceof RequestError && answer.why.code === AUTH_REQUIRED;
      return { models: [], missed: signIn ? 'sign-in needed' : connection.exit() === undefined ? 'refused' : goneReason(connection) };
    }
    return answer.read;
  }
  finally {
    if (timer !== undefined) clearTimeout(timer);
    await connection.close().catch(() => {});
  }
};

/**
 * The models the record's program offers a new session, or none when it does
 * not advertise `session/options`. A miss says why in `missed`, in a word and
 * never in the program's own.
 */
export const readOptionsModels = (options: AcpOptions, limitMs: number = INITIALIZE_READ_MS): Promise<OptionsRead> => {
  const held = running.get(options);
  if (held !== undefined) return held;
  const read = readOnce(options, limitMs);
  running.set(options, read);
  void read.finally(() => { running.delete(options); });
  return read;
};
