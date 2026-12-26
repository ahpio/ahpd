import { loggerOf } from '../src/log.js';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONNECTORS_CALLBACK_PATH, connectorsChannel, refreshPoint, retryAt } from '../src/connectors/channel.js';
import { adaptersChannel } from '../src/connectors/adapters.js';
import { authorizeUrl, exchangeToken, refreshSignIn } from '../src/connectors/oauth.js';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { fileResources } from '../src/resources/resources.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { pluginHost } from '../src/plugins/plugins.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Adapter, Connector, RedirectSignIn, ServedAdapter } from '../src/types/connectors.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { RecordCollection } from '../src/types/records.js';
import type { Users } from '../src/types/users.js';
import type { Vault } from '../src/types/vault.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A connector made by the OAuth 2.0 authorization code flow.
 *
 * The start answers the provider's URL with a state and a PKCE challenge. The
 * provider sends the browser back to the host's callback with the state and a
 * code, and the host exchanges the code at the token endpoint with the
 * verifier it kept, then runs the put as the person who started. A finish
 * that waits is answered the row. The callback takes only a state this host
 * issued, once, within ten minutes, and no page carries a code or a token.
 */

const SIGNIN = 'x-ahpd/connectors/signin';
const FINISH = 'x-ahpd/connectors/signin-finish';
const CONNECTORS = 'x-ahpd-connectors://';
const ADAPTERS = 'x-ahpd-adapters://';
const ROOT = 'ahp-root://';

const ORIGIN = 'http://localhost:4100';
const CALLBACK = `${ORIGIN}${CONNECTORS_CALLBACK_PATH}`;
const AUTHORIZE = 'https://provider.test/oauth/authorize';
const TOKEN = 'https://provider.test/oauth/token';
const CLIENT_ID = 'client-1';
const CLIENT_SECRET = 'client-secret-1';
const CODE = 'the-provider-code';
const ACCESS = 'at-exchanged-1';
const REFRESH = 'rt-exchanged-1';

type Bag = Record<string, any>;

/** The test adapter's schema: the app's client, and the tokens the sign-in fills. */
const SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    clientId: { type: 'string' },
    clientSecret: { type: 'string', secret: true },
    token: { type: 'string', secret: true },
    refresh: { type: 'string', secret: true },
    account: { type: 'string' },
  },
  required: ['clientId', 'token'],
};

/** The declared redirect sign-in the host runs the RFC's requests for. */
const DECLARED: RedirectSignIn = {
  flow: 'redirect',
  title: 'Sign in with Provider',
  field: 'token',
  refreshField: 'refresh',
  authorize: AUTHORIZE,
  token: TOKEN,
  scopes: ['read', 'write'],
  clientId: 'clientId',
  clientSecret: 'clientSecret',
  params: { access_type: 'offline' },
};

const check = (value: unknown, schema: Bag, label: string): void => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const given = value as Bag;
  const properties = (schema['properties'] ?? {}) as Bag;
  for (const name of (schema['required'] ?? []) as string[]) {
    if (given[name] === undefined) throw new Error(`${label}.${name} is required`);
  }
  for (const name of Object.keys(given)) {
    if (!(name in properties)) throw new Error(`${label}.${name} is not a field`);
  }
};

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

/** What the fake token endpoint was sent, and what it answers. */
interface Provider {
  forms: Record<string, string>[];
  status: number;
  body: unknown;
}

let home: string;
let usersFile: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-redirect-'));
  usersFile = join(home, 'users.json');
  writeUsers(['connector:list', 'connector:put', 'connector:remove']);
});
afterEach(() => {
  vi.useRealTimers();
  clearFolder(home);
});

const writeUsers = (writer: string[]): void => {
  writeFileSync(usersFile, JSON.stringify({
    roles: { writer, other: ['connector:list', 'connector:put', 'connector:remove'] },
    users: [
      { id: 'cy', roles: ['writer'] },
      { id: 'di', roles: ['other'] },
    ],
  }));
};

type Host = ReturnType<typeof createHost>;

