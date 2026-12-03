import { expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Bag } from '../src/types/common.js';
import type { ComputerPort } from '../src/types/computers.js';
import type { Peer } from '../src/types/rpc.js';
import type { SandboxCertificateStatus } from '../src/types/sandbox.js';

/*
 * VS Code's four sandbox certificate methods as this host serves them: the
 * capabilities a direct connection reads and a relayed one does not, the
 * status of each chat in its session's `_meta`, a change made through the
 * computers port, and every chat's status read again after a change that
 * failed too.
 */

const DIR = '/tmp/ahpd-host-sandbox-certificate';
const METHODS = ['install', 'rotate', 'remove', 'refresh'] as const;

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

interface Fake {
  port: ComputerPort;
  /** The calls the port took, in order. */
  calls: string[];
  /** What the port says now. */
  status: SandboxCertificateStatus;
  /** The next change fails with this. */
  failWith?: string;
}

const fake = (): Fake => {
  const state: Fake = {
    calls: [],
    status: { scopeId: 'host', state: 'notInstalled', canInstall: true, requiresRotation: false },
    port: undefined as unknown as ComputerPort,
  };
  const change = (name: string, next: SandboxCertificateStatus['state']) => async (): Promise<void> => {
    state.calls.push(name);
    if (state.failWith !== undefined) throw new Error(state.failWith);
    state.status = { ...state.status, state: next };
  };
  state.port = {
    how: async () => ({ command: 'true', args: [] }),
    sandboxCertificate: {
      status: async () => { state.calls.push('status'); return state.status; },
      install: change('install', 'installed'),
      rotate: change('rotate', 'installed'),
      remove: change('remove', 'notInstalled'),
    },
  };
  return state;
};

const opened = async (options: Parameters<typeof createHost>[0], opened?: Parameters<ReturnType<typeof createHost>['accept']>[3]) => {
  const host = createHost(options);
  const client = host.accept(peer(), undefined, undefined, opened);
  const ready = await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } }) as { _meta?: Bag };
  return { client, ready };
};

const stateOf = async (client: Awaited<ReturnType<typeof opened>>['client'], channel: string): Promise<Bag> =>
  ((await client.handle({ method: 'subscribe', params: { channel } })) as { snapshot: { state: Bag } }).snapshot.state;

const certificateOf = (state: Bag): Bag | undefined => (state._meta as Bag | undefined)?.['vscode.sandboxCertificate'] as Bag | undefined;

const session = async (client: Awaited<ReturnType<typeof opened>>['client'], uri: string): Promise<string> => {
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo' } });
  await settle();
  return String((await stateOf(client, uri)).defaultChat);
};

it('advertises the four capabilities to a direct connection and not to a relayed one or one with no port', async () => {
  const { ready } = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], computers: fake().port });
  for (const one of METHODS) expect(ready._meta?.[`vscode.sandboxCertificate.${one}`], one).toBe(true);
  const relayed = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], computers: fake().port }, { relayed: true });
  for (const one of METHODS) expect(relayed.ready._meta?.[`vscode.sandboxCertificate.${one}`], one).toBeUndefined();
  const none = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })] });
  for (const one of METHODS) expect(none.ready._meta?.[`vscode.sandboxCertificate.${one}`], one).toBeUndefined();
});

it('says each chat\'s status in its session\'s _meta, and reads it again after refresh', async () => {
  const f = fake();
  const { client } = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], computers: f.port });
  const uri = 'echo:/status';
  const chat = await session(client, uri);
  expect(certificateOf(await stateOf(client, uri))).toEqual({ version: 1, chats: { [chat]: { scopeId: 'host', state: 'notInstalled', canInstall: true, requiresRotation: false } } });
  f.status = { scopeId: 'host', state: 'installed', canInstall: true, requiresRotation: true };
  await client.handle({ method: 'vscode/refreshSandboxCertificate', params: { chat, scopeId: 'host' } });
  await settle();
  expect(certificateOf(await stateOf(client, uri))).toMatchObject({ chats: { [chat]: { state: 'installed', requiresRotation: true } } });
});

it('installs, rotates and removes through the port, and reads every chat\'s status again after each', async () => {
  const f = fake();
  const { client } = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], computers: f.port });
  const uri = 'echo:/change';
  const chat = await session(client, uri);
  await client.handle({ method: 'vscode/installSandboxCertificate', params: { chat, scopeId: 'host' } });
  await settle();
  expect(f.calls).toContain('install');
  expect(certificateOf(await stateOf(client, uri))).toMatchObject({ chats: { [chat]: { state: 'installed' } } });
  await client.handle({ method: 'vscode/rotateSandboxCertificate', params: { chat, scopeId: 'host' } });
  await client.handle({ method: 'vscode/removeSandboxCertificate', params: { chat, scopeId: 'host' } });
  await settle();
  expect(f.calls.filter((one) => one !== 'status')).toEqual(['install', 'rotate', 'remove']);
  expect(certificateOf(await stateOf(client, uri))).toMatchObject({ chats: { [chat]: { state: 'notInstalled' } } });
});

it('refuses a bad request in VS Code\'s words, and reads the status again after a change that failed', async () => {
  const f = fake();
  const { client } = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], computers: f.port });
  const uri = 'echo:/refused';
  const chat = await session(client, uri);
  const ask = async (method: string, params: Bag) => await client.handle({ method, params }).then(() => undefined, (error: Error) => error.message);
  expect(await ask('vscode/installSandboxCertificate', { chat: 'no uri', scopeId: 'host' })).toBe('chat must be a valid URI');
  expect(await ask('vscode/installSandboxCertificate', { chat, scopeId: ' ' })).toBe('chat and scopeId must be non-empty');
  expect(await ask('vscode/installSandboxCertificate', { chat: 'ahp-chat:/gone', scopeId: 'host' }))
    .toBe('The chat is no longer running. Reopen it before changing sandbox certificate trust.');
  expect(await ask('vscode/installSandboxCertificate', { chat, scopeId: 'other' }))
    .toBe('The sandbox runtime changed. Review the certificate target and try again.');
  expect(f.calls.filter((one) => one !== 'status')).toEqual([]);

  f.failWith = 'the OS refused';
  const before = f.calls.filter((one) => one === 'status').length;
  expect(await ask('vscode/installSandboxCertificate', { chat, scopeId: 'host' })).toBe('the OS refused');
  expect(f.calls.filter((one) => one === 'status').length).toBeGreaterThan(before);
});

it('does not serve the methods over a relayed connection', async () => {
  const { client } = await opened({ path: DIR, agents: [echo({ path: DIR, pace: 0 })], computers: fake().port }, { relayed: true });
  const error = await client.handle({ method: 'vscode/refreshSandboxCertificate', params: { chat: 'ahp-chat:/x', scopeId: 'host' } }).then(() => undefined, (one: Error) => one.message);
  expect(error).toContain('Method not found');
});
