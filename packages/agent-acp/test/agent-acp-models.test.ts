import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { modelsIn, readModels } from '../src/models.js';
import { presets } from '../src/presets.js';
import { forgetVerifications } from '../src/verification.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * The models a row's program lists with no session.
 *
 * The program is a script each case writes, named `agy`: `agy models` prints
 * the lines the real one printed on 2026-12-08, `agy usage` exits 0, and each
 * call leaves a file behind, so a case sees whether it ran. No case runs `agy`.
 */

const REPO = join(import.meta.dirname, '../../..');
const SHAPE = { args: ['models'], levels: ['low', 'medium', 'high', 'xhigh'] };

/** What `agy models` wrote on stdout on 2026-12-08. */
const AGY_MODELS = [
  'gemini-4-neon-high\tGemini 4 Neon (High)',
  'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
  'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
  'gemini-4-neon-low\tGemini 4 Neon (Low)',
  'gemini-4-carbon-medium\tGemini 4 Carbon (Medium)',
  'gemini-4-carbon-high\tGemini 4 Carbon (High)',
  'gemini-4-carbon-low\tGemini 4 Carbon (Low)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
  'gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)',
  'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
  'gemini-pro-orchestrator\tOrchestrator (Carbon)',
  'gemini-pro-orchestrator-argon\tOrchestrator (Argon)',
  'claude-opus-5-5-low\tClaude Opus 5.5 (Low)',
  'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
  'claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)',
  'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
  'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
  '',
].join('\n');

/** The values of the `model` option a session of agy offered on 2026-12-08, in its order. */
const SESSION_MODELS = [
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
  { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
  { id: 'gemini-pro-orchestrator-argon', name: 'Orchestrator (Argon)' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
];

/** The first lines of what `opencode models` wrote on stdout on 2026-12-08. */
const OPENCODE_IDS = ['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free', 'opencode/flint-40b-free'];
const OPENCODE_MODELS = [...OPENCODE_IDS, ''].join('\n');

/** The first lines of what `kilo models` wrote on stdout on 2026-12-08. */
const KILO_IDS = ['kilo/~anthropic/claude-fable-latest', 'kilo/~anthropic/claude-opus-latest', 'kilo/~deepseek/deepseek-flash-latest:tee'];
const KILO_MODELS = [...KILO_IDS, ''].join('\n');

/** What a row answers for a program that lists an id with no name: the id is its name. */
const unnamed = (ids: string[]): { id: string; name: string }[] => ids.map((id) => ({ id, name: id }));

const made: string[] = [];
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetVerifications();
});

/**
 * A folder holding a fake program, with builtins only, since a record's PATH
 * holds this folder alone: `models` prints `listed` and exits `exit`, `usage`
 * exits 0, and each call touches `ran-<first argument>`.
 */