async function served(options: { callbackUrl?: string | undefined; browserSession?: (request: Request) => Promise<`user:${string}` | undefined> } = { callbackUrl: CALLBACK }) {
  const collection: RecordCollection = await memoryRecords().collection('connectors', { format: 'json' });
  const opened: Connector[] = [];
  const problems: string[] = [];
  const vault = made();
  const provider: Provider = { forms: [], status: 200, body: { access_token: ACCESS, refresh_token: REFRESH, token_type: 'bearer' } };
  const custom = { urls: [] as Bag[], exchanges: [] as Bag[] };
  const fetching = (async (input: unknown, init?: RequestInit) => {
    expect(String(input)).toBe(TOKEN);
    expect(init?.method).toBe('POST');
    provider.forms.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
    return new Response(JSON.stringify(provider.body), { status: provider.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const adapters: Record<string, ServedAdapter> = {
    provider: {
      name: 'provider',
      title: 'Provider',
      description: 'An account that signs in by redirect.',
      by: 'provider',
      schema: SCHEMA,
      capabilities: [],
      open: (connector: Connector) => { opened.push(connector); },
      check: async () => ({ result: 'ok' }),
      signIn: DECLARED,
    },
    custom: {
      name: 'custom',
      title: 'Custom',
      description: 'A provider the declared fields cannot describe.',
      by: 'custom',
      schema: SCHEMA,
      capabilities: [],
      open: (connector: Connector) => { opened.push(connector); },
      signIn: {
        flow: 'redirect',
        title: 'Sign in with Custom',
        field: 'token',
        account: 'account',
        url: (asked) => {
          custom.urls.push(asked);
          return `https://custom.test/auth?state=${asked.state}`;
        },
        exchange: async (asked) => {
          custom.exchanges.push(asked);
          return { token: ACCESS, account: 'cy@custom.test', clientId: 'smuggled' };
        },
      },
    },
  };
  const connectors = connectorsChannel({
    collection,
    adapters: () => adapters,
    vault: () => vault,
    check,
    callbackUrl: () => options.callbackUrl,
    ...(options.browserSession === undefined ? {} : { browserSession: options.browserSession }),
    fetch: fetching,
    onProblem: (line) => { problems.push(line); },
  });
  const lists = adaptersChannel({ adapters: () => adapters });
  const wire = servedRecords('ahpd', [connectors.channel, lists.channel], connectors.methods);
  const users = fileUsers({ path: usersFile });
  const host = createHost({
    path: home,
    agents: [{ ...echo({ path: home, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(),
    channels: wire.channels,
    methods: wire.methods,
    users,
  });
  /** The browser arriving at the callback with `query`. */
  const arrive = async (query: Record<string, string>, method = 'GET', headers: Record<string, string> = {}): Promise<{ status: number; text: string; headers: Headers }> => {
    const answer = await connectors.callback(new Request(`${CALLBACK}?${new URLSearchParams(query).toString()}`, { method, headers }));
    return { status: answer.status, text: await answer.text(), headers: answer.headers };
  };
  return { host, users, collection, opened, problems, vault, provider, custom, arrive, close: async () => { await host.close(); } };
}

const as = async (host: Host, users: Users, id: string) => {
  const token = await users.mint(id);
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {}, notify: () => {},
  });
  await client.handle({
    method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag) => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  const rows = async (channel = CONNECTORS): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel }) as Bag;
    const records = (answer['result'] as Bag)['snapshot'].state.records as { id: string; record: Bag }[];
    return Object.fromEntries(records.map((one) => [one.id, one.record]));
  };
  return { call, rows };
};

/** Start a redirect sign-in as `who`, and answer its state and URL. */
const started = async (who: Awaited<ReturnType<typeof as>>, adapter = 'provider', id = 'pv'): Promise<{ state: string; url: string; result: Bag }> => {
  const answer = await who.call(SIGNIN, {
    id, adapter, owner: 'user:cy', title: 'Provider CI', config: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET },
  });
  if (!('result' in answer)) throw new Error(`the start refused: ${JSON.stringify(answer)}`);
  return { state: answer.result['state'] as string, url: answer.result['url'] as string, result: answer.result };
};

const CONTEXT: LoaderContext = {
  path: '/tmp/redirect',
  paths: ['/tmp/redirect'],
  version: '0.0.0',
  hostName: 'host',
  configDir: '/tmp/redirect',
  log: loggerOf(() => {}),
  say: () => {},
};

it('signs in by redirect: the URL, the callback, the exchange with the verifier, and the vault', async () => {
  const { host, users, collection, opened, vault, provider, arrive, problems, close } = await served();
  const cy = await as(host, users, 'cy');

  const { state, url, result } = await started(cy);
  expect(result['expires']).toBe(600);
  const asked = new URL(url);
  expect(`${asked.origin}${asked.pathname}`).toBe(AUTHORIZE);
  expect(Object.fromEntries(asked.searchParams)).toEqual({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK,
    state,
    scope: 'read write',
    code_challenge: asked.searchParams.get('code_challenge'),
    code_challenge_method: 'S256',
    access_type: 'offline',
  });
  // The URL carries no secret of the client.
  expect(url).not.toContain(CLIENT_SECRET);

  // A finish waits for the browser to come back.
  const finished = cy.call(FINISH, { state });
  expect(await collection.get('pv')).toBeUndefined();

  const page = await arrive({ state, code: CODE });
  expect(page.status).toBe(200);
  expect(page.text).toContain('Signed in');
  expect(page.headers.get('cache-control')).toBe('no-store');
  expect(page.headers.get('referrer-policy')).toBe('no-referrer');
  expect(await finished).toMatchObject({ result: { id: 'pv', adapter: 'provider', owner: 'user:cy', state: 'ready' } });

  // The token endpoint was sent the code, the verifier whose challenge the URL carried, and the client.
  expect(provider.forms).toHaveLength(1);
  const form = provider.forms[0] ?? {};
  expect(form).toMatchObject({
    grant_type: 'authorization_code', code: CODE, redirect_uri: CALLBACK, client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
  });
  expect(createHash('sha256').update(form['code_verifier'] ?? '').digest('base64url')).toBe(asked.searchParams.get('code_challenge'));

  // The tokens and the client secret are the vault's, and the record keeps references.
  expect(await vault.get('user:cy/connector/pv/token')).toBe(ACCESS);
  expect(await vault.get('user:cy/connector/pv/refresh')).toBe(REFRESH);
  expect(await vault.get('user:cy/connector/pv/clientSecret')).toBe(CLIENT_SECRET);
  const stored = await collection.get('pv');
  expect(stored?.['config']).toEqual({
    clientId: CLIENT_ID,
    clientSecret: { $secret: 'user:cy/connector/pv/clientSecret' },
    token: { $secret: 'user:cy/connector/pv/token' },
    refresh: { $secret: 'user:cy/connector/pv/refresh' },
  });
  expect(opened.at(-1)?.config).toMatchObject({ token: ACCESS, refresh: REFRESH });

  // No page, row, record or problem line carries the code, the verifier or a token.
  const rows = JSON.stringify(await cy.rows());
  for (const secret of [CODE, form['code_verifier'] ?? '', ACCESS, REFRESH, CLIENT_SECRET]) {
    expect(page.text).not.toContain(secret);
    expect(rows).not.toContain(secret);
    expect(JSON.stringify(stored)).not.toContain(secret);
  }
  expect(problems).toEqual([]);

  // A finish after the callback is still answered the row.
  expect(await cy.call(FINISH, { state })).toMatchObject({ result: { id: 'pv' } });
  await close();
});

it('uses a state once, and refuses one it never issued', async () => {
  const { host, users, provider, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);

  const unknown = await arrive({ state: 'not-a-state', code: CODE });
  expect(unknown.status).toBe(400);
  expect(unknown.text).toContain('Sign-in not found');
  expect(unknown.text).not.toContain('not-a-state');
  expect((await arrive({ code: CODE })).status).toBe(400);

  expect((await arrive({ state, code: CODE })).status).toBe(200);
  const again = await arrive({ state, code: 'another-code' });
  expect(again.status).toBe(400);
  expect(provider.forms).toHaveLength(1);
  await close();
});

type Arrive = Awaited<ReturnType<typeof served>>['arrive'];

/** The browser arriving with a host session of `who`'s, carried as the test's `x-session` header. */
const arriveWith = (arrive: Arrive, query: Record<string, string>, who: string) => arrive(query, 'GET', { 'x-session': who });

/** A browser session read off a `x-session` header, as the daemon reads one off the bearer. */
const sessionHeader = async (request: Request): Promise<`user:${string}` | undefined> => {
  const who = request.headers.get('x-session');
  if (who === 'broken') throw new Error('the directory did not answer');
  return who === null ? undefined : `user:${who}`;
};

it('takes the callback in the starter\'s own browser session', async () => {
  const { host, users, provider, arrive, close } = await served({ callbackUrl: CALLBACK, browserSession: sessionHeader });
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  const finished = cy.call(FINISH, { state });
  const answer = await arriveWith(arrive, { state, code: CODE }, 'cy');
  expect(answer.status).toBe(200);
  expect(provider.forms).toHaveLength(1);
  expect(await finished).toMatchObject({ result: { id: 'pv', owner: 'user:cy' } });
  await close();
});

it('refuses the callback in another person\'s browser session, and ends the sign-in unexchanged', async () => {
  const { host, users, provider, collection, arrive, close } = await served({ callbackUrl: CALLBACK, browserSession: sessionHeader });
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  const finished = cy.call(FINISH, { state });
  const answer = await arriveWith(arrive, { state, code: CODE }, 'di');
  expect(answer.status).toBe(403);
  expect(answer.text).toContain('Sign-in refused');
  expect(answer.text).not.toContain('cy');
  expect(provider.forms).toHaveLength(0);
  expect(await finished).toMatchObject({ code: -32009 });
  expect(await collection.get('pv')).toBeUndefined();
  // The state is spent: the starter's own browser cannot use it after.
  expect((await arriveWith(arrive, { state, code: CODE }, 'cy')).status).toBe(400);
  await close();
});

it('falls back to the state alone when the browser carries no host session', async () => {
  const { host, users, provider, arrive, close } = await served({ callbackUrl: CALLBACK, browserSession: sessionHeader });
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  expect((await arrive({ state, code: CODE })).status).toBe(200);
  expect(provider.forms).toHaveLength(1);
  await close();
});

it('keeps the state when the browser\'s session cannot be read', async () => {
  const { host, users, provider, arrive, problems, close } = await served({ callbackUrl: CALLBACK, browserSession: sessionHeader });
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  const broken = await arriveWith(arrive, { state, code: CODE }, 'broken');
  expect(broken.status).toBe(500);
  expect(provider.forms).toHaveLength(0);
  expect(problems.some((line) => line.includes('could not be read'))).toBe(true);
  expect((await arriveWith(arrive, { state, code: CODE }, 'cy')).status).toBe(200);
  await close();
});

it('refuses a callback that is not a GET', async () => {
  const { host, users, provider, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);

  expect((await arrive({ state, code: CODE }, 'POST')).status).toBe(404);
  expect(provider.forms).toEqual([]);
  // The state is still the starter's to finish.
  expect((await arrive({ state, code: CODE })).status).toBe(200);
  await close();
});

it('refuses a state past its ten minutes', async () => {
  const { host, users, provider, collection, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  vi.useFakeTimers({ toFake: ['Date'] });
  const { state } = await started(cy);
  vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1);

  const late = await arrive({ state, code: CODE });
  expect(late.status).toBe(400);
  expect(late.text).toContain('expired');
  expect(provider.forms).toEqual([]);
  expect(await collection.get('pv')).toBeUndefined();
  await close();
});

it('ends the sign-in when the provider sends an error, and never shows its words', async () => {
  const { host, users, provider, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  const finished = cy.call(FINISH, { state });

  const page = await arrive({ state, error: 'access_denied', error_description: '<script>steal()</script>' });
  expect(page.status).toBe(400);
  expect(page.text).not.toContain('steal');
  expect(await finished).toMatchObject({ code: -32603, message: 'Sign in with Provider did not finish the sign-in' });
  expect(provider.forms).toEqual([]);
  await close();
});

it('answers a refused exchange with the provider\'s status alone', async () => {
  const { host, users, provider, collection, arrive, close } = await served();
  provider.status = 400;
  provider.body = { error: 'invalid_grant', secret: CODE };
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  const finished = cy.call(FINISH, { state });

  const page = await arrive({ state, code: CODE });
  expect(page.status).toBe(400);
  expect(page.text).toContain('Sign in with Provider answered HTTP 400');
  expect(page.text).not.toContain(CODE);
  expect(await finished).toMatchObject({ code: -32603, message: 'Sign in with Provider answered HTTP 400' });
  expect(await collection.get('pv')).toBeUndefined();
  await close();
});

it('asks the starter\'s grant again at the callback, and makes nothing when it is gone', async () => {
  const { host, users, collection, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  const finished = cy.call(FINISH, { state });

  writeUsers(['connector:list']);
  const page = await arrive({ state, code: CODE });
  expect(page.status).toBe(400);
  expect(await finished).toMatchObject({ code: -32009 });
  expect(await collection.get('pv')).toBeUndefined();
  await close();
});

it('refuses another caller the finish, and leaves it for its starter', async () => {
  const { host, users, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const di = await as(host, users, 'di');
  const { state } = await started(cy);

  expect(await di.call(FINISH, { state })).toMatchObject({ code: -32009 });
  // A code is the callback's alone, never a client's.
  expect(await cy.call(FINISH, { state, code: CODE })).toMatchObject({ code: -32602 });
  expect((await arrive({ state, code: CODE })).status).toBe(200);
  expect(await cy.call(FINISH, { state })).toMatchObject({ result: { id: 'pv' } });
  await close();
});

it('refuses a redirect sign-in on a host with no address a browser comes back to', async () => {
  const { host, users, close } = await served({ callbackUrl: undefined });
  const cy = await as(host, users, 'cy');

  const answer = await cy.call(SIGNIN, { id: 'pv', adapter: 'provider', owner: 'user:cy', config: { clientId: CLIENT_ID } });
  expect(answer).toMatchObject({ code: -32602, message: expect.stringContaining('no address a browser comes back to') });
  await close();
});

it('calls an adapter\'s own url and exchange, and takes only the fields the sign-in fills', async () => {
  const { host, users, collection, custom, provider, vault, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const { state, url } = await started(cy, 'custom', 'cu');

  expect(url).toBe(`https://custom.test/auth?state=${state}`);
  expect(custom.urls[0]).toMatchObject({ state, redirectUri: CALLBACK, config: { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET } });
  expect(custom.urls[0]?.['challenge']).toHaveLength(43);

  expect((await arrive({ state, code: CODE })).status).toBe(200);
  expect(custom.exchanges[0]).toMatchObject({ code: CODE, redirectUri: CALLBACK });
  expect(createHash('sha256').update(String(custom.exchanges[0]?.['verifier'])).digest('base64url')).toBe(custom.urls[0]?.['challenge']);
  expect(provider.forms).toEqual([]);
  expect(await vault.get('user:cy/connector/cu/token')).toBe(ACCESS);
  // The account is the exchange's, and a field the sign-in does not fill is not taken.
  expect((await collection.get('cu'))?.['config']).toMatchObject({ clientId: CLIENT_ID, account: 'cy@custom.test' });
  await close();
});

it('sends the adapter row its redirect flow and account, and never its endpoints', async () => {
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  const rows = await cy.rows(ADAPTERS);
  expect(rows['provider']?.['signIn']).toEqual({ title: 'Sign in with Provider', field: 'token', flow: 'redirect' });
  expect(rows['custom']?.['signIn']).toEqual({ title: 'Sign in with Custom', field: 'token', flow: 'redirect', account: 'account' });
  expect(JSON.stringify(rows)).not.toContain('provider.test');
  await close();
});

it('refreshes at the token endpoint with the refresh token, and answers the values to write back', async () => {
  const forms: Record<string, string>[] = [];
  const fetching = (async (_input: unknown, init?: RequestInit) => {
    forms.push(Object.fromEntries(new URLSearchParams(String(init?.body))));
    return new Response(JSON.stringify({ access_token: 'at-2', refresh_token: 'rt-2' }), { status: 200 });
  }) as typeof fetch;

  const values = await refreshSignIn(DECLARED, { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refresh: REFRESH }, fetching);
  expect(values).toEqual({ token: 'at-2', refresh: 'rt-2' });
  expect(forms).toEqual([{ grant_type: 'refresh_token', refresh_token: REFRESH, client_id: CLIENT_ID, client_secret: CLIENT_SECRET }]);

  await expect(refreshSignIn(DECLARED, { clientId: CLIENT_ID }, fetching)).rejects.toThrow('holds no refresh token');
  const refused = (async () => new Response('{"error":"invalid_grant"}', { status: 401 })) as typeof fetch;
  await expect(refreshSignIn(DECLARED, { clientId: CLIENT_ID, refresh: REFRESH }, refused)).rejects.toThrow(/^HTTP 401$/);
});

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

it('refreshes a token at the later of 80% of its lifetime and a day before it expires', () => {
  const at = '2026-12-26T00:00:00.000Z';
  const after = (ms: number) => new Date(Date.parse(at) + ms).toISOString();
  expect(refreshPoint({ at, expires: after(60 * MINUTE) }) - Date.parse(at)).toBe(48 * MINUTE);
  expect(refreshPoint({ at, expires: after(60 * DAY) }) - Date.parse(at)).toBe(59 * DAY);
  expect(refreshPoint({ at, expires: after(2 * DAY) }) - Date.parse(at)).toBe(1.6 * DAY);
});

it('tries a failed refresh again sooner than the expiry, then hourly for a day past it', () => {
  const expires = 100 * DAY;
  expect(retryAt(expires - 60 * MINUTE, expires)).toBe(expires - 45 * MINUTE);
  expect(retryAt(expires - 10 * MINUTE, expires)).toBe(expires - 5 * MINUTE);
  expect(retryAt(expires - 30 * 1000, expires)).toBe(expires + 30 * 1000);
  expect(retryAt(expires + MINUTE, expires)).toBe(expires + 61 * MINUTE);
  expect(retryAt(expires + DAY, expires)).toBeUndefined();
});

it('reads the token\'s lifetime off expires_in, and out of an adapter\'s own values', async () => {
  const fetching = (async () => new Response(JSON.stringify({ access_token: 'a', expires_in: '3600' }), { status: 200 })) as typeof fetch;
  expect(await exchangeToken(DECLARED, { code: 'c', redirectUri: CALLBACK, config: {} }, fetching)).toEqual({ values: { token: 'a' }, expiresIn: 3600 });
  const own: RedirectSignIn = { flow: 'redirect', title: 'Own', field: 'token', url: () => 'https://own.test/', exchange: async () => ({ token: 'a', expires_in: '60' }) };
  expect(await exchangeToken(own, { code: 'c', redirectUri: CALLBACK, config: {} })).toEqual({ values: { token: 'a' }, expiresIn: 60 });
});

/** Sign `cy` in to `pv` with a token that lasts an hour, the clock faked from the start. */
const signedInForAnHour = async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const one = await served();
  one.provider.body = { access_token: ACCESS, refresh_token: REFRESH, token_type: 'bearer', expires_in: 3600 };
  const cy = await as(one.host, one.users, 'cy');
  const { state } = await started(cy);
  const finished = cy.call(FINISH, { state });
  expect((await one.arrive({ state, code: CODE })).status).toBe(200);
  await finished;
  return { ...one, cy };
};

it('refreshes a redirect sign-in\'s token itself before it expires, and opens the connector with the new one', async () => {
  const { collection, provider, vault, opened, problems, cy, close } = await signedInForAnHour();
  const kept = await collection.get('pv');
  const signedIn = kept?.['signedIn'] as { at: string; expires: string };
  expect(Date.parse(signedIn.expires) - Date.parse(signedIn.at)).toBe(3600 * 1000);

  provider.body = { access_token: 'at-refreshed-2', refresh_token: 'rt-refreshed-2', expires_in: 3600 };
  await vi.advanceTimersByTimeAsync(47 * MINUTE);
  expect(provider.forms).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(provider.forms).toHaveLength(2);
  expect(provider.forms[1]).toEqual({ grant_type: 'refresh_token', refresh_token: REFRESH, client_id: CLIENT_ID, client_secret: CLIENT_SECRET });

  // Written through the same vault names as the secret command, and the adapter holds the new token.
  expect(await vault.get('user:cy/connector/pv/token')).toBe('at-refreshed-2');
  expect(await vault.get('user:cy/connector/pv/refresh')).toBe('rt-refreshed-2');
  expect(opened.at(-1)?.config).toMatchObject({ token: 'at-refreshed-2', refresh: 'rt-refreshed-2' });
  const after = await collection.get('pv');
  expect((after?.['signedIn'] as { at: string }).at).not.toBe(signedIn.at);
  expect(after?.['config']).toMatchObject({ token: { $secret: 'user:cy/connector/pv/token' } });

  // The next refresh is timed off the new token, with the rotated refresh token.
  await vi.advanceTimersByTimeAsync(49 * MINUTE);
  expect(provider.forms).toHaveLength(3);
  expect(provider.forms[2]?.['refresh_token']).toBe('rt-refreshed-2');

  const rows = JSON.stringify(await cy.rows());
  for (const secret of [ACCESS, REFRESH, 'at-refreshed-2', 'rt-refreshed-2']) {
    expect(rows).not.toContain(secret);
    expect(problems.join('\n')).not.toContain(secret);
  }
  await close();
});

it('raises the refresh alert when a refresh fails, says nothing secret, and tries again', async () => {
  const { provider, vault, problems, cy, close } = await signedInForAnHour();
  provider.status = 400;
  provider.body = { error: 'invalid_grant', error_description: `bad ${REFRESH}` };
  await vi.advanceTimersByTimeAsync(49 * MINUTE);
  expect(provider.forms).toHaveLength(2);
  const row = (await cy.rows())['pv'];
  expect(row?.['alerts']).toEqual([expect.objectContaining({ ref: 'refresh', level: 'warning' })]);
  expect(JSON.stringify(row)).not.toContain(REFRESH);
  expect(problems.some((line) => line.includes('pv\'s token could not be refreshed') && line.includes('400'))).toBe(true);
  expect(problems.join('\n')).not.toContain(REFRESH);
  expect(await vault.get('user:cy/connector/pv/token')).toBe(ACCESS);

  // Halfway to the expiry, the provider answers again and the alert goes.
  provider.status = 200;
  provider.body = { access_token: 'at-late-2', expires_in: 3600 };
  await vi.advanceTimersByTimeAsync(6 * MINUTE);
  expect(provider.forms).toHaveLength(3);
  expect(await vault.get('user:cy/connector/pv/token')).toBe('at-late-2');
  // A provider that rotates no refresh token leaves the one held.
  expect(await vault.get('user:cy/connector/pv/refresh')).toBe(REFRESH);
  expect((await cy.rows())['pv']?.['alerts']).toBeUndefined();
  await close();
});

it('does not refresh a token whose sign-in said no lifetime', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const { host, users, collection, provider, arrive, close } = await served();
  const cy = await as(host, users, 'cy');
  const { state } = await started(cy);
  expect((await arrive({ state, code: CODE })).status).toBe(200);
  expect((await collection.get('pv'))?.['signedIn']).toBeUndefined();
  await vi.advanceTimersByTimeAsync(30 * DAY);
  expect(provider.forms).toHaveLength(1);
  await close();
});

it('leaves the PKCE challenge out when the adapter turns it off', () => {
  const url = new URL(authorizeUrl({ ...DECLARED, pkce: false, scopes: ['a', 'b'], scopeSeparator: ',' }, {
    state: 's', redirectUri: CALLBACK, config: { clientId: CLIENT_ID },
  }));
  expect(url.searchParams.get('code_challenge')).toBeNull();
  expect(url.searchParams.get('scope')).toBe('a,b');
});

const registered = (signIn: Record<string, unknown>): (() => void) => {
  const { host } = pluginHost('provider', CONTEXT);
  const adapter = {
    name: 'provider',
    title: 'Provider',
    description: 'An account that signs in by redirect.',
    schema: SCHEMA,
    capabilities: [],
    open: () => {},
    signIn,
  } as unknown as Adapter;
  return () => { host.registerAdapter(adapter); };
};

it('accepts a declared redirect sign-in, and one with its own url and exchange', () => {
  expect(registered({ ...DECLARED })).not.toThrow();
  expect(registered({ flow: 'redirect', title: 'Custom', field: 'token', url: () => '', exchange: async () => ({}) })).not.toThrow();
  expect(registered({ ...DECLARED, authorize: 'http://localhost:9000/auth', token: 'http://127.0.0.1:9000/token' })).not.toThrow();
});

it('refuses a redirect sign-in the host could not run safely', () => {
  expect(registered({ ...DECLARED, authorize: 'http://provider.test/auth' })).toThrow('https URL');
  expect(registered({ ...DECLARED, token: 'ftp://provider.test/token' })).toThrow('https URL');
  expect(registered({ ...DECLARED, authorize: undefined })).toThrow('signIn.authorize');
  expect(registered({ ...DECLARED, token: undefined })).toThrow('signIn.token');
  expect(registered({ ...DECLARED, field: 'clientId' })).toThrow('marks secret');
  expect(registered({ ...DECLARED, refreshField: 'account' })).toThrow('signIn.refreshField');
  expect(registered({ ...DECLARED, clientSecret: 'clientId' })).toThrow('signIn.clientSecret');
  expect(registered({ ...DECLARED, clientId: 'clientSecret' })).toThrow('signIn.clientId');
  expect(registered({ ...DECLARED, scopes: 'read' })).toThrow('signIn.scopes');
  expect(registered({ ...DECLARED, pkce: 'yes' })).toThrow('signIn.pkce');
  expect(registered({ ...DECLARED, flow: 'popup' })).toThrow('signIn.flow');
});
