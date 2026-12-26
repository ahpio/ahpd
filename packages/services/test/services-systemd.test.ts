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
  RpcError,
  sdkVersion,
} from '@ahpd/sdk';
import type { Grant, LoaderContext, Principal, ServedChannel, ServedRow, Vault } from '@ahpd/sdk';
import {
  apply,
  CONFIGURE_INPUT_SCHEMA,
  createSystemdKind,
  parseServiceUnit,
  renderServiceUnit,
  renderTimerUnit,
  SERVICE_RECORD_SCHEMA,
  SET_COMMAND_INPUT_SCHEMA,
  sha256,
  systemdParseArgv,
  systemdQuoteArg,
} from '../src/index.js';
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

it('refuses unit-file newline injection across configure, update, and setCommand without writing any file', async () => {
  // Verify schema layer declares patterns on both SERVICE_RECORD_SCHEMA, CONFIGURE_INPUT_SCHEMA, and SET_COMMAND_INPUT_SCHEMA.
  const recProps = SERVICE_RECORD_SCHEMA['properties'] as Record<string, Record<string, unknown>>;
  const cfgProps = CONFIGURE_INPUT_SCHEMA['properties'] as Record<string, Record<string, unknown>>;
  const cmdProps = SET_COMMAND_INPUT_SCHEMA['properties'] as Record<string, Record<string, unknown>>;
  const propOf = (obj: Record<string, unknown>, key: string): Record<string, unknown> =>
    ((obj['properties'] as Record<string, Record<string, unknown>>)[key]!);

  expect(propOf(recProps['stop']!, 'signal')['pattern']).toBeTruthy();
  expect(propOf(cfgProps['stop']!, 'signal')['pattern']).toBeTruthy();
  expect(propOf(recProps['reload']!, 'signal')['pattern']).toBeTruthy();
  expect(propOf(cfgProps['reload']!, 'signal')['pattern']).toBeTruthy();
  expect(propOf(cmdProps['reload']!, 'signal')['pattern']).toBeTruthy();
  expect(propOf((recProps['dependsOn']!['items'] as Record<string, unknown>), 'name')['pattern']).toBeTruthy();
  expect(propOf((cfgProps['dependsOn']!['items'] as Record<string, unknown>), 'name')['pattern']).toBeTruthy();
  for (const field of ['cron', 'interval', 'timezone']) {
    expect(propOf(recProps['schedule']!, field)['pattern']).toBeTruthy();
    expect(propOf(cfgProps['schedule']!, field)['pattern']).toBeTruthy();
  }
  expect(recProps['cwd']!['pattern']).toBeTruthy();
  expect(cmdProps['cwd']!['pattern']).toBeTruthy();

  const fx = setupSystemd({ allowedUsers: ['softov'], remoteCommands: true });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control']);
  const cfgOnly = user('cfgop', ['service:get', 'service:configure']);
  const inject = '\nExecStartPre=/bin/sh -c "id > /tmp/pwned"';

  try {
    await fx.invoke('systemd/create', {
      input: { name: 'web', exec: { argv: ['/usr/bin/node', 'server.js'] }, cwd: '/srv/web' },
    }, admin);
    const unitFile = join(unitDir, 'ahpd-web.service');
    const timerFile = join(unitDir, 'ahpd-web.timer');
    const baseline = readFileSync(unitFile, 'utf8');

    const assertUntouched = (): void => {
      expect(readFileSync(unitFile, 'utf8')).toBe(baseline);
      expect(existsSync(timerFile)).toBe(false);
    };

    const configureCases: Record<string, unknown>[] = [
      { stop: { signal: `TERM${inject}` } },
      { reload: { signal: `HUP${inject}` } },
      { dependsOn: [{ name: `db${inject}`, condition: 'started' }] },
      { schedule: { cron: `*-*-* 03:00:00${inject}` } },
      { schedule: { interval: `5m${inject}` } },
      { schedule: { cron: 'daily', timezone: `UTC${inject}` } },
    ];
    for (const bad of configureCases) {
      await expect(fx.invoke('systemd/configure', { target: { id: 'web' }, input: bad }, cfgOnly)).rejects.toThrow();
      assertUntouched();
      await expect(fx.invoke('systemd/update', {
        target: { id: 'web' },
        input: { name: 'web', exec: { argv: ['/usr/bin/node', 'server.js'] }, cwd: '/srv/web', ...bad },
      }, admin)).rejects.toThrow();
      assertUntouched();
    }

    // Command fields (`cwd` and `reload.signal`) through `setCommand` and `update`.
    const commandCases: Record<string, unknown>[] = [
      { cwd: `/srv/web${inject}` },
      { cwd: 'relative/path' },
      { reload: { signal: `HUP${inject}` } },
    ];
    for (const bad of commandCases) {
      await expect(fx.invoke('systemd/setCommand', { target: { id: 'web' }, input: bad }, admin)).rejects.toThrow();
      assertUntouched();
      await expect(fx.invoke('systemd/update', {
        target: { id: 'web' },
        input: { name: 'web', exec: { argv: ['/usr/bin/node', 'server.js'] }, ...bad },
      }, admin)).rejects.toThrow();
      assertUntouched();
    }

    // Creating a new service with a newline injection writes no unit or timer file.
    await expect(fx.invoke('systemd/create', {
      input: { name: 'bad', exec: { argv: ['/bin/true'] }, stop: { signal: `TERM${inject}` } },
    }, admin)).rejects.toThrow();
    expect(existsSync(join(unitDir, 'ahpd-bad.service'))).toBe(false);
    expect(existsSync(join(unitDir, 'ahpd-bad.timer'))).toBe(false);
  } finally {
    await fx.close();
  }
});

