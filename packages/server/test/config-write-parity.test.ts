import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHost, fileUsers, ROOT, type Host } from '@ahpd/sdk';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import { createRegistry } from '@cofold/commands';
import { apiHandler } from '../src/http.js';
import { declareConfig, declareConfigWrite, withoutUserinfoIn } from '../src/commands/config.js';
import { configSchema, optionsFrom, secret, type ConfigKey } from '../src/commands/options.js';
import { servedRegistry, type ServedFacts } from '../src/commands/served.js';
import { checkScopes } from '../src/commands/scopes.js';
import {
  CONFIG_KEY_CLASS,
  DEPRECATED_USERS_REFUSAL,
  EXPOSED_KEYS,
  PEOPLE_OFF_NOTE,
  PLUGINS_REFUSAL,
  configKeyClass,
  daemonRootConfig,
} from '../src/rootconfig.js';
import { fileRootConfigStore } from '../src/rootconfigstore.js';

const ROOT_TOKEN = 'deployment-root-token';

let home: string;
let config: string;
let usersFile: string;
let rootStoreFile: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-config-parity-'));
  config = join(home, 'config.json');
  usersFile = join(home, 'users.json');
  rootStoreFile = join(home, 'root-config.json');
  writeFileSync(config, JSON.stringify({}));
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      changer: ['config:change', 'config:settings'],
      reader: ['config:settings'],
      writeOnly: ['config:change'],
      plain: ['session:list'],
    },
    users: [
      { id: 'carol', roles: ['changer'] },
      { id: 'rita', roles: ['reader'] },
      { id: 'walt', roles: ['writeOnly'] },
      { id: 'pat', roles: ['plain'] },
    ],
  }));
});

afterEach(() => {
  clearFolder(home);
});

const readConfigFile = (): Record<string, unknown> =>
  JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;

const writeConfigFile = (value: Record<string, unknown>): void => {
  writeFileSync(config, JSON.stringify(value));
};

/** Valid sample values for every single key in `configSchema.properties`. */
const sampleValues = (): Record<ConfigKey, unknown> => ({
  port: 9188,
  host: '127.0.0.1',
  paths: [home],
  fileAccess: 'controlled',
  worktreesRoot: join(home, 'worktrees'),
  connectionToken: 'top-secret-token',
  connectionTokenFile: join(home, 'conn-token'),
  withoutConnectionToken: true,
  people: { enabled: true, file: usersFile },
  resource: 'http://127.0.0.1:9188',
  origins: ['http://127.0.0.1:9188'],
  tunnelHosts: true,
  issuer: 'https://oidc-user:oidc-secret@idp.example.com/oauth?scope=openid',
  issuerVerify: 'userinfo',
  requireIssuer: false,
  tokensPerPerson: 5,
  advancedTools: true,
  sessionTools: true,
  sessionToolsProviders: ['echo'],
  closedChats: 'delete',
  unofferedModel: 'keep',
  workspacelessFolder: 'scratch',
  rootOwner: 'none',
  turnSenders: 'kept',
  steerReadBack: 'ownTurn',
  connectorSwitchNotes: true,
  connectorCallNotes: true,
  backendBackgroundWork: 'say',
  agentOrchestrationLimitsScope: 'session',
  archiveDirtyWorktree: 'commit',
  turnWrites: 'watch',
  branchChangesBase: 'cut',
  nodeRestart: 'reconnect',
  standingCheck: { askAfterMs: [0, 250], askLimitMs: 2000, drainAfterMs: [30000] },
  pullRequestLookup: 'branch',
  silentClients: 'keep',
  agentOffSessions: 'finish',
  sideChatSelection: 'omit',
  queueAfterOwnCancel: 'start',
  orphanSessions: 'dispose',
  zshFolder: 'owned',
  pluginEntryOutside: 'warn',
  iconLimitBytes: 65536,
  iconTimeoutMs: 2000,
  readyTimeoutMs: 5000,
  stopWaitMs: 4000,
  auditKeepMonths: 3,
  sessionlessActionAsks: 'refuse',
  rootConfigWrite: 'merged',
  daemonRecord: 'fields',
  onPath: 'runnable',
  ripgrepPath: 'rg',
  clientToolTimeoutMs: 15000,
  mcpStreamMaxMs: 30000,
  clientToolCallDisconnectTimeoutMs: 5000,
  shellEnv: { MY_VAR: 'secret-shell-env-val' },
  childEnvPass: ['LANG'],
  terminalAutoApproveDefaults: 'none',
  managedSettingsPermissions: { disableBypassPermissionsMode: 'disable' },
  managedSettingsSandbox: { enabled: true },
  eligibleForAutoApproval: { 'host/example': false },
  managedRules: 'checked',
  unattendedAutoApprove: false,
  commandParser: join(home, 'parser.js'),
  deltaWindowMs: 50,
  sleepAfterMinutes: 15,
  sessionResidencyLimit: 8,
  attachmentFetchLimitBytes: 1048576,
  toolResultResourceLimitBytes: 1048576,
  automations: 'memory',
  unownedAutomations: 'none',
  sessions: 'memory',
  usage: { per: 'report', timezone: 'UTC' },
  logLevel: 'debug',
  logTime: 'utc',
  wire: join(home, 'wire.ndjson'),
  policies: { check: true, payOrder: 'ending', ownLimits: true },
  service: { name: 'dev-one', path: 'shell' },
  httpApi: { port: 9302 },
  modelApi: { port: 9303 },
  mcpTools: 'all',
  routes: { port: 9304 },
  modelGateway: { sessionCalls: 'skip' },
  mcpServers: {
    demo: {
      type: 'stdio',
      command: 'node',
      args: ['-v', '--mode=dev'],
      env: { API_KEY: 'super-secret-env' },
    },
    remote: {
      type: 'http',
      url: 'https://mcp-user:mcp-secret@mcp.example.com:8443/sse?v=1',
      headers: { Authorization: 'Bearer mcp-hdr-secret' },
    },
  },
  plugins: ['@ahpd/agent-claude'],
  updateCheck: false,
  pluginMarketplaces: ['https://mp-user:mp-secret@market.example.com/v1/plugins.json?channel=stable'],
  pluginCheckHours: 12,
});

