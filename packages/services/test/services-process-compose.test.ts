import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import type { Grant, LoaderContext, Principal, ServedChannel, Vault } from '@ahpd/sdk';
import {
  apply,
  MIN_PROCESS_COMPOSE_VERSION,
  readComposeYaml,
  validateComposeSocket,
  validateProcessComposeRecord,
} from '../src/index.js';
import type { ProcessComposeProcessState, RunCommand } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let closers: (() => Promise<void>)[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-pc-'));
  closers = [];
});

afterEach(async () => {
  for (const fn of closers) await fn();
  closers = [];
  clearFolder(dir);
});

const user = (id: string, grants: string[]): Principal => {
  const held = new Set(grants);
  return { id, roles: [], can: (grant: Grant) => holds(held, grant) };
};

interface MockPcServer {
  socketPath: string;
  processes: Map<string, ProcessComposeProcessState>;
  fileNames: string[];
  requiredToken?: string;
  requests: { method: string; url: string; body?: unknown; token?: string }[];
  logs: Map<string, string[]>;
  close: () => Promise<void>;
}

async function startMockPcServer(opts: {
  fileNames: string[];
  requiredToken?: string;
  initialProcesses?: ProcessComposeProcessState[];
}): Promise<MockPcServer> {
  const socketPath = process.platform === 'win32'
    ? `\\\\.\\pipe\\ahpd-pc-test-${String(process.pid)}-${randomBytes(6).toString('hex')}`
    : join(dir, `pc-${randomBytes(4).toString('hex')}.sock`);

  const processes = new Map<string, ProcessComposeProcessState>();
  for (const p of opts.initialProcesses ?? []) processes.set(p.name, { ...p });
  const requests: { method: string; url: string; body?: unknown; token?: string }[] = [];
  const logs = new Map<string, string[]>();
  const state: MockPcServer = {
    socketPath,
    processes,
    fileNames: [...opts.fileNames],
    ...(opts.requiredToken === undefined ? {} : { requiredToken: opts.requiredToken }),
    requests,
    logs,
    close: async () => {},
  };

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsedBody: unknown;
      if (rawBody.trim() !== '') {
        try { parsedBody = JSON.parse(rawBody); } catch { parsedBody = rawBody; }
      }
      const tokenHeader = typeof req.headers['x-pc-token-key'] === 'string' ? req.headers['x-pc-token-key'] : undefined;
      requests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        ...(parsedBody === undefined ? {} : { body: parsedBody }),
        ...(tokenHeader === undefined ? {} : { token: tokenHeader }),
      });

      if (state.requiredToken !== undefined && tokenHeader !== state.requiredToken) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }

      const url = req.url ?? '/';
      if (req.method === 'GET' && url === '/processes') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [...processes.values()] }));
        return;
      }
      if (req.method === 'GET' && url === '/project/state') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ fileNames: state.fileNames, version: MIN_PROCESS_COMPOSE_VERSION }));
        return;
      }
      if (req.method === 'POST' && url === '/process') {
        const cfg = parsedBody as { name?: string };
        if (typeof cfg?.name === 'string') {
          const prev = processes.get(cfg.name);
          processes.set(cfg.name, {
            name: cfg.name,
            status: prev?.status ?? 'Running',
            is_running: prev?.is_running ?? true,
            pid: prev?.pid ?? 4242,
            restarts: prev?.restarts ?? 0,
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const startMatch = /^\/process\/start\/([^/]+)$/u.exec(url);
      if (req.method === 'POST' && startMatch !== null) {
        const name = decodeURIComponent(startMatch[1]!);
        const prev = processes.get(name);
        processes.set(name, { name, status: 'Running', is_running: true, pid: (prev?.pid ?? 5000) + 1, restarts: prev?.restarts ?? 0 });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const stopMatch = /^\/process\/stop\/([^/]+)$/u.exec(url);
      if (req.method === 'PATCH' && stopMatch !== null) {
        const name = decodeURIComponent(stopMatch[1]!);
        const prev = processes.get(name);
        processes.set(name, { name, status: 'Completed', is_running: false, pid: 0, exit_code: 0, restarts: prev?.restarts ?? 0 });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const restartMatch = /^\/process\/restart\/([^/]+)$/u.exec(url);
      if (req.method === 'POST' && restartMatch !== null) {
        const name = decodeURIComponent(restartMatch[1]!);
        const prev = processes.get(name);
        processes.set(name, { name, status: 'Running', is_running: true, pid: (prev?.pid ?? 5000) + 10, restarts: (prev?.restarts ?? 0) + 1 });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const logsMatch = /^\/process\/logs\/([^/]+)\/\d+\/(\d+)$/u.exec(url);
      if (req.method === 'GET' && logsMatch !== null) {
        const name = decodeURIComponent(logsMatch[1]!);
        const limit = Number(logsMatch[2]!);
        const all = logs.get(name) ?? [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ logs: all.slice(-limit) }));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `not found: ${req.method} ${url}` }));
    });
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(socketPath, () => resolveReady());
  });
  state.close = async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolveClosed) => server.close(() => resolveClosed()));
  };
  closers.push(state.close);
  return state;
}

