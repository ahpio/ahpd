/*
 * `ahpd connector <verb>`, served under `/api` and at the terminal.
 *
 * The served commands run over the sdk's own connectors channel and its one
 * `x-ahpd/invokeOperation`, wired by `servedOperations` as the daemon wires
 * them, so what is pinned here is the whole path a request takes after the
 * gate: the operation, its grant, the owner's rule and the record it writes.
 */

import { check } from '@cofold/commands';
import type { JsonSchema, Output } from '@cofold/commands';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connectorsChannel, invokeOperation, memoryRecords } from '@ahpd/sdk';
import type { Connector, Principal, RecordCollection, ServedAdapter, Vault } from '@ahpd/sdk';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { optionsFrom } from '../src/commands/options.js';
import { cliRegistry } from '../src/commands/registry.js';
import { apiOrigins } from '../src/commands/run.js';
import { overlaid } from '../src/commands/kinds.js';
import { servedOperations, servedRegistry, type ServedFacts } from '../src/commands/served.js';
import { apiHandler } from '../src/http.js';
import { clearFolder } from '../../../tools/holders.ts';

const AUTHORITY = '127.0.0.1:9352';
const URI = 'x-ahpd-connectors://';

/** A vault that is a map. */
const made = (): Vault & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return {
    held,
    get: async (name) => held.get(name),
    set: async (name, value) => { held.set(name, value); },
    delete: async (name) => held.delete(name),
    list: async () => [...held.keys()].sort(),
  };
};

/** A person who holds the grants named, and nothing else. */
const person = (id: string, grants: string[]): Principal => ({ id, roles: [], can: (grant) => grants.includes(grant) });

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ahpd-connector-commands-')); });
afterEach(() => { clearFolder(home); });

