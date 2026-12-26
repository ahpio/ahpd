import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  ACTS_FOR_META,
  ACTS_FOR_PROOF_META,
  createRelayAuthority,
  foldHostOptions,
  holds,
  invokeOperation,
  loggerOf,
  pluginHost,
  pluginOperationChannels,
  sdkVersion,
} from '@ahpd/sdk';
import type { Grant, LoaderContext, Principal, ServedChannel, ServedRow, ToolCall, Vault } from '@ahpd/sdk';
import { apply, createSystemdKind, sha256 } from '../src/index.js';
import type { ServiceAdapterRow, ServiceDrift, ServiceKindAdapter, ServiceLiveReading, ServiceRecord } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-services-core-'));
});

afterEach(() => {
  clearFolder(dir);
});

const memoryVault = (): Vault & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return {
    held,
    get: async (name) => held.get(name),
    set: async (name, value) => { held.set(name, value); },
    delete: async (name) => held.delete(name),
    list: async () => [...held.keys()].sort(),
  };
};

const user = (id: string, grants: Grant[]): Principal => {
  const held = new Set(grants);
  return {
    id,
    roles: [],
    memberships: [],
    can: (grant: Grant) => holds(held, grant),
  };
};

/** Minimal in-memory fake supervisor kind adapter to exercise `src/core/` without systemd. */
function fakeAdapter(): ServiceKindAdapter & {
  rows: Map<string, ServiceAdapterRow>;
  lives: Map<string, ServiceLiveReading>;
  verbs: string[];
} {
  const rows = new Map<string, ServiceAdapterRow>();
  const lives = new Map<string, ServiceLiveReading>();
  const verbs: string[] = [];

  return {
    name: 'mock',
    title: 'Mock service',
    description: 'In-memory fake supervisor for core tests.',
    capabilities: {
      verbs: ['restart', 'reload', 'apply', 'enable', 'disable'],
      editTakesEffect: 'apply',
      execModes: ['argv', 'shell'],
      supportsUser: true,
      dependsOnConditions: ['started', 'completed'],
      supportsSchedule: true,
      supportsMemory: true,
      supportsLogs: true,
      supportsBoot: true,
      supportsSecrets: true,
    },
    rows,
    lives,
    verbs,
    async checkSupervisor() { return { reachable: true, version: '1.0' }; },
    async listRows() { return [...rows.values()]; },
    async readRow(name) { return rows.get(name); },
    async readDrift(name) { return rows.get(name)?.drift; },
    async writeRow(record) {
      const revision = sha256(JSON.stringify(record));
      const drift: ServiceDrift = { drifted: false, revision, fields: [], requiredGrant: 'service:configure' };
      rows.set(record.name, { id: record.name, record: structuredClone(record), provenance: 'owned', revision, drift });
      if (!lives.has(record.name)) lives.set(record.name, { status: 'stopped' });
      return { revision };
    },
    async removeRow(name) { rows.delete(name); lives.delete(name); },
    async acceptDrift(name, expectedRevision) {
      const cur = rows.get(name)!;
      const next: ServiceAdapterRow = { ...cur, revision: expectedRevision, drift: { drifted: false, revision: expectedRevision, fields: [], requiredGrant: 'service:configure' } };
      rows.set(name, next);
      return next;
    },
    async readLive(row) { return lives.get(row.id) ?? { status: 'stopped' }; },
    async readLiveBatch(list) {
      const out = new Map<string, ServiceLiveReading>();
      for (const row of list) out.set(row.id, lives.get(row.id) ?? { status: 'stopped' });
      return out;
    },
    async runVerb(verb, row) {
      verbs.push(`${verb}:${row.id}`);
      if (verb === 'start') lives.set(row.id, { status: 'running', pid: 4242 });
      if (verb === 'stop') lives.set(row.id, { status: 'stopped' });
    },
    async readLogs(name, lines) {
      return Array.from({ length: lines }, (_, i) => `${name} log line ${String(i + 1)}`);
    },
  };
}

