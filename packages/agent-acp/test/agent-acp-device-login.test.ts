import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeIn } from '../../sdk/src/agents/links.js';
import { CODE_PATTERN, deviceLogin, deviceLoginOf, inputOf } from '../src/devicelogin.js';
import { presets } from '../src/presets.js';

/*
 * A sign-in by ACP `authenticate`, with a server script the case writes.
 * It offers `chat-gpt-device-code`, sends a URL elicitation the way
 * codex-acp 2.18.0 does, and answers `authenticate` once the client accepts.
 */

const SERVER = `
const mode = process.argv[2];
let buffer = '';
let pending;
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
      send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: mode === 'other' ? [{ id: 'api-key', name: 'Key' }] : [{ id: 'chat-gpt-device-code', name: 'Device' }] } });
    }
    else if (message.method === 'authenticate') {
      if (mode === 'hang') { pending = message.id; continue; }
      if (mode === 'refuse') { send({ id: message.id, error: { code: -32000, message: 'Sign-in was refused' } }); continue; }
      pending = message.id;
      send({ id: 900, method: 'elicitation/create', params: mode === 'form'
        ? { mode: 'form', message: 'Fill this', requestedSchema: { type: 'object', properties: {} } }
        : { mode: 'url', requestId: 2, url: 'https://auth.openai.com/codex/device', message: 'Sign in to ChatGPT and enter this code: AAAA-BBBB', elicitationId: 'e1' } });
    }
    else if (message.id === 900) {
      send({ id: pending, result: message.result?.action === 'accept' ? {} : undefined, ...(message.result?.action === 'accept' ? {} : { error: { code: -32000, message: 'declined ' + message.result?.action } }) });
    }
  }
});
`;

const serverFor = (mode: string): { command: string; args: string[] } => {
  const dir = mkdtempSync(join(tmpdir(), 'devicelogin-'));
  const file = join(dir, 'server.mjs');
  writeFileSync(file, SERVER);
  return { command: process.execPath, args: [file, mode] };
};

const run = async (mode: string, limit?: number): Promise<{ lines: string[]; result: Awaited<ReturnType<typeof deviceLogin>> }> => {
  const lines: string[] = [];
  const { command, args } = serverFor(mode);
  const result = await deviceLogin({ command, args, methodId: 'chat-gpt-device-code' }, (line) => lines.push(line), limit);
  return { lines, result };
};

describe('deviceLogin', () => {
  it('says the page and the server message, then signs in', async () => {
    const { lines, result } = await run('url');
    expect(result).toEqual({ ok: true });
    expect(lines).toEqual([
      'Sign in to ChatGPT and enter this code: AAAA-BBBB',
      'Code: AAAA-BBBB',
      'Open this page in a browser: https://auth.openai.com/codex/device',
      'Signed in.',
    ]);
  });

  it('fails naming the methods the server offers when it lacks the one asked', async () => {
    const { lines, result } = await run('other');
    expect(result).toEqual({ ok: false, reason: 'the server offers api-key, not chat-gpt-device-code' });
    expect(lines).toEqual([]);
  });

  it('declines a form elicitation', async () => {
    const { lines, result } = await run('form');
    expect(result.ok).toBe(false);
    expect(lines).not.toContain('Signed in.');
  });

  it('gives the server reason when it refuses', async () => {
    const { result } = await run('refuse');
    expect(result).toEqual({ ok: false, reason: 'Sign-in was refused' });
  });

  it('stops waiting for a page nobody finishes', async () => {
    const { result } = await run('hang', 400);
    expect(result).toEqual({ ok: false, reason: 'the page was not finished in time' });
  });
});

describe('inputOf', () => {
  it('reads the command, the repeated args and the method', () => {
    expect(inputOf(['--command', 'codex-acp', '--arg', 'a', '--arg', 'b', '--method', 'm'])).toEqual({ command: 'codex-acp', args: ['a', 'b'], methodId: 'm' });
  });
  it('reads nothing from a missing piece or an unknown flag', () => {
    expect(inputOf(['--method', 'm'])).toBeUndefined();
    expect(inputOf(['--command', 'x', '--method'])).toBeUndefined();
    expect(inputOf(['--command', 'x', '--method', 'm', '--what', 'y'])).toBeUndefined();
  });
});

describe('deviceLoginOf', () => {
  it('is nothing for a row with no login method', () => {
    expect(deviceLoginOf({})).toBeUndefined();
  });
  it('runs this program with the method and the page hosts', () => {
    const login = deviceLoginOf({ loginMethod: { methodId: 'chat-gpt-device-code', link: { hosts: ['auth.openai.com'] } } });
    expect(login?.link).toEqual({ hosts: ['auth.openai.com'] });
    expect(codeIn('Code: AAAA-BBBB', login?.userCode ?? '')).toBe('AAAA-BBBB');
    expect(codeIn('Sign in: AAAA-BBBB', CODE_PATTERN)).toBeUndefined();
    expect(login?.args.slice(-2)).toEqual(['--method', 'chat-gpt-device-code']);
    expect(login?.args.some((one) => /devicelogin\.(js|ts)$/.test(one))).toBe(true);
  });
  it('is on the codex row', () => {
    expect(presets['codex']?.loginMethod?.methodId).toBe('chat-gpt-device-code');
  });
});