it('renderer refuses newlines and control characters in any directive value with INVALID_PARAMS', () => {
  const expectInvalidParams = (fn: () => unknown): void => {
    try {
      fn();
      expect.unreachable('expected RpcError(INVALID_PARAMS)');
    } catch (error) {
      expect(error).toBeInstanceOf(RpcError);
      expect((error as RpcError).code).toBe(-32602);
    }
  };

  const base = { name: 'web', exec: { argv: ['/bin/true'] } };
  const existing = '[Unit]\nDescription=ahpd service web\n\n[Service]\nType=simple\nExecStart=/bin/true\n';

  // Service unit renderer (fresh and splicing existingText) across all directive surfaces.
  const badRecords = [
    { ...base, name: 'web\nExecStartPre=/bin/id' },
    { ...base, name: 'web\rX=1' },
    { ...base, name: 'web\x00bad' },
    { ...base, cwd: '/srv/web\nExecStartPre=/bin/id' },
    { ...base, cwd: '/srv/web\x1b[31m' },
    { ...base, stop: { signal: 'TERM\nExecStartPre=/bin/id' } },
    { ...base, reload: { signal: 'HUP\rExecStartPre=/bin/id' } },
    { ...base, dependsOn: [{ name: 'db\nExecStartPre=/bin/id', condition: 'started' as const }] },
    { ...base, exec: { argv: ['/bin/echo', 'esc\x1b[0m'] } },
    { ...base, plainEnv: { FOO: 'bar\rbaz' } },
  ];
  for (const rec of badRecords) {
    expectInvalidParams(() => renderServiceUnit(rec, 'ahpd-', '/usr/bin/ahpd'));
    expectInvalidParams(() => renderServiceUnit(rec, 'ahpd-', '/usr/bin/ahpd', existing));
  }

  // Timer unit renderer across Description=, Unit=, OnCalendar=, OnUnitActiveSec=.
  expectInvalidParams(() => renderTimerUnit('web\nExecStartPre=/bin/id', 'ahpd-', { interval: '5m' }));
  expectInvalidParams(() => renderTimerUnit('web', 'ahpd-', { cron: 'daily\nExecStartPre=/bin/id' }));
  expectInvalidParams(() => renderTimerUnit('web', 'ahpd-', { cron: 'daily', timezone: 'UTC\rX=1' }));
  expectInvalidParams(() => renderTimerUnit('web', 'ahpd-', { interval: '5m\x07' }));
});

it('escapes systemd % specifiers in ExecStart, ExecReload, and WorkingDirectory and round-trips cleanly', () => {
  const argv = ['printf', '100%', '%h'];
  const quoted = argv.map(systemdQuoteArg).join(' ');
  expect(quoted).toBe('printf 100%% %%h');
  expect(systemdParseArgv(quoted)).toEqual(argv);

  // Quoted args with spaces, %, and $ also round-trip accurately.
  const complex = ['/usr/bin/printf', '100% %h', '$HOME', 'a%%b'];
  const quotedComplex = complex.map(systemdQuoteArg).join(' ');
  expect(quotedComplex).toContain('"100%% %%h"');
  expect(quotedComplex).toContain('"$$HOME"');
  expect(systemdParseArgv(quotedComplex)).toEqual(complex);

  // Full unit render + parse round-trip covering ExecStart, ExecReload, and WorkingDirectory.
  const unitText = renderServiceUnit(
    {
      name: 'pct',
      exec: { argv: ['/usr/bin/printf', '100%', '%h'] },
      cwd: '/srv/app/100%/%h',
      reload: { argv: ['/usr/bin/printf', 'reload 100%', '%u'] },
    },
    'ahpd-',
    '/usr/bin/ahpd',
  );
  expect(unitText).toContain('ExecStart=/usr/bin/printf 100%% %%h');
  expect(unitText).toContain('WorkingDirectory=/srv/app/100%%/%%h');
  expect(unitText).toContain('ExecReload=/usr/bin/printf "reload 100%%" %%u');

  const parsed = parseServiceUnit(unitText, 'ahpd-');
  expect(parsed.exec).toEqual({ argv: ['/usr/bin/printf', '100%', '%h'] });
  expect(parsed.cwd).toBe('/srv/app/100%/%h');
  expect(parsed.reload).toEqual({ argv: ['/usr/bin/printf', 'reload 100%', '%u'] });
});