describe('process-compose manifest, options, and validation', () => {
  it('stays off by default, marks all five processCompose options readOnly, refuses TCP URLs, and refuses unsupported fields by name', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      ahpd: {
        contracts: { kinds: string[] };
        optionsSchema: { properties: Record<string, Record<string, unknown>> };
      };
    };
    expect(pkg.ahpd.contracts.kinds).toContain('process-compose');
    const pcProps = pkg.ahpd.optionsSchema.properties['processCompose']?.['properties'] as Record<string, Record<string, unknown>>;
    for (const key of ['file', 'baseFiles', 'socket', 'tokenFile', 'binary']) {
      expect(pcProps[key]?.['readOnly'], `processCompose.${key} must be readOnly`).toBe(true);
    }

    // Off by default on Linux and macOS.
    const ctx: LoaderContext = {
      path: dir,
      paths: [dir],
      version: sdkVersion(),
      hostName: 'vps',
      configDir: dir,
      log: loggerOf(() => {}),
      say: () => {},
    };
    const p = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(p.host, {}, { platform: 'linux', currentOsUser: 'ahpd', runCommand: async () => ({ code: 0, stdout: '', stderr: '' }) });
    const folded = foldHostOptions({ path: dir, agents: [] }, [p.contribution]);
    expect(folded.problems).toEqual([]);
    closers.push(async () => { for (const c of folded.options.closers ?? []) await c.close(); });
    const chan = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    expect(Object.keys(chan.channel.kinds!())).toEqual(['systemd']);

    // Unix socket only — TCP/HTTP URLs and relative paths are refused.
    for (const bad of ['http://127.0.0.1:8080', 'https://localhost:8080', 'tcp://127.0.0.1:8080', 'localhost:8080', 'relative.sock']) {
      expect(() => validateComposeSocket(bad), bad).toThrow(/Unix domain socket|TCP\/HTTP/i);
    }

    // Unsupported fields refused by name.
    expect(() => validateProcessComposeRecord({ name: 'a', exec: { argv: ['/bin/true'] }, user: 'svc-web' })).toThrow(/does not support the user field/i);
    expect(() => validateProcessComposeRecord({ name: 'a', exec: { argv: ['/bin/true'] }, boot: true })).toThrow(/does not support boot/i);
    expect(() => validateProcessComposeRecord({ name: 'a', exec: { argv: ['/bin/true'] }, memory: { alarm: 128 } })).toThrow(/does not support memory/i);
    expect(() => validateProcessComposeRecord({ name: 'a', exec: { argv: ['/bin/true'] }, reload: { signal: 'HUP' } })).toThrow(/does not support reload/i);
    expect(() => validateProcessComposeRecord({ name: 'a', exec: { argv: ['/bin/true'] }, type: 'notify' })).toThrow(/does not support type "notify"/i);
    expect(() => validateProcessComposeRecord({
      name: 'a',
      exec: { argv: ['/bin/true'] },
      health: { startup: { kind: 'http', url: 'http://127.0.0.1:3000/up' } },
    })).toThrow(/does not support health\.startup/i);
    expect(() => validateProcessComposeRecord({
      name: 'a',
      exec: { argv: ['/bin/true'] },
      schedule: { interval: '5m' },
    })).toThrow(/does not support schedule\.interval/i);
    expect(() => validateProcessComposeRecord({
      name: 'a',
      exec: { argv: ['/bin/true'] },
      schedule: { cron: '0 * * * *', runOnStart: true },
    })).toThrow(/does not support schedule\.runOnStart/i);
  });
});

