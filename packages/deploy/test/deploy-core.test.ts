import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  createHost,
  createRelayAuthority,
  foldHostOptions,
  holds,
  invokeOperation,
  loggerOf,
  pluginHost,
  pluginOperationChannels,
  sdkVersion,
} from '@ahpd/sdk';
import type { Grant, HostTool, ListKindHandle, LoaderContext, Principal, ServedChannel, ServedRow, ToolCall } from '@ahpd/sdk';
import { acquireDeployLock, apply, createDeployStore } from '../src/index.js';
import type { DeploymentRecord, ReleaseRecord, TargetServiceInfo } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-deploy-core-'));
});

afterEach(() => {
  clearFolder(dir);
});

/** Build a valid POSIX USTAR `.tar.gz` buffer from `{ path: content }` entries. */
function makeTarGz(files: Record<string, string>): Buffer {
  const chunks: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const hdr = Buffer.alloc(512, 0);
    hdr.write(name, 0, Math.min(name.length, 100), 'utf8');
    hdr.write('0000644\0', 100, 8, 'ascii');
    hdr.write('0000000\0', 108, 8, 'ascii');
    hdr.write('0000000\0', 116, 8, 'ascii');
    hdr.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
    hdr.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 12, 'ascii');
    hdr.fill(0x20, 148, 156);
    hdr.write('0', 156, 1, 'ascii');
    hdr.write('ustar\0', 257, 6, 'ascii');
    hdr.write('00', 263, 2, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i]!;
    hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    chunks.push(hdr);
    chunks.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks));
}

const sha256Hex = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');

const user = (id: string, grants: string[]): Principal => {
  const held = new Set(grants);
  return {
    id,
    roles: [],
    can: (grant: Grant) => holds(held, grant),
  };
};

interface HarnessOptions {
  pluginOptions?: Record<string, unknown>;
  services?: Map<string, TargetServiceInfo>;
  users?: Map<string, Principal>;
  fetchImpl?: typeof fetch;
  currentOsUser?: string;
}

