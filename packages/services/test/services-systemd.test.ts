import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  foldHostOptions,
  holds,
  invokeOperation,
  loggerOf,
  pluginHost,
  pluginOperationChannels,
  sdkVersion,
} from '@ahpd/sdk';
import type { Grant, LoaderContext, Principal, ServedChannel, ServedRow, Vault } from '@ahpd/sdk';
import { apply, parseServiceUnit, renderServiceUnit, sha256 } from '../src/index.js';
import type { RunCommand } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let unitDir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-services-systemd-'));
  unitDir = join(dir, 'systemd-units');
  mkdirSync(unitDir, { recursive: true });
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

interface FakeSystemd {
  calls: string[];
  reachable: boolean;
  version: string;
  states: Map<string, { active: string; sub?: string; pid?: number; restarts?: number; result?: string; mem?: number; type?: string }>;
  logs: Map<string, string[]>;
  run: RunCommand;
}

function makeFakeSystemd(): FakeSystemd {
  const calls: string[] = [];
  const states = new Map<string, { active: string; sub?: string; pid?: number; restarts?: number; result?: string; mem?: number; type?: string }>();
  const logs = new Map<string, string[]>();
  const fake: FakeSystemd = {
    calls,
    reachable: true,
    version: 'systemd 255 (255.4-1ubuntu8)',
    states,
    logs,
    run: async (command, argv) => {
      calls.push(`${command} ${argv.join(' ')}`);
      if (!fake.reachable) {
        return { code: 1, stdout: '', stderr: 'Failed to connect to bus: No medium found' };
      }
      if (command === 'systemctl' && argv[0] === '--user') {
        const sub = argv[1];
        if (sub === '--version') return { code: 0, stdout: `${fake.version}\n`, stderr: '' };
        if (sub === 'is-system-running') return { code: 0, stdout: 'running\n', stderr: '' };
        if (sub === 'daemon-reload') return { code: 0, stdout: '', stderr: '' };
        if (sub === 'start') {
          const u = argv[2]!;
          states.set(u, { active: 'active', sub: 'running', pid: 1234, restarts: 0 });
          return { code: 0, stdout: '', stderr: '' };
        }
        if (sub === 'stop') {
          const u = argv[2]!;
          states.set(u, { active: 'inactive', sub: 'dead', pid: 0 });
          return { code: 0, stdout: '', stderr: '' };
        }
        if (sub === 'restart' || sub === 'reload' || sub === 'enable' || sub === 'disable') {
          return { code: 0, stdout: '', stderr: '' };
        }
        if (sub === 'show') {
          const units = argv.slice(2).filter((a) => !a.startsWith('--'));
          const blocks = units.map((u) => {
            const st = states.get(u) ?? { active: 'inactive', sub: 'dead', pid: 0, restarts: 0 };
            return [
              `Id=${u}`,
              `ActiveState=${st.active}`,
              `SubState=${st.sub ?? 'dead'}`,
              `MainPID=${String(st.pid ?? 0)}`,
              `NRestarts=${String(st.restarts ?? 0)}`,
              `ExecMainStartTimestamp=${st.active === 'active' ? 'Fri 2026-12-25 10:00:00 UTC' : 'n/a'}`,
              `MemoryCurrent=${st.mem === undefined ? '[not set]' : String(st.mem)}`,
              `Result=${st.result ?? 'success'}`,
              `Type=${st.type ?? 'simple'}`,
            ].join('\n');
          });
          return { code: 0, stdout: `${blocks.join('\n\n')}\n`, stderr: '' };
        }
      }
      if (command === 'journalctl') {
        const uIdx = argv.indexOf('-u');
        const nIdx = argv.indexOf('-n');
        const unit = uIdx >= 0 ? argv[uIdx + 1]! : '';
        const count = nIdx >= 0 ? Number(argv[nIdx + 1]) : 200;
        const unitLogs = logs.get(unit) ?? ['2026-12-25T10:00:00Z started'];
        return { code: 0, stdout: `${unitLogs.slice(-count).join('\n')}\n`, stderr: '' };
      }
      return { code: 1, stdout: '', stderr: `unexpected command: ${command} ${argv.join(' ')}` };
    },
  };
  return fake;
}