function harness(options: {
  pluginOptions?: Record<string, unknown>;
  bindings?: Set<string>;
  users?: Map<string, Principal>;
  fetchImpl?: typeof fetch;
} = {}) {
  const vault = memoryVault();
  const alerts: { level: string; ref?: string; text: string }[] = [];
  const adapter = fakeAdapter();
  const relay = createRelayAuthority();
  const users = options.users ?? new Map<string, Principal>();
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'testbox',
    configDir: dir,
    hasUsers: true,
    log: loggerOf(() => {}),
    say: () => {},
  };

  const { host, contribution } = pluginHost('services', ctx, {
    grants: ['operation:invoke'],
    vault: () => vault,
    alert: (a) => { alerts.push(a); },
    vaultBindingAllows: async (label, secret) => options.bindings?.has(`${label} ${secret}`) === true,
    owners: async (owner) => {
      if (owner.startsWith('root:')) return { root: true };
      const id = owner.startsWith('user:') ? owner.slice('user:'.length) : owner;
      const p = users.get(id);
      return p === undefined ? undefined : { principal: p };
    },
  });

  apply(
    host,
    { kinds: [], ...(options.pluginOptions ?? {}) },
    {
      currentOsUser: 'ahpduser',
      extraAdapters: [adapter],
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    },
  );

  const folded = foldHostOptions(
    { path: dir, agents: [], vault, grants: { operation: { operations: ['invoke'] } } },
    [contribution],
  );
  expect(folded.problems).toEqual([]);

  const opMethod = invokeOperation({
    channels: () => pluginOperationChannels(folded.options.channels),
    check: () => {},
    relay: {
      resolve: (ask) => relay.resolve(ask),
      actingFor: async (owner) => {
        if (owner.startsWith('root:')) return { root: true };
        const id = owner.startsWith('user:') ? owner.slice('user:'.length) : owner;
        const p = users.get(id);
        return p === undefined ? undefined : { principal: p };
      },
      mint: (plugin, owner) => relay.mint(plugin, owner),
    },
  });

  // Wire plugin's `host.connect()` directly to `opMethod` for tool relay tests.
  const pluginPrincipal: Principal = {
    id: 'plugin:services',
    plugin: 'services',
    roles: [],
    memberships: [],
    can: (g) => g === 'operation:invoke',
  };
  const connects = folded.options.pluginConnects ?? [];
  for (const one of connects) {
    one.host = {
      accept: (_hostPeer: unknown, principal: Principal | undefined) => ({
        handle: async (request: { method: string; params?: Record<string, unknown> }) => {
          if (request.method === 'x-ahpd/invokeOperation') {
            return await opMethod.handle(request.params ?? {}, principal ?? pluginPrincipal, 'tool-client');
          }
          throw new Error(`unexpected method ${request.method}`);
        },
        close: () => {},
      }),
    } as never;
  }

  const channel = folded.options.channels!['x-ahpd-services'] as ServedChannel;
  const invoke = (operationId: string, extra: Record<string, unknown>, reader?: Principal) =>
    opMethod.handle({ channel: 'x-ahpd-services://', operationId, ...extra }, reader, 'c1');

  const snapshot = async (reader?: Principal) =>
    await channel.channel.snapshot('x-ahpd-services://', reader, 'c1') as { records: ServedRow[] };

  const tools = new Map((folded.options.tools ?? []).map((t) => [t.definition.name, t]));
  const close = async (): Promise<void> => {
    for (const c of folded.options.closers ?? []) await c.close();
  };

  return { vault, alerts, adapter, folded, relay, invoke, snapshot, tools, close };
}

it('enforces architecture invariants: core never names a kind, services never imports deploy, manifest marks readOnly options and drops service:secrets', () => {
  const coreDir = join(import.meta.dirname, '../src/core');
  for (const entry of readdirSync(coreDir)) {
    if (!entry.endsWith('.ts')) continue;
    const text = readFileSync(join(coreDir, entry), 'utf8');
    expect(text, `src/core/${entry} must not name a supervisor kind`).not.toMatch(/\b(systemd|launchd|process-compose)\b/u);
  }

  const scanAll = (folder: string): string[] => readdirSync(folder).flatMap((entry) => {
    const p = join(folder, entry);
    if (statSync(p).isDirectory()) return scanAll(p);
    return p.endsWith('.ts') ? [p] : [];
  });
  for (const file of scanAll(join(import.meta.dirname, '../src'))) {
    const text = readFileSync(file, 'utf8');
    expect(text, `${file} must never import @ahpd/deploy`).not.toMatch(/['"]@ahpd\/deploy(?:\/[^'"]*)?['"]/u);
  }

  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    ahpd: {
      callerGrants: string[];
      optionsSchema: { properties: Record<string, Record<string, unknown>> };
    };
  };
  expect(pkg.dependencies?.['@ahpd/deploy']).toBeUndefined();
  expect(pkg.peerDependencies?.['@ahpd/deploy']).toBeUndefined();
  expect(pkg.ahpd.callerGrants).not.toContain('service:secrets');
  expect(pkg.ahpd.optionsSchema.properties['remoteCommands']?.['readOnly']).toBe(true);
  expect(pkg.ahpd.optionsSchema.properties['allowedUsers']?.['readOnly']).toBe(true);
  expect(pkg.ahpd.optionsSchema.properties['plainEnv']?.['rootOnly']).toBe(true);
  expect(pkg.ahpd.optionsSchema.properties['changeLog']?.['rootOnly']).toBe(true);
  const systemdProps = (pkg.ahpd.optionsSchema.properties['systemd']?.['properties'] ?? {}) as Record<string, Record<string, unknown>>;
  expect(systemdProps['prefix']?.['rootOnly']).toBe(true);
  expect(systemdProps['unitDir']?.['rootOnly']).toBe(true);
  const launchdProps = (pkg.ahpd.optionsSchema.properties['launchd']?.['properties'] ?? {}) as Record<string, Record<string, unknown>>;
  expect(launchdProps['labelPrefix']?.['rootOnly']).toBe(true);
  expect(launchdProps['agentDir']?.['rootOnly']).toBe(true);
  expect(launchdProps['logDir']?.['rootOnly']).toBe(true);
  expect(pkg.ahpd.optionsSchema.properties['machine']?.['rootOnly']).toBeUndefined();
  expect(pkg.ahpd.optionsSchema.properties['kinds']?.['rootOnly']).toBeUndefined();
  expect(pkg.ahpd.optionsSchema.properties['checkEvery']?.['rootOnly']).toBeUndefined();
});