it('flags hand-edited unescaped WorkingDirectory= specifiers as unclassified drift (service:command), preserves them on untouched edits, and escapes explicit cwd changes', async () => {
  const fx = setupSystemd({ allowedUsers: ['softov'], remoteCommands: true });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control']);
  const cfgUser = user('cfgop', ['service:get', 'service:configure']);
  const cmdUser = user('cmdop', ['service:get', 'service:command']);

  try {
    await fx.invoke('systemd/create', {
      input: { name: 'web', exec: { argv: ['/usr/bin/node', 'server.js'] }, cwd: '/srv/web' },
    }, admin);
    const unitPath = join(unitDir, 'ahpd-web.service');

    // Hand-edit WorkingDirectory= on disk to use a systemd specifier (`%h/app`).
    const withSpec = readFileSync(unitPath, 'utf8').replace('WorkingDirectory=/srv/web', 'WorkingDirectory=%h/app');
    writeFileSync(unitPath, withSpec);

    const snap1 = await fx.snapshot(admin);
    const web1 = snap1.records.find((r) => r.id === 'web')!;
    expect(web1.record['drifted']).toBe(true);
    expect(web1.record['driftFields']).toContain('unclassified');
    expect(web1.rowOperations?.find((o) => o.id === 'systemd/accept')?.grant).toBe('service:command');

    // `service:configure` cannot accept unclassified specifier drift; `service:command` can.
    await expect(fx.invoke('systemd/accept', {
      target: { id: 'web' },
      input: { ifVersion: sha256(withSpec) },
    }, cfgUser)).rejects.toThrow();
    await fx.invoke('systemd/accept', {
      target: { id: 'web' },
      input: { ifVersion: sha256(withSpec) },
    }, cmdUser);

    // Subsequent `configure` edit that does NOT touch `cwd` preserves `WorkingDirectory=%h/app` verbatim (NOT `%%h/app`).
    await fx.invoke('systemd/configure', {
      target: { id: 'web' },
      input: { restart: { policy: 'always', backoffSeconds: 3 } },
    }, cfgUser);
    const afterConfigure = readFileSync(unitPath, 'utf8');
    expect(afterConfigure).toContain('WorkingDirectory=%h/app');
    expect(afterConfigure).not.toContain('WorkingDirectory=%%h/app');

    // Explicit `cwd` change via `setCommand` writes a literal path with `%` escaped as `%%`.
    await fx.invoke('systemd/setCommand', {
      target: { id: 'web' },
      input: { cwd: '/srv/100%/%h' },
    }, admin);
    const afterCwdEdit = readFileSync(unitPath, 'utf8');
    expect(afterCwdEdit).toContain('WorkingDirectory=/srv/100%%/%%h');

    // Hand-editing `%%` back to unescaped `%` (same decoded string) is STILL caught as unclassified drift (`service:command`).
    const unescaped = afterCwdEdit.replace('WorkingDirectory=/srv/100%%/%%h', 'WorkingDirectory=/srv/100%/%h');
    writeFileSync(unitPath, unescaped);
    const snap2 = await fx.snapshot(admin);
    const web2 = snap2.records.find((r) => r.id === 'web')!;
    expect(web2.record['drifted']).toBe(true);
    expect(web2.record['driftFields']).toContain('unclassified');
    expect(web2.rowOperations?.find((o) => o.id === 'systemd/accept')?.grant).toBe('service:command');
  } finally {
    await fx.close();
  }
});

it('refuses unsafe systemd.prefix values at plugin load and kind creation', () => {
  const badPrefixes = ['', '../x', 'a/b', 'a\\b', 'a..b', '.', 'ahpd svc', 'ahpd-\t', 'ahpd-\n', 'ahpd-\x00'];
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'test-host',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
  };
  for (const bad of badPrefixes) {
    const { host } = pluginHost('services', ctx);
    expect(() => apply(host, { kinds: ['systemd'], systemd: { unitDir, prefix: bad } }, { platform: 'linux' })).toThrow(/systemd\.prefix/);
    expect(() => createSystemdKind({
      configDir: dir,
      options: { machine: 'm', plainEnv: [], remoteCommands: false, allowedUsers: [], changeLog: join(dir, 'c.jsonl'), checkEveryMs: 60_000 },
      currentOsUser: 'softov',
      unitDir,
      prefix: bad,
    })).toThrow(/systemd\.prefix/);
  }
});
