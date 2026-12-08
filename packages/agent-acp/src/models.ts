/**
 * The models an agent's program lists, as its shipped row reads them, with no
 * session.
 *
 * ACP names models only on `session/new`, so a row whose program has a command
 * that lists them names it, and the agent's probe runs it at a start, after a
 * sign-in or an install, and at an edit. A row that names none keeps its
 * models from a session, as before.
 *
 * `agy models` exits 0, writes "Fetching available models..." on stderr, and
 * one line per model on stdout, an id and a name split by a tab. Read from a
 * run on 2026-12-08:
 *
 *     gemini-4-neon-high\tGemini 4 Neon (High)
 *     gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
 *     gemini-pro-orchestrator\tOrchestrator (Carbon)
 *
 * Those are a session's `availableModels`, with the thinking level in each id.
 * A session lists the values of the server's `model` option instead, the same
 * ids with the level taken off, and the level is an option of its own. So the
 * row names its levels, and each is folded off the id and the name, which
 * gives the ids a session lists: a model chosen before a session opens is one
 * the session offers.
 *
 * A program may also list one id per line, with no name. `opencode models` and
 * `kilo models` write `<provider>/<model>` alone, such as
 * `opencode/big-pickle` or `kilo/~anthropic/claude-opus-latest`, and those are
 * the values a session's `model` option lists unchanged. Read from a run on
 * 2026-12-08. A line with no tab is its own name.
 */

import { execFile } from 'node:child_process';
import type { AcpModelsShape, AcpOptions } from './types.js';
import { rowProgramOf, VERIFY_READ_MS, verifyEnvOf } from './verification.js';

/** One model as a probe answers it. */
export interface ListedModel {
  id: string;
  name: string;
}

/**
 * An id and a name with a level the row names taken off, or as they are.
 *
 * The id loses `-<level>`, and the name loses ` (<level>)` only when it ends
 * with the same level, case folded, so a name whose words are not a level,
 * such as "Orchestrator (Carbon)", stays whole.
 */
const folded = (id: string, name: string, levels: readonly string[]): ListedModel => {
  for (const level of levels) {
    const suffix = `-${level}`;
    if (!id.endsWith(suffix) || id.length === suffix.length) continue;
    const words = ` (${level})`;
    const named = name.toLowerCase().endsWith(words.toLowerCase()) ? name.slice(0, -words.length) : name;
    return { id: id.slice(0, -suffix.length), name: named };
  }
  return { id, name };
};

/** The models a program's output lists: one `<id>\t<name>` per line, each id once, in the order first seen. */
export const modelsIn = (stdout: string, levels: readonly string[] = []): ListedModel[] => {
  const seen = new Map<string, ListedModel>();
  for (const line of stdout.split(/\r?\n/)) {
    const tab = line.indexOf('\t');
    const id = (tab === -1 ? line : line.slice(0, tab)).trim();
    if (id === '' || /\s/.test(id)) continue;
    const name = tab === -1 ? '' : line.slice(tab + 1).trim();
    const one = folded(id, name === '' ? id : name, levels);
    if (!seen.has(one.id)) seen.set(one.id, one);
  }
  return [...seen.values()];
};

/**
 * Run the row's command once and read the models it lists. An exit other than
 * 0 answers none, and nothing it wrote is said anywhere. Never rejects.
 */
export const readModels = (
  program: string,
  shape: AcpModelsShape,
  env: Readonly<Record<string, string>>,
  limitMs: number = VERIFY_READ_MS,
): Promise<ListedModel[]> => new Promise((resolve) => {
  try {
    execFile(program, [...shape.args], {
      env: env as NodeJS.ProcessEnv,
      timeout: limitMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      resolve(error === null ? modelsIn(String(stdout), shape.levels ?? []) : []);
    });
  } catch {
    resolve([]);
  }
});

/** The models one record's row reads, or none where it names no reader or its program is not found. */
export const modelsOf = async (options: AcpOptions): Promise<ListedModel[]> => {
  if (options.models === undefined) return [];
  const program = rowProgramOf(options);
  if (program === undefined) return [];
  return readModels(program, options.models, verifyEnvOf(options));
};