/** The daemon's served commands over one `webhook` adapter, with what the adapter was opened with. */
async function daemon() {
  const collection: RecordCollection = await memoryRecords().collection('connectors', { format: 'json' });
  const opened: Connector[] = [];
  const checked: string[] = [];
  const vault = made();
  const adapters: Record<string, ServedAdapter> = {
    webhook: {
      name: 'webhook',
      title: 'Webhook',
      description: 'Receives calls at a URL.',
      by: 'webhook',
      schema: { type: 'object', properties: { target: { type: 'string' }, key: { type: 'string', writeOnly: true } }, required: ['target'] },
      capabilities: [],
      open: (connector: Connector) => { opened.push(connector); return () => {}; },
      check: async (connector: Connector) => { checked.push(connector.id); return { result: 'ok' }; },
    },
    vendor: {
      name: 'vendor',
      title: 'Vendor',
      description: 'An account a person signs in to and pastes a code from.',
      by: 'vendor',
      schema: { type: 'object', properties: { key: { type: 'string', secret: true } }, required: ['key'] },
      capabilities: [],
      open: (connector: Connector) => { opened.push(connector); return () => {}; },
      check: async () => ({ result: 'ok' }),
      signIn: {
        title: 'Sign in with Vendor',
        field: 'key',
        url: (challenge: string, state: string) => `https://vendor.test/auth?state=${state}`,
        exchange: async (code: string) => `sk-for-${code}`,
      },
    },
  };
  const schemaCheck = (value: unknown, schema: Record<string, unknown>, label: string): void => { check(value, schema as JsonSchema, label); };
  const connectors = connectorsChannel({ collection, adapters: () => adapters, vault: () => vault, check: schemaCheck });
  const command = invokeOperation({ channels: () => ({ [URI]: connectors.operations }), check: schemaCheck });
  const config = join(home, 'config.json');
  writeFileSync(config, '{}\n');
  const facts: ServedFacts = {
    options: optionsFrom({ configFile: config }),
    configFile: config,
    running: () => ({ pid: process.pid, url: `ws://${AUTHORITY}`, host: '127.0.0.1', port: 9352, paths: [], startedAt: '' }),
    turning: () => [],
    restart: () => ({ restartDelayMs: 0 }),
    ...servedOperations(command, { [URI]: connectors.channel.channel }, connectors.methods),
  };
  const registry = servedRegistry(facts);
  const handler = apiHandler({
    registry,
    token: 'root-secret',
    program: { name: 'ahpd', version: '0.0.0' },
    origins: () => apiOrigins('127.0.0.1', undefined, 9352),
  });
  /** One request with the deployment token. */
  const api = async (method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const answer = await handler(new Request(`http://${AUTHORITY}/api${path}`, {
      method,
      headers: { host: AUTHORITY, authorization: 'Bearer root-secret', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    return { status: answer.status, body: await answer.json() as Record<string, unknown> };
  };
  /** One served command run as a person, past the gate. */
  const as = async (actor: Principal, id: string, input: Record<string, unknown>): Promise<Output | null> => {
    const found = registry.find(id);
    if (found === undefined) throw new Error(`no ${id}`);
    return await registry.execute(found, { surface: 'http', input, request: { actor } });
  };
  return { api, as, collection, opened, checked, vault };
}

describe('connector commands, served', () => {
  it('makes, lists, changes, checks, turns off and on, and removes a connector with the deployment token', async () => {
    const { api, collection, opened, checked, vault } = await daemon();

    const made = await api('POST', '/connector/create', { id: 'hook', adapter: 'webhook', config: { target: 'a' }, set: ['key=sk-1'] });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ id: 'hook', adapter: 'webhook', owner: 'host', state: 'ready' });
    // The key went to the vault, and the adapter was opened with it.
    expect(vault.held.get('host:connector/hook/key')).toBe('sk-1');
    expect(opened.at(-1)?.config).toEqual({ target: 'a', key: 'sk-1' });

    const listed = await api('GET', '/connector/list');
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject([{ id: 'hook', adapter: 'webhook', state: 'ready' }]);

    const taken = await api('POST', '/connector/create', { id: 'hook', adapter: 'webhook', config: { target: 'b' } });
    expect(taken.status).toBe(400);
    expect(taken.body['message']).toBe('x-ahpd-connectors already holds hook; connector/update changes it');

    const changed = await api('POST', '/connector/update/hook', { title: 'Hook', set: ['target=b'] });
    expect(changed.body).toMatchObject({ id: 'hook', title: 'Hook', owner: 'host' });
    // The key it was not sent is kept.
    expect(opened.at(-1)?.config).toEqual({ target: 'b', key: 'sk-1' });

    const asked = checked.length;
    expect((await api('POST', '/connector/check/hook')).body).toMatchObject({ id: 'hook', state: 'ready' });
    expect(checked.length).toBe(asked + 1);

    expect((await api('POST', '/connector/disable/hook')).body).toMatchObject({ state: 'disabled', enabled: false });
    expect((await api('POST', '/connector/enable/hook')).body).toMatchObject({ state: 'ready', enabled: true });

    expect((await api('POST', '/connector/remove/hook')).status).toBe(200);
    expect(await collection.get('hook')).toBeUndefined();
    expect(vault.held.has('host:connector/hook/key')).toBe(false);
  });

  it('signs a connector in again: the start answers the page, and the finish takes the pasted code', async () => {
    const { api, vault } = await daemon();
    // A key typed by hand first, as a person who has one does.
    await api('POST', '/connector/create', { id: 'v', adapter: 'vendor', config: { key: 'sk-typed' } });
    expect(vault.held.get('host:connector/v/key')).toBe('sk-typed');

    const started = await api('POST', '/connector/signin/v');
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ flow: 'code', url: `https://vendor.test/auth?state=${String(started.body['state'])}` });

    const finished = await api('POST', '/connector/signin-finish', { state: started.body['state'], code: 'abc' });
    expect(finished.body).toMatchObject({ id: 'v', adapter: 'vendor', state: 'ready' });
    expect(vault.held.get('host:connector/v/key')).toBe('sk-for-abc');
  });

  it('takes the adapter an update is sent only when it is the record\'s own', async () => {
    const { api } = await daemon();
    await api('POST', '/connector/create', { id: 'hook', adapter: 'webhook', config: { target: 'a' } });
    // The file a record was made from names its adapter, and serves its update.
    expect((await api('POST', '/connector/update/hook', { adapter: 'webhook', title: 'Same' })).body).toMatchObject({ title: 'Same' });
    const moved = await api('POST', '/connector/update/hook', { adapter: 'vendor' });
    expect(moved.status).toBe(400);
    expect(moved.body['message']).toBe('hook is made from webhook, and an edit keeps it; remove it and create one from vendor');
  });

  it('offers no sign-in on a connector whose adapter takes a typed key alone', async () => {
    const { api } = await daemon();
    await api('POST', '/connector/create', { id: 'hook', adapter: 'webhook', config: { target: 'a' } });
    const refused = await api('POST', '/connector/signin/hook');
    expect(refused.status).toBe(400);
    expect(refused.body['message']).toBe('connector/signin is not offered on hook now');
  });

  it('answers 404 for a connector the daemon does not hold', async () => {
    const { api } = await daemon();
    const missing = await api('POST', '/connector/check/nope');
    expect(missing.status).toBe(404);
    expect(missing.body['message']).toBe('No nope on x-ahpd-connectors://');
  });

  it('lets a person make their own connector, and not the host\'s', async () => {
    const { as, collection } = await daemon();
    const cy = person('cy', ['connector:list', 'connector:put', 'connector:remove']);

    const own = await as(cy, 'connector.create', { id: 'mine', adapter: 'webhook', owner: 'user:cy', config: { target: 'a' } });
    expect(own?.data).toMatchObject({ id: 'mine', owner: 'user:cy' });

    await expect(as(cy, 'connector.create', { id: 'theirs', adapter: 'webhook', owner: 'host', config: { target: 'a' } }))
      .rejects.toThrow();
    expect(await collection.get('theirs')).toBeUndefined();
  });

  it('refuses a person without the grant before anything runs', async () => {
    const { as, collection } = await daemon();
    const bo = person('bo', ['connector:list']);
    await expect(as(bo, 'connector.create', { id: 'x', adapter: 'webhook', owner: 'user:bo', config: { target: 'a' } }))
      .rejects.toThrow(/connector:put/u);
    expect(await collection.get('x')).toBeUndefined();
  });

  it('lists only what a person may read', async () => {
    const { api, as } = await daemon();
    await api('POST', '/connector/create', { id: 'hosts', adapter: 'webhook', config: { target: 'a' } });
    const cy = person('cy', ['connector:list', 'connector:put']);
    await as(cy, 'connector.create', { id: 'cys', adapter: 'webhook', owner: 'user:cy', config: { target: 'a' } });
    const di = person('di', ['connector:list']);
    const seen = (await as(di, 'connector.list', {}))?.data as { id: string }[];
    expect(seen.map((one) => one.id)).not.toContain('cys');
  });
});