it('blocks command writes for every caller including root when remoteCommands is false, naming both alternatives', async () => {
  const fx = harness({ pluginOptions: { remoteCommands: false } });
  try {
    // Even root (`reader = undefined`) is refused when remoteCommands is false.
    await expect(fx.invoke('mock/create', {
      input: { name: 'web', exec: { argv: ['/bin/echo', 'hi'] } },
    }, undefined)).rejects.toThrow(/remoteCommands is false.*accept.*"remoteCommands": true/);
  } finally {
    await fx.close();
  }
});

it('enforces row-aware grants, configure full-env semantics, new-env-requires-command, plainEnv allowlist, and fromEnv refusal', async () => {
  const fx = harness({
    pluginOptions: { remoteCommands: true, plainEnv: ['NODE_ENV', 'PORT'] },
    bindings: new Set(['service:web host:db_url']),
  });
  await fx.vault.set('host:db_url', 'postgres://shared');

  const fullOps = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:delete']);
  const putOnly = user('putter', ['service:get', 'service:put']);
  const configWeb = user('webcfg', ['service:get', 'service:configure:web*']);
  const cmdWeb = user('webcmd', ['service:get', 'service:command:web*']);

  try {
    // Create web with two own secrets, one bound shared secret, one plainEnv, and settings schema with a secret.
    await fx.invoke('mock/create', {
      input: {
        name: 'web',
        exec: { argv: ['/usr/bin/node', 'server.js'] },
        env: { API_KEY: 'secret-v1', DROP_ME: 'drop-v1', DB: { $secret: 'host:db_url' } },
        plainEnv: { NODE_ENV: 'production' },
        settings: {
          schema: { properties: { SMTP_PASS: { type: 'string', format: 'secret' }, LOG_LEVEL: { type: 'string' } } },
          values: { SMTP_PASS: 'smtp-v1', LOG_LEVEL: 'info' },
        },
      },
    }, fullOps);

    expect(fx.vault.held.get('host:service/web/env.API_KEY')).toBe('secret-v1');
    expect(fx.vault.held.get('host:service/web/env.DROP_ME')).toBe('drop-v1');
    expect(fx.vault.held.get('host:service/web/settings.values.SMTP_PASS')).toBe('smtp-v1');

    // `service:put` alone cannot bypass `service:command` or `service:configure` on update.
    await expect(fx.invoke('mock/update', {
      target: { id: 'web' },
      input: { name: 'web', exec: { argv: ['/bin/sh', '-c', 'evil'] } },
    }, putOnly)).rejects.toThrow(/lacks service:command/);

    // `service:configure:web*` CANNOT add a brand-new env key (e.g. NODE_OPTIONS) not on the row or in settings.schema.
    await expect(fx.invoke('mock/configure', {
      target: { id: 'web' },
      input: { env: { API_KEY: '', DROP_ME: '', DB: { $secret: 'host:db_url' }, NODE_OPTIONS: '--require /tmp/x.js' } },
    }, configWeb)).rejects.toThrow(/configure cannot modify command fields.*new env keys \(NODE_OPTIONS\)/);

    // `service:configure:web*` CAN rotate API_KEY, keep DB, drop DROP_ME (by omitting it from full env),
    // rotate settings.values.SMTP_PASS, and set allowlisted plainEnv.PORT.
    await fx.invoke('mock/configure', {
      target: { id: 'web' },
      input: {
        env: { API_KEY: 'secret-v2', DB: { $secret: 'host:db_url' } },
        plainEnv: { NODE_ENV: 'production', PORT: '3000' },
        settings: { values: { SMTP_PASS: 'smtp-v2', LOG_LEVEL: 'debug' } },
      },
    }, configWeb);
    expect(fx.vault.held.get('host:service/web/env.API_KEY')).toBe('secret-v2');
    expect(fx.vault.held.has('host:service/web/env.DROP_ME')).toBe(false);
    expect(fx.vault.held.get('host:service/web/settings.values.SMTP_PASS')).toBe('smtp-v2');

    // Sending `configure` without `env` leaves existing `env` secrets untouched.
    await fx.invoke('mock/configure', {
      target: { id: 'web' },
      input: { restart: { policy: 'always', backoffSeconds: 5 } },
    }, configWeb);
    expect(fx.vault.held.get('host:service/web/env.API_KEY')).toBe('secret-v2');

    // Unlisted plainEnv key is refused.
    await expect(fx.invoke('mock/configure', {
      target: { id: 'web' },
      input: { plainEnv: { UNLISTED_VAR: '1' } },
    }, configWeb)).rejects.toThrow(/not listed in the plugin's plainEnv option/);

    // Duplicate name in both env and plainEnv is refused.
    await expect(fx.invoke('mock/setCommand', {
      target: { id: 'web' },
      input: { env: { API_KEY: '', NODE_ENV: 'secret-dup' } },
    }, cmdWeb)).rejects.toThrow(/cannot appear in both env and plainEnv/);

    // `{ fromEnv }` is refused by services even on host-owned rows.
    await expect(fx.invoke('mock/configure', {
      target: { id: 'web' },
      input: { env: { API_KEY: { fromEnv: 'PATH' } } },
    }, configWeb)).rejects.toThrow(/fromEnv/);

    // Unbound shared secret is refused with exact `ahpd vault bind` command and audited in changes.jsonl.
    await expect(fx.invoke('mock/configure', {
      target: { id: 'web' },
      input: { env: { API_KEY: { $secret: 'host:unbound_secret' } } },
    }, configWeb)).rejects.toThrow(/ahpd vault bind service:web host:unbound_secret/);

    // `service:command:web*` CAN add a new env key via setCommand.
    await fx.invoke('mock/setCommand', {
      target: { id: 'web' },
      input: { env: { API_KEY: '', DB: { $secret: 'host:db_url' }, STRIPE_KEY: 'sk_live_1' } },
    }, cmdWeb);
    expect(fx.vault.held.get('host:service/web/env.STRIPE_KEY')).toBe('sk_live_1');

    // Audit log exists, names secret refs and missing-binding refusal, and NEVER contains plaintext secret values.
    const logText = readFileSync(join(dir, 'services', 'changes.jsonl'), 'utf8');
    expect(logText).toContain('host:service/web/env.API_KEY');
    expect(logText).toContain('host:unbound_secret');
    expect(logText).not.toContain('secret-v1');
    expect(logText).not.toContain('secret-v2');
    expect(logText).not.toContain('sk_live_1');
    expect(logText).not.toContain('smtp-v1');
  } finally {
    await fx.close();
  }
});

it('exposes declared row actions via rowOperations, runs argv without a shell, and exposes grouped tools with opt-in writes', async () => {
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control', 'service:action', 'service:logs']);
  const webOnly = user('webop', ['service:get:web*', 'service:control:web*', 'service:action:web*', 'service:logs:web*']);
  const users = new Map([['admin', admin], ['webop', webOnly]]);
  const httpCalls: string[] = [];

  const fx = harness({
    pluginOptions: { remoteCommands: true },
    users,
    fetchImpl: (async (url: string | URL) => {
      httpCalls.push(String(url));
      return new Response('flushed', { status: 200 });
    }) as typeof fetch,
  });

  try {
    // Check always-on vs optIn tools.
    for (const name of ['service_list', 'service_get', 'service_logs', 'service_control', 'service_actions', 'service_action']) {
      expect(fx.tools.get(name)?.optIn).not.toBe(true);
    }
    for (const name of ['service_configure', 'service_set_command', 'service_create', 'service_remove']) {
      expect(fx.tools.get(name)?.optIn).toBe(true);
    }

    await fx.invoke('mock/create', {
      input: {
        name: 'web',
        exec: { argv: [process.execPath, '-e', 'process.exit(0)'] },
        actions: [
          {
            id: 'echo-arg',
            label: 'Echo Arg',
            input: { type: 'object', required: ['msg'], properties: { msg: { type: 'string' } } },
            exec: { argv: [process.execPath, '-e', 'process.stdout.write(process.argv[1])', '{{msg}}'] },
          },
          {
            id: 'flush',
            label: 'Flush cache',
            http: { method: 'POST', port: 18080, path: '/flush' },
          },
        ],
      },
    }, admin);
    await fx.invoke('mock/create', {
      input: { name: 'db', exec: { argv: [process.execPath, '-e', 'process.exit(0)'] } },
    }, admin);

    const snap = await fx.snapshot(admin);
    const webRow = snap.records.find((r) => r.id === 'web');
    expect(webRow?.rowOperations?.map((o) => o.id)).toEqual(['mock/echo-arg', 'mock/flush']);

    // Build a ToolCall acting as `webop` (narrowed to `web*`) with a real host-signed relay proof.
    const callAsWebop = (): ToolCall => ({
      session: '',
      chat: 'c1',
      proof: fx.relay.mint('services', 'user:webop'),
      turn: () => 't1',
      person: () => 'webop',
      may: () => false,
      refusal: (g: Grant) => `refused ${g}`,
      teams: () => [],
      sessions: async () => [],
      mayOpen: () => false,
      refused: () => 'refused',
    } as unknown as ToolCall);

    // service_list only shows `web` to `webop` (not `db`).
    const listed = JSON.parse(await fx.tools.get('service_list')!.run({}, callAsWebop())) as { name: string }[];
    expect(listed.map((r) => r.name)).toEqual(['web']);

    // service_control works on `web` and is refused on `db`.
    await fx.tools.get('service_control')!.run({ service: 'web', action: 'start' }, callAsWebop());
    expect(fx.adapter.verbs).toContain('start:web');
    await expect(fx.tools.get('service_control')!.run({ service: 'db', action: 'start' }, callAsWebop()))
      .rejects.toThrow();

    // service_action passes shell metacharacters literally as argv (no shell execution!).
    const out = await fx.tools.get('service_action')!.run(
      { service: 'web', action: 'echo-arg', input: { msg: '$(echo pwned)' } },
      callAsWebop(),
    );
    expect(out).toBe('$(echo pwned)');

    // HTTP localhost action works.
    const flushOut = await fx.tools.get('service_action')!.run(
      { service: 'web', action: 'flush', input: {} },
      callAsWebop(),
    );
    expect(flushOut).toBe('flushed');
    expect(httpCalls).toEqual(['http://127.0.0.1:18080/flush']);

    // service_logs relays service:logs:web* and returns bounded lines.
    const logs = await fx.tools.get('service_logs')!.run({ service: 'web', lines: 5 }, callAsWebop());
    expect(logs.split('\n')).toHaveLength(5);
  } finally {
    await fx.close();
  }
});

// Sanity check that `createSystemdKind` export is reachable from package index.
it('exports createSystemdKind from package index', () => {
  expect(typeof createSystemdKind).toBe('function');
});

it('respects rootOnly tools.read and tools.write modes and refuses write: "on"', async () => {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
    ahpd: { optionsSchema: { properties: Record<string, Record<string, unknown>> } };
  };
  expect(pkg.ahpd.optionsSchema.properties['tools']?.['rootOnly']).toBe(true);

  const fxDefault = harness();
  try {
    expect(fxDefault.tools.get('service_list')?.optIn).not.toBe(true);
    expect(fxDefault.tools.get('service_configure')?.optIn).toBe(true);
    expect(fxDefault.tools.size).toBe(10);
  } finally {
    await fxDefault.close();
  }

  const fxOptInRead = harness({ pluginOptions: { tools: { read: 'optIn', write: 'off' } } });
  try {
    expect(fxOptInRead.tools.size).toBe(6);
    expect(fxOptInRead.tools.get('service_list')?.optIn).toBe(true);
    expect(fxOptInRead.tools.has('service_configure')).toBe(false);
  } finally {
    await fxOptInRead.close();
  }

  const fxAllOff = harness({ pluginOptions: { tools: { read: 'off', write: 'off' } } });
  try {
    expect(fxAllOff.tools.size).toBe(0);
  } finally {
    await fxAllOff.close();
  }

  expect(() => harness({ pluginOptions: { tools: { read: 'on', write: 'on' } } })).toThrow(/tools\.write.*optIn.*off/);
});
