import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bag } from '@ahpd/sdk';
import { acpAgent } from '../src/index.js';
import { forgetFacts } from '../src/facts.js';
import { modelsInOptions, readOptionsModels } from '../src/preview.js';
import { forgetVerifications } from '../src/verification.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * The models a server offers with no session, asked as `session/options`.
 *
 * The server is a script each case writes, named `codex-acp`. It answers
 * `initialize` with what the case says it can do, `session/options` with the
 * answer codex-acp 2.18.0 gave on 2027-01-01 (cut to the fields read), and it
 * logs each method it is asked. No case runs `codex-acp`.
 */

/** The `model` option of codex-acp's answer, cut to three of its 12 values, and a group to flatten. */
const ANSWER = {
  modes: { currentModeId: 'agent', availableModes: [{ id: 'agent', name: 'Auto review' }] },
  configOptions: [
    { id: 'mode', category: 'mode', type: 'select', currentValue: 'agent', options: [{ value: 'agent', name: 'Auto review' }] },
    {
      id: 'model',
      category: 'model',
      type: 'select',
      currentValue: 'gpt-6.3-astra',
      options: [
        { value: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' },
        { value: 'gpt-5.5', name: '' },
        { group: 'older', name: 'Older', options: [{ value: 'gpt-5.4', name: 'GPT-5.4' }, { value: 'gpt-5.5', name: 'Twice' }] },
      ],
    },
  ],
};

const SERVER = `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
const log = (entry) => appendFileSync(dir + '/log.jsonl', JSON.stringify(entry) + '\\n');
const flag = (name) => existsSync(dir + '/' + name);
let signedIn = false;
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\\n')) !== -1) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === '') continue;
    const message = JSON.parse(line);
    log({ method: message.method, params: message.params });
    const respond = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
    const refuse = (code, text) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code, message: text } }) + '\\n');
    if (message.method === 'initialize') {
      respond({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: flag('offers') ? { options: {}, close: {} } : { close: {} } },
        authMethods: [{ id: 'api-key', name: 'API Key' }],
      });
    }
    else if (message.method === 'authenticate') { signedIn = true; respond({}); }
    else if (message.method === 'session/options') {
      if (flag('wants-sign-in') && !signedIn) refuse(-32000, 'Authentication required');
      else respond(JSON.parse(readFileSync(dir + '/answer.json', 'utf8')));
    }
    else refuse(-32601, 'Method not found');
  }
});
process.stdin.on('end', () => process.exit(0));
`;

const made: string[] = [];
beforeEach(() => { forgetFacts(); forgetVerifications(); });
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetFacts();
  forgetVerifications();
});

/** A folder holding a fake `codex-acp` that offers what `flags` name, and what it has been asked. */
function fakeServer(flags: readonly ('offers' | 'wants-sign-in')[], answer: unknown = ANSWER): { dir: string; asked: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-options-'));
  made.push(dir);
  writeFileSync(join(dir, 'server.mjs'), SERVER);
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer));
  for (const flag of flags) writeFileSync(join(dir, flag), '');
  const program = join(dir, 'codex-acp');
  writeFileSync(program, ['#!/bin/sh', `exec '${process.execPath}' '${join(dir, 'server.mjs')}' '${dir}'`, ''].join('\n'));
  chmodSync(program, 0o755);
  const asked = (): string[] => existsSync(join(dir, 'log.jsonl'))
    ? readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter((one) => one !== '').map((one) => String((JSON.parse(one) as Bag)['method']))
    : [];
  return { dir, asked };
}

const optionsOver = (dir: string, over: Partial<AcpOptions> = {}): { options: AcpOptions; logged: string[] } => {
  const logged: string[] = [];
  const options: AcpOptions = {
    command: join(dir, 'codex-acp'),
    provider: 'codex',
    displayName: 'Codex',
    rowArgs: [],
    log: (line) => { logged.push(line); },
    ...over,
  };
  return { options, logged };
};