interface Harness {
  host: Host;
  api: ReturnType<typeof apiHandler>;
  warnings: string[];
  wsLogWarnings: string[];
  wireOpened: (string | undefined)[];
  mcpHeld: unknown[];
  tokens: { root: string; changer: string; reader: string; writeOnly: string; plain: string };
  httpGetConfig(token: string): Promise<{ status: number; body: Record<string, unknown> }>;
  httpSet(token: string, key: string, value: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  httpUnset(token: string, key: string): Promise<{ status: number; body: Record<string, unknown> }>;
  wsSubscribeRoot(token: string | 'root'): Promise<{ schema: Record<string, unknown>; values: Record<string, unknown> }>;
  wsPush(token: string | 'root', configPatch: Record<string, unknown>, replace?: boolean): Promise<{ ok: boolean; rejectionReason?: string | undefined; notifications: { method: string; params: Record<string, unknown> }[] }>;
  close(): Promise<void>;
}

async function buildHarness(initialConfig: Record<string, unknown> = {}): Promise<Harness> {
  writeConfigFile(initialConfig);
  const warnings: string[] = [];
  const wsLogWarnings: string[] = [];
  const wireOpened: (string | undefined)[] = [];
  const mcpHeld: unknown[] = [];
  const users = fileUsers({ path: usersFile });
  const options = optionsFrom({ configFile: config, users: usersFile });
  const sharedRootConfig = daemonRootConfig(
    options,
    { connectionToken: ROOT_TOKEN },
    (at) => { wireOpened.push(at); },
    (servers) => { mcpHeld.push(servers); },
  );
  const rootConfigStore = fileRootConfigStore({ file: rootStoreFile });
  const host = createHost({
    path: home,
    agents: [echo({ path: home, pace: 0 })],
    rootConfig: sharedRootConfig,
    rootConfigStore,
    users,
    onEvent: (msg, level) => {
      if (level === 'warn') wsLogWarnings.push(msg);
    },
  });

  const facts: ServedFacts = {
    options,
    configFile: config,
    users,
    running: () => ({
      pid: process.pid,
      url: 'ws://127.0.0.1:9187',
      host: '127.0.0.1',
      port: 9187,
      paths: [home],
      startedAt: new Date().toISOString(),
    }),
    turning: () => [],
    restart: () => ({ restartDelayMs: 0 }),
    valuesMoved: () => host.daemonValuesChanged(),
    rootConfig: () => sharedRootConfig,
    markRestart: () => { host.markRestartNeeded(); },
    warn: (message) => { warnings.push(message); },
  };

  const api = apiHandler({
    registry: servedRegistry(facts),
    token: ROOT_TOKEN,
    users,
    program: { name: 'ahpd', version: '0.0.0-test', description: 'test' },
    origins: () => ({ authorities: ['127.0.0.1:9187'], origins: [] }),
  });

  const tokens = {
    root: ROOT_TOKEN,
    changer: await users.mint('carol'),
    reader: await users.mint('rita'),
    writeOnly: await users.mint('walt'),
    plain: await users.mint('pat'),
  };

  const httpGetConfig = async (token: string) => {
    const res = await api(new Request('http://127.0.0.1:9187/api/config', {
      method: 'GET',
      headers: { host: '127.0.0.1:9187', authorization: `Bearer ${token}` },
    }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const httpSet = async (token: string, key: string, value: unknown) => {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    const res = await api(new Request('http://127.0.0.1:9187/api/config/set', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:9187',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ key, value: raw }),
    }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const httpUnset = async (token: string, key: string) => {
    const res = await api(new Request('http://127.0.0.1:9187/api/config/unset', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:9187',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ key }),
    }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  let clientCounter = 0;
  const openConnections = new Map<string, {
    clientId: string;
    seq: number;
    conn: ReturnType<Host['accept']>;
    notifications: { method: string; params: Record<string, unknown> }[];
  }>();

  const getWs = async (token: string | 'root') => {
    const existing = openConnections.get(token);
    if (existing !== undefined) return existing;
    clientCounter += 1;
    const clientId = `client-${String(clientCounter)}`;
    const notifications: { method: string; params: Record<string, unknown> }[] = [];
    const conn = host.accept({
      send: () => {},
      request: async () => ({}),
      answered: () => {},
      close: () => {},
      notify: (method, params) => { notifications.push({ method, params: params as Record<string, unknown> }); },
    }, undefined, token === 'root');
    await conn.handle({
      method: 'initialize',
      params: { clientId, protocolVersions: ['0.9.0'] },
    });
    if (token !== 'root') {
      await conn.handle({
        method: 'authenticate',
        params: { channel: ROOT, resource: users.resource.resource, token },
      });
    }
    await conn.handle({ method: 'subscribe', params: { channel: ROOT } });
    const entry = { clientId, seq: 0, conn, notifications };
    openConnections.set(token, entry);
    return entry;
  };

  const wsSubscribeRoot = async (token: string | 'root') => {
    clientCounter += 1;
    const clientId = `sub-${String(clientCounter)}`;
    const conn = host.accept({
      send: () => {},
      request: async () => ({}),
      answered: () => {},
      close: () => {},
      notify: () => {},
    }, undefined, token === 'root');
    try {
      await conn.handle({ method: 'initialize', params: { clientId, protocolVersions: ['0.9.0'] } });
      if (token !== 'root') {
        await conn.handle({
          method: 'authenticate',
          params: { channel: ROOT, resource: users.resource.resource, token },
        });
      }
      const sub = await conn.handle({ method: 'subscribe', params: { channel: ROOT } }) as {
        snapshot: { state: { config: { schema: Record<string, unknown>; values: Record<string, unknown> } } };
      };
      return sub.snapshot.state.config;
    }
    finally {
      conn.close();
    }
  };

  const wsPush = async (token: string | 'root', configPatch: Record<string, unknown>, replace = false) => {
    const entry = await getWs(token);
    entry.seq += 1;
    const seq = entry.seq;
    entry.notifications.length = 0;
    await entry.conn.handle({
      method: 'dispatchAction',
      params: {
        channel: ROOT,
        clientSeq: seq,
        action: { type: 'root/configChanged', config: configPatch, ...(replace ? { replace: true } : {}) },
      },
    });
    const isOurs = (m: { method: string; params: Record<string, unknown> }): boolean => {
      if (m.method !== 'action') return false;
      const origin = m.params['origin'] as { clientId?: string; clientSeq?: number } | undefined;
      return origin?.clientId === entry.clientId && origin?.clientSeq === seq;
    };
    // Wait briefly for the async write + echo/rejection matching our origin.
    for (let i = 0; i < 6; i++) {
      if (entry.notifications.some(isOurs)) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const ours = entry.notifications.find(isOurs);
    const rejectionReason = typeof ours?.params['rejectionReason'] === 'string'
      ? ours.params['rejectionReason']
      : undefined;
    return { ok: rejectionReason === undefined, rejectionReason, notifications: [...entry.notifications] };
  };

  return {
    host,
    api,
    warnings,
    wsLogWarnings,
    wireOpened,
    mcpHeld,
    tokens,
    httpGetConfig,
    httpSet,
    httpUnset,
    wsSubscribeRoot,
    wsPush,
    close: async () => {
      for (const { conn } of openConnections.values()) conn.close();
      openConnections.clear();
      await host.close();
    },
  };
}

describe('single key classification table', () => {
  it('classifies every key in configSchema.properties with no missing or stale keys, and fails closed', () => {
    const schemaKeys = Object.keys(configSchema.properties).sort();
    const tableKeys = Object.keys(CONFIG_KEY_CLASS).sort();
    expect(tableKeys).toEqual(schemaKeys);

    const byClass = { 'file-only': 0, 'root-only': 0, 'config:change': 0 };
    for (const key of schemaKeys) {
      byClass[configKeyClass(key)] += 1;
    }
    expect(byClass).toEqual({ 'file-only': 4, 'root-only': 42, 'config:change': 42 });
    expect(EXPOSED_KEYS.length).toBe(84);
    // Unclassified key fails closed to file-only at runtime.
    expect(configKeyClass('unclassifiedFutureSetting')).toBe('file-only');
  });

  it('includes the plain-language lockout note on the people schema description and args secret note on mcpServers', () => {
    const port = daemonRootConfig(optionsFrom({ configFile: config }));
    const props = (port.schema() as {
      properties: Record<string, { description?: string; properties?: Record<string, { description?: string }> }>;
    }).properties;
    expect(props['people']?.description).toContain(PEOPLE_OFF_NOTE);
    expect(props['people']?.properties?.['enabled']?.description).toContain(PEOPLE_OFF_NOTE);
    expect(props['users']).toBeUndefined();
    expect(props['mcpServers']?.description).toContain('Never put a secret in args; use env or {"$secret": "<name>"}.');
  });
});

describe('Difference 1: WS refuses file-only keys and plugins instead of echoing or storing them', () => {
  it('refuses file-only keys and bare plugins over WS with the exact HTTP message without writing disk or rootConfigStore', async () => {
    const h = await buildHarness({ port: 9187 });
    try {
      const samples = sampleValues();
      for (const key of ['connectionToken', 'connectionTokenFile', 'withoutConnectionToken', 'plugins'] as const) {
        const expected = key === 'plugins'
          ? PLUGINS_REFUSAL
          : `${key} can only be changed in the configuration file or with the local CLI.`;

        const httpRes = await h.httpSet(h.tokens.root, key, samples[key]);
        expect(httpRes.status, `HTTP root set ${key}`).toBe(key === 'plugins' ? 400 : 403);
        expect(httpRes.body['message']).toBe(expected);

        const wsRes = await h.wsPush('root', { [key]: samples[key] });
        expect(wsRes.ok, `WS root set ${key}`).toBe(false);
        expect(wsRes.rejectionReason).toBe(expected);
        // Never echoed as an accepted action and never written to config.json or rootConfigStore.
        expect(wsRes.notifications.filter((m) => m.method === 'action' && m.params['rejectionReason'] === undefined)).toEqual([]);
        expect(readConfigFile()).toEqual({ port: 9187 });
        expect(fileRootConfigStore({ file: rootStoreFile }).read()).toEqual({});
      }
    }
    finally {
      await h.close();
    }
  });
});

describe('exhaustive HTTP vs WS write parity across all 84 configSchema keys', () => {
  it('agrees on allow/refuse and error message for every key, set and unset, as root and non-root config:change', async () => {
    const samples = sampleValues();
    expect(Object.keys(samples).sort()).toEqual(Object.keys(configSchema.properties).sort());

    const h = await buildHarness({});
    try {
      for (const key of Object.keys(configSchema.properties) as ConfigKey[]) {
        const cls = configKeyClass(key);
        const sample = samples[key];

        // 1. Root: set + unset on HTTP and WS
        writeConfigFile({});
        const httpRootSet = await h.httpSet(h.tokens.root, key, sample);
        writeConfigFile({});
        const wsRootSet = await h.wsPush('root', { [key]: sample });

        const rootExpectedAllow = cls !== 'file-only';
        expect(httpRootSet.status === 200, `HTTP root set ${key} (${cls}): ${JSON.stringify(httpRootSet.body)}`).toBe(rootExpectedAllow);
        expect(wsRootSet.ok, `WS root set ${key} (${cls}): ${wsRootSet.rejectionReason}`).toBe(rootExpectedAllow);
        if (!rootExpectedAllow) {
          expect(wsRootSet.rejectionReason, `root set message parity for ${key}`).toBe(httpRootSet.body['message']);
        }

        // Unset as root (start with the key absent for file-only, present for writable keys)
        writeConfigFile(rootExpectedAllow ? { [key]: sample } : {});
        const httpRootUnset = await h.httpUnset(h.tokens.root, key);
        writeConfigFile(rootExpectedAllow ? { [key]: sample } : {});
        const wsRootUnset = await h.wsPush('root', { [key]: null });

        expect(httpRootUnset.status === 200, `HTTP root unset ${key}`).toBe(rootExpectedAllow);
        expect(wsRootUnset.ok, `WS root unset ${key}`).toBe(rootExpectedAllow);
        if (!rootExpectedAllow) {
          expect(wsRootUnset.rejectionReason, `root unset message parity for ${key}`).toBe(httpRootUnset.body['message']);
        }

        // 2. Non-root config:change holder: set + unset on HTTP and WS
        writeConfigFile({});
        const httpUserSet = await h.httpSet(h.tokens.changer, key, sample);
        writeConfigFile({});
        const wsUserSet = await h.wsPush(h.tokens.changer, { [key]: sample });

        const userExpectedAllow = cls === 'config:change';
        expect(httpUserSet.status === 200, `HTTP non-root set ${key} (${cls}): ${JSON.stringify(httpUserSet.body)}`).toBe(userExpectedAllow);
        expect(wsUserSet.ok, `WS non-root set ${key} (${cls}): ${wsUserSet.rejectionReason}`).toBe(userExpectedAllow);
        if (!userExpectedAllow) {
          expect(wsUserSet.rejectionReason, `non-root set message parity for ${key}`).toBe(httpUserSet.body['message']);
        }

        // Unset as non-root (even when absent, forbidden keys must still refuse identically)
        writeConfigFile({});
        const httpUserUnset = await h.httpUnset(h.tokens.changer, key);
        writeConfigFile({});
        const wsUserUnset = await h.wsPush(h.tokens.changer, { [key]: null });

        expect(httpUserUnset.status === 200, `HTTP non-root unset ${key}`).toBe(userExpectedAllow);
        expect(wsUserUnset.ok, `WS non-root unset ${key}`).toBe(userExpectedAllow);
        if (!userExpectedAllow) {
          expect(wsUserUnset.rejectionReason, `non-root unset message parity for ${key}`).toBe(httpUserUnset.body['message']);
        }
      }
    }
    finally {
      await h.close();
    }
  }, 30000);
});

describe('exhaustive HTTP vs WS read parity and GET /config scope', () => {
  it('returns the identical masked, file-only-hidden view on HTTP GET /config and WS rootFor for root and non-root', async () => {
    const all = sampleValues();
    // Omit plugins here so we compare all 83 non-plugins keys directly (plugins array vs plugins.<id> is tested separately).
    // withoutConnectionToken: false because combining withoutConnectionToken: true with people.enabled: true is refused.
    const { plugins: _plugins, ...withoutPlugins } = { ...all, withoutConnectionToken: false };
    const h = await buildHarness(withoutPlugins);
    try {
      // Root read parity
      const httpRoot = await h.httpGetConfig(h.tokens.root);
      expect(httpRoot.status).toBe(200);
      const httpRootConfig = httpRoot.body['config'] as Record<string, unknown>;
      const httpRootSources = httpRoot.body['sources'] as Record<string, unknown>;
      const wsRoot = await h.wsSubscribeRoot('root');

      // Non-root config:settings reader parity
      const httpReader = await h.httpGetConfig(h.tokens.reader);
      expect(httpReader.status).toBe(200);
      const httpReaderConfig = httpReader.body['config'] as Record<string, unknown>;
      const wsReader = await h.wsSubscribeRoot(h.tokens.reader);

      for (const key of Object.keys(withoutPlugins) as ConfigKey[]) {
        if (configKeyClass(key) === 'file-only') {
          expect(httpRootConfig[key], `HTTP root hides ${key}`).toBeUndefined();
          expect(httpRootSources[key], `HTTP root sources hides ${key}`).toBeUndefined();
          expect(wsRoot.values[key], `WS root hides ${key}`).toBeUndefined();
          expect(httpReaderConfig[key], `HTTP reader hides ${key}`).toBeUndefined();
          expect(wsReader.values[key], `WS reader hides ${key}`).toBeUndefined();
        }
        else {
          expect(httpRootConfig[key], `root read parity for ${key}`).toEqual(wsRoot.values[key]);
          expect(httpReaderConfig[key], `reader read parity for ${key}`).toEqual(wsReader.values[key]);
        }
      }

      // mcpServers env/headers/url userinfo, shellEnv, pluginMarketplaces, and issuer userinfo are masked on both routes.
      const maskedServers = httpRootConfig['mcpServers'] as Record<string, {
        env?: Record<string, string>;
        args?: string[];
        url?: string;
        headers?: Record<string, string>;
      }>;
      expect(maskedServers['demo']?.env?.['API_KEY']).toBe('<set>');
      expect(maskedServers['demo']?.args).toEqual(['-v', '--mode=dev']);
      expect(maskedServers['remote']?.url).toBe('https://<set>@mcp.example.com:8443/sse?v=1');
      expect(maskedServers['remote']?.headers?.['Authorization']).toBe('<set>');
      expect(httpRootConfig['issuer']).toBe('https://<set>@idp.example.com/oauth?scope=openid');
      expect(wsRoot.values['issuer']).toBe('https://<set>@idp.example.com/oauth?scope=openid');
      expect(httpReaderConfig['issuer']).toBe('https://<set>@idp.example.com/oauth?scope=openid');
      expect(wsReader.values['issuer']).toBe('https://<set>@idp.example.com/oauth?scope=openid');
      expect(httpRootConfig['pluginMarketplaces']).toEqual(['https://<set>@market.example.com/v1/plugins.json?channel=stable']);
      expect(wsRoot.values['pluginMarketplaces']).toEqual(['https://<set>@market.example.com/v1/plugins.json?channel=stable']);
      expect(httpReaderConfig['pluginMarketplaces']).toEqual(['https://<set>@market.example.com/v1/plugins.json?channel=stable']);
      expect(wsReader.values['pluginMarketplaces']).toEqual(['https://<set>@market.example.com/v1/plugins.json?channel=stable']);
      expect(httpRootConfig['shellEnv']).toEqual({ MY_VAR: '<set>' });
      expect(wsRoot.values['shellEnv']).toEqual({ MY_VAR: '<set>' });
      expect(httpReaderConfig['shellEnv']).toEqual({ MY_VAR: '<set>' });
      expect(wsReader.values['shellEnv']).toEqual({ MY_VAR: '<set>' });
      const rawHttp = JSON.stringify(httpRoot.body);
      const rawWs = JSON.stringify(wsRoot.values);
      for (const secret of ['super-secret-env', 'secret-shell-env-val', 'top-secret-token', 'oidc-secret', 'mp-secret', 'mcp-secret', 'mcp-hdr-secret']) {
        expect(rawHttp).not.toContain(secret);
        expect(rawWs).not.toContain(secret);
      }

      // Caller without config:settings (including config:change-only) is refused on HTTP and sees no daemon keys on WS.
      for (const tok of [h.tokens.writeOnly, h.tokens.plain]) {
        const denied = await h.httpGetConfig(tok);
        expect(denied.status).toBe(403);
        expect(denied.body['message']).toContain('config:settings');
        const wsHidden = await h.wsSubscribeRoot(tok);
        for (const key of EXPOSED_KEYS) {
          expect(wsHidden.values[key]).toBeUndefined();
          expect((wsHidden.schema['properties'] as Record<string, unknown>)[key]).toBeUndefined();
        }
      }
    }
    finally {
      await h.close();
    }
  });

  it('still shows all keys including file-only and unmasked secrets for unserved local CLI ahpd config', async () => {
    const all = sampleValues();
    const { plugins: _plugins, ...withoutPlugins } = all;
    writeConfigFile(withoutPlugins);
    const registry = createRegistry({ authorize: checkScopes });
    declareConfig(registry);
    const cmd = registry.find('daemon.config');
    expect(cmd).toBeDefined();
    const res = await registry.execute(cmd!, { surface: 'cli', input: { configFile: config } });
    expect(res).not.toBeNull();
    const data = res!.data as { config: Record<string, unknown> };
    expect(data.config['connectionToken']).toBe('top-secret-token');
    expect(data.config['connectionTokenFile']).toBe(join(home, 'conn-token'));
    expect(data.config['withoutConnectionToken']).toBe(true);
    const servers = data.config['mcpServers'] as Record<string, { env?: Record<string, string>; url?: string; headers?: Record<string, string> }>;
    expect(servers['demo']?.env?.['API_KEY']).toBe('super-secret-env');
    expect(servers['remote']?.url).toBe('https://mcp-user:mcp-secret@mcp.example.com:8443/sse?v=1');
    expect(servers['remote']?.headers?.['Authorization']).toBe('Bearer mcp-hdr-secret');
    expect(data.config['issuer']).toBe('https://oidc-user:oidc-secret@idp.example.com/oauth?scope=openid');
    expect(data.config['pluginMarketplaces']).toEqual(['https://mp-user:mp-secret@market.example.com/v1/plugins.json?channel=stable']);
    expect(data.config['shellEnv']).toEqual({ MY_VAR: 'secret-shell-env-val' });
  });
});

describe('rootFor D1 schema projection and non-root replace: true with masked mcpServers', () => {
  it('marks root-only keys readOnly for non-root, writable for root, strips rootOnly, and hides file-only', async () => {
    const h = await buildHarness({ port: 9187, logLevel: 'info' });
    try {
      const wsRoot = await h.wsSubscribeRoot('root');
      const wsReader = await h.wsSubscribeRoot(h.tokens.reader);
      const rootProps = wsRoot.schema['properties'] as Record<string, Record<string, unknown>>;
      const readerProps = wsReader.schema['properties'] as Record<string, Record<string, unknown>>;

      for (const key of Object.keys(configSchema.properties) as ConfigKey[]) {
        const cls = configKeyClass(key);
        if (cls === 'file-only') {
          expect(rootProps[key]).toBeUndefined();
          expect(readerProps[key]).toBeUndefined();
        }
        else if (cls === 'root-only') {
          expect(rootProps[key]?.['rootOnly']).toBeUndefined();
          expect(rootProps[key]?.['readOnly']).not.toBe(true);
          expect(readerProps[key]?.['rootOnly']).toBeUndefined();
          expect(readerProps[key]?.['readOnly']).toBe(true);
        }
        else {
          expect(rootProps[key]?.['rootOnly']).toBeUndefined();
          expect(rootProps[key]?.['readOnly']).not.toBe(true);
          expect(readerProps[key]?.['rootOnly']).toBeUndefined();
          expect(readerProps[key]?.['readOnly']).not.toBe(true);
        }
      }
    }
    finally {
      await h.close();
    }

    // Nested plugin options marked `rootOnly: true` also project to `readOnly: true` for non-root,
    // while genuinely `readOnly: true` options stay `readOnly: true` for both root and non-root.
    const readonlyPlugin = join(import.meta.dirname, './fixtures/plugin-readonly/index.ts');
    const hp = await buildHarness({
      plugins: [{ source: readonlyPlugin, options: { plainEnv: ['LOG_LEVEL'], region: 'eu' } }],
    });
    try {
      const wsRoot = await hp.wsSubscribeRoot('root');
      const wsReader = await hp.wsSubscribeRoot(hp.tokens.reader);
      const rootPluginOpts = ((wsRoot.schema['properties'] as Record<string, Record<string, unknown>>)['plugins.readonly']?.['properties'] as Record<string, Record<string, unknown>>)?.['options']?.['properties'] as Record<string, Record<string, unknown>>;
      const readerPluginOpts = ((wsReader.schema['properties'] as Record<string, Record<string, unknown>>)['plugins.readonly']?.['properties'] as Record<string, Record<string, unknown>>)?.['options']?.['properties'] as Record<string, Record<string, unknown>>;
      expect(rootPluginOpts['plainEnv']?.['rootOnly']).toBeUndefined();
      expect(rootPluginOpts['plainEnv']?.['readOnly']).not.toBe(true);
      expect(readerPluginOpts['plainEnv']?.['rootOnly']).toBeUndefined();
      expect(readerPluginOpts['plainEnv']?.['readOnly']).toBe(true);
      expect(rootPluginOpts['remoteCommands']?.['readOnly']).toBe(true);
      expect(readerPluginOpts['remoteCommands']?.['readOnly']).toBe(true);
      expect(readerPluginOpts['region']?.['readOnly']).not.toBe(true);
    }
    finally {
      await hp.close();
    }
  });

  it('treats echoed masked mcpServers, shellEnv, issuer, and pluginMarketplaces (<set>) as unchanged on non-root replace: true, and refuses actual changes', async () => {
    const h = await buildHarness({
      port: 9187,
      logLevel: 'info',
      issuer: 'https://oidc-u:oidc-p@idp.example.com/oauth?a=1',
      pluginMarketplaces: ['https://mp-u:mp-p@market.example.com/plugins.json?v=1'],
      shellEnv: { API_TOKEN: 'real-shell-secret' },
      mcpServers: {
        demo: { type: 'stdio', command: 'node', args: ['-v'], env: { API_KEY: 'real-secret-value' } },
        remote: { type: 'http', url: 'https://mcp-u:mcp-p@mcp.example.com/sse?v=1', headers: { Authorization: 'Bearer tok' } },
      },
    });
    try {
      const shown = await h.wsSubscribeRoot(h.tokens.changer);
      const shownServers = shown.values['mcpServers'] as Record<string, { env?: Record<string, string>; url?: string }>;
      expect(shownServers['demo']?.env?.['API_KEY']).toBe('<set>');
      expect(shownServers['remote']?.url).toBe('https://<set>@mcp.example.com/sse?v=1');
      expect(shown.values['issuer']).toBe('https://<set>@idp.example.com/oauth?a=1');
      expect(shown.values['pluginMarketplaces']).toEqual(['https://<set>@market.example.com/plugins.json?v=1']);
      expect(shown.values['shellEnv']).toEqual({ API_TOKEN: '<set>' });

      // Non-root replace: true echoing back all masked values while editing logLevel succeeds.
      const okRes = await h.wsPush(h.tokens.changer, {
        ...shown.values,
        logLevel: 'debug',
      }, true);
      expect(okRes.ok, okRes.rejectionReason).toBe(true);
      expect(readConfigFile()['logLevel']).toBe('debug');
      // Underlying secrets on disk are untouched.
      const onDiskServers = readConfigFile()['mcpServers'] as Record<string, { env?: Record<string, string>; url?: string }>;
      expect(onDiskServers['demo']?.env?.['API_KEY']).toBe('real-secret-value');
      expect(onDiskServers['remote']?.url).toBe('https://mcp-u:mcp-p@mcp.example.com/sse?v=1');
      expect(readConfigFile()['issuer']).toBe('https://oidc-u:oidc-p@idp.example.com/oauth?a=1');
      expect(readConfigFile()['pluginMarketplaces']).toEqual(['https://mp-u:mp-p@market.example.com/plugins.json?v=1']);
      expect(readConfigFile()['shellEnv']).toEqual({ API_TOKEN: 'real-shell-secret' });

      // Modifying issuer or pluginMarketplaces on replace: true is still refused for non-root.
      const deniedIssuer = await h.wsPush(h.tokens.changer, {
        ...shown.values,
        issuer: 'https://other.example.com/oauth',
      }, true);
      expect(deniedIssuer.ok).toBe(false);
      expect(deniedIssuer.rejectionReason).toContain('carol may not change issuer here');

      const deniedMarket = await h.wsPush(h.tokens.changer, {
        ...shown.values,
        pluginMarketplaces: ['https://other.example.com/plugins.json'],
      }, true);
      expect(deniedMarket.ok).toBe(false);
      expect(deniedMarket.rejectionReason).toContain('carol may not change pluginMarketplaces here');

      // Modifying shellEnv on replace: true is still refused for non-root.
      const deniedShellEnv = await h.wsPush(h.tokens.changer, {
        ...shown.values,
        shellEnv: { API_TOKEN: 'tampered' },
      }, true);
      expect(deniedShellEnv.ok).toBe(false);
      expect(deniedShellEnv.rejectionReason).toContain('carol may not change shellEnv here');

      // Modifying mcpServers on replace: true is still refused for non-root.
      const deniedMcp = await h.wsPush(h.tokens.changer, {
        ...shown.values,
        mcpServers: {
          demo: { type: 'stdio', command: 'evil', args: ['-v'], env: { API_KEY: '<set>' } },
        },
      }, true);
      expect(deniedMcp.ok).toBe(false);
      expect(deniedMcp.rejectionReason).toContain('carol may not change mcpServers here');

      // Sending a file-only key on replace: true is still refused.
      const deniedFileOnly = await h.wsPush(h.tokens.changer, {
        ...shown.values,
        connectionTokenFile: '/tmp/evil',
      }, true);
      expect(deniedFileOnly.ok).toBe(false);
      expect(deniedFileOnly.rejectionReason).toContain('connectionTokenFile can only be changed');
    }
    finally {
      await h.close();
    }
  });
});

describe('HTTP live application, mcpServers merge, users lockout warning, and local CLI', () => {
  it('applies LIVE keys (including steerReadBack and wire) on HTTP without restart and preserves mcpServers <set> credentials', async () => {
    const h = await buildHarness({
      mcpServers: {
        demo: { type: 'stdio', command: 'node', args: ['-v'], env: { API_KEY: 'keep-me' } },
      },
    });
    try {
      // Live key: steerReadBack (no restartNeeded, root state updated)
      const liveSteer = await h.httpSet(h.tokens.changer, 'steerReadBack', 'ownTurn');
      expect(liveSteer.status).toBe(200);
      expect(liveSteer.body['restart']).toBeUndefined();
      expect((await h.wsSubscribeRoot('root')).values['steerReadBack']).toBe('ownTurn');
      expect((await h.wsSubscribeRoot('root')).values['ahpd.restartNeeded']).toBeUndefined();

      // Live key: wire triggers openWire callback without restart
      const wirePath = join(home, 'cap.ndjson');
      const liveWire = await h.httpSet(h.tokens.root, 'wire', wirePath);
      expect(liveWire.status).toBe(200);
      expect(liveWire.body['restart']).toBeUndefined();
      expect(h.wireOpened).toEqual([wirePath]);

      // mcpServers merge over HTTP preserves existing <set> secret
      const liveMcp = await h.httpSet(h.tokens.root, 'mcpServers', {
        demo: { type: 'stdio', command: 'node', args: ['--version'], env: { API_KEY: '<set>' } },
      });
      expect(liveMcp.status).toBe(200);
      expect(liveMcp.body['restart']).toBeUndefined();
      expect((readConfigFile()['mcpServers'] as Record<string, { env: Record<string, string>; args: string[] }>)['demo']).toEqual({
        type: 'stdio',
        command: 'node',
        args: ['--version'],
        env: { API_KEY: 'keep-me' },
      });
      expect(h.mcpHeld.length).toBe(1);

      // Non-live key sets restart: true and marks ahpd.restartNeeded in root state
      const nonLive = await h.httpSet(h.tokens.changer, 'logLevel', 'warn');
      expect(nonLive.status).toBe(200);
      expect(nonLive.body['restart']).toBe(true);
      expect((await h.wsSubscribeRoot('root')).values['ahpd.restartNeeded']).toBe(true);
    }
    finally {
      await h.close();
    }
  });

  it('warns when turning people off remotely on both HTTP and WS, and keeps local CLI able to write file-only keys', async () => {
    const h = await buildHarness({ people: { enabled: true, file: usersFile } });
    try {
      // HTTP root set people: { enabled: false } -> returns warnings[] and logs via served.warn
      const httpOff = await h.httpSet(h.tokens.root, 'people', { enabled: false });
      expect(httpOff.status).toBe(200);
      expect(httpOff.body['warnings']).toEqual([PEOPLE_OFF_NOTE]);
      expect(h.warnings).toContain(PEOPLE_OFF_NOTE);

      // HTTP root unset people -> also returns warnings[]
      writeConfigFile({ people: { enabled: true, file: usersFile } });
      const httpUnset = await h.httpUnset(h.tokens.root, 'people');
      expect(httpUnset.status).toBe(200);
      expect(httpUnset.body['warnings']).toEqual([PEOPLE_OFF_NOTE]);

      // WS root set people: { enabled: false } and people: null -> logs PEOPLE_OFF_NOTE via host log.warn
      writeConfigFile({ people: { enabled: true, file: usersFile } });
      const wsOff = await h.wsPush('root', { people: { enabled: false } });
      expect(wsOff.ok).toBe(true);
      expect(h.wsLogWarnings).toContain(PEOPLE_OFF_NOTE);

      writeConfigFile({ people: { enabled: true, file: usersFile } });
      const wsNull = await h.wsPush('root', { people: null });
      expect(wsNull.ok).toBe(true);
    }
    finally {
      await h.close();
    }

    // Local unserved CLI still allows file-only and root-only keys, while still refusing plugins.
    writeConfigFile({});
    const cli = createRegistry({ authorize: checkScopes });
    declareConfigWrite(cli);
    const setCmd = cli.find('daemon.config.set')!;
    await cli.execute(setCmd, { surface: 'cli', input: { key: 'connectionTokenFile', value: join(home, 'tok'), configFile: config } });
    expect(readConfigFile()['connectionTokenFile']).toBe(join(home, 'tok'));
    await cli.execute(setCmd, { surface: 'cli', input: { key: 'port', value: '9200', configFile: config } });
    expect(readConfigFile()['port']).toBe(9200);
    await expect(cli.execute(setCmd, { surface: 'cli', input: { key: 'plugins', value: '[]', configFile: config } })).rejects.toThrow(PLUGINS_REFUSAL);
  });

  it('normalizes legacy users as people on served reads, deletes users when writing people, and refuses direct writes to users across CLI, HTTP and WS', async () => {
    const h = await buildHarness({ users: usersFile });
    try {
      const httpRoot = await h.httpGetConfig(h.tokens.root);
      const wsRoot = await h.wsSubscribeRoot('root');
      expect(httpRoot.status).toBe(200);
      expect((httpRoot.body['config'] as Record<string, unknown>)['people']).toEqual({ enabled: true, file: usersFile });
      expect((httpRoot.body['config'] as Record<string, unknown>)['users']).toBeUndefined();
      expect(wsRoot.values['people']).toEqual({ enabled: true, file: usersFile });
      expect(wsRoot.values['users']).toBeUndefined();

      // Direct writes to `users` are refused identically on HTTP and WS.
      const httpSetUsers = await h.httpSet(h.tokens.root, 'users', usersFile);
      expect(httpSetUsers.status).toBe(400);
      expect(httpSetUsers.body['message']).toBe(DEPRECATED_USERS_REFUSAL);
      const httpUnsetUsers = await h.httpUnset(h.tokens.root, 'users');
      expect(httpUnsetUsers.status).toBe(400);
      expect(httpUnsetUsers.body['message']).toBe(DEPRECATED_USERS_REFUSAL);
      const wsSetUsers = await h.wsPush('root', { users: usersFile });
      expect(wsSetUsers.ok).toBe(false);
      expect(wsSetUsers.rejectionReason).toBe(DEPRECATED_USERS_REFUSAL);
      const wsUnsetUsers = await h.wsPush('root', { users: null });
      expect(wsUnsetUsers.ok).toBe(false);
      expect(wsUnsetUsers.rejectionReason).toBe(DEPRECATED_USERS_REFUSAL);

      // Local CLI also refuses `config set users` and `config unset users`.
      const cli = createRegistry({ authorize: checkScopes });
      declareConfigWrite(cli);
      await expect(cli.execute(cli.find('daemon.config.set')!, {
        surface: 'cli', input: { key: 'users', value: usersFile, configFile: config },
      })).rejects.toThrow(DEPRECATED_USERS_REFUSAL);
      await expect(cli.execute(cli.find('daemon.config.unset')!, {
        surface: 'cli', input: { key: 'users', configFile: config },
      })).rejects.toThrow(DEPRECATED_USERS_REFUSAL);

      // Writing `people` deletes legacy `users` from disk.
      const writePeople = await h.httpSet(h.tokens.root, 'people', { enabled: true, file: usersFile });
      expect(writePeople.status).toBe(200);
      expect(readConfigFile()['people']).toEqual({ enabled: true, file: usersFile });
      expect(readConfigFile()['users']).toBeUndefined();

      // Turning off via `people: { enabled: false }` from a legacy `users` file warns and deletes `users`.
      writeConfigFile({ users: usersFile });
      const offFromLegacy = await h.wsPush('root', { people: { enabled: false } });
      expect(offFromLegacy.ok, offFromLegacy.rejectionReason).toBe(true);
      expect(readConfigFile()['people']).toEqual({ enabled: false });
      expect(readConfigFile()['users']).toBeUndefined();
      expect(h.wsLogWarnings).toContain(PEOPLE_OFF_NOTE);
    }
    finally {
      await h.close();
    }
  });

  it('refuses withoutConnectionToken combined with people.enabled: true across CLI, HTTP and WS', async () => {
    const msg = /withoutConnectionToken cannot be used with people enabled.*connectionTokenFile.*add a person first/u;
    // Start a harness on a valid config, then put withoutConnectionToken: true on disk to test HTTP & WS writes of people.enabled: true.
    const h = await buildHarness({});
    try {
      writeConfigFile({ withoutConnectionToken: true });
      const httpRes = await h.httpSet(h.tokens.root, 'people', { enabled: true });
      expect(httpRes.status).toBe(400);
      expect(httpRes.body['message']).toMatch(msg);

      const wsRes = await h.wsPush('root', { people: { enabled: true } });
      expect(wsRes.ok).toBe(false);
      expect(wsRes.rejectionReason).toMatch(msg);
      expect(readConfigFile()).toEqual({ withoutConnectionToken: true });
    }
    finally {
      await h.close();
    }

    // Local CLI refuses both directions: enabling people when withoutConnectionToken is true, and vice versa.
    const cli = createRegistry({ authorize: checkScopes });
    declareConfigWrite(cli);
    const setCmd = cli.find('daemon.config.set')!;
    writeConfigFile({ withoutConnectionToken: true });
    await expect(cli.execute(setCmd, {
      surface: 'cli', input: { key: 'people', value: '{"enabled":true}', configFile: config },
    })).rejects.toThrow(msg);

    writeConfigFile({ people: { enabled: true } });
    await expect(cli.execute(setCmd, {
      surface: 'cli', input: { key: 'withoutConnectionToken', value: 'true', configFile: config },
    })).rejects.toThrow(msg);
  });

  it('refuses people.enabled: true over HTTP and WS when started with --without-connection-token flag, leaving file unchanged and restartable', async () => {
    const msg = /withoutConnectionToken cannot be used with people enabled.*connectionTokenFile.*add a person first/u;
    writeConfigFile({});
    const typed = { withoutConnectionToken: true };
    const options = optionsFrom({ configFile: config, ...typed });
    expect(secret(options).from).toBe('no token: any connection is accepted');

    const sharedRootConfig = daemonRootConfig(options, typed);
    const rootConfigStore = fileRootConfigStore({ file: rootStoreFile });
    const host = createHost({
      path: home,
      agents: [echo({ path: home, pace: 0 })],
      rootConfig: sharedRootConfig,
      rootConfigStore,
    });
    const facts: ServedFacts = {
      options,
      configFile: config,
      running: () => ({
        pid: process.pid,
        url: 'ws://127.0.0.1:9187',
        host: '127.0.0.1',
        port: 9187,
        paths: [home],
        startedAt: new Date().toISOString(),
      }),
      turning: () => [],
      restart: () => ({ restartDelayMs: 0 }),
      valuesMoved: () => host.daemonValuesChanged(),
      rootConfig: () => sharedRootConfig,
      markRestart: () => { host.markRestartNeeded(); },
    };
    const api = apiHandler({
      registry: servedRegistry(facts),
      token: ROOT_TOKEN,
      program: { name: 'ahpd', version: '0.0.0-test', description: 'test' },
      origins: () => ({ authorities: ['127.0.0.1:9187'], origins: [] }),
    });

    try {
      // HTTP POST /config/set hitting the shared writer on a --without-connection-token host.
      const httpRes = await api(new Request('http://127.0.0.1:9187/api/config/set', {
        method: 'POST',
        headers: { host: '127.0.0.1:9187', authorization: `Bearer ${ROOT_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ key: 'people', value: JSON.stringify({ enabled: true }) }),
      }));
      const httpBody = (await httpRes.json()) as Record<string, unknown>;
      expect(httpRes.status).toBe(400);
      expect(httpBody['message']).toMatch(msg);
      expect(readConfigFile()).toEqual({});

      // WS root/configChanged from a regular connection (root on an open host).
      const notifications: { method: string; params: Record<string, unknown> }[] = [];
      const conn = host.accept({
        send: () => {},
        request: async () => ({}),
        answered: () => {},
        close: () => {},
        notify: (method, params) => {
          notifications.push({ method, params: params as Record<string, unknown> });
        },
      });
      await conn.handle({ method: 'initialize', params: { clientId: 'open-ws', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
      await conn.handle({
        method: 'dispatchAction',
        params: { channel: ROOT, clientSeq: 1, action: { type: 'root/configChanged', config: { people: { enabled: true } } } },
      });
      await new Promise((resolve) => { setTimeout(resolve, 25); });
      const rejected = notifications.find((m) => m.method === 'action' && m.params['rejectionReason'] !== undefined);
      expect(rejected?.params['rejectionReason']).toBe(httpBody['message']);
      expect(readConfigFile()).toEqual({});
      conn.close();

      // The daemon still starts cleanly after a restart with the same flags.
      const restarted = optionsFrom({ configFile: config, ...typed });
      expect(secret(restarted).from).toBe('no token: any connection is accepted');
    }
    finally {
      await host.close();
    }
  });

  it('refuses people.enabled: true over HTTP, WS and local CLI when withoutConnectionToken comes from another config layer', async () => {
    const msg = /withoutConnectionToken cannot be used with people enabled.*connectionTokenFile.*add a person first/u;
    const xdg = join(home, 'xdg');
    const userDir = join(xdg, 'ahpd');
    mkdirSync(userDir, { recursive: true });
    const userConfig = join(userDir, 'config.json');
    const envConfig = join(home, 'env-layer.json');
    writeFileSync(userConfig, JSON.stringify({}));
    writeFileSync(envConfig, JSON.stringify({ withoutConnectionToken: true }));

    const prevXdg = process.env['XDG_CONFIG_HOME'];
    const prevEnv = process.env['AHPD_CONFIG'];
    process.env['XDG_CONFIG_HOME'] = xdg;
    process.env['AHPD_CONFIG'] = envConfig;

    try {
      const options = optionsFrom({});
      expect(options.open).toBe(true);
      expect(options.configFile).toBeUndefined();
      expect(secret(options).from).toBe('no token: any connection is accepted');

      const sharedRootConfig = daemonRootConfig(options, {});
      const rootConfigStore = fileRootConfigStore({ file: rootStoreFile });
      const host = createHost({
        path: home,
        agents: [echo({ path: home, pace: 0 })],
        rootConfig: sharedRootConfig,
        rootConfigStore,
      });
      const facts: ServedFacts = {
        options,
        configFile: userConfig,
        running: () => ({
          pid: process.pid,
          url: 'ws://127.0.0.1:9187',
          host: '127.0.0.1',
          port: 9187,
          paths: [home],
          startedAt: new Date().toISOString(),
        }),
        turning: () => [],
        restart: () => ({ restartDelayMs: 0 }),
        valuesMoved: () => host.daemonValuesChanged(),
        rootConfig: () => sharedRootConfig,
        markRestart: () => { host.markRestartNeeded(); },
      };
      const api = apiHandler({
        registry: servedRegistry(facts),
        token: ROOT_TOKEN,
        program: { name: 'ahpd', version: '0.0.0-test', description: 'test' },
        origins: () => ({ authorities: ['127.0.0.1:9187'], origins: [] }),
      });

      try {
        // HTTP POST /config/set
        const httpRes = await api(new Request('http://127.0.0.1:9187/api/config/set', {
          method: 'POST',
          headers: { host: '127.0.0.1:9187', authorization: `Bearer ${ROOT_TOKEN}`, 'content-type': 'application/json' },
          body: JSON.stringify({ key: 'people', value: JSON.stringify({ enabled: true }) }),
        }));
        const httpBody = (await httpRes.json()) as Record<string, unknown>;
        expect(httpRes.status).toBe(400);
        expect(httpBody['message']).toMatch(msg);
        expect(JSON.parse(readFileSync(userConfig, 'utf8'))).toEqual({});

        // WS root/configChanged
        const notifications: { method: string; params: Record<string, unknown> }[] = [];
        const conn = host.accept({
          send: () => {},
          request: async () => ({}),
          answered: () => {},
          close: () => {},
          notify: (method, params) => {
            notifications.push({ method, params: params as Record<string, unknown> });
          },
        });
        await conn.handle({ method: 'initialize', params: { clientId: 'layer-ws', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
        await conn.handle({
          method: 'dispatchAction',
          params: { channel: ROOT, clientSeq: 1, action: { type: 'root/configChanged', config: { people: { enabled: true } } } },
        });
        await new Promise((resolve) => { setTimeout(resolve, 25); });
        const rejected = notifications.find((m) => m.method === 'action' && m.params['rejectionReason'] !== undefined);
        expect(rejected?.params['rejectionReason']).toBe(httpBody['message']);
        expect(JSON.parse(readFileSync(userConfig, 'utf8'))).toEqual({});
        conn.close();

        // Local CLI without --config-file also sees the $AHPD_CONFIG layer and refuses.
        const cli = createRegistry({ authorize: checkScopes });
        declareConfigWrite(cli);
        await expect(cli.execute(cli.find('daemon.config.set')!, {
          surface: 'cli', input: { key: 'people', value: '{"enabled":true}' },
        })).rejects.toThrow(msg);
        expect(JSON.parse(readFileSync(userConfig, 'utf8'))).toEqual({});

        // Restarting with the same layers still succeeds cleanly.
        const restarted = optionsFrom({});
        expect(secret(restarted).from).toBe('no token: any connection is accepted');
      }
      finally {
        await host.close();
      }
    }
    finally {
      if (prevXdg === undefined) delete process.env['XDG_CONFIG_HOME'];
      else process.env['XDG_CONFIG_HOME'] = prevXdg;
      if (prevEnv === undefined) delete process.env['AHPD_CONFIG'];
      else process.env['AHPD_CONFIG'] = prevEnv;
    }
  });

  it('merges shellEnv on write: <set> preserves stored value, null removes it, new value replaces it', async () => {
    const h = await buildHarness({
      shellEnv: { API_TOKEN: 'keep-secret', OTHER: 'v1' },
    });
    try {
      // Sending <set> alone keeps the stored values intact (never deletes or writes literal '<set>').
      const keepOnly = await h.httpSet(h.tokens.root, 'shellEnv', { API_TOKEN: '<set>' });
      expect(keepOnly.status).toBe(200);
      expect(readConfigFile()['shellEnv']).toEqual({ API_TOKEN: 'keep-secret', OTHER: 'v1' });

      // Sending <set> with a new key and a replacement updates only what changed.
      const addAndReplace = await h.wsPush('root', { shellEnv: { API_TOKEN: '<set>', OTHER: 'v2', EXTRA: 'v3' } });
      expect(addAndReplace.ok, addAndReplace.rejectionReason).toBe(true);
      expect(readConfigFile()['shellEnv']).toEqual({ API_TOKEN: 'keep-secret', OTHER: 'v2', EXTRA: 'v3' });

      // Sending null removes that variable while keeping others.
      const removeOne = await h.httpSet(h.tokens.root, 'shellEnv', { API_TOKEN: '<set>', OTHER: null });
      expect(removeOne.status).toBe(200);
      expect(readConfigFile()['shellEnv']).toEqual({ API_TOKEN: 'keep-secret', EXTRA: 'v3' });
    }
    finally {
      await h.close();
    }
  });

  it('fails closed when a served HTTP config write or users-enabled remote write has no caller', async () => {
    writeConfigFile({ port: 9187 });
    const users = fileUsers({ path: usersFile });
    const options = optionsFrom({ configFile: config, users: usersFile });
    const sharedPort = daemonRootConfig(options);
    const facts: ServedFacts = {
      options,
      configFile: config,
      users,
      running: () => ({
        pid: process.pid,
        url: 'ws://127.0.0.1:9187',
        host: '127.0.0.1',
        port: 9187,
        paths: [home],
        startedAt: new Date().toISOString(),
      }),
      turning: () => [],
      restart: () => ({ restartDelayMs: 0 }),
      rootConfig: () => sharedPort,
    };

    // Even with a permissive authorize hook, served HTTP config set/unset refuses missing actor with 401.
    const bare = createRegistry({ authorize: () => undefined });
    declareConfigWrite(bare, facts);
    const setCmd = bare.find('daemon.config.set')!;
    const unsetCmd = bare.find('daemon.config.unset')!;
    await expect(bare.execute(setCmd, { surface: 'remote', input: { key: 'port', value: '9999' } }))
      .rejects.toMatchObject({ status: 401, message: 'Sign in to use this host' });
    await expect(bare.execute(unsetCmd, { surface: 'remote', input: { key: 'port' } }))
      .rejects.toMatchObject({ status: 401, message: 'Sign in to use this host' });

    // Direct remote port.write with no caller on a users-enabled host also fails closed.
    await expect(sharedPort.write({ port: 9999 }, undefined)).rejects.toThrow('Sign in to use this host');
    await expect(sharedPort.write({ logLevel: 'debug' }, {})).rejects.toThrow('Sign in to use this host');
    expect(readConfigFile()).toEqual({ port: 9187 });
  });

  it('restores <set>@ URL userinfo on exact or unique same-origin match, refuses cross-origin/ambiguous, and keeps query @ intact', async () => {
    // Authority ends at ?, #, /, whitespace so query/fragment @ is never misread as userinfo.
    expect(withoutUserinfoIn('https://host?email=a@b.com')).toBe('https://host?email=a@b.com');
    expect(withoutUserinfoIn('https://host#user@frag')).toBe('https://host#user@frag');
    expect(withoutUserinfoIn('https://u:p@host/path?email=a@b.com#frag')).toBe('https://<set>@host/path?email=a@b.com#frag');

    const h = await buildHarness({
      issuer: 'https://oidc-u:oidc-p@idp.example.com/v1?scope=openid',
      pluginMarketplaces: [
        'https://a-u:a-p@m1.example.com/a.json?k=1',
        'https://b-u:b-p@m2.example.com/b.json?k=2',
      ],
      mcpServers: {
        remote: {
          type: 'http',
          url: 'https://mcp-u:mcp-p@mcp.example.com:8443/sse?v=1',
          headers: { Authorization: 'Bearer real-tok' },
        },
      },
    });
    try {
      // 1. Exact masked match preserves credentials on issuer, pluginMarketplaces (even reordered/pruned), and mcpServers.url.
      const keepIssuer = await h.httpSet(h.tokens.root, 'issuer', 'https://<set>@idp.example.com/v1?scope=openid');
      expect(keepIssuer.status).toBe(200);
      expect(readConfigFile()['issuer']).toBe('https://oidc-u:oidc-p@idp.example.com/v1?scope=openid');

      const reorderMarkets = await h.wsPush('root', {
        pluginMarketplaces: [
          'https://<set>@m2.example.com/b.json?k=2',
          'https://public.example.com/open.json',
        ],
      });
      expect(reorderMarkets.ok, reorderMarkets.rejectionReason).toBe(true);
      expect(readConfigFile()['pluginMarketplaces']).toEqual([
        'https://b-u:b-p@m2.example.com/b.json?k=2',
        'https://public.example.com/open.json',
      ]);

      // 2. Unique same-origin path/query edit keeps stored username and password.
      const editIssuerPath = await h.wsPush('root', { issuer: 'https://<set>@idp.example.com/v2?scope=email' });
      expect(editIssuerPath.ok, editIssuerPath.rejectionReason).toBe(true);
      expect(readConfigFile()['issuer']).toBe('https://oidc-u:oidc-p@idp.example.com/v2?scope=email');

      const editMcpQuery = await h.httpSet(h.tokens.root, 'mcpServers', {
        remote: {
          type: 'http',
          url: 'https://<set>@mcp.example.com:8443/sse?v=2',
          headers: { Authorization: '<set>' },
          timeoutMs: 5000,
        },
      });
      expect(editMcpQuery.status).toBe(200);
      expect((readConfigFile()['mcpServers'] as Record<string, unknown>)['remote']).toEqual({
        type: 'http',
        url: 'https://mcp-u:mcp-p@mcp.example.com:8443/sse?v=2',
        headers: { Authorization: 'Bearer real-tok' },
        timeoutMs: 5000,
      });

      // 3. Different host, port, or scheme with <set>@ is refused on both HTTP and WS (never writes literal <set>@).
      for (const badUrl of [
        'https://<set>@evil.example.com:8443/sse?v=2',
        'https://<set>@mcp.example.com:9443/sse?v=2',
        'http://<set>@mcp.example.com:8443/sse?v=2',
      ]) {
        const httpBad = await h.httpSet(h.tokens.root, 'mcpServers', {
          remote: { type: 'http', url: badUrl },
        });
        expect(httpBad.status).toBe(400);
        const wsBad = await h.wsPush('root', {
          mcpServers: { remote: { type: 'http', url: badUrl } },
        });
        expect(wsBad.ok).toBe(false);
        expect(wsBad.rejectionReason).toBe(httpBad.body['message']);
      }

      // 4. Ambiguous same-origin match in pluginMarketplaces is refused on both HTTP and WS.
      writeConfigFile({
        pluginMarketplaces: [
          'https://u1:p1@shared.example.com/a.json',
          'https://u2:p2@shared.example.com/b.json',
        ],
      });
      const httpAmb = await h.httpSet(h.tokens.root, 'pluginMarketplaces', ['https://<set>@shared.example.com/c.json']);
      expect(httpAmb.status).toBe(400);
      const wsAmb = await h.wsPush('root', { pluginMarketplaces: ['https://<set>@shared.example.com/c.json'] });
      expect(wsAmb.ok).toBe(false);
      expect(wsAmb.rejectionReason).toBe(httpAmb.body['message']);
      expect(JSON.stringify(readConfigFile())).not.toContain('<set>');

      // 5. Any URL without <set>@ replaces the stored URL cleanly.
      const replaced = await h.httpSet(h.tokens.root, 'issuer', 'https://new-u:new-p@other.example.com/oauth');
      expect(replaced.status).toBe(200);
      expect(readConfigFile()['issuer']).toBe('https://new-u:new-p@other.example.com/oauth');
    }
    finally {
      await h.close();
    }
  });
});