function setupSystemd(opts: {
  allowedUsers?: string[];
  remoteCommands?: boolean;
  plainEnv?: string[];
  bindings?: Set<string>;
  fake?: FakeSystemd;
} = {}) {
  const vault = memoryVault();
  const fake = opts.fake ?? makeFakeSystemd();
  const alerts = new Map<string, { level: string; text: string }>();
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'linux-host',
    configDir: dir,
    hasUsers: true,
    log: loggerOf(() => {}),
    say: () => {},
  };

  const { host, contribution } = pluginHost('services', ctx, {
    vault: () => vault,
    alert: (a) => { if (a.ref !== undefined) alerts.set(a.ref, { level: a.level, text: a.text }); },
    clearAlert: (ref) => { alerts.delete(ref); },
    vaultBindingAllows: async (label, secret) => opts.bindings?.has(`${label} ${secret}`) === true,
  });

  apply(
    host,
    {
      kinds: ['systemd'],
      allowedUsers: opts.allowedUsers ?? ['softov'],
      remoteCommands: opts.remoteCommands ?? true,
      plainEnv: opts.plainEnv ?? ['NODE_ENV'],
      systemd: { unitDir, prefix: 'ahpd-' },
      checkEvery: '1h',
    },
    {
      currentOsUser: 'softov',
      platform: 'linux',
      runCommand: fake.run,
      vaultExecBin: '/usr/local/bin/ahpd',
    },
  );

  const folded = foldHostOptions(
    { path: dir, agents: [], vault, grants: { operation: { operations: ['invoke'] } } },
    [contribution],
  );
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-services'] as ServedChannel;
  const opMethod = invokeOperation({
    channels: () => pluginOperationChannels(folded.options.channels),
    check: () => {},
  });

  const invoke = (operationId: string, extra: Record<string, unknown>, reader?: Principal) =>
    opMethod.handle({ channel: 'x-ahpd-services://', operationId, ...extra }, reader, 'c1');
  const snapshot = async (reader?: Principal) =>
    await channel.channel.snapshot('x-ahpd-services://', reader, 'c1') as { records: ServedRow[] };
  const close = async (): Promise<void> => {
    for (const c of folded.options.closers ?? []) await c.close();
  };

  return { vault, fake, alerts, invoke, snapshot, close };
}

it('refuses create, start, and adopt until allowedUsers names ahpd OS user, and refuses explicit user on systemd rows', async () => {
  // Put a prefixed unit on disk beforehand so we also verify read-only listing and adopt refusal.
  const preUnit = '[Unit]\nDescription=manual\n\n[Service]\nExecStart=/usr/bin/node app.js\n';
  writeFileSync(join(unitDir, 'ahpd-manual.service'), preUnit);
  // Put an unprefixed unit to verify it is NEVER listed or touched.
  writeFileSync(join(unitDir, 'other-daemon.service'), preUnit);

  const noOptIn = setupSystemd({ allowedUsers: [], remoteCommands: true });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control', 'service:delete']);
  try {
    const snap = await noOptIn.snapshot(admin);
    expect(snap.records.map((r) => r.id)).toEqual(['manual']);
    expect(snap.records[0]?.record['provenance']).toBe('owned');
    expect(snap.records[0]?.record['drifted']).toBe(true);

    // Create, start, and adopt are all refused naming the exact `allowedUsers` config change.
    await expect(noOptIn.invoke('systemd/create', {
      input: { name: 'web', exec: { argv: ['/bin/echo', 'hi'] } },
    }, admin)).rejects.toThrow(/softov.*allowedUsers/);

    await expect(noOptIn.invoke('systemd/start', { target: { id: 'manual' } }, admin))
      .rejects.toThrow(/softov.*allowedUsers/);

    await expect(noOptIn.invoke('systemd/accept', {
      target: { id: 'manual' },
      input: { ifVersion: sha256(preUnit) },
    }, admin)).rejects.toThrow(/softov.*allowedUsers/);
  } finally {
    await noOptIn.close();
  }

  // Even when allowedUsers names `softov`, explicit `user` on a systemd --user row is refused by name.
  const optedIn = setupSystemd({ allowedUsers: ['softov'], remoteCommands: true });
  try {
    await expect(optedIn.invoke('systemd/create', {
      input: { name: 'web', user: 'www-data', exec: { argv: ['/bin/echo', 'hi'] } },
    }, admin)).rejects.toThrow(/does not support the user field/);

    // `dependsOn` with condition `ready` is refused by name on systemd.
    await expect(optedIn.invoke('systemd/create', {
      input: {
        name: 'web',
        exec: { argv: ['/bin/echo', 'hi'] },
        dependsOn: [{ name: 'db', condition: 'ready' }],
      },
    }, admin)).rejects.toThrow(/does not support dependsOn condition "ready"/);
  } finally {
    await optedIn.close();
  }
});