describe('the models in a session/options answer', () => {
  it('lists the model option\'s values in the server\'s order, flattens a group, and names an unnamed one by its id', () => {
    expect(modelsInOptions(ANSWER)).toEqual([
      { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' },
      { id: 'gpt-5.5', name: 'gpt-5.5' },
      { id: 'gpt-5.4', name: 'GPT-5.4' },
    ]);
  });

  it('lists none for an answer with no model option, or one that is not an answer', () => {
    expect(modelsInOptions({ configOptions: [ANSWER.configOptions[0]] })).toEqual([]);
    expect(modelsInOptions({ configOptions: 'no' })).toEqual([]);
    expect(modelsInOptions(undefined)).toEqual([]);
    expect(modelsInOptions('text')).toEqual([]);
  });
});

describe.skipIf(!posix)('the read a probe makes with no session', () => {
  it('asks a server that offers it, and lists its models', async () => {
    const server = fakeServer(['offers']);
    const { options } = optionsOver(server.dir);
    expect((await readOptionsModels(options)).models.map((one) => one.id)).toEqual(['gpt-6.3-astra', 'gpt-5.5', 'gpt-5.4']);
    expect(server.asked()).toEqual(['initialize', 'session/options']);
  });

  it('asks nothing of a server that does not advertise it, and says nothing of it', async () => {
    const server = fakeServer([]);
    const { options, logged } = optionsOver(server.dir);
    expect(await readOptionsModels(options)).toEqual({ models: [] });
    expect(server.asked()).toEqual(['initialize']);
    expect(logged).toEqual([]);
  });

  it('signs in with the record\'s own method when the server answers auth_required, and asks once more', async () => {
    const server = fakeServer(['offers', 'wants-sign-in']);
    const { options } = optionsOver(server.dir, { authenticate: { methodId: 'api-key' } });
    expect((await readOptionsModels(options)).models).toHaveLength(3);
    expect(server.asked()).toEqual(['initialize', 'session/options', 'authenticate', 'session/options']);
  });

  it('says a sign-in is needed, and signs in nowhere, for a record with no sign-in', async () => {
    const server = fakeServer(['offers', 'wants-sign-in']);
    const { options } = optionsOver(server.dir);
    expect(await readOptionsModels(options)).toEqual({ models: [], missed: 'sign-in needed' });
    expect(server.asked()).toEqual(['initialize', 'session/options']);
  });

  it('does not sign in with a method the server does not offer', async () => {
    const server = fakeServer(['offers', 'wants-sign-in']);
    const { options } = optionsOver(server.dir, { authenticate: { methodId: 'chat-gpt' } });
    expect(await readOptionsModels(options)).toEqual({ models: [], missed: 'sign-in needed' });
    expect(server.asked()).not.toContain('authenticate');
  });

  it('is one read for two probes that overlap', async () => {
    const server = fakeServer(['offers']);
    const { options } = optionsOver(server.dir);
    const [first, second] = await Promise.all([readOptionsModels(options), readOptionsModels(options)]);
    expect(first).toBe(second);
    expect(server.asked().filter((one) => one === 'initialize')).toHaveLength(1);
  });

  it('is a record\'s models in its probe, and none where the record names a reader of its own', async () => {
    const server = fakeServer(['offers']);
    const { options } = optionsOver(server.dir);
    const offered = await acpAgent(options).probe?.();
    expect(offered?.models.map((one) => one.id)).toEqual(['gpt-6.3-astra', 'gpt-5.5', 'gpt-5.4']);
    const other = fakeServer(['offers']);
    const { options: named } = optionsOver(other.dir, { models: { args: ['models'] } });
    await acpAgent(named).probe?.();
    expect(other.asked()).not.toContain('session/options');
  });

  it('spawns nothing for a record that does not run its row\'s own command', async () => {
    const server = fakeServer(['offers']);
    const { options } = optionsOver(server.dir);
    Reflect.deleteProperty(options, 'rowArgs');
    const offered = await acpAgent(options).probe?.();
    expect(offered?.models).toEqual([]);
    expect(server.asked()).toEqual([]);
  });

  it('says a miss in a word, and never in what the program wrote', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-options-'));
    made.push(dir);
    const program = join(dir, 'codex-acp');
    writeFileSync(program, '#!/bin/sh\necho SECRETLINE >&2\nexit 3\n');
    chmodSync(program, 0o755);
    const { options, logged } = optionsOver(dir);
    const offered = await acpAgent(options).probe?.();
    expect(offered?.models).toEqual([]);
    expect(logged.join('\n')).toContain('the session options read missed: exited with code 3');
    expect(logged.join('\n')).not.toContain('SECRETLINE');
  });
});
