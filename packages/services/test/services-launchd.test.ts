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
  createLaunchdKind,
  parseLaunchdPlist,
  plistSha256,
  renderLaunchdPlist,
} from '../src/index.js';
import type { RunCommand } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let agentDir: string;
let logDir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-services-launchd-'));
  agentDir = join(dir, 'LaunchAgents');
  logDir = join(dir, 'logs');
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(logDir, { recursive: true });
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

interface FakeLaunchd {
  calls: string[];
  reachable: boolean;
  loaded: Map<string, { pid?: number; exitStatus: number }>;
  run: RunCommand;
}

function makeFakeLaunchd(): FakeLaunchd {
  const calls: string[] = [];
  const loaded = new Map<string, { pid?: number; exitStatus: number }>();
  const fake: FakeLaunchd = {
    calls,
    reachable: true,
    loaded,
    run: async (command, argv) => {
      calls.push(`${command} ${argv.join(' ')}`);
      if (!fake.reachable) {
        return { code: 113, stdout: '', stderr: 'Could not find domain for gui/501' };
      }
      if (command !== 'launchctl') return { code: 127, stdout: '', stderr: 'not found' };
      const sub = argv[0];
      if (sub === 'print') {
        return { code: 0, stdout: 'gui/501 = {\n\ttype = user\n}\n', stderr: '' };
      }
      if (sub === 'list') {
        const lines = ['PID\tStatus\tLabel'];
        for (const [label, st] of loaded) {
          lines.push(`${st.pid === undefined ? '-' : String(st.pid)}\t${String(st.exitStatus)}\t${label}`);
        }
        return { code: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
      }
      if (sub === 'bootstrap') {
        const plistPath = argv[2]!;
        const parsed = parseLaunchdPlist(readFileSync(plistPath, 'utf8'));
        const autoRun = parsed.boot || parsed.restart?.policy === 'always';
        loaded.set(parsed.label, { ...(autoRun ? { pid: 4000 + loaded.size } : {}), exitStatus: 0 });
        return { code: 0, stdout: '', stderr: '' };
      }
      if (sub === 'bootout') {
        const target = argv[1]!;
        const label = target.split('/').slice(2).join('/');
        if (!loaded.has(label)) {
          return { code: 3, stdout: '', stderr: 'No such process' };
        }
        loaded.delete(label);
        return { code: 0, stdout: '', stderr: '' };
      }
      if (sub === 'kickstart') {
        const target = argv[argv.length - 1]!;
        const label = target.split('/').slice(2).join('/');
        if (!loaded.has(label)) return { code: 113, stdout: '', stderr: 'Could not find service' };
        loaded.set(label, { pid: 5000 + calls.length, exitStatus: 0 });
        return { code: 0, stdout: '', stderr: '' };
      }
      if (sub === 'kill' || sub === 'enable' || sub === 'disable') {
        return { code: 0, stdout: '', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
  };
  return fake;
}

function setupLaunchd(opts: {
  allowedUsers?: string[];
  remoteCommands?: boolean;
  plainEnv?: string[];
  bindings?: Set<string>;
  fake?: FakeLaunchd;
  platform?: NodeJS.Platform;
  kinds?: string[];
} = {}) {
  const vault = memoryVault();
  const fake = opts.fake ?? makeFakeLaunchd();
  const alerts: { level: string; ref?: string; text: string }[] = [];

  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'macbox',
    configDir: dir,
    hasUsers: true,
    log: loggerOf(() => {}),
    say: () => {},
  };

  const { host, contribution } = pluginHost('services', ctx, {
    vault: () => vault,
    alert: (a) => { alerts.push(a); },
    vaultBindingAllows: async (label, secret) => opts.bindings?.has(`${label} ${secret}`) === true,
  });

  apply(
    host,
    {
      ...(opts.kinds === undefined ? {} : { kinds: opts.kinds }),
      allowedUsers: opts.allowedUsers ?? [],
      remoteCommands: opts.remoteCommands ?? false,
      plainEnv: opts.plainEnv ?? [],
      launchd: { agentDir, labelPrefix: 'dev.ahpd.svc.', logDir },
    },
    {
      currentOsUser: 'softov',
      uid: 501,
      platform: opts.platform ?? 'darwin',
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

const samplePlist = (label: string, argv: string[], extra = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>Label</key>
\t<string>${label}</string>
\t<key>ProgramArguments</key>
\t<array>
${argv.map((a) => `\t\t<string>${a}</string>`).join('\n')}
\t</array>
${extra}</dict>
</plist>
`;

it('refuses create, start, and adopt until allowedUsers names ahpd OS user (while allowing stop), and refuses explicit user on launchd rows', async () => {
  const prePlist = samplePlist('dev.ahpd.svc.manual', ['/usr/bin/node', 'app.js']);
  writeFileSync(join(agentDir, 'dev.ahpd.svc.manual.plist'), prePlist);

  const fake = makeFakeLaunchd();
  fake.loaded.set('dev.ahpd.svc.manual', { pid: 777, exitStatus: 0 });
  const noOptIn = setupLaunchd({ allowedUsers: [], remoteCommands: true, fake });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control']);
  try {
    // Default darwin platform auto-enables launchd and lists prefixed plists read-only.
    const snap = await noOptIn.snapshot(admin);
    expect(snap.records.map((r) => `${r.kind}:${r.id}`)).toEqual(['launchd:manual']);
    expect(snap.records[0]?.record['provenance']).toBe('owned');
    expect(snap.records[0]?.record['drifted']).toBe(true);

    // Create, start, and adopt are refused naming softov, allowedUsers, and vault.json.
    await expect(noOptIn.invoke('launchd/create', {
      input: { name: 'web', exec: { argv: ['/bin/echo', 'hi'] } },
    }, admin)).rejects.toThrow(/LaunchAgents.*softov.*vault\.json.*allowedUsers/s);

    await expect(noOptIn.invoke('launchd/accept', {
      target: { id: 'manual' },
      input: { ifVersion: plistSha256(prePlist) },
    }, admin)).rejects.toThrow(/softov.*allowedUsers/);

    // Stop remains allowed even without allowedUsers opt-in so an operator can stop a running agent.
    await noOptIn.invoke('launchd/stop', { target: { id: 'manual' } }, admin);
    expect(fake.loaded.has('dev.ahpd.svc.manual')).toBe(false);

    // Starting it again is refused without allowedUsers opt-in.
    await expect(noOptIn.invoke('launchd/start', { target: { id: 'manual' } }, admin))
      .rejects.toThrow(/softov.*allowedUsers/);
  } finally {
    await noOptIn.close();
  }

  // Even when allowedUsers names softov, explicit `user` on a launchd row is refused by name.
  const optedIn = setupLaunchd({ allowedUsers: ['softov'], remoteCommands: true });
  try {
    await expect(optedIn.invoke('launchd/create', {
      input: { name: 'web', exec: { argv: ['/bin/echo', 'hi'] }, user: 'www-data' },
    }, admin)).rejects.toThrow(/does not support the user field/);
  } finally {
    await optedIn.close();
  }
});

it('tracks saved vs applied (pendingApply), offers apply only on loaded rows (2B), and never restarts implicitly on save', async () => {
  const fx = setupLaunchd({
    allowedUsers: ['softov'],
    remoteCommands: true,
    plainEnv: ['LOG_LEVEL'],
  });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control', 'service:logs']);

  try {
    // 1. Create writes plist without bootstrapping or starting; apply is NOT offered on unloaded rows.
    await fx.invoke('launchd/create', {
      input: {
        name: 'web',
        exec: { argv: ['/usr/local/bin/node', 'server.js'] },
        cwd: '/srv/web',
        plainEnv: { LOG_LEVEL: 'info' },
        restart: { policy: 'on_failure', backoffSeconds: 5 },
      },
    }, admin);
    expect(fx.fake.calls.some((c) => c.includes('bootstrap'))).toBe(false);

    const snapCreated = await fx.snapshot(admin);
    const createdRow = snapCreated.records.find((r) => r.id === 'web')!;
    expect(createdRow.record['status']).toBe('stopped');
    expect(createdRow.record['pendingApply']).toBe(false);
    expect(createdRow.record['appliedVersion']).toBeUndefined();
    expect(createdRow.operations).toContain('launchd/start');
    expect(createdRow.operations).not.toContain('launchd/apply');

    // Editing while stopped leaves pendingApply false and runs no launchctl calls.
    fx.fake.calls.length = 0;
    await fx.invoke('launchd/configure', {
      target: { id: 'web' },
      input: { plainEnv: { LOG_LEVEL: 'debug' } },
    }, admin);
    expect(fx.fake.calls.some((c) => c.includes('bootstrap') || c.includes('bootout'))).toBe(false);
    const snapStillStopped = await fx.snapshot(admin);
    expect(snapStillStopped.records[0]?.record['pendingApply']).toBe(false);
    expect(snapStillStopped.records[0]?.operations).not.toContain('launchd/apply');

    // 2. Start bootstraps + kickstarts, setting appliedVersion === version; apply is now offered.
    await fx.invoke('launchd/start', { target: { id: 'web' } }, admin);
    expect(fx.fake.calls.some((c) => c.startsWith('launchctl bootstrap gui/501 '))).toBe(true);
    expect(fx.fake.calls).toContain('launchctl kickstart gui/501/dev.ahpd.svc.web');

    const snapStarted = await fx.snapshot(admin);
    const startedRow = snapStarted.records.find((r) => r.id === 'web')!;
    expect(startedRow.record['status']).toBe('running');
    expect(startedRow.record['appliedVersion']).toBe(startedRow.record['version']);
    expect(startedRow.record['pendingApply']).toBe(false);
    expect(startedRow.operations).toContain('launchd/apply');

    // 3. Configure while running writes plist WITHOUT bootout/bootstrap and marks pendingApply: true!
    const oldApplied = startedRow.record['appliedVersion'];
    fx.fake.calls.length = 0;
    await fx.invoke('launchd/configure', {
      target: { id: 'web' },
      input: { plainEnv: { LOG_LEVEL: 'warn' } },
    }, admin);
    expect(fx.fake.calls.some((c) => c.includes('bootout') || c.includes('bootstrap') || c.includes('kickstart'))).toBe(false);

    const snapPending = await fx.snapshot(admin);
    const pendingRow = snapPending.records.find((r) => r.id === 'web')!;
    expect(pendingRow.record['pendingApply']).toBe(true);
    expect(pendingRow.record['appliedVersion']).toBe(oldApplied);
    expect(pendingRow.record['version']).not.toBe(oldApplied);
    expect(pendingRow.operations).toContain('launchd/apply');

    // 4. Explicit `apply` runs bootout + bootstrap and clears pendingApply.
    fx.fake.calls.length = 0;
    await fx.invoke('launchd/apply', { target: { id: 'web' } }, admin);
    expect(fx.fake.calls).toContain('launchctl bootout gui/501/dev.ahpd.svc.web');
    expect(fx.fake.calls.some((c) => c.startsWith('launchctl bootstrap gui/501 '))).toBe(true);

    const snapApplied = await fx.snapshot(admin);
    const appliedRow = snapApplied.records.find((r) => r.id === 'web')!;
    expect(appliedRow.record['pendingApply']).toBe(false);
    expect(appliedRow.record['appliedVersion']).toBe(appliedRow.record['version']);

    // 5. Restart without pending edits uses `kickstart -k` directly; reload sends signal via `launchctl kill`.
    fx.fake.calls.length = 0;
    await fx.invoke('launchd/restart', { target: { id: 'web' } }, admin);
    expect(fx.fake.calls).toContain('launchctl kickstart -k gui/501/dev.ahpd.svc.web');
    await fx.invoke('launchd/reload', { target: { id: 'web' } }, admin);
    expect(fx.fake.calls).toContain('launchctl kill SIGHUP gui/501/dev.ahpd.svc.web');

    // 6. Stop runs bootout and clears appliedVersion so apply is no longer offered.
    await fx.invoke('launchd/stop', { target: { id: 'web' } }, admin);
    const snapStopped = await fx.snapshot(admin);
    const stoppedRow = snapStopped.records.find((r) => r.id === 'web')!;
    expect(stoppedRow.record['status']).toBe('stopped');
    expect(stoppedRow.record['appliedVersion']).toBeUndefined();
    expect(stoppedRow.operations).not.toContain('launchd/apply');
  } finally {
    await fx.close();
  }
});

it('renders vault exec wrapper, combined log file (3A), preserves unmanaged plist keys, validates schedules, and cleans up on remove', async () => {
  const fx = setupLaunchd({
    allowedUsers: ['softov'],
    remoteCommands: true,
    plainEnv: ['NODE_ENV'],
    bindings: new Set(['service:api host:shared_db']),
  });
  const admin = user('admin', ['service:get', 'service:put', 'service:delete', 'service:command', 'service:configure', 'service:control', 'service:logs']);

  try {
    await fx.invoke('launchd/create', {
      input: {
        name: 'api',
        exec: { argv: ['/usr/local/bin/node', 'dist/server.js'] },
        cwd: '/srv/api',
        env: {
          API_KEY: 'top-secret',
          DB_URL: { $secret: 'host:shared_db' },
        },
        plainEnv: { NODE_ENV: 'production' },
        schedule: { cron: '30 3 * * 1', runOnStart: true },
        stop: { timeoutSeconds: 15 },
      },
    }, admin);

    const plistPath = join(agentDir, 'dev.ahpd.svc.api.plist');
    const plistText = readFileSync(plistPath, 'utf8');
    expect(plistText).toContain('<string>/usr/local/bin/ahpd</string>');
    expect(plistText).toContain('<string>vault</string>');
    expect(plistText).toContain('<string>exec</string>');
    expect(plistText).toContain('<string>service:api</string>');
    expect(plistText).toContain('<string>API_KEY=host:service/api/env.API_KEY</string>');
    expect(plistText).toContain('<string>DB_URL=host:shared_db</string>');
    expect(plistText).not.toContain('top-secret');
    expect(plistText).toContain('<key>ExitTimeOut</key>\n\t<integer>15</integer>');
    expect(plistText).toContain('<key>StartCalendarInterval</key>');
    expect(plistText).toContain('<key>Minute</key>\n\t\t<integer>30</integer>');
    expect(plistText).toContain('<key>Hour</key>\n\t\t<integer>3</integer>');
    expect(plistText).toContain('<key>Weekday</key>\n\t\t<integer>1</integer>');

    // Decision 3A: single combined `<logDir>/api.log` for both StandardOutPath and StandardErrorPath.
    const expectedLog = join(logDir, 'api.log');
    expect(plistText).toContain(`<key>StandardOutPath</key>\n\t<string>${expectedLog}</string>`);
    expect(plistText).toContain(`<key>StandardErrorPath</key>\n\t<string>${expectedLog}</string>`);

    // Unmanaged plist keys (e.g. LimitLoadToSessionType, Nice) survive a configure edit.
    const withExtra = plistText.replace(
      '</dict>\n</plist>',
      '\t<key>LimitLoadToSessionType</key>\n\t<string>Aqua</string>\n\t<key>Nice</key>\n\t<integer>10</integer>\n</dict>\n</plist>',
    );
    writeFileSync(plistPath, withExtra);
    // Accept the unmanaged-key drift under service:command first.
    const snapDrift = await fx.snapshot(admin);
    expect(snapDrift.records[0]?.record['drifted']).toBe(true);
    expect(snapDrift.records[0]?.rowOperations?.find((o) => o.id === 'launchd/accept')?.grant).toBe('service:command');
    await fx.invoke('launchd/accept', { target: { id: 'api' }, input: { ifVersion: plistSha256(withExtra) } }, admin);

    await fx.invoke('launchd/configure', {
      target: { id: 'api' },
      input: { schedule: { interval: '5m' } },
    }, admin);
    const edited = readFileSync(plistPath, 'utf8');
    expect(edited).toContain('<key>LimitLoadToSessionType</key>\n\t<string>Aqua</string>');
    expect(edited).toContain('<key>Nice</key>\n\t<integer>10</integer>');
    expect(edited).toContain('<key>StartInterval</key>\n\t<integer>300</integer>');

    // Combined log file reads bounded lines (1-1000).
    writeFileSync(expectedLog, Array.from({ length: 1200 }, (_, i) => `line ${String(i + 1)}`).join('\n') + '\n');
    await fx.invoke('launchd/logs', { target: { id: 'api' }, input: { lines: 5000 } }, admin);
    expect(fx.vault.held.has('host:service/api/env.API_KEY')).toBe(true);

    // Remove cleans up plist, sidecar, and own secret (leaving shared binding untouched).
    await fx.invoke('launchd/remove', { target: { id: 'api' } }, admin);
    expect(existsSync(plistPath)).toBe(false);
    expect(fx.vault.held.has('host:service/api/env.API_KEY')).toBe(false);
  } finally {
    await fx.close();
  }
});

it('adopts a prefixed plist via accept with remoteCommands: false and blocks remote command edits for root too', async () => {
  const fx = setupLaunchd({ allowedUsers: ['softov'], remoteCommands: false });
  const rootCaller = user('root', ['*:*']);
  const cmdUser = user('cmdop', ['service:get', 'service:command']);
  const cfgUser = user('cfgop', ['service:get', 'service:configure']);

  try {
    // With remoteCommands: false, even root cannot create a service remotely.
    await expect(fx.invoke('launchd/create', {
      input: { name: 'web', exec: { argv: ['/bin/true'] } },
    }, rootCaller)).rejects.toThrow(/remoteCommands is false/);

    // Write a prefixed plist directly on disk (no sidecar yet).
    const initial = samplePlist('dev.ahpd.svc.web', ['/usr/local/bin/node', 'server.js'], '\t<key>KeepAlive</key>\n\t<false/>\n');
    writeFileSync(join(agentDir, 'dev.ahpd.svc.web.plist'), initial);
    // An unprefixed plist in the same folder is ignored completely.
    writeFileSync(join(agentDir, 'com.apple.other.plist'), samplePlist('com.apple.other', ['/bin/true']));

    const snap1 = await fx.snapshot(cmdUser);
    expect(snap1.records.map((r) => r.id)).toEqual(['web']);
    expect(snap1.records[0]?.record['drifted']).toBe(true);
    expect(snap1.records[0]?.rowOperations?.find((o) => o.id === 'launchd/accept')?.grant).toBe('service:command');

    // Configure-only role cannot adopt; service:command adopts even with remoteCommands: false!
    await expect(fx.invoke('launchd/accept', {
      target: { id: 'web' },
      input: { ifVersion: plistSha256(initial) },
    }, cfgUser)).rejects.toThrow();

    fx.fake.calls.length = 0;
    await fx.invoke('launchd/accept', {
      target: { id: 'web' },
      input: { ifVersion: plistSha256(initial) },
    }, cmdUser);
    expect(fx.fake.calls.some((c) => c.includes('bootout') || c.includes('bootstrap') || c.includes('kickstart'))).toBe(false);

    // Configure-only drift (`KeepAlive` changed on disk) can be accepted under `service:configure`.
    const cfgDrifted = initial.replace('<false/>', '<true/>');
    writeFileSync(join(agentDir, 'dev.ahpd.svc.web.plist'), cfgDrifted);
    const snap2 = await fx.snapshot(cfgUser);
    expect(snap2.records[0]?.record['drifted']).toBe(true);
    expect(snap2.records[0]?.rowOperations?.find((o) => o.id === 'launchd/accept')?.grant).toBe('service:configure');
    await fx.invoke('launchd/accept', {
      target: { id: 'web' },
      input: { ifVersion: plistSha256(cfgDrifted) },
    }, cfgUser);
  } finally {
    await fx.close();
  }
});

it('refuses unsupported launchd fields by name (4A), blocks plist injection across configure/update/setCommand, and round-trips XML chars plus % and $', async () => {
  const fx = setupLaunchd({
    allowedUsers: ['softov'],
    remoteCommands: true,
    plainEnv: ['SAFE_VAR'],
  });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control']);
  const cfgOnly = user('cfgop', ['service:get', 'service:configure']);

  try {
    await fx.invoke('launchd/create', {
      input: {
        name: 'web',
        exec: { argv: ['/usr/bin/printf', '100%', '%h', '$HOME', ']]> <key>Injected</key> & \'a\''] },
        cwd: '/srv/100%/%h/$HOME/a&b<c>]]>',
        plainEnv: { SAFE_VAR: ']]> <string>x</string> & "q" %h $HOME' },
      },
    }, admin);

    const plistPath = join(agentDir, 'dev.ahpd.svc.web.plist');
    const baseline = readFileSync(plistPath, 'utf8');

    // XML special chars are properly escaped and never inject tags; % and $ stay literal and round-trip cleanly.
    expect(baseline).not.toContain('<key>Injected</key>');
    expect(baseline).toContain('&lt;key&gt;Injected&lt;/key&gt;');
    expect(baseline).toContain(']]&gt;');
    const parsed = parseLaunchdPlist(baseline);
    expect(parsed.exec).toEqual({
      argv: ['/usr/bin/printf', '100%', '%h', '$HOME', ']]> <key>Injected</key> & \'a\''],
    });
    expect(parsed.cwd).toBe('/srv/100%/%h/$HOME/a&b<c>]]>');
    expect(parsed.plainEnv['SAFE_VAR']).toBe(']]> <string>x</string> & "q" %h $HOME');

    const assertUntouched = (): void => {
      expect(readFileSync(plistPath, 'utf8')).toBe(baseline);
    };

    // Decision 4A: unsupported launchd fields are refused by name without writing any file.
    const unsupportedCases: [Record<string, unknown>, RegExp][] = [
      [{ dependsOn: [{ name: 'db', condition: 'started' }] }, /dependsOn/],
      [{ memory: { alarm: 256 } }, /memory/],
      [{ schedule: { cron: '0 3 * * *', timezone: 'UTC' } }, /timezone/],
      [{ schedule: { cron: '0 9 * * 1-5' } }, /ranges, steps, or lists/],
      [{ schedule: { cron: '*/5 * * * *' } }, /ranges, steps, or lists/],
      [{ schedule: { cron: '0 9,18 * * *' } }, /ranges, steps, or lists/],
      [{ schedule: { cron: '@daily' } }, /macro/],
      [{ stop: { signal: 'HUP' } }, /stop\.signal/],
      [{ type: 'notify' }, /notify/],
      [{ reload: { argv: ['/bin/true'] } }, /reload\.argv/],
    ];
    for (const [patch, pattern] of unsupportedCases) {
      await expect(fx.invoke('launchd/update', {
        target: { id: 'web' },
        input: { name: 'web', exec: { argv: ['/bin/true'] }, ...patch },
      }, admin)).rejects.toThrow(pattern);
      assertUntouched();
    }

    // Injection payloads (newline, ]]>, <, &) across configure fields:
    // - newlines / control chars are refused and write nothing
    // - XML metacharacters in non-enum configure fields (plainEnv) are safely escaped, never injecting XML keys.
    const inject = '\n</string><key>ProgramArguments</key><array><string>/bin/sh</string></array><string>';
    const badConfigureCases: Record<string, unknown>[] = [
      { stop: { signal: `TERM${inject}` } },
      { stop: { signal: 'TERM]]><&' } },
      { reload: { signal: `HUP${inject}` } },
      { reload: { signal: 'HUP]]><&' } },
      { dependsOn: [{ name: `db${inject}`, condition: 'started' }] },
      { schedule: { cron: `0 3 * * *${inject}` } },
      { schedule: { cron: '0 3 * * *]]><&' } },
      { schedule: { interval: `5m${inject}` } },
      { schedule: { interval: '5m]]><&' } },
      { schedule: { cron: '0 3 * * *', timezone: `UTC${inject}` } },
      { plainEnv: { SAFE_VAR: `ok${inject}` } },
      { plainEnv: { SAFE_VAR: 'bad\rvalue' } },
      { plainEnv: { SAFE_VAR: 'bad\x00value' } },
    ];
    for (const bad of badConfigureCases) {
      await expect(fx.invoke('launchd/configure', { target: { id: 'web' }, input: bad }, cfgOnly)).rejects.toThrow();
      assertUntouched();
    }

    // Adding a new env key via configure is refused (needs service:command).
    await expect(fx.invoke('launchd/configure', {
      target: { id: 'web' },
      input: { env: { NEW_SECRET: 'x' } },
    }, cfgOnly)).rejects.toThrow(/configure cannot modify command fields/);
    assertUntouched();

    // Command fields with newline injection are refused through setCommand and update.
    await expect(fx.invoke('launchd/setCommand', {
      target: { id: 'web' },
      input: { cwd: `/srv/web${inject}` },
    }, admin)).rejects.toThrow();
    assertUntouched();

    // Plain XML metacharacters (`]]>`, `<`, `&`) in allowlisted `plainEnv` via `configure` are escaped safely!
    await fx.invoke('launchd/configure', {
      target: { id: 'web' },
      input: { plainEnv: { SAFE_VAR: 'a]]>b<key>Evil</key>&c' } },
    }, cfgOnly);
    const updatedXml = readFileSync(plistPath, 'utf8');
    expect(updatedXml).not.toContain('<key>Evil</key>');
    expect(parseLaunchdPlist(updatedXml).plainEnv['SAFE_VAR']).toBe('a]]>b<key>Evil</key>&c');
  } finally {
    await fx.close();
  }
});

it('renderer refuses control characters in every plist field and parser refuses binary plists and DTD entities', () => {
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
  expectInvalidParams(() => renderLaunchdPlist({ ...base, name: 'web\nbad' }, 'dev.ahpd.svc.', logDir, 'ahpd'));
  expectInvalidParams(() => renderLaunchdPlist({ ...base, cwd: '/tmp\rbad' }, 'dev.ahpd.svc.', logDir, 'ahpd'));
  expectInvalidParams(() => renderLaunchdPlist({ ...base, exec: { argv: ['/bin/echo', 'hi\x00there'] } }, 'dev.ahpd.svc.', logDir, 'ahpd'));
  expectInvalidParams(() => renderLaunchdPlist({ ...base, exec: { argv: ['/bin/echo', 'line1\nline2'] } }, 'dev.ahpd.svc.', logDir, 'ahpd'));
  expectInvalidParams(() => renderLaunchdPlist({ ...base, plainEnv: { K: 'v\x1b[31m' } }, 'dev.ahpd.svc.', logDir, 'ahpd'));
  expectInvalidParams(() => renderLaunchdPlist(base, 'dev.ahpd.svc.\n', logDir, 'ahpd'));
  expectInvalidParams(() => renderLaunchdPlist(base, 'dev.ahpd.svc.', '/tmp/logs\n', 'ahpd'));

  // Parser refuses binary plist magic and DTD entity declarations.
  expectInvalidParams(() => parseLaunchdPlist('bplist00\x00\x01'));
  expectInvalidParams(() => parseLaunchdPlist('<!DOCTYPE plist [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><plist version="1.0"><dict></dict></plist>'));
});

it('degrades to unreachable and refuses writes when launchctl gui domain is unavailable', async () => {
  const fake = makeFakeLaunchd();
  fake.reachable = false;
  writeFileSync(join(agentDir, 'dev.ahpd.svc.web.plist'), samplePlist('dev.ahpd.svc.web', ['/bin/true']));

  const fx = setupLaunchd({ allowedUsers: ['softov'], remoteCommands: true, fake });
  const admin = user('admin', ['service:get', 'service:put', 'service:command', 'service:configure', 'service:control']);
  try {
    const snap = await fx.snapshot(admin);
    expect(snap.records[0]?.record['status']).toBe('unreachable');
    expect(snap.records[0]?.operations).not.toContain('launchd/start');
    expect(snap.records[0]?.operations).not.toContain('launchd/stop');
    expect(snap.records[0]?.operations).not.toContain('launchd/apply');

    await expect(fx.invoke('launchd/create', {
      input: { name: 'newsvc', exec: { argv: ['/bin/true'] } },
    }, admin)).rejects.toThrow(/Could not find domain|unreachable/);
  } finally {
    await fx.close();
  }
});

it('refuses unsafe launchd.labelPrefix values at plugin load and kind creation', () => {
  const badPrefixes = ['', '../x', 'dev/ahpd.', 'dev\\ahpd.', 'dev..svc.', '.', 'dev ahpd.', 'dev\tahpd.', 'dev\nahpd.', 'dev\x00.'];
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
    expect(() => apply(host, { kinds: ['launchd'], launchd: { agentDir, logDir, labelPrefix: bad } }, { platform: 'darwin' })).toThrow(/launchd\.labelPrefix/);
    expect(() => createLaunchdKind({
      configDir: dir,
      options: { machine: 'm', plainEnv: [], remoteCommands: false, allowedUsers: [], changeLog: join(dir, 'c.jsonl'), checkEveryMs: 60_000 },
      currentOsUser: 'softov',
      agentDir,
      logDir,
      labelPrefix: bad,
    })).toThrow(/launchd\.labelPrefix/);
  }
});