it('renders vault exec wrapper, NotifyAccess=all only for Type=notify, preserves comments/unknown keys, writes timers, and cleans up on remove', async () => {
  const fx = setupSystemd({
    allowedUsers: ['softov'],
    remoteCommands: true,
    plainEnv: ['NODE_ENV'],
    bindings: new Set(['service:web host:db_url']),
  });
  await fx.vault.set('host:db_url', 'postgres://shared');
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control', 'service:delete']);

  try {
    await fx.invoke('systemd/create', {
      input: {
        name: 'web',
        type: 'notify',
        cwd: '/srv/web',
        exec: { argv: ['/usr/bin/node', '/srv/web/server.js', '--port', '3000'] },
        env: { API_KEY: 'my-own-secret', DB_URL: { $secret: 'host:db_url' } },
        plainEnv: { NODE_ENV: 'production' },
        restart: { policy: 'on_failure', backoffSeconds: 3, maxRestarts: 5 },
        dependsOn: [{ name: 'db', condition: 'started' }],
        memory: { alarm: 256, kill: 512 },
        schedule: { interval: '15m', runOnStart: true },
        boot: true,
      },
    }, admin);

    const unitPath = join(unitDir, 'ahpd-web.service');
    const timerPath = join(unitDir, 'ahpd-web.timer');
    const unitText = readFileSync(unitPath, 'utf8');
    expect(unitText).toContain('Type=notify');
    expect(unitText).toContain('NotifyAccess=all');
    expect(unitText).toContain('ExecStart=/usr/local/bin/ahpd vault exec service:web --env API_KEY=host:service/web/env.API_KEY --env DB_URL=host:db_url -- /usr/bin/node /srv/web/server.js --port 3000');
    expect(unitText).toContain('Environment="NODE_ENV=production"');
    expect(unitText).toContain('MemoryHigh=256M');
    expect(unitText).toContain('MemoryMax=512M');
    expect(unitText).toContain('WantedBy=default.target');
    expect(unitText).not.toContain('my-own-secret');
    expect(existsSync(timerPath)).toBe(true);
    expect(readFileSync(timerPath, 'utf8')).toContain('OnUnitActiveSec=15m');

    // Simple type omits NotifyAccess=all.
    const simpleUnit = renderServiceUnit({
      name: 'simple',
      type: 'simple',
      exec: { argv: ['/bin/true'] },
    }, 'ahpd-', '/usr/local/bin/ahpd');
    expect(simpleUnit).not.toContain('NotifyAccess=');

    // Round-trip preserves comments, unknown keys, and unknown sections.
    const annotated = `# top comment\n${unitText}\n[X-Custom]\nCustomKey=keep-me\n`;
    const withNice = annotated.replace('Type=notify\n', 'Type=notify\n# keep this comment\nNice=5\n');
    const spliced = renderServiceUnit(
      { ...parseServiceUnit(withNice, 'ahpd-'), name: 'web', type: 'simple', exec: { argv: ['/usr/bin/node', 'v2.js'] } },
      'ahpd-',
      '/usr/local/bin/ahpd',
      withNice,
    );
    expect(spliced).toContain('# top comment');
    expect(spliced).toContain('# keep this comment');
    expect(spliced).toContain('Nice=5');
    expect(spliced).toContain('[X-Custom]\nCustomKey=keep-me');
    expect(spliced).toContain('Type=simple');
    expect(spliced).not.toContain('NotifyAccess=all');

    // Removing deletes unit, timer, sidecar, own vault secret, and keeps shared secret.
    await fx.invoke('systemd/remove', { target: { id: 'web' } }, admin);
    expect(existsSync(unitPath)).toBe(false);
    expect(existsSync(timerPath)).toBe(false);
    expect(fx.vault.held.has('host:service/web/env.API_KEY')).toBe(false);
    expect(fx.vault.held.get('host:db_url')).toBe('postgres://shared');
  } finally {
    await fx.close();
  }
});