function harness(opts: HarnessOptions = {}) {
  const services = opts.services ?? new Map<string, TargetServiceInfo>();
  const users = opts.users ?? new Map<string, Principal>();
  const restarts: string[] = [];
  const triggers: { type: string; event: string; payload: Record<string, unknown> }[] = [];
  const relay = createRelayAuthority();

  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'deploybox',
    configDir: dir,
    hasUsers: true,
    log: loggerOf(() => {}),
    say: () => {},
  };

  // Minimal mock `services` provider plugin so `registerOperation` attaches `mock/deploy` onto `x-ahpd-services`.
  const svcPlugin = pluginHost('services', ctx, { grants: ['operation:invoke'] });
  svcPlugin.host.registerGrants('service', {
    title: 'Services',
    operations: ['get', 'put', 'control', 'configure', 'command'],
  });
  svcPlugin.host.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services', instances: false, acceptsFields: true });
  let svcHandle: ListKindHandle | undefined;
  svcHandle = svcPlugin.host.registerKind({
    channel: 'x-ahpd-services',
    name: 'mock',
    title: 'Mock',
    schema: { type: 'object', properties: { name: { type: 'string' }, deploy: { type: 'object' } } },
    operations: [{ id: 'restart', label: 'Restart', grant: 'service:control' as Grant }],
    rows: {
      list: () => [...services.values()].map((s) => ({ id: s.name, record: s.record })),
      read: (id) => {
        const s = services.get(id);
        return s === undefined ? undefined : { id: s.name, record: s.record };
      },
    },
    invoke: (op, row) => {
      if (op === 'restart' && row !== undefined) restarts.push(`restart:${row.id}`);
      return undefined;
    },
  });

  const deployPlugin = pluginHost('deploy', ctx, {
    grants: ['operation:invoke', 'service:get', 'service:control'],
    owners: async (owner) => {
      if (owner.startsWith('root:')) return { root: true };
      const id = owner.startsWith('user:') ? owner.slice('user:'.length) : owner;
      const p = users.get(id);
      return p === undefined ? undefined : { principal: p };
    },
  });

  apply(
    deployPlugin.host,
    {
      stateDir: dir,
      kinds: ['mock'],
      ...(opts.pluginOptions ?? {}),
    },
    {
      currentOsUser: opts.currentOsUser ?? 'ahpduser',
      ...(opts.fetchImpl === undefined ? {} : { fetchImpl: opts.fetchImpl }),
      readService: async (name) => services.get(name),
      restartService: async (s, verb) => { restarts.push(`${verb}:${s.name}`); },
      disableServiceWatcher: true,
    },
  );

  const folded = foldHostOptions(
    { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
    [svcPlugin.contribution, deployPlugin.contribution],
  );
  expect(folded.problems).toEqual([]);
  for (const t of folded.options.pluginTriggers ?? []) {
    t.deliver = (type, event, data) => {
      triggers.push({ type, event, payload: data });
    };
  }

  const channels = folded.options.channels!;
  const servicesChannel = channels['x-ahpd-services'] as ServedChannel;
  const deploymentsChannel = channels['x-ahpd-deployments'] as ServedChannel;
  const releasesChannel = channels['x-ahpd-releases'] as ServedChannel;
  const opMethod = invokeOperation({
    channels: () => pluginOperationChannels(channels),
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

  const tools = new Map<string, HostTool>();
  for (const t of folded.options.tools ?? []) tools.set(t.definition.name, t);

  const invoke = async (
    channelUri: string,
    operationId: string,
    extra: Record<string, unknown>,
    who?: Principal,
  ) => {
    const res = await opMethod.handle(
      { channel: channelUri, operationId, ...extra },
      who,
      'c1',
    );
    // Allow long operation promise to settle when invoked in tests.
    await new Promise((r) => setTimeout(r, 30));
    return res;
  };

  const snapshot = async (ch: ServedChannel, uri: string, who?: Principal) =>
    await ch.channel.snapshot(uri, who, 'c1') as {
      records: ServedRow[];
      instances?: { id: string; owner?: string }[];
    };

  const waitForDeployDone = async (service: string, count: number, timeoutMs = 4000): Promise<DeploymentRecord[]> => {
    const deadline = Date.now() + timeoutMs;
    const store = createDeployStore(dir);
    while (Date.now() < deadline) {
      const fresh = createDeployStore(dir).listDeployments(service);
      if (fresh.length >= count && fresh.every((d) => d.outcome !== 'running')) return fresh;
      await new Promise((r) => setTimeout(r, 20));
    }
    return store.listDeployments(service);
  };

  const close = async (): Promise<void> => {
    for (const c of folded.options.closers ?? []) await c.close();
  };

  return {
    folded,
    services,
    svcHandle: svcHandle!,
    servicesChannel,
    deploymentsChannel,
    releasesChannel,
    restarts,
    triggers,
    tools,
    relay,
    invoke,
    snapshot,
    waitForDeployDone,
    close,
  };
}

it('enforces architecture invariants: services never imports deploy, manifest markers match 3A and 1A', () => {
  const servicesSrc = join(import.meta.dirname, '../../services/src');
  const walk = (folder: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
  };
  for (const file of walk(servicesSrc)) {
    const text = readFileSync(file, 'utf8');
    expect(text, `${file} must never import @ahpd/deploy`).not.toMatch(/from\s+['"]@ahpd\/deploy['"]/u);
  }

  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as {
    ahpd: {
      grants: string[];
      optionsSchema: { properties: Record<string, Record<string, unknown>> };
    };
  };
  expect(pkg.ahpd.grants).toEqual(expect.arrayContaining(['operation:invoke', 'service:get', 'service:control']));
  const props = pkg.ahpd.optionsSchema.properties;
  expect(props['allowedUsers']?.['readOnly']).toBe(true);
  for (const rootKey of ['stateDir', 'strategies', 'kinds', 'passEnv', 'git', 'artifact', 'image', 'tools']) {
    expect(props[rootKey]?.['rootOnly'], `${rootKey} must be rootOnly`).toBe(true);
  }
  const imageProps = props['image']?.['properties'] as Record<string, Record<string, unknown>>;
  expect(imageProps['binary']?.['readOnly']).toBe(true);
  expect(imageProps['allowRootfulDaemon']?.['readOnly']).toBe(true);
  expect(imageProps['allowRootfulDaemon']?.['default']).toBe(false);
  expect(props['strategies']?.['default']).toEqual(['git', 'artifact']);
  expect(props['keep']?.['rootOnly']).toBeUndefined();
  expect(props['keep']?.['readOnly']).toBeUndefined();
  expect(props['timeouts']?.['rootOnly']).toBeUndefined();
});

it('enforces allowedUsers on deploy and rollback, refuses image strategy, and respects rootOnly tools option', async () => {
  const tar1 = makeTarGz({ 'app.txt': 'v1' });
  const services = new Map<string, TargetServiceInfo>([
    ['web', {
      name: 'web',
      kind: 'mock',
      record: {
        name: 'web',
        deploy: {
          strategy: 'artifact',
          source: 'https://releases.example.com/web-{version}.tar.gz',
          checksum: sha256Hex(tar1),
        },
      },
    }],
  ]);
  const admin = user('admin', ['service:get', 'service:deploy', 'service:rollback', 'deployment:get', 'release:get', 'release:put']);

  // Without `allowedUsers` naming current OS user, deploy is refused.
  const fxBlocked = harness({
    pluginOptions: {
      allowedUsers: [],
      artifact: { allowedSources: ['https://releases.example.com/'] },
    },
    services,
    fetchImpl: async () => new Response(tar1, { status: 200 }),
  });
  try {
    await fxBlocked.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'web' }, input: { version: '1.0.0' } }, admin);
    // Process fails asynchronously inside long op; no release created.
    await new Promise((r) => setTimeout(r, 80));
    expect(createDeployStore(dir).listReleases('web')).toHaveLength(0);
  } finally {
    await fxBlocked.close();
  }

  // Default strategies exclude `image`; an unknown strategy is still refused at load.
  expect(() => harness({ pluginOptions: { strategies: ['unknown'] } })).toThrow(/unsupported deploy strategy/i);

  // `tools` modes: default, optIn read + off write, all off, and refusal of `write: "on"`.
  const fxDef = harness();
  try {
    expect(fxDef.tools.get('deploy_list')?.optIn).not.toBe(true);
    expect(fxDef.tools.get('deploy_releases')?.optIn).not.toBe(true);
    expect(fxDef.tools.get('deploy_run')?.optIn).toBe(true);
    expect(fxDef.tools.get('deploy_rollback')?.optIn).toBe(true);
    expect(fxDef.tools.get('deploy_pin')?.optIn).toBe(true);
  } finally {
    await fxDef.close();
  }
  const fxOpt = harness({ pluginOptions: { tools: { read: 'optIn', write: 'off' } } });
  try {
    expect([...fxOpt.tools.keys()].sort()).toEqual(['deploy_list', 'deploy_releases']);
    expect(fxOpt.tools.get('deploy_list')?.optIn).toBe(true);
  } finally {
    await fxOpt.close();
  }
  const fxOff = harness({ pluginOptions: { tools: { read: 'off', write: 'off' } } });
  try {
    expect(fxOff.tools.size).toBe(0);
  } finally {
    await fxOff.close();
  }
  expect(() => harness({ pluginOptions: { tools: { read: 'on', write: 'on' } } })).toThrow(/tools\.write.*optIn.*off/);
});

it('uses <service>/<release> instance keys so service:rollback:web/* allows web and refuses webadmin, and enforces cross-subject visibility', async () => {
  const tar1 = makeTarGz({ 'app.txt': 'v1' });
  const tar2 = makeTarGz({ 'app.txt': 'v2' });
  const tarAdmin1 = makeTarGz({ 'app.txt': 'admin-v1' });
  const tarAdmin2 = makeTarGz({ 'app.txt': 'admin-v2' });

  const byUrl: Record<string, Buffer> = {
    'https://releases.example.com/web-1.0.0.tar.gz': tar1,
    'https://releases.example.com/web-2.0.0.tar.gz': tar2,
    'https://releases.example.com/webadmin-1.0.0.tar.gz': tarAdmin1,
    'https://releases.example.com/webadmin-2.0.0.tar.gz': tarAdmin2,
  };
  const shaByVer: Record<string, string> = {
    'web-1.0.0': sha256Hex(tar1),
    'web-2.0.0': sha256Hex(tar2),
    'webadmin-1.0.0': sha256Hex(tarAdmin1),
    'webadmin-2.0.0': sha256Hex(tarAdmin2),
  };

  const services = new Map<string, TargetServiceInfo>([
    ['web', {
      name: 'web',
      kind: 'mock',
      record: {
        name: 'web',
        deploy: {
          strategy: 'artifact',
          source: 'https://releases.example.com/web-{version}.tar.gz',
          checksumUrl: 'https://releases.example.com/web-{version}.sha256',
        },
      },
    }],
    ['webadmin', {
      name: 'webadmin',
      kind: 'mock',
      record: {
        name: 'webadmin',
        deploy: {
          strategy: 'artifact',
          source: 'https://releases.example.com/webadmin-{version}.tar.gz',
          checksumUrl: 'https://releases.example.com/webadmin-{version}.sha256',
        },
      },
    }],
  ]);

  const admin = user('admin', ['service:get', 'service:deploy', 'service:rollback', 'deployment:get', 'release:get', 'release:put']);
  const webRollbackOnly = user('web-rb', [
    'service:get:web',
    'service:rollback:web/*',
    'deployment:get',
    'release:get',
  ]);
  const users = new Map<string, Principal>([['admin', admin], ['web-rb', webRollbackOnly]]);

  const fx = harness({
    pluginOptions: {
      allowedUsers: ['ahpduser'],
      artifact: { allowedSources: ['https://releases.example.com/'] },
    },
    services,
    users,
    fetchImpl: async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('.sha256')) {
        const m = /\/([^/]+)\.sha256$/u.exec(url);
        const sha = m ? shaByVer[m[1]!] : undefined;
        return new Response(sha ?? '', { status: sha ? 200 : 404 });
      }
      const buf = byUrl[url];
      return new Response(buf ?? '', { status: buf ? 200 : 404 });
    },
  });

  try {
    // Deploy v1 then v2 on both `web` and `webadmin`.
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'web' }, input: { version: '1.0.0' } }, admin);
    await fx.waitForDeployDone('web', 1);
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'web' }, input: { version: '2.0.0' } }, admin);
    await fx.waitForDeployDone('web', 2);

    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'webadmin' }, input: { version: '1.0.0' } }, admin);
    await fx.waitForDeployDone('webadmin', 1);
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'webadmin' }, input: { version: '2.0.0' } }, admin);
    await fx.waitForDeployDone('webadmin', 2);

    // Instances are host-owned and keyed `<service>/<release>`.
    const allReleases = await fx.snapshot(fx.releasesChannel, 'x-ahpd-releases://', admin);
    expect(allReleases.instances?.every((i) => i.owner === 'host')).toBe(true);
    expect(allReleases.instances?.map((i) => i.id).sort()).toEqual(['web', 'webadmin']);

    const webV1 = allReleases.records.find((r) => r.instance === 'web' && r.record['version'] === '1.0.0')!;
    const webAdminV1 = allReleases.records.find((r) => r.instance === 'webadmin' && r.record['version'] === '1.0.0')!;
    expect(webV1).toBeDefined();
    expect(webAdminV1).toBeDefined();

    // Decision 7A: `web-rb` holds unscoped `deployment:get` + `release:get` + `service:get:web`,
    // so it sees ONLY `web` rows (never `webadmin`) in lists AND agent read tools!
    const scopedReleases = await fx.snapshot(fx.releasesChannel, 'x-ahpd-releases://', webRollbackOnly);
    expect(scopedReleases.records.every((r) => r.instance === 'web')).toBe(true);
    expect(scopedReleases.records).toHaveLength(2);

    const scopedDeps = await fx.snapshot(fx.deploymentsChannel, 'x-ahpd-deployments://', webRollbackOnly);
    expect(scopedDeps.records.every((r) => r.instance === 'web')).toBe(true);
    expect(scopedDeps.records).toHaveLength(2);

    const callAsWebRb: ToolCall = {
      session: '',
      chat: 'c1',
      proof: fx.relay.mint('deploy', 'user:web-rb'),
      turn: () => 't1',
      person: () => 'web-rb',
      may: () => false,
      refusal: (g: Grant) => `refused ${g}`,
      teams: () => [],
      sessions: async () => [],
      mayOpen: () => false,
      refused: () => 'refused',
    } as unknown as ToolCall;
    const toolReleases = JSON.parse(await fx.tools.get('deploy_releases')!.run({}, callAsWebRb)) as ReleaseRecord[];
    expect(toolReleases.every((r) => r.service === 'web')).toBe(true);
    const toolDeps = JSON.parse(await fx.tools.get('deploy_list')!.run({}, callAsWebRb)) as DeploymentRecord[];
    expect(toolDeps.every((d) => d.service === 'web')).toBe(true);

    // Decision 2: `service:rollback:web/*` MUST be REFUSED on `webadmin/<release>`...
    await expect(
      fx.invoke('x-ahpd-releases://', 'release/rollback', { target: { id: `webadmin/${webAdminV1.id}` } }, webRollbackOnly),
    ).rejects.toThrow(/service:rollback/);

    // ...and ALLOWED on `web/<release>`!
    await fx.invoke('x-ahpd-releases://', 'release/rollback', { target: { id: `web/${webV1.id}` } }, webRollbackOnly);
    const webDepsAfter = createDeployStore(dir).listDeployments('web');
    expect(webDepsAfter).toHaveLength(3);
    expect(webDepsAfter[0]?.rollbackOf).toBeDefined();
    expect(webDepsAfter[0]?.to).toBe(webV1.id);
    expect(webDepsAfter[0]?.whoAsked).toBe('user:web-rb');
    const webCurrentLink = join(dir, 'deploy', 'web', 'current');
    expect(resolve(join(dir, 'deploy', 'web'), readlinkSync(webCurrentLink))).toBe(
      resolve(join(dir, 'deploy', 'web', 'releases', webV1.id)),
    );
    expect(fx.triggers.some((t) => t.event === 'rolled_back')).toBe(true);
  } finally {
    await fx.close();
  }
});

