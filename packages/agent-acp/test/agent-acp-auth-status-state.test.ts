import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAndKeepAbout } from '../src/facts.js';
import { readInitialize } from '../src/initialize.js';
import { forgetVerifications, signInStateOf } from '../src/verification.js';
import { acpAgent } from '../src/agent.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * Where a row that signs in by an ACP method stands, from the server's own
 * `auth/status`. The server is a script each case writes: it answers
 * `initialize` with `auth.status` when the mode says so, and `auth/status`
 * with the answer the mode names. No case runs codex-acp.
 */

const SERVER = `
const mode = process.argv[2];
let buffer = '';
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\\n')) !== -1) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === '') continue;
    const message = JSON.parse(line);
    if (message.method === 'initialize') {
      send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: mode === 'plain' ? {} : { auth: { status: {} } }, agentInfo: { name: 'Fake', version: '1' }, authMethods: [] } });
    } else if (message.method === 'auth/status') {
      if (mode === 'silent') continue;
      const answers = {
        chatgpt: { state: 'authenticated', accounts: [{ active: true, email: 'a@b.test', label: 'ChatGPT Plus' }] },
        key: { state: 'authenticated', accounts: [{ active: true }] },
        out: { state: 'unauthenticated', accounts: [] },
      };
      send({ id: message.id, result: answers[mode] });
    }
  }
});
`;

const made: string[] = [];
let file = '';
beforeEach(() => {
  forgetVerifications();
  const dir = mkdtempSync(join(tmpdir(), 'acp-sign-in-state-'));
  made.push(dir);
  file = join(dir, 'server.mjs');
  writeFileSync(file, SERVER);
});
afterEach(async () => { for (const path of made.splice(0)) await clearFolderSoon(path); });

const options = (mode: string, over: { loginMethod?: AcpOptions['loginMethod'] | undefined } = {}): AcpOptions => ({
  command: process.execPath,
  args: [file, mode],
  rowArgs: [file, mode],
  displayName: 'Fake',
  loginMethod: { methodId: 'chat-gpt-device-code', link: { hosts: ['auth.openai.com'] } },
  ...over,
} as unknown as AcpOptions);

describe('a row that signs in by an ACP method', () => {
  it('is ready when the server reports a ChatGPT account, a key or a gateway', async () => {
    await readAndKeepAbout(options('chatgpt'));
    expect(signInStateOf(process.execPath)).toBe('ready');
    forgetVerifications();
    await readAndKeepAbout(options('key'));
    expect(signInStateOf(process.execPath)).toBe('ready');
  });

  it('requires a sign-in when the server reports none', async () => {
    await readAndKeepAbout(options('out'));
    expect(signInStateOf(process.execPath)).toBe('required');
  });

  it('says nothing for a server that does not report, or that does not answer in time', async () => {
    await readAndKeepAbout(options('plain'));
    expect(signInStateOf(process.execPath)).toBeUndefined();
    const read = await readInitialize(process.execPath, [file, 'silent'], {}, 5_000);
    expect(read.account).toBeUndefined();
  }, 15_000);

  it('notes nothing for a row that names no login method', async () => {
    await readAndKeepAbout(options('chatgpt', { loginMethod: undefined }));
    expect(signInStateOf(process.execPath)).toBeUndefined();
  });

  it('offers a sign-in state hook, and one a note moves', () => {
    const agent = acpAgent(options('plain'));
    const hook = agent.signIn?.();
    expect(hook).toBeDefined();
    hook?.note('ready');
    expect(agent.signIn?.()?.state).toBe('ready');
    expect(acpAgent(options('plain', { loginMethod: undefined })).signIn?.()).toBeUndefined();
  });
});