describe('process-compose Unix socket integration, version floor, fileNames guard, and per-row POST /process', () => {
  it('refuses versions below 1.124.0 by name (watchOnly) and refuses mismatched GET /project/state fileNames (watchOnly)', async () => {
    const managedFile = join(dir, 'process-compose.yaml');
    writeFileSync(managedFile, 'version: "0.5"\nprocesses: {}\n', { mode: 0o600 });
    const pc = await startMockPcServer({ fileNames: [managedFile] });

    const ctx: LoaderContext = {
      path: dir,
      paths: [dir],
      version: sdkVersion(),
      hostName: 'vps',
      configDir: dir,
      log: loggerOf(() => {}),
      say: () => {},
    };
    const admin = user('alice', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control', 'service:logs']);

    // 1. Version 1.123.0 (< 1.124.0) -> watchOnly, refuses writes naming 1.124.0.
    const pOld = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(pOld.host, {
      kinds: ['process-compose'],
      allowedUsers: ['ahpd'],
      remoteCommands: true,
      processCompose: { file: managedFile, socket: pc.socketPath },
    }, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      runCommand: async (_cmd, argv) => {
        if (argv[0] === 'version') return { code: 0, stdout: 'Version: v1.123.0\n', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    const foldedOld = foldHostOptions({ path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } }, [pOld.contribution]);
    closers.push(async () => { for (const c of foldedOld.options.closers ?? []) await c.close(); });
    const opOld = invokeOperation({ channels: () => pluginOperationChannels(foldedOld.options.channels), check: () => {} });

    await expect(opOld.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/create',
      input: { name: 'web', exec: { argv: ['/usr/bin/node', 'app.js'] } },
    }, admin, 'c1')).rejects.toThrow(/1\.123\.0.*below minimum 1\.124\.0/i);

    // 2. Version 1.124.0 but GET /project/state fileNames differs -> watchOnly, refuses mutations naming files!
    pc.fileNames = [join(dir, 'other-untracked.yaml')];
    const pMismatch = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(pMismatch.host, {
      kinds: ['process-compose'],
      allowedUsers: ['ahpd'],
      remoteCommands: true,
      processCompose: { file: managedFile, socket: pc.socketPath },
    }, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      runCommand: async (_cmd, argv) => {
        if (argv[0] === 'version') return { code: 0, stdout: 'Version: v1.124.0\n', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    const foldedMismatch = foldHostOptions({ path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } }, [pMismatch.contribution]);
    closers.push(async () => { for (const c of foldedMismatch.options.closers ?? []) await c.close(); });
    const opMismatch = invokeOperation({ channels: () => pluginOperationChannels(foldedMismatch.options.channels), check: () => {} });

    await expect(opMismatch.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/create',
      input: { name: 'web', exec: { argv: ['/usr/bin/node', 'app.js'] } },
    }, admin, 'c1')).rejects.toThrow(/fileNames.*do not match.*watch-only/i);
  });

  it('handles baseFiles inherited rows, mode 0600 comment-preserving writes, tokenFile auth, vault exec secrets, per-row POST /process apply/restart, and brand-new row sibling guards', async () => {
    const baseFile = join(dir, 'base.yaml');
    const managedFile = join(dir, 'local.yaml');
    const tokenFile = join(dir, 'pc.token');
    const secretToken = 'super-secret-pc-token-at-least-20-chars';
    writeFileSync(tokenFile, `${secretToken}\n`, { mode: 0o600 });

    writeFileSync(baseFile, `version: "0.5"
processes:
  postgres:
    command: /usr/bin/postgres -D /var/lib/pg
`, { mode: 0o600 });

    writeFileSync(managedFile, `# keep top comment
version: "0.5"
processes:
  # keep web comment
  web:
    command: /usr/bin/node /srv/web/server.js
    environment:
      - NODE_ENV=production
  worker:
    command: /usr/bin/node /srv/worker/index.js
`, { mode: 0o600 });

    const pc = await startMockPcServer({
      fileNames: [baseFile, managedFile],
      requiredToken: secretToken,
      initialProcesses: [
        { name: 'postgres', status: 'Running', is_running: true, pid: 100, restarts: 0 },
        { name: 'web', status: 'Running', is_running: true, pid: 200, restarts: 0 },
        { name: 'worker', status: 'Running', is_running: true, pid: 300, restarts: 0 },
      ],
    });
    pc.logs.set('web', ['booting...', 'listening on :3000']);

    const cliCalls: string[][] = [];
    const runCommand: RunCommand = async (_cmd, argv) => {
      cliCalls.push(argv);
      if (argv[0] === 'version') return { code: 0, stdout: 'Version: v1.124.0\n', stderr: '' };
      if (argv[0] === '--dry-run') return { code: 0, stdout: '', stderr: '' };
      if (argv.includes('project') && argv.includes('update')) {
        // Verify `--token-file <path>` is passed (never the secret token value in argv!).
        expect(argv).toContain('--token-file');
        expect(argv).toContain(tokenFile);
        expect(argv.join(' ')).not.toContain(secretToken);
        // Simulate process-compose registering any newly added process from managedFile.
        const entries = readComposeYaml(readFileSync(managedFile, 'utf8'));
        for (const name of entries.keys()) {
          if (!pc.processes.has(name)) {
            pc.processes.set(name, { name, status: 'Running', is_running: true, pid: 900, restarts: 0 });
          }
        }
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };

    const vaultMap = new Map<string, string>([['host:db_url', 'postgres://shared-secret']]);
    const vault: Vault = {
      get: async (k) => vaultMap.get(k),
      set: async (k, v) => { vaultMap.set(k, v); },
      delete: async (k) => vaultMap.delete(k),
      list: async () => [...vaultMap.keys()],
    };

    const ctx: LoaderContext = {
      path: dir,
      paths: [dir],
      version: sdkVersion(),
      hostName: 'vps',
      configDir: dir,
      log: loggerOf(() => {}),
      say: () => {},
    };
    const p = pluginHost('services', ctx, {
      grants: ['operation:invoke'],
      vault: () => vault,
      vaultBindingAllows: async (label, secret) => label === 'service:web' && secret === 'host:db_url',
    });
    apply(p.host, {
      kinds: ['process-compose'],
      allowedUsers: ['ahpd'],
      remoteCommands: true,
      plainEnv: ['NODE_ENV', 'PORT'],
      processCompose: {
        file: managedFile,
        baseFiles: [baseFile],
        socket: pc.socketPath,
        tokenFile,
      },
    }, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      vaultExecBin: '/usr/local/bin/ahpd',
      runCommand,
    });

    const folded = foldHostOptions(
      { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } }, vault },
      [p.contribution],
    );
    expect(folded.problems).toEqual([]);
    closers.push(async () => { for (const c of folded.options.closers ?? []) await c.close(); });

    const chan = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const op = invokeOperation({ channels: () => pluginOperationChannels(folded.options.channels), check: () => {} });
    const admin = user('alice', ['service:get', 'service:put', 'service:delete', 'service:command', 'service:configure', 'service:control', 'service:logs']);

    // 1. Snapshot shows `postgres` as inherited (naming baseFile), and `web` & `worker` as owned + unadopted drift.
    const snap1 = await chan.channel.snapshot('x-ahpd-services://', admin, 'c1') as {
      records: { id: string; record: Record<string, unknown> }[];
    };
    const pgRow = snap1.records.find((r) => r.id === 'postgres')!;
    expect(pgRow.record['provenance']).toBe('inherited');
    expect((pgRow.record['source'] as { id: string }).id).toBe(baseFile);

    // Inherited rows are read-only (`configure` not offered, `update` refused as inherited).
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/configure',
      target: { id: 'postgres' },
      input: { plainEnv: { PORT: '5432' } },
    }, admin, 'c1')).rejects.toThrow(/not offered/i);
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/remove',
      target: { id: 'postgres' },
    }, admin, 'c1')).rejects.toThrow(/inherited.*cannot be removed/i);

    // Adopt both `web` and `worker` first.
    const initialMap = readComposeYaml(readFileSync(managedFile, 'utf8'));
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/accept',
      target: { id: 'web' },
      input: { ifVersion: initialMap.get('web')!.revision },
    }, admin, 'c1');
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/accept',
      target: { id: 'worker' },
      input: { ifVersion: initialMap.get('worker')!.revision },
    }, admin, 'c1');

    // 2. Edit `web` (add own + bound shared secret, dependsOn ready, readiness_probe, schedule.cron):
    //    - Writes managedFile mode 0600 preserving comments and `worker`.
    //    - Never calls POST /process or project update on save!
    //    - Marks ONLY `web` as pendingApply (`worker` stays clean!).
    pc.requests.length = 0;
    cliCalls.length = 0;
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/setCommand',
      target: { id: 'web' },
      input: {
        env: { API_KEY: 'my-own-pc-secret', DB_URL: { $secret: 'host:db_url' } },
        health: { readiness: { kind: 'http', url: 'http://127.0.0.1:3000/healthz', intervalSeconds: 5 } },
      },
    }, admin, 'c1');
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/configure',
      target: { id: 'web' },
      input: {
        plainEnv: { NODE_ENV: 'production', PORT: '3000' },
        dependsOn: [{ name: 'postgres', condition: 'ready' }],
        restart: { policy: 'on_failure', backoffSeconds: 2, maxRestarts: 5 },
        stop: { signal: 'SIGTERM', timeoutSeconds: 15 },
        schedule: { cron: '*/5 * * * *', timezone: 'UTC' },
      },
    }, admin, 'c1');

    const savedYaml = readFileSync(managedFile, 'utf8');
    expect(savedYaml).toContain('# keep top comment');
    expect(savedYaml).toContain('# keep web comment');
    expect(savedYaml).toContain('/usr/local/bin/ahpd vault exec service:web --env API_KEY=host:service/web/env.API_KEY --env DB_URL=host:db_url -- /usr/bin/node /srv/web/server.js');
    expect(savedYaml).toContain('process_healthy');
    expect(savedYaml).not.toContain('my-own-pc-secret');
    expect(savedYaml).not.toContain('postgres://shared-secret');
    if (process.platform !== 'win32') {
      expect(statSync(managedFile).mode & 0o777).toBe(0o600);
    }

    // No POST /process or project update ran during save!
    expect(pc.requests.some((r) => r.method === 'POST' && r.url === '/process')).toBe(false);
    expect(cliCalls.some((c) => c.includes('project') && c.includes('update'))).toBe(false);

    const snapAfterSave = await chan.channel.snapshot('x-ahpd-services://', admin, 'c1') as {
      records: { id: string; record: Record<string, unknown> }[];
    };
    expect(snapAfterSave.records.find((r) => r.id === 'web')!.record['pendingApply']).toBe(true);
    expect(snapAfterSave.records.find((r) => r.id === 'worker')!.record['pendingApply']).not.toBe(true);

    // 3. Create a brand-new row `fresh` and try to `start` it while `web` has `pendingApply`:
    //    MUST refuse naming `web` without calling `project update`!
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/create',
      input: { name: 'fresh', exec: { argv: ['/usr/bin/node', '/srv/fresh.js'] } },
    }, admin, 'c1');
    cliCalls.length = 0;
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/start',
      target: { id: 'fresh' },
    }, admin, 'c1')).rejects.toThrow(/pendingApply: web/i);
    expect(cliCalls.some((c) => c.includes('project') && c.includes('update'))).toBe(false);

    // 4. Run `apply` on `web`: uses per-row `POST /process` ONLY (never `project update`)!
    pc.requests.length = 0;
    cliCalls.length = 0;
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/apply',
      target: { id: 'web' },
    }, admin, 'c1');
    const postProc = pc.requests.find((r) => r.method === 'POST' && r.url === '/process');
    expect(postProc).toBeDefined();
    expect((postProc!.body as { name: string }).name).toBe('web');
    expect(postProc!.token).toBe(secretToken);
    expect(cliCalls.some((c) => c.includes('project') && c.includes('update'))).toBe(false);

    // 5. Hand-edit `worker` on disk to create unaccepted drift -> starting `fresh` MUST refuse naming `worker`!
    const driftedYaml = readFileSync(managedFile, 'utf8').replace('/srv/worker/index.js', '/srv/worker/v2.js');
    writeFileSync(managedFile, driftedYaml, { mode: 0o600 });
    cliCalls.length = 0;
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/start',
      target: { id: 'fresh' },
    }, admin, 'c1')).rejects.toThrow(/unaccepted drift: worker/i);
    expect(cliCalls.some((c) => c.includes('project') && c.includes('update'))).toBe(false);

    // Accept `worker`'s drift, then `start` on brand-new `fresh` succeeds via guarded `project update`!
    const driftedMap = readComposeYaml(readFileSync(managedFile, 'utf8'));
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/accept',
      target: { id: 'worker' },
      input: { ifVersion: driftedMap.get('worker')!.revision },
    }, admin, 'c1');

    cliCalls.length = 0;
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/start',
      target: { id: 'fresh' },
    }, admin, 'c1');
    expect(cliCalls.some((c) => c.includes('project') && c.includes('update'))).toBe(true);
    expect(pc.processes.get('fresh')?.status).toBe('Running');

    // 6. Edit `web` again and call `restart`: calls per-row `POST /process` + `POST /process/restart/web` (never `project update`)!
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/configure',
      target: { id: 'web' },
      input: { plainEnv: { NODE_ENV: 'production', PORT: '3001' } },
    }, admin, 'c1');
    pc.requests.length = 0;
    cliCalls.length = 0;
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/restart',
      target: { id: 'web' },
    }, admin, 'c1');
    expect(pc.requests.some((r) => r.method === 'POST' && r.url === '/process')).toBe(true);
    expect(pc.requests.some((r) => r.method === 'POST' && r.url === '/process/restart/web')).toBe(true);
    expect(cliCalls.some((c) => c.includes('project') && c.includes('update'))).toBe(false);

    // 7. Logs over Unix socket with X-PC-Token-Key.
    const logRes = await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/logs',
      target: { id: 'web' },
      input: { lines: 10 },
    }, admin, 'c1') as { process: string };
    await new Promise((r) => setTimeout(r, 40));
    const procChan = folded.options.channels!['x-ahpd-processes'] as ServedChannel;
    const logSnap = await procChan.channel.snapshot(logRes.process, admin, 'c1') as {
      process?: { lifecycle?: string; log?: string[] };
    };
    expect(logSnap.process?.lifecycle).toBe('completed');
    expect(logSnap.process?.log).toEqual(['booting...', 'listening on :3000']);

    // 8. Remove `fresh`: stops it via PATCH /process/stop/fresh and removes from managedFile (0600) while keeping comments & siblings!
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/remove',
      target: { id: 'fresh' },
    }, admin, 'c1');
    const afterRemove = readFileSync(managedFile, 'utf8');
    expect(afterRemove).toContain('# keep top comment');
    expect(readComposeYaml(afterRemove).has('fresh')).toBe(false);
    expect(readComposeYaml(afterRemove).has('web')).toBe(true);
    expect(existsSync(join(dir, 'services', 'process-compose', 'fresh.json'))).toBe(false);
  });

  it('enforces allowedUsers opt-in guard (allowing stop) and remoteCommands: false with disk-first accept', async () => {
    const managedFile = join(dir, 'guarded.yaml');
    writeFileSync(managedFile, `version: "0.5"
processes:
  app:
    command: /usr/bin/node /srv/app.js
`, { mode: 0o600 });

    const pc = await startMockPcServer({
      fileNames: [managedFile],
      initialProcesses: [{ name: 'app', status: 'Running', is_running: true, pid: 777, restarts: 0 }],
    });
    const runCommand: RunCommand = async (_cmd, argv) => {
      if (argv[0] === 'version') return { code: 0, stdout: 'Version: v1.124.0\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    const ctx: LoaderContext = {
      path: dir,
      paths: [dir],
      version: sdkVersion(),
      hostName: 'vps',
      configDir: dir,
      log: loggerOf(() => {}),
      say: () => {},
    };
    const rootPrincipal: Principal = { id: 'root', roles: ['root'], can: () => true };

    // 1. Without allowedUsers naming `ahpd`: stop is allowed, then start and create are refused naming allowedUsers!
    const pNoOptIn = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(pNoOptIn.host, {
      kinds: ['process-compose'],
      allowedUsers: [],
      remoteCommands: false,
      processCompose: { file: managedFile, socket: pc.socketPath },
    }, { platform: 'linux', currentOsUser: 'ahpd', runCommand });
    const folded1 = foldHostOptions({ path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } }, [pNoOptIn.contribution]);
    closers.push(async () => { for (const c of folded1.options.closers ?? []) await c.close(); });
    const op1 = invokeOperation({ channels: () => pluginOperationChannels(folded1.options.channels), check: () => {} });

    await op1.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/stop',
      target: { id: 'app' },
    }, rootPrincipal, 'c1');
    expect(pc.processes.get('app')?.is_running).toBe(false);

    await expect(op1.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/start',
      target: { id: 'app' },
    }, rootPrincipal, 'c1')).rejects.toThrow(/allowedUsers/i);

    // 2. With allowedUsers: ['ahpd'] and remoteCommands: false: create refused even for root, accept adopts `app`!
    const pOptIn = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(pOptIn.host, {
      kinds: ['process-compose'],
      allowedUsers: ['ahpd'],
      remoteCommands: false,
      processCompose: { file: managedFile, socket: pc.socketPath },
    }, { platform: 'linux', currentOsUser: 'ahpd', runCommand });
    const folded2 = foldHostOptions({ path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } }, [pOptIn.contribution]);
    closers.push(async () => { for (const c of folded2.options.closers ?? []) await c.close(); });
    const op2 = invokeOperation({ channels: () => pluginOperationChannels(folded2.options.channels), check: () => {} });

    await expect(op2.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/create',
      input: { name: 'newapp', exec: { argv: ['/usr/bin/node', '/srv/new.js'] } },
    }, rootPrincipal, 'c1')).rejects.toThrow(/remoteCommands/i);

    const rev = readComposeYaml(readFileSync(managedFile, 'utf8')).get('app')!.revision;
    await op2.handle({
      channel: 'x-ahpd-services://',
      operationId: 'process-compose/accept',
      target: { id: 'app' },
      input: { ifVersion: rev },
    }, rootPrincipal, 'c1');
    expect(existsSync(join(dir, 'services', 'process-compose', 'app.json'))).toBe(true);
  });
});