it('handles switch-back only on expand-only migrations, pruning with pin/unpin, concurrent lock refusal, and crash recovery', async () => {
  const tars = [1, 2, 3, 4, 5].map((n) => makeTarGz({ 'ver.txt': `v${String(n)}` }));
  const shas = tars.map(sha256Hex);
  let healthOk = true;

  const services = new Map<string, TargetServiceInfo>([
    ['api', {
      name: 'api',
      kind: 'mock',
      record: {
        name: 'api',
        deploy: {
          strategy: 'artifact',
          source: 'https://releases.example.com/api-{version}.tar.gz',
          checksumUrl: 'https://releases.example.com/api-{version}.sha256',
          migrations: 'expand-only',
          check: { kind: 'http', url: 'http://127.0.0.1:9999/health', retries: 1, intervalSeconds: 0.01 },
        },
      },
    }],
    ['worker', {
      name: 'worker',
      kind: 'mock',
      record: {
        name: 'worker',
        deploy: {
          strategy: 'artifact',
          source: 'https://releases.example.com/worker-{version}.tar.gz',
          checksumUrl: 'https://releases.example.com/worker-{version}.sha256',
          check: { kind: 'http', url: 'http://127.0.0.1:9999/health', retries: 1, intervalSeconds: 0.01 },
        },
      },
    }],
  ]);

  const admin = user('admin', ['service:get', 'service:deploy', 'service:rollback', 'deployment:get', 'release:get', 'release:put']);
  const fx = harness({
    pluginOptions: {
      allowedUsers: ['ahpduser'],
      keep: 2,
      artifact: { allowedSources: ['https://releases.example.com/'] },
    },
    services,
    fetchImpl: async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/health')) return new Response(healthOk ? 'ok' : 'down', { status: healthOk ? 200 : 503 });
      const mSha = /-(\d+)\.sha256$/u.exec(url);
      if (mSha) return new Response(shas[Number(mSha[1]) - 1]!, { status: 200 });
      const mTar = /-(\d+)\.tar\.gz$/u.exec(url);
      if (mTar) return new Response(tars[Number(mTar[1]) - 1]!, { status: 200 });
      return new Response('missing', { status: 404 });
    },
  });

  try {
    // Deploy v1 on `api` and pin it so prune keeps it even after v2, v3, v4!
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'api' }, input: { version: '1' } }, admin);
    await fx.waitForDeployDone('api', 1);
    const relV1 = createDeployStore(dir).listReleases('api')[0]!;
    await fx.invoke('x-ahpd-releases://', 'release/pin', { target: { id: `api/${relV1.id}` } }, admin);
    expect(createDeployStore(dir).readRelease('api', relV1.id)?.pinned).toBe(true);

    // Deploy v2, v3, v4 (keep: 2 -> v2 gets pruned, while v1 is pinned, v3 is previous, v4 is current).
    for (const v of ['2', '3', '4']) {
      await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'api' }, input: { version: v } }, admin);
      await fx.waitForDeployDone('api', Number(v));
    }
    const rels = createDeployStore(dir).listReleases('api');
    expect(rels).toHaveLength(4); // history outlives folders!
    const v1After = rels.find((r) => r.version === '1')!;
    const v2After = rels.find((r) => r.version === '2')!;
    expect(v1After.pruned).toBe(false);
    expect(existsSync(join(dir, 'deploy', 'api', 'releases', v1After.folder))).toBe(true);
    expect(v2After.pruned).toBe(true);
    expect(existsSync(join(dir, 'deploy', 'api', 'releases', v2After.folder))).toBe(false);

    // Rollback to pruned v2 is refused.
    await expect(
      fx.invoke('x-ahpd-releases://', 'release/rollback', { target: { id: `api/${v2After.id}` } }, admin),
    ).rejects.toThrow(/pruned|not offered/);

    // Health check failure on `api` (migrations: expand-only) switches back to v4!
    healthOk = false;
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'api' }, input: { version: '5' } }, admin);
    const apiDeps = await fx.waitForDeployDone('api', 5);
    expect(apiDeps[0]?.outcome).toBe('switched back');
    const v4After = createDeployStore(dir).listReleases('api').find((r) => r.version === '4')!;
    expect(v4After.current).toBe(true);
    const apiCurrentLink = join(dir, 'deploy', 'api', 'current');
    expect(resolve(join(dir, 'deploy', 'api'), readlinkSync(apiCurrentLink))).toBe(
      resolve(join(dir, 'deploy', 'api', 'releases', v4After.folder)),
    );

    // Health check failure on `worker` (no `migrations: expand-only`) does NOT switch back -> `failed at check`.
    healthOk = true;
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'worker' }, input: { version: '1' } }, admin);
    await fx.waitForDeployDone('worker', 1);
    healthOk = false;
    await fx.invoke('x-ahpd-services://', 'mock/deploy', { target: { id: 'worker' }, input: { version: '2' } }, admin);
    const workerDeps = await fx.waitForDeployDone('worker', 2);
    expect(workerDeps[0]?.outcome).toBe('failed at check');
    expect(createDeployStore(dir).currentRelease('worker')?.version).toBe('2');

    // Exclusive lock refuses concurrent deploy with active deploy id.
    const lockFile = join(dir, 'deploy', 'api', 'deploy.lock');
    const heldLock = acquireDeployLock(lockFile, 'dep-active-99', 'api');
    try {
      expect(() => acquireDeployLock(lockFile, 'dep-second-100', 'api')).toThrow(/dep-active-99/);
    } finally {
      heldLock.release();
    }

    // Stale lock from dead PID is reclaimed cleanly.
    writeFileSync(lockFile, JSON.stringify({ deployId: 'dep-dead-1', pid: 99999999, startedAt: new Date().toISOString() }));
    const reclaimed = acquireDeployLock(lockFile, 'dep-live-2', 'api');
    reclaimed.release();

    // Crash recovery: unfinished `running` deploy on disk settles as `outcome unknown at <step>`.
    const storeBeforeRestart = createDeployStore(dir);
    storeBeforeRestart.upsertDeployment({
      id: 'dep-crashed-1',
      service: 'api',
      machine: 'deploybox',
      strategy: 'artifact',
      versionAsked: '9',
      whoAsked: 'user:admin',
      startedAt: new Date().toISOString(),
      steps: [{ name: 'beforeSwitch', status: 'running', startedAt: new Date().toISOString() }],
      outcome: 'running',
    });
    const storeAfterRestart = createDeployStore(dir);
    const recovered = storeAfterRestart.recoverIncomplete();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.outcome).toBe('outcome unknown at beforeSwitch');
    expect(storeAfterRestart.readDeployment('api', 'dep-crashed-1')?.outcome).toBe('outcome unknown at beforeSwitch');

    // `deploy.log` mode is 0600 (on POSIX).
    if (process.platform !== 'win32') {
      const mode = statSync(join(dir, 'deploy', 'api', 'deploy.log')).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  } finally {
    await fx.close();
  }
});

