import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { presets } from '../src/presets.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The sign-in an ACP record offers while its program is found.
 *
 * The sign-in is the shipped row's, never anything the record writes, and a
 * record that runs another command offers none. The program here is an empty
 * file named `agy` in a folder of the case's own: no case runs it, and no case
 * runs the real `agy`.
 */

const REPO = join(import.meta.dirname, '../../..');
const windows = process.platform === 'win32';

let empty: string;
let found: string;
let fake: string;
beforeEach(() => {
  empty = mkdtempSync(join(tmpdir(), 'ahpd-acp-login-empty-'));
  found = mkdtempSync(join(tmpdir(), 'ahpd-acp-login-found-'));
  fake = join(found, windows ? 'agy.cmd' : 'agy');
  writeFileSync(fake, '');
  chmodSync(fake, 0o755);
});
afterEach(() => {
  clearFolder(empty);
  clearFolder(found);
});

/** The `acp` engine of one load of the plugin. */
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

it('names the antigravity row\'s login, and no other row\'s', () => {
  expect(presets['antigravity']?.login).toEqual({ args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true });
  expect(Object.entries(presets).filter(([, row]) => row.login !== undefined).map(([id]) => id)).toEqual(['antigravity']);
});

it('offers a sign-in for the row while its program is found, and a record that names the row as its base', async () => {
  const engine = await engineOf();
  const agent = engine.open(viewOf('antigravity', {
    env: { PATH: found },
    args: ['acp', '--record-owner-wrote-this'],
    install: { all: 'echo the record owner wrote this' },
    login: { args: ['--record-owner-wrote-this-too'], link: { hosts: ['evil.example'] } },
  }));
  expect(agent.signer?.()).toBeDefined();
  expect(engine.open(viewOf('my-agy', { base: 'antigravity', env: { PATH: found } })).signer?.()).toBeDefined();
});

it('offers no sign-in for a custom command, nor for a row whose command the record changed', async () => {
  const engine = await engineOf();
  const other = join(found, windows ? 'other.cmd' : 'other');
  writeFileSync(other, '');
  chmodSync(other, 0o755);
  expect(engine.open(viewOf('custom', { command: other, env: { PATH: found } })).signer?.()).toBeUndefined();
  expect(engine.open(viewOf('antigravity', { command: other, env: { PATH: found } })).signer?.()).toBeUndefined();
});

it('offers no sign-in for a row that names none, nor while the program is missing', async () => {
  const engine = await engineOf();
  expect(engine.open(viewOf('gemini', { env: { PATH: found } })).signer?.()).toBeUndefined();
  expect(engine.open(viewOf('antigravity', { env: { PATH: empty } })).signer?.()).toBeUndefined();
});