function fakeProgram(name: string, listed: string, exit = 0): { dir: string; program: string; ran: (what: string) => boolean } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-models-'));
  made.push(dir);
  const program = join(dir, name);
  const listFile = join(dir, 'listed');
  writeFileSync(listFile, listed);
  writeFileSync(program, [
    '#!/bin/sh',
    `: > '${dir}/ran-'"$1"`,
    `if [ "$1" = models ]; then echo 'Fetching available models...' >&2; while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${listFile}'; exit ${String(exit)}; fi`,
    'if [ "$1" = usage ]; then exit 0; fi',
    'exit 2',
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  return { dir, program, ran: (what) => existsSync(join(dir, `ran-${what}`)) };
}

/** The fake `agy` the agy cases use. */
const fakeAgy = (listed: string, exit = 0) => fakeProgram('agy', listed, exit);

describe('the model list a row reads', () => {
  it('folds agy\'s 20 lines to the 8 models a session lists, in its order', () => {
    expect(modelsIn(AGY_MODELS, SHAPE.levels)).toEqual(SESSION_MODELS);
  });

  it('keeps an id whose level the row does not name, and a name whose level is not its id\'s', () => {
    expect(modelsIn('fast-turbo\tFast (Turbo)\nmine-high\tMine (Low)\nbare\n-high\tNothing\nhas space\tNo\n', SHAPE.levels)).toEqual([
      { id: 'fast-turbo', name: 'Fast (Turbo)' },
      { id: 'mine', name: 'Mine (Low)' },
      { id: 'bare', name: 'bare' },
      { id: '-high', name: 'Nothing' },
    ]);
  });

  it('folds nothing for a row that names no levels', () => {
    expect(modelsIn('a-high\tA (High)\n')).toEqual([{ id: 'a-high', name: 'A (High)' }]);
  });

  it('reads one id per line with no name, as opencode and kilo print them', () => {
    expect(modelsIn(OPENCODE_MODELS)).toEqual(unnamed(OPENCODE_IDS));
    expect(modelsIn(KILO_MODELS)).toEqual(unnamed(KILO_IDS));
  });
});

describe.skipIf(!posix)('the model reader', () => {
  it('reads the program\'s list', async () => {
    const { program } = fakeAgy(AGY_MODELS);
    expect(await readModels(program, SHAPE, {})).toEqual(SESSION_MODELS);
  });

  it('answers no models for an exit other than 0, an empty list, or a program that does not run', async () => {
    expect(await readModels(fakeAgy(AGY_MODELS, 1).program, SHAPE, {})).toEqual([]);
    expect(await readModels(fakeAgy('').program, SHAPE, {})).toEqual([]);
    expect(await readModels(join(fakeAgy('').dir, 'no-such-agy'), SHAPE, {})).toEqual([]);
  });

  it('answers the models from the probe of a record whose row names a reader', async () => {
    const agy = fakeAgy(AGY_MODELS);
    const agent = acpAgent({ command: 'agy', env: { PATH: agy.dir }, provider: 'antigravity', models: structuredClone(SHAPE) });
    expect(await agent.probe?.()).toEqual({ models: SESSION_MODELS, customizations: [], commands: [] });
  });

  it('answers no models from a record whose row names none, and runs nothing', async () => {
    const agy = fakeAgy(AGY_MODELS);
    const agent = acpAgent({ command: 'agy', env: { PATH: agy.dir }, provider: 'antigravity' });
    expect(await agent.probe?.()).toEqual({ models: [], customizations: [], commands: [] });
    expect(agy.ran('models')).toBe(false);
  });
});

describe('the row that names a model reader', () => {
  const engineOf = async (): Promise<Engine> => {
    const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
      base: { path: REPO, agents: [] },
      configDir: REPO,
      cwd: REPO,
      log: () => {},
    });
    const engine = options.engines?.['acp'];
    if (engine === undefined) throw new Error('no acp engine was registered');
    return engine;
  };
  const viewOf = (id: string, config: Bag): AgentView => ({
    id, engine: 'acp', owner: 'host', name: id, description: undefined, icon: undefined, model: undefined, config,
  });

  it('is antigravity\'s, opencode\'s and kilo\'s, with each row\'s own command', () => {
    expect(presets['antigravity']?.models).toEqual(SHAPE);
    expect(presets['opencode']?.models).toEqual({ args: ['models'] });
    expect(presets['kilo']?.models).toEqual({ args: ['models'] });
    expect(Object.entries(presets).filter(([, row]) => row.models !== undefined).map(([id]) => id).sort()).toEqual(['antigravity', 'kilo', 'opencode']);
  });

  it.skipIf(!posix)('answers opencode\'s models for a record on opencode', async () => {
    const engine = await engineOf();
    const opencode = fakeProgram('opencode', OPENCODE_MODELS);
    expect((await engine.open(viewOf('opencode', { env: { PATH: opencode.dir } })).probe?.())?.models).toEqual(unnamed(OPENCODE_IDS));
    expect(opencode.ran('models')).toBe(true);
  });

  it.skipIf(!posix)('reaches a record that runs the row\'s own command, and no other', async () => {
    const engine = await engineOf();
    const agy = fakeAgy(AGY_MODELS);
    expect((await engine.open(viewOf('antigravity', { env: { PATH: agy.dir } })).probe?.())?.models).toEqual(SESSION_MODELS);
    // Another program, found on the same PATH, is not the row's, so it lists nothing.
    const other = fakeAgy(AGY_MODELS);
    writeFileSync(join(other.dir, 'ahpd-not-agy'), `#!/bin/sh\nexec '${other.program}' "$@"\n`);
    chmodSync(join(other.dir, 'ahpd-not-agy'), 0o755);
    expect((await engine.open(viewOf('antigravity', { command: 'ahpd-not-agy', env: { PATH: other.dir } })).probe?.())?.models).toEqual([]);
    expect(other.ran('models')).toBe(false);
    // A record's own text is never a reader.
    expect((await engine.open(viewOf('mine', { command: 'agy', env: { PATH: other.dir }, models: SHAPE })).probe?.())?.models).toEqual([]);
    expect(other.ran('models')).toBe(false);
    // Neither is a record on a command that is not its row's, though it lists
    // the same shape as opencode.
    const opencode = fakeProgram('opencode', OPENCODE_MODELS);
    expect((await engine.open(viewOf('mine', { command: 'opencode', env: { PATH: opencode.dir }, models: { args: ['models'] } })).probe?.())?.models).toEqual([]);
    expect(opencode.ran('models')).toBe(false);
  });
});