describe('connector commands at the terminal', () => {
  it('declares every operation of the list as a command', () => {
    const ids = cliRegistry().commands.map((one) => one.id).filter((id) => id.startsWith('connector.'));
    expect(ids.sort()).toEqual([
      'connector.check', 'connector.create', 'connector.disable', 'connector.enable', 'connector.list', 'connector.logout', 'connector.remove',
      'connector.signin', 'connector.signin-finish', 'connector.update',
    ]);
  });

  it('says to start a daemon when none is recorded', async () => {
    const registry = cliRegistry();
    const found = registry.find('connector.list');
    if (found === undefined) throw new Error('no connector.list');
    await expect(registry.execute(found, { surface: 'cli', input: {} })).rejects.toThrow('No daemon is running. Start one with ahpd start.');
  });
});

describe('--from-file under the flags', () => {
  it('keeps the file\'s values, lets a flag win, and merges config one level', () => {
    const file = { adapter: 'whatsapp', title: 'From the file', owner: 'team:ops', config: { phoneNumberId: '1', simulate: true, token: 'sk-file' } };
    const flags = { title: 'From the flag', config: { token: 'sk-flag' } };
    expect(overlaid(file, flags)).toEqual({
      adapter: 'whatsapp',
      title: 'From the flag',
      owner: 'team:ops',
      config: { phoneNumberId: '1', simulate: true, token: 'sk-flag' },
    });
  });

  it('replaces a list a flag gives, rather than adding to it', () => {
    expect(overlaid({ tags: ['a', 'b'] }, { tags: ['c'] })).toEqual({ tags: ['c'] });
  });
});