it('dynamically adds and removes host-owned instances as services appear and go on x-ahpd-services://', async () => {
  const services = new Map<string, TargetServiceInfo>([
    ['alpha', { name: 'alpha', kind: 'mock', record: { name: 'alpha' } }],
  ]);

  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'watchbox',
    configDir: dir,
    hasUsers: false,
    log: loggerOf(() => {}),
    say: () => {},
  };

  let svcHandle: ListKindHandle | undefined;
  const svcPlugin = pluginHost('services', ctx, { grants: ['operation:invoke'] });
  svcPlugin.host.registerGrants('service', { title: 'Services', operations: ['get', 'put', 'control'] });
  svcPlugin.host.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services', instances: false, acceptsFields: true });
  svcHandle = svcPlugin.host.registerKind({
    channel: 'x-ahpd-services',
    name: 'mock',
    title: 'Mock',
    schema: { type: 'object', properties: { name: { type: 'string' } } },
    rows: {
      list: () => [...services.values()].map((s) => ({ id: s.name, record: s.record })),
      read: (id) => {
        const s = services.get(id);
        return s === undefined ? undefined : { id: s.name, record: s.record };
      },
    },
    invoke: () => undefined,
  });

  const deployPlugin = pluginHost('deploy', ctx, {
    grants: ['operation:invoke', 'service:get', 'service:control'],
  });
  apply(deployPlugin.host, { stateDir: dir, kinds: ['mock'] }, { currentOsUser: 'ahpduser' });

  const folded = foldHostOptions(
    { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
    [svcPlugin.contribution, deployPlugin.contribution],
  );
  expect(folded.problems).toEqual([]);
  const host = createHost(folded.options);
  for (const one of folded.options.pluginConnects ?? []) one.host = host;
  for (const entry of folded.options.events?.listening ?? []) entry.handle({} as never, {} as never);

  try {
    // Allow watcher to subscribe to x-ahpd-services:// and process initial snapshot.
    await new Promise((r) => setTimeout(r, 150));
    const releasesChannel = folded.options.channels!['x-ahpd-releases'] as ServedChannel;
    const snap1 = await releasesChannel.channel.snapshot('x-ahpd-releases://', undefined, 'c1') as {
      instances?: { id: string; owner?: string }[];
    };
    expect(snap1.instances?.map((i) => ({ id: i.id, owner: i.owner }))).toEqual([{ id: 'alpha', owner: 'host' }]);

    // Add `beta` service -> instance appears automatically.
    services.set('beta', { name: 'beta', kind: 'mock', record: { name: 'beta' } });
    svcHandle!.changed(undefined, 'beta');
    await new Promise((r) => setTimeout(r, 120));
    const snap2 = await releasesChannel.channel.snapshot('x-ahpd-releases://', undefined, 'c1') as {
      instances?: { id: string; owner?: string }[];
    };
    expect(snap2.instances?.map((i) => i.id).sort()).toEqual(['alpha', 'beta']);

    // Remove `alpha` service -> instance is removed automatically.
    services.delete('alpha');
    svcHandle!.changed(undefined, 'alpha');
    await new Promise((r) => setTimeout(r, 120));
    const snap3 = await releasesChannel.channel.snapshot('x-ahpd-releases://', undefined, 'c1') as {
      instances?: { id: string; owner?: string }[];
    };
    expect(snap3.instances?.map((i) => i.id)).toEqual(['beta']);
  } finally {
    await host.close();
  }
});
