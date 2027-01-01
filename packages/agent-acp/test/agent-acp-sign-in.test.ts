import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { codeOf, acpSigner } from '../src/signin.js';
import { acpAgent } from '../src/agent.js';
import type { SignInFlow } from '@ahpd/sdk';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * An ACP server's own sign-in as a flow, against a server script each case
 * names by its mode. The server offers `chat-gpt-device-code` and sends a URL
 * elicitation the way codex-acp 2.18.0 does. No case runs codex-acp.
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
      pending = message.id;
      if (mode === 'quiet') { send({ id: pending, result: {} }); continue; }
      if (mode === 'refuse') { send({ id: pending, error: { code: -32000, message: 'secret server words' } }); continue; }
      const url = mode === 'evil' ? 'https://evil.example/codex/device' : 'https://auth.openai.com/codex/device';
      send({ id: 900, method: 'elicitation/create', params: mode === 'form'
        ? { mode: 'form', message: 'Fill this', requestedSchema: { type: 'object', properties: {} } }
        : { mode: 'url', requestId: 2, url, message: 'Sign in to ChatGPT and enter this code: AAAA-BBBB', elicitationId: 'e1' } });
    }
    else if (message.id === 900) {
      if (message.result?.action === 'accept' && mode !== 'hang') setTimeout(() => send({ id: pending, result: {} }), mode === 'slow' ? 300 : 50);
      else if (message.result?.action !== 'accept') send({ id: pending, error: { code: -32000, message: 'declined' } });
    }
  }
});
`;

const made: string[] = [];
afterEach(async () => { for (const path of made.splice(0)) await clearFolderSoon(path); });

const signerFor = (mode: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-sign-in-'));
  made.push(dir);
  const file = join(dir, 'server.mjs');
  writeFileSync(file, SERVER);
  return acpSigner({ command: process.execPath, args: [file, mode], methodId: 'chat-gpt-device-code', hosts: ['auth.openai.com'] });
};

const refused = async (work: Promise<unknown>): Promise<string> => {
  try { await work; } catch (error) { return (error as Error).message; }
  throw new Error('it did not throw');
};

describe('the ACP signer', () => {
  it('shows the page and the code the server sent, and settles when the person is done', async () => {
    const flow = await signerFor('slow').begin() as Extract<SignInFlow<void>, { kind: 'wait' }>;
    expect(flow.kind).toBe('wait');
    expect(flow.shown).toMatchObject({ url: 'https://auth.openai.com/codex/device', code: 'AAAA-BBBB', message: 'Sign in to ChatGPT and enter this code: AAAA-BBBB', expires: 540 });
    await expect(flow.done).resolves.toBeUndefined();
    await flow.close?.();
  });

  it('refuses a page at a host the row does not name, and never shows it', async () => {
    const said = await refused(signerFor('evil').begin());
    expect(said).toContain('not at a host this agent names');
    expect(said).not.toContain('evil.example');
  });

  it('names the methods the server offers when it lacks the one asked', async () => {
    expect(await refused(signerFor('other').begin())).toBe('The agent offers api-key, not chat-gpt-device-code');
  });

  it('declines a form, and refuses in its own words, never the server\'s', async () => {
    expect(await refused(signerFor('form').begin())).toBe('The agent refused the sign-in');
    const said = await refused(signerFor('refuse').begin());
    expect(said).toBe('The agent refused the sign-in');
    expect(said).not.toContain('secret server words');
  });

  it('answers a signed-in agent with a flow that is done at once', async () => {
    const flow = await signerFor('quiet').begin() as Extract<SignInFlow<void>, { kind: 'wait' }>;
    expect(flow.shown).toMatchObject({ url: '', message: 'The agent is already signed in.' });
    await expect(flow.done).resolves.toBeUndefined();
  });

  it('reads the code out of a message, and nothing out of one with none', () => {
    expect(codeOf('Sign in to ChatGPT and enter this code: YLHO-0Q4I0')).toBe('YLHO-0Q4I0');
    expect(codeOf('Open the page')).toBeUndefined();
  });
});

describe('the agent', () => {
  const options = (over: Partial<AcpOptions>): AcpOptions => ({ command: process.execPath, args: [], ...over } as AcpOptions);

  it('offers a signer only when its row names a login method', () => {
    expect(acpAgent(options({})).signer?.()).toBeUndefined();
    const named = acpAgent(options({ loginMethod: { methodId: 'chat-gpt-device-code', link: { hosts: ['auth.openai.com'] } } }));
    expect(named.signer?.()).toBeDefined();
  });
});
