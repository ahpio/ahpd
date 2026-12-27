import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  foldHostOptions,
  holds,
  invokeOperation,
  loggerOf,
  pluginHost,
  pluginOperationChannels,
  sdkVersion,
} from '@ahpd/sdk';
import type { Grant, LoaderContext, Principal, ServedChannel } from '@ahpd/sdk';
import { apply as applyServices } from '../../services/src/index.js';
import { apply, createDeployStore } from '../src/index.js';
import { readServiceDeployFields } from '../src/plugin.js';
import type { DeploymentRecord, ReleaseRecord, TargetServiceInfo } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let closers: (() => Promise<void>)[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-deploy-live-fields-'));
  closers = [];
});

afterEach(async () => {
  for (const fn of closers) await fn();
  closers = [];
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
  services?: Map<string, TargetServiceInfo>;
  fetchImpl?: typeof fetch;
  restartService?: (s: TargetServiceInfo, verb: 'restart' | 'reload') => Promise<void>;
}

function createHarness(opts: HarnessOptions = {}) {
  const services = opts.services ?? new Map<string, TargetServiceInfo>();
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

  const svcPlugin = pluginHost('services', ctx, { grants: ['operation:invoke'] });
  svcPlugin.host.registerGrants('service', {
    title: 'Services',
    operations: ['get', 'put', 'control', 'configure', 'command'],
  });
  svcPlugin.host.registerList({
    name: 'service',
    channel: 'x-ahpd-services',
    title: 'Services',
    instances: false,
    acceptsFields: true,
  });
  svcPlugin.host.registerKind({
    channel: 'x-ahpd-services',
    name: 'systemd',
    title: 'systemd',
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        deploy: { type: 'object', properties: { strategy: { type: 'string' } } },
      },
    },
    operations: [{ id: 'restart', label: 'Restart', grant: 'service:control' as Grant }],
    rows: {
      list: () => [...services.values()].map((s) => ({ id: s.name, record: s.record })),
      read: (id) => {
        const s = services.get(id);
        return s === undefined ? undefined : { id: s.name, record: s.record };
      },
    },
    invoke: () => undefined,
  });

  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
    ahpd: { contracts: Record<string, string[]> };
  };
  const deployPlugin = pluginHost('deploy', ctx, {
    grants: ['operation:invoke', 'service:get', 'service:control'],
    contracts: manifest.ahpd.contracts,
  });

  apply(
    deployPlugin.host,
    {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      kinds: ['systemd'],
      artifact: { allowedSources: ['https://releases.example.com/'] },
    },
    {
      currentOsUser: 'ahpduser',
      ...(opts.fetchImpl === undefined ? {} : { fetchImpl: opts.fetchImpl }),
      readService: async (name) => services.get(name),
      restartService: opts.restartService ?? (async () => undefined),
      disableServiceWatcher: true,
    },
  );

  const folded = foldHostOptions(
    { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
    [svcPlugin.contribution, deployPlugin.contribution],
  );
  expect(folded.problems).toEqual([]);
  closers.push(async () => {
    for (const c of folded.options.closers ?? []) await c.close();
  });

  const servicesChannel = folded.options.channels!['x-ahpd-services'] as ServedChannel;
  const deploymentsChannel = folded.options.channels!['x-ahpd-deployments'] as ServedChannel;
  const releasesChannel = folded.options.channels!['x-ahpd-releases'] as ServedChannel;
  const serviceProvider = folded.options.resourceProviders!['service']!;
  const opMethod = invokeOperation({
    channels: () => pluginOperationChannels(folded.options.channels),
    check: () => {},
  });

  const waitForProcess = async (processUri: string): Promise<void> => {
    const procChan = folded.options.channels!['x-ahpd-processes'] as ServedChannel;
    // By the clock rather than a count of polls, with room for a busy Windows runner.
    for (const until = Date.now() + 15_000; Date.now() < until;) {
      const snap = await procChan.channel.snapshot(processUri, undefined, 'waiter') as {
        process?: { lifecycle?: string };
      };
      const lc = snap.process?.lifecycle;
      if (lc === 'completed' || lc === 'failed' || lc === 'stopped') return;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error(`process ${processUri} did not settle`);
  };

  return {
    folded,
    services,
    servicesChannel,
    deploymentsChannel,
    releasesChannel,
    serviceProvider,
    opMethod,
    waitForProcess,
  };
}

describe('@ahpd/deploy live fields on service:// rows', () => {
  it('omits deployed and deploying on an idle never-deployed service', async () => {
    const services = new Map<string, TargetServiceInfo>([
      ['web', {
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          deploy: {
            strategy: 'artifact',
            source: 'https://releases.example.com/web-{version}.tar.gz',
            checksumUrl: 'https://releases.example.com/web-{version}.tar.gz.sha256',
          },
        },
      }],
    ]);
    const h = createHarness({ services });
    const viewer = user('viewer', ['service:get']);
    const snap = await h.servicesChannel.channel.snapshot('x-ahpd-services://', viewer, 'c1') as {
      records: { id: string; record: Record<string, unknown> }[];
    };
    expect(snap.records).toHaveLength(1);
    expect('deployed' in snap.records[0]!.record).toBe(false);
    expect('deploying' in snap.records[0]!.record).toBe(false);

    const direct = JSON.parse((await h.serviceProvider.read('service://web', undefined, viewer)).data!) as {
      record: Record<string, unknown>;
    };
    expect('deployed' in direct.record).toBe(false);
    expect('deploying' in direct.record).toBe(false);
  });

  it('streams deploying live step updates, transitions to deployed on finish, and omits whoAsked for service:get viewers', async () => {
    const tarV1 = makeTarGz({ 'app.txt': 'v1\n' });
    const shaV1 = sha256Hex(tarV1);

    let releaseRestart!: () => void;
    const restartStarted = new Promise<void>((resolve) => {
      // resolved inside restartService
      void resolve;
    });
    let markRestartStarted!: () => void;
    const atRestart = new Promise<void>((r) => { markRestartStarted = r; });
    const waitRestart = new Promise<void>((r) => { releaseRestart = r; });
    void restartStarted;

    const services = new Map<string, TargetServiceInfo>([
      ['web', {
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          deploy: {
            strategy: 'artifact',
            source: 'https://releases.example.com/web-{version}.tar.gz',
            checksumUrl: 'https://releases.example.com/web-{version}.tar.gz.sha256',
          },
        },
      }],
    ]);

    const h = createHarness({
      services,
      fetchImpl: async (url) => {
        const s = String(url);
        if (s.endsWith('.sha256')) return new Response(`${shaV1}  web-1.0.0.tar.gz\n`, { status: 200 });
        return new Response(new Uint8Array(tarV1), { status: 200 });
      },
      restartService: async () => {
        markRestartStarted();
        await waitRestart;
      },
    });

    const viewer = user('viewer', ['service:get']);
    const deployer = user('alice', ['service:get', 'service:deploy', 'deployment:get', 'release:get']);

    const pushed: Record<string, unknown>[] = [];
    h.servicesChannel.subscribers = () => [{ client: 'sub1', reader: viewer }];
    h.servicesChannel.publish = (_uri, action) => {
      pushed.push(action as Record<string, unknown>);
    };
    await h.servicesChannel.channel.snapshot('x-ahpd-services://', viewer, 'sub1');

    const started = await h.opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: '1.0.0' } },
      deployer,
      'c1',
    ) as { process: string };

    await atRestart;
    // While paused in `restart`, `service:get`-only viewer sees `deploying` (with step: 'restart') and NO `whoAsked`.
    const mid = JSON.parse((await h.serviceProvider.read('service://web', undefined, viewer)).data!) as {
      record: Record<string, unknown>;
    };
    const midDeploying = mid.record['deploying'] as Record<string, unknown>;
    expect(midDeploying).toMatchObject({
      versionAsked: '1.0.0',
      step: 'restart',
    });
    expect(typeof midDeploying['deploymentId']).toBe('string');
    expect(typeof midDeploying['startedAt']).toBe('string');
    expect('whoAsked' in midDeploying).toBe(false);
    expect('rollbackOf' in midDeploying).toBe(false);

    // Let deploy finish.
    releaseRestart();
    await h.waitForProcess(started.process);
    await new Promise((r) => setTimeout(r, 20));

    // Verify live changed events included intermediate steps and final settled row.
    const stepsSeen = pushed
      .map((a) => ((a['record'] as Record<string, unknown> | undefined)?.['deploying'] as Record<string, unknown> | undefined)?.['step'])
      .filter((s): s is string => typeof s === 'string');
    expect(stepsSeen).toContain('resolve');
    expect(stepsSeen).toContain('fetch');
    expect(stepsSeen).toContain('restart');

    // Final settled state visible to `service:get`-only viewer: `deployed` set, `deploying` absent, no `whoAsked`.
    const done = JSON.parse((await h.serviceProvider.read('service://web', undefined, viewer)).data!) as {
      record: Record<string, unknown>;
    };
    expect('deploying' in done.record).toBe(false);
    const deployed = done.record['deployed'] as Record<string, unknown>;
    expect(deployed).toMatchObject({
      version: '1.0.0',
      sha: shaV1,
      strategy: 'artifact',
    });
    expect(typeof deployed['releaseId']).toBe('string');
    expect(typeof deployed['deployedAt']).toBe('string');
    expect(typeof deployed['deploymentId']).toBe('string');
    expect('whoAsked' in deployed).toBe(false);

    // Meanwhile `deployment:get` holder still sees `whoAsked` on the deployment row itself.
    const depSnap = await h.deploymentsChannel.channel.snapshot('x-ahpd-deployments://', deployer, 'c1') as {
      records: { id: string; record: DeploymentRecord }[];
    };
    expect(depSnap.records).toHaveLength(1);
    expect(depSnap.records[0]!.record.whoAsked).toBe('user:alice');
    expect(deployed['deploymentId']).toBe(depSnap.records[0]!.id);
    expect(deployed['deployedAt']).toBe(depSnap.records[0]!.record.finishedAt);
  });

  it('clears deploying on a failed deploy and preserves the previous deployed release', async () => {
    const tarV1 = makeTarGz({ 'app.txt': 'v1\n' });
    const shaV1 = sha256Hex(tarV1);

    const services = new Map<string, TargetServiceInfo>([
      ['web', {
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          deploy: {
            strategy: 'artifact',
            source: 'https://releases.example.com/web-{version}.tar.gz',
            checksumUrl: 'https://releases.example.com/web-{version}.tar.gz.sha256',
          },
        },
      }],
    ]);

    const h = createHarness({
      services,
      fetchImpl: async (url) => {
        const s = String(url);
        if (s.includes('2.0.0')) return new Response('not found', { status: 404 });
        if (s.endsWith('.sha256')) return new Response(`${shaV1}  web-1.0.0.tar.gz\n`, { status: 200 });
        return new Response(new Uint8Array(tarV1), { status: 200 });
      },
    });

    const deployer = user('alice', ['service:get', 'service:deploy']);
    const p1 = await h.opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: '1.0.0' } },
      deployer,
      'c1',
    ) as { process: string };
    await h.waitForProcess(p1.process);
    const afterV1 = JSON.parse((await h.serviceProvider.read('service://web', undefined, deployer)).data!) as {
      record: Record<string, unknown>;
    };
    const deployedV1 = afterV1.record['deployed'];
    expect(deployedV1).toBeDefined();

    const p2 = await h.opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: '2.0.0' } },
      deployer,
      'c1',
    ) as { process: string };
    await h.waitForProcess(p2.process);

    const afterFail = JSON.parse((await h.serviceProvider.read('service://web', undefined, deployer)).data!) as {
      record: Record<string, unknown>;
    };
    expect('deploying' in afterFail.record).toBe(false);
    expect(afterFail.record['deployed']).toEqual(deployedV1);
  });

  it('shows rollback deploymentId and deployedAt on deployed after rolling back to an earlier release (Option A)', async () => {
    const tarV1 = makeTarGz({ 'app.txt': 'v1\n' });
    const shaV1 = sha256Hex(tarV1);
    const tarV2 = makeTarGz({ 'app.txt': 'v2\n' });
    const shaV2 = sha256Hex(tarV2);

    const services = new Map<string, TargetServiceInfo>([
      ['web', {
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          deploy: {
            strategy: 'artifact',
            source: 'https://releases.example.com/web-{version}.tar.gz',
            checksumUrl: 'https://releases.example.com/web-{version}.tar.gz.sha256',
          },
        },
      }],
    ]);

    let rollbackPause!: () => void;
    let atRollbackRestart!: () => void;
    let pauseNextRestart = false;
    const rollbackRestartHit = new Promise<void>((r) => { atRollbackRestart = r; });
    const rollbackResume = new Promise<void>((r) => { rollbackPause = r; });

    const h = createHarness({
      services,
      fetchImpl: async (url) => {
        const s = String(url);
        if (s.includes('1.0.0.tar.gz.sha256')) return new Response(`${shaV1}  web-1.0.0.tar.gz\n`, { status: 200 });
        if (s.includes('1.0.0.tar.gz')) return new Response(new Uint8Array(tarV1), { status: 200 });
        if (s.includes('2.0.0.tar.gz.sha256')) return new Response(`${shaV2}  web-2.0.0.tar.gz\n`, { status: 200 });
        if (s.includes('2.0.0.tar.gz')) return new Response(new Uint8Array(tarV2), { status: 200 });
        return new Response('missing', { status: 404 });
      },
      restartService: async () => {
        if (pauseNextRestart) {
          pauseNextRestart = false;
          atRollbackRestart();
          await rollbackResume;
        }
      },
    });

    const ops = user('alice', ['service:get', 'service:deploy', 'service:rollback', 'deployment:get', 'release:get']);
    const viewer = user('viewer', ['service:get']);

    // 1. Deploy v1 -> r1 (dep-1)
    const p1 = await h.opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: '1.0.0' } },
      ops,
      'c1',
    ) as { process: string };
    await h.waitForProcess(p1.process);
    await new Promise((r) => setTimeout(r, 15));

    // 2. Deploy v2 -> r2 (dep-2)
    const p2 = await h.opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: '2.0.0' } },
      ops,
      'c1',
    ) as { process: string };
    await h.waitForProcess(p2.process);
    await new Promise((r) => setTimeout(r, 15));

    const relSnap = await h.releasesChannel.channel.snapshot('x-ahpd-releases://', ops, 'c1') as {
      records: { id: string; record: ReleaseRecord }[];
    };
    const r1 = relSnap.records.find((r) => r.record.version === '1.0.0')!.record;
    const r2 = relSnap.records.find((r) => r.record.version === '2.0.0')!.record;

    // 3. Roll back to r1 -> dep-3 (rollbackOf: r2.deploymentId)
    pauseNextRestart = true;
    const rollbackPromise = h.opMethod.handle(
      { channel: 'x-ahpd-releases://', operationId: 'release/rollback', target: { id: `web/${r1.id}` } },
      ops,
      'c1',
    );
    await rollbackRestartHit;

    // While rollback is running, `deploying` carries `rollbackOf` and no `whoAsked`.
    const duringRollback = JSON.parse((await h.serviceProvider.read('service://web', undefined, viewer)).data!) as {
      record: Record<string, unknown>;
    };
    expect(duringRollback.record['deploying']).toMatchObject({
      versionAsked: '1.0.0',
      step: 'restart',
      rollbackOf: r2.deploymentId,
    });
    expect('whoAsked' in (duringRollback.record['deploying'] as Record<string, unknown>)).toBe(false);

    rollbackPause();
    await rollbackPromise;

    const depSnap = await h.deploymentsChannel.channel.snapshot('x-ahpd-deployments://', ops, 'c1') as {
      records: { id: string; record: DeploymentRecord }[];
    };
    const rollbackDep = depSnap.records.find((d) => d.record.rollbackOf === r2.deploymentId)!.record;
    expect(rollbackDep.id).not.toBe(r1.deploymentId);

    const afterRollback = JSON.parse((await h.serviceProvider.read('service://web', undefined, viewer)).data!) as {
      record: Record<string, unknown>;
    };
    expect('deploying' in afterRollback.record).toBe(false);
    expect(afterRollback.record['deployed']).toEqual({
      releaseId: r1.id,
      version: '1.0.0',
      sha: shaV1,
      strategy: 'artifact',
      deployedAt: rollbackDep.finishedAt,
      deploymentId: rollbackDep.id,
    });
    expect((afterRollback.record['deployed'] as Record<string, unknown>)['deploymentId']).not.toBe(r1.deploymentId);
    expect((afterRollback.record['deployed'] as Record<string, unknown>)['deployedAt']).not.toBe(r1.createdAt);
  });

  it('falls back to release.createdAt and release.deploymentId when no matching finished deployment row exists', () => {
    const store = createDeployStore(dir);
    store.upsertRelease({
      id: '0001-deadbeef',
      service: 'web',
      sha: 'deadbeef',
      version: 'v1',
      strategy: 'git',
      folder: '0001-deadbeef',
      createdAt: '2026-12-26T10:00:00.000Z',
      current: true,
      previous: false,
      pinned: false,
      pruned: false,
      deploymentId: 'dep-0001-orig',
    });

    const fields = readServiceDeployFields(store, 'web');
    expect(fields).toEqual({
      deployed: {
        releaseId: '0001-deadbeef',
        version: 'v1',
        sha: 'deadbeef',
        strategy: 'git',
        deployedAt: '2026-12-26T10:00:00.000Z',
        deploymentId: 'dep-0001-orig',
      },
    });
  });

  it('folds real @ahpd/services and @ahpd/deploy plugins together with zero problems and advertises deployed/deploying on kind schemas', () => {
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

    const servicesHost = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    applyServices(servicesHost.host, { kinds: ['systemd'] }, {
      currentOsUser: 'ahpduser',
      platform: 'linux',
      runCommand: async () => ({ code: 0, stdout: '', stderr: '' }),
    });

    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      ahpd: { contracts: Record<string, string[]> };
    };
    const deployHost = pluginHost('deploy', ctx, {
      grants: ['operation:invoke', 'service:get', 'service:control'],
      contracts: manifest.ahpd.contracts,
    });
    apply(deployHost.host, { stateDir: dir, kinds: ['systemd'] }, {
      currentOsUser: 'ahpduser',
      disableServiceWatcher: true,
    });

    const folded = foldHostOptions(
      { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
      [servicesHost.contribution, deployHost.contribution],
    );
    expect(folded.problems).toEqual([]);
    closers.push(async () => {
      for (const c of folded.options.closers ?? []) await c.close();
    });

    const svcChannel = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const kinds = svcChannel.channel.kinds!() as Record<string, { schema: { properties: Record<string, Record<string, unknown>> } }>;
    expect(kinds['systemd']!.schema.properties['deployed']).toMatchObject({
      type: 'object',
      readOnly: true,
      'x-ahpd-live': true,
    });
    expect(kinds['systemd']!.schema.properties['deploying']).toMatchObject({
      type: 'object',
      readOnly: true,
      'x-ahpd-live': true,
    });
  });
});