it('adopts a prefixed unit via accept with remoteCommands: false, classifies drift grants, and reloads with drift logging without restarting', async () => {
  // Start with remoteCommands: false — disk-first workflow!
  const fx = setupSystemd({ allowedUsers: ['softov'], remoteCommands: false });
  const cmdUser = user('cmdop', ['service:get', 'service:command']);
  const cfgUser = user('cfgop', ['service:get', 'service:configure']);

  try {
    // 1. Write `ahpd-web.service` directly on disk (no sidecar yet).
    const initialUnit = '[Unit]\nDescription=web\n\n[Service]\nType=simple\nExecStart=/usr/bin/node server.js\nRestart=no\n';
    writeFileSync(join(unitDir, 'ahpd-web.service'), initialUnit);
    // Also write `ahpd-other.service` on disk so it has unaccepted drift when we later save `web`.
    const otherUnit = '[Unit]\nDescription=other\n\n[Service]\nType=simple\nExecStart=/usr/bin/node other.js\n';
    writeFileSync(join(unitDir, 'ahpd-other.service'), otherUnit);

    const snap1 = await fx.snapshot(cmdUser);
    const web1 = snap1.records.find((r) => r.id === 'web')!;
    expect(web1.record['provenance']).toBe('owned');
    expect(web1.record['drifted']).toBe(true);
    expect(web1.rowOperations?.find((o) => o.id === 'systemd/accept')?.grant).toBe('service:command');

    // `service:configure` alone cannot adopt an unadopted unit.
    await expect(fx.invoke('systemd/accept', {
      target: { id: 'web' },
      input: { ifVersion: sha256(initialUnit) },
    }, cfgUser)).rejects.toThrow();

    // `service:command` adopts `web` even with `remoteCommands: false`! Never restarts!
    fx.fake.calls.length = 0;
    await fx.invoke('systemd/accept', {
      target: { id: 'web' },
      input: { ifVersion: sha256(initialUnit) },
    }, cmdUser);
    expect(fx.fake.calls.some((c) => c.includes('restart'))).toBe(false);

    const snap2 = await fx.snapshot(cfgUser);
    const web2 = snap2.records.find((r) => r.id === 'web')!;
    expect(web2.record['drifted']).toBe(false);
    expect(web2.rowOperations?.find((o) => o.id === 'systemd/accept')).toBeUndefined();

    // 2. Edit a configure-only field (`Restart=always`) on disk -> drift requires only `service:configure`.
    const cfgDrifted = initialUnit.replace('Restart=no', 'Restart=always');
    writeFileSync(join(unitDir, 'ahpd-web.service'), cfgDrifted);
    const snap3 = await fx.snapshot(cfgUser);
    const web3 = snap3.records.find((r) => r.id === 'web')!;
    expect(web3.record['drifted']).toBe(true);
    expect(web3.rowOperations?.find((o) => o.id === 'systemd/accept')?.grant).toBe('service:configure');

    // Accept configure-only drift under `service:configure` with exact revision.
    await fx.invoke('systemd/accept', {
      target: { id: 'web' },
      input: { ifVersion: sha256(cfgDrifted) },
    }, cfgUser);

    // 3. Configure `web` while `other` still has unaccepted drift:
    //    daemon-reload runs anyway, never restarts `web`, keeps `other` drift alert, and logs `reloadedDriftedUnits: ['other']`.
    fx.fake.states.set('ahpd-web.service', { active: 'active', sub: 'running', pid: 999 });
    fx.fake.calls.length = 0;
    await fx.invoke('systemd/configure', {
      target: { id: 'web' },
      input: { restart: { policy: 'on_failure', backoffSeconds: 5 } },
    }, cfgUser);
    expect(fx.fake.calls).toContain('systemctl --user daemon-reload');
    expect(fx.fake.calls.some((c) => c.includes('restart'))).toBe(false);

    const logLines = readFileSync(join(dir, 'services', 'changes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    const cfgEntry = logLines.find((e) => e['operation'] === 'configure' && e['service'] === 'web');
    expect(cfgEntry?.['reloadedDriftedUnits']).toEqual(['other']);
  } finally {
    await fx.close();
  }
});

it('degrades to unreachable and refuses writes when systemd user bus is unavailable', async () => {
  const fake = makeFakeSystemd();
  fake.reachable = false;
  writeFileSync(join(unitDir, 'ahpd-web.service'), '[Unit]\nDescription=web\n\n[Service]\nExecStart=/bin/true\n');

  const fx = setupSystemd({ allowedUsers: ['softov'], remoteCommands: true, fake });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control']);
  try {
    const snap = await fx.snapshot(admin);
    expect(snap.records[0]?.record['status']).toBe('unreachable');
    expect(snap.records[0]?.operations).not.toContain('systemd/start');
    expect(snap.records[0]?.operations).not.toContain('systemd/stop');

    await expect(fx.invoke('systemd/create', {
      input: { name: 'newsvc', exec: { argv: ['/bin/true'] } },
    }, admin)).rejects.toThrow(/Failed to connect to bus|unreachable/);
  } finally {
    await fx.close();
  }
});
