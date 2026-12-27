import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
  classifyUnitDrift,
  parseServiceUnit,
  renderServiceUnit,
  sha256,
  SYSTEMD_SYSTEM_CAPABILITIES,
  validateCapabilities,
  validateOsUser,
} from '../src/index.js';
import type { CommandResult, RunCommand } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

const require = createRequire(import.meta.url);
const helperPathInRepo = join(import.meta.dirname, '..', 'bin', 'ahpd-systemd-helper.cjs');
const helperMod = require(helperPathInRepo) as {
  DEFAULT_POLICY_PATH: string;
  MIN_SYSTEMD_VERSION: number;
  FIXED_CHILD_PATH: string;
  checkEnv: (env: Record<string, string | undefined>) => string[];
  verifyRootOnlyChain: (target: string, label: string, fsOps: unknown) => string[];
  loadPolicy: (policyPath: string, fsOps: unknown) => {
    unitDir: string;
    credentialsDir: string;
    prefix: string;
    allowedUsers: string[];
  };
  validateSystemUnitText: (
    name: string,
    unitText: string,
    policy: { unitDir: string; credentialsDir: string; prefix: string; allowedUsers: string[] },
    resolveUid: (u: string) => number | undefined,
  ) => void;
  validateTimerText: (
    name: string,
    timerText: string,
    policy: { unitDir: string; credentialsDir: string; prefix: string; allowedUsers: string[] },
  ) => void;
  runHelper: (
    argv: string[],
    opts?: {
      env?: Record<string, string | undefined>;
      fsOps?: unknown;
      execFn?: (cmd: string, args: string[], env: Record<string, string | undefined>) => CommandResult;
      resolveUid?: (u: string) => number | undefined;
      scriptPath?: string;
      execPath?: string;
      policyPath?: string;
      stdinBuffer?: Buffer;
    },
  ) => CommandResult;
};

let dir: string;
let closers: (() => Promise<void>)[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-systemd-sys-'));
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

/**
 * Create a fake `fsOps` wrapper that reports root-owned (`uid: 0`) safe modes for
 * test paths while preserving real `ENOENT`, `isDirectory`, `isFile`, and
 * `isSymbolicLink` behaviour for paths inside the test temp directory `dir`.
 */
function makeRootFsOps(
  overrides: Record<string, { uid?: number; mode?: number; isSymlink?: boolean; isDirectory?: boolean; isFile?: boolean }> = {},
  realFs = require('node:fs') as typeof import('node:fs'),
) {
  const normDir = dir.replace(/\\/gu, '/');
  return {
    ...realFs,
    lstatSync(p: string) {
      const norm = p.replace(/\\/gu, '/');
      const ov = overrides[norm];
      if (ov !== undefined) {
        const isSym = ov.isSymlink === true;
        const mode = ov.mode ?? (isSym ? 0o120777 : ov.isDirectory ? 0o40755 : 0o100755);
        const isDir = ov.isDirectory ?? (!isSym && (mode & 0o170000) === 0o040000);
        const isF = ov.isFile ?? (!isSym && !isDir);
        return {
          uid: ov.uid ?? 0,
          mode,
          isSymbolicLink: () => isSym,
          isDirectory: () => isDir,
          isFile: () => isF,
        };
      }
      if (norm === normDir || norm.startsWith(`${normDir}/`)) {
        const real = realFs.lstatSync(p);
        const isSym = real.isSymbolicLink();
        const isDir = real.isDirectory();
        const isF = real.isFile();
        // Normalize group/other write bits on test fixture dirs (and Windows fake modes) while keeping 0700 on cred subdirs.
        let mode = real.mode;
        if (process.platform === 'win32') {
          if (isSym) mode = 0o120777;
          else if (isDir) mode = /\/(?:var-lib-creds|sys-creds|creds)\/[^/]+$/u.test(norm) ? 0o40700 : 0o40755;
          else mode = 0o100600;
        } else if (isDir && !/\/(?:var-lib-creds|sys-creds|creds)\/[^/]+$/u.test(norm)) {
          mode = (mode & ~0o022) | 0o040000;
        } else if (isF && norm.endsWith('/systemd-helper.conf')) {
          mode = (mode & ~0o022) | 0o100000;
        }
        return {
          uid: 0,
          mode,
          isSymbolicLink: () => isSym,
          isDirectory: () => isDir,
          isFile: () => isF,
        };
      }
      // Virtual paths outside `dir` (e.g. `/usr/local/libexec/ahpd-systemd-helper`, `/etc/ahpd/...`, `/tmp`).
      return {
        uid: 0,
        mode: 0o40755,
        isSymbolicLink: () => false,
        isDirectory: () => true,
        isFile: () => false,
      };
    },
    realpathSync(p: string) {
      const norm = p.replace(/\\/gu, '/');
      if (norm === normDir || norm.startsWith(`${normDir}/`)) {
        return realFs.realpathSync(p);
      }
      return p;
    },
  };
}

describe('ahpd-systemd-helper self-contained security invariants', () => {
  it('is a single self-contained file with #!/usr/bin/node shebang and only node: built-in requires', () => {
    const src = readFileSync(helperPathInRepo, 'utf8');
    const firstLine = src.split(/\r?\n/u, 1)[0];
    expect(firstLine).toBe('#!/usr/bin/node');
    expect(firstLine).not.toContain('env node');

    const requires = [...src.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/gu)].map((m) => m[1]!);
    expect(requires.length).toBeGreaterThan(0);
    for (const mod of requires) {
      expect(mod.startsWith('node:'), `helper must import only node: built-ins, found ${mod}`).toBe(true);
    }
    expect(src).not.toMatch(/\bimport\s+.*from\s+['"]@ahpd\//u);
  });

  it('refuses startup if script, parent folder, process.execPath, policy file, or NODE_OPTIONS/NODE_PATH is unsafe, and reports each in check', () => {
    const policyFile = join(dir, 'systemd-helper.conf');
    const unitDir = join(dir, 'units');
    const credDir = join(dir, 'creds');
    mkdirSync(unitDir, { recursive: true });
    mkdirSync(credDir, { recursive: true });
    writeFileSync(
      policyFile,
      JSON.stringify({
        unitDir: unitDir.replace(/\\/gu, '/'),
        credentialsDir: credDir.replace(/\\/gu, '/'),
        prefix: 'ahpd-sys-',
        allowedUsers: ['svc-web'],
      }),
    );

    const scriptPath = '/usr/local/libexec/ahpd-systemd-helper';
    const execPath = '/usr/bin/node';
    const policyPath = '/etc/ahpd/systemd-helper.conf';
    const realFs = require('node:fs') as typeof import('node:fs');
    const policyText = readFileSync(policyFile, 'utf8');
    const mkFs = (overrides: Record<string, { uid?: number; mode?: number }> = {}) => ({
      ...makeRootFsOps(overrides, realFs),
      readFileSync: (p: string, enc: BufferEncoding) => (p === policyPath ? policyText : realFs.readFileSync(p, enc)),
    });
    const okExec = (cmd: string, args: string[]): CommandResult => {
      if (cmd === 'systemctl' && args[0] === '--version') return { code: 0, stdout: 'systemd 249 (249.11-0ubuntu3)\n', stderr: '' };
      if (cmd === 'systemctl' && args[0] === 'is-system-running') return { code: 0, stdout: 'running\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };

    // Baseline: all root-owned, clean env, systemd 249 (Ubuntu 22.04) -> check passes!
    const okRes = helperMod.runHelper(['check'], {
      env: { PATH: '/usr/bin:/bin' },
      fsOps: mkFs(),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(okRes.code).toBe(0);
    expect(JSON.parse(okRes.stdout)).toMatchObject({
      ok: true,
      version: '249',
      checks: { env: 'ok', script: 'ok', execPath: 'ok', policyFile: 'ok', policy: 'ok', systemd: 'ok' },
    });

    // 1. Helper script owned by non-root -> refused.
    const badScriptOwner = helperMod.runHelper(['systemctl', 'daemon-reload'], {
      env: {},
      fsOps: mkFs({ [scriptPath]: { uid: 1000, mode: 0o100755 } }),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(badScriptOwner.code).toBe(1);
    expect(badScriptOwner.stderr).toMatch(/helper script.*owned by uid 1000/i);

    // 2. Helper script group-writable -> refused.
    const badScriptMode = helperMod.runHelper(['check'], {
      env: {},
      fsOps: mkFs({ [scriptPath]: { uid: 0, mode: 0o100775 } }),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(badScriptMode.code).toBe(1);
    expect(JSON.parse(badScriptMode.stdout).checks.script).toMatch(/writable by non-root/i);

    // 3. Ancestor folder above helper script writable by non-root -> refused.
    const badAncestor = helperMod.runHelper(['systemctl', 'daemon-reload'], {
      env: {},
      fsOps: mkFs({ '/usr/local/libexec': { uid: 0, mode: 0o40775 } }),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(badAncestor.code).toBe(1);
    expect(badAncestor.stderr).toMatch(/\/usr\/local\/libexec.*writable by non-root/i);

    // 4. process.execPath owned by non-root (e.g. nvm in user home) -> refused.
    const nvmNode = '/home/ahpd/.nvm/versions/node/v22.0.0/bin/node';
    const badExec = helperMod.runHelper(['check'], {
      env: {},
      fsOps: mkFs({ [nvmNode]: { uid: 1000, mode: 0o100755 }, '/home/ahpd': { uid: 1000, mode: 0o40755 } }),
      execFn: okExec,
      scriptPath,
      execPath: nvmNode,
      policyPath,
    });
    expect(badExec.code).toBe(1);
    expect(JSON.parse(badExec.stdout).checks.execPath).toMatch(/owned by uid 1000/i);

    // 5. Policy file or its parent folder writable by non-root -> refused.
    const badPolicyDir = helperMod.runHelper(['check'], {
      env: {},
      fsOps: mkFs({ '/etc/ahpd': { uid: 0, mode: 0o40777 } }),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(badPolicyDir.code).toBe(1);
    expect(JSON.parse(badPolicyDir.stdout).checks.policyFile).toMatch(/writable by non-root/i);

    // 6. NODE_OPTIONS set -> refused.
    const badNodeOpts = helperMod.runHelper(['systemctl', 'daemon-reload'], {
      env: { NODE_OPTIONS: '--require /tmp/evil.js' },
      fsOps: mkFs(),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(badNodeOpts.code).toBe(1);
    expect(badNodeOpts.stderr).toMatch(/NODE_OPTIONS/i);

    // 7. NODE_PATH set -> refused.
    const badNodePath = helperMod.runHelper(['check'], {
      env: { NODE_PATH: '/tmp/evil' },
      fsOps: mkFs(),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(badNodePath.code).toBe(1);
    expect(JSON.parse(badNodePath.stdout).checks.env).toMatch(/NODE_PATH/i);

    // 8. systemd < 247 refused in check.
    const oldSystemd = helperMod.runHelper(['check'], {
      env: {},
      fsOps: mkFs(),
      execFn: (cmd, args) => (cmd === 'systemctl' && args[0] === '--version'
        ? { code: 0, stdout: 'systemd 245 (245.4)\n', stderr: '' }
        : okExec(cmd, args)),
      scriptPath,
      execPath,
      policyPath,
    });
    expect(oldSystemd.code).toBe(1);
    expect(oldSystemd.stderr).toMatch(/below minimum 247/i);
  });

  it('enforces strict allowlist on .service and .timer directives, pins unit references, refuses Group= and unknown keys', () => {
    const policy = {
      unitDir: '/etc/systemd/system',
      credentialsDir: '/var/lib/ahpd/credentials',
      prefix: 'ahpd-sys-',
      allowedUsers: ['svc-web'],
    };
    const uidMap: Record<string, number> = { 'svc-web': 1001, 'zero-alias': 0, root: 0, postgres: 112 };
    const resolveUid = (u: string) => uidMap[u];

    const validUnit = `[Unit]
Description=ahpd service web
After=network.target network-online.target ahpd-sys-db.service
Wants=ahpd-sys-db.service

[Service]
Type=simple
User=svc-web
LoadCredential=DB_URL:/var/lib/ahpd/credentials/web/DB_URL
ExecStart=/usr/bin/node /srv/web/server.js

[Install]
WantedBy=multi-user.target
`;
    expect(() => helperMod.validateSystemUnitText('web', validUnit, policy, resolveUid)).not.toThrow();

    const badUnits: [string, string][] = [
      ['User=root', validUnit.replace('User=svc-web', 'User=root')],
      ['numeric User=0', validUnit.replace('User=svc-web', 'User=0')],
      ['unlisted user', validUnit.replace('User=svc-web', 'User=postgres')],
      ['alias resolving to uid 0', validUnit.replace('User=svc-web', 'User=zero-alias')],
      ['missing User=', validUnit.replace('User=svc-web\n', '')],
      ['ExecStart=+ privileged prefix', validUnit.replace('ExecStart=/usr/bin/node', 'ExecStart=+/usr/bin/node')],
      ['ExecStart=! privileged prefix', validUnit.replace('ExecStart=/usr/bin/node', 'ExecStart=-!/usr/bin/node')],
      ['ExecStart backslash continuation + prefix', validUnit.replace('ExecStart=/usr/bin/node /srv/web/server.js', 'ExecStart=\\\n+/bin/sh -c X=1')],
      ['PermissionsStartOnly', `${validUnit}\n[Service]\nPermissionsStartOnly=yes\n`],
      ['AmbientCapabilities', validUnit.replace('Type=simple', 'Type=simple\nAmbientCapabilities=CAP_NET_BIND_SERVICE')],
      ['SupplementaryGroups', validUnit.replace('Type=simple', 'Type=simple\nSupplementaryGroups=sudo')],
      ['Group=root', validUnit.replace('Type=simple', 'Type=simple\nGroup=root')],
      ['Group=docker', validUnit.replace('Type=simple', 'Type=simple\nGroup=docker')],
      ['Group=shadow', validUnit.replace('Type=simple', 'Type=simple\nGroup=shadow')],
      ['Conflicts=ssh.service', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nConflicts=ssh.service')],
      ['OnFailure=other.service', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nOnFailure=other.service')],
      ['OnSuccess=other.service', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nOnSuccess=other.service')],
      ['PropagatesStopTo=other.service', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nPropagatesStopTo=other.service')],
      ['Upholds=other.service', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nUpholds=other.service')],
      ['After=ssh.service (unpinned)', validUnit.replace('After=network.target network-online.target ahpd-sys-db.service', 'After=ssh.service')],
      ['BindsTo=ssh.service (unpinned)', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nBindsTo=ssh.service')],
      ['Alias=ssh.service', validUnit.replace('WantedBy=multi-user.target', 'WantedBy=multi-user.target\nAlias=ssh.service')],
      ['Also=other.service', validUnit.replace('WantedBy=multi-user.target', 'WantedBy=multi-user.target\nAlso=other.service')],
      ['RequiredBy=sshd.service', validUnit.replace('WantedBy=multi-user.target', 'WantedBy=multi-user.target\nRequiredBy=sshd.service')],
      ['WantedBy=default.target (wrong target)', validUnit.replace('WantedBy=multi-user.target', 'WantedBy=default.target')],
      ['unknown key in [Unit]', validUnit.replace('Description=ahpd service web', 'Description=ahpd service web\nUnknownUnitKey=1')],
      ['unknown key in [Service]', validUnit.replace('Type=simple', 'Type=simple\nNice=5')],
      ['unknown key in [Install]', validUnit.replace('WantedBy=multi-user.target', 'WantedBy=multi-user.target\nDefaultInstance=foo')],
      ['unknown section [X-Custom]', `${validUnit}\n[X-Custom]\nFoo=bar\n`],
      ['LoadCredential path escape', validUnit.replace('/var/lib/ahpd/credentials/web/DB_URL', '/etc/shadow')],
      ['LoadCredential cross-service', validUnit.replace('/var/lib/ahpd/credentials/web/DB_URL', '/var/lib/ahpd/credentials/other/DB_URL')],
      ['LoadCredentialEncrypted forbidden', validUnit.replace('LoadCredential=', 'LoadCredentialEncrypted=')],
    ];
    for (const [label, text] of badUnits) {
      const testPolicy = label === 'alias resolving to uid 0'
        ? { ...policy, allowedUsers: ['svc-web', 'zero-alias'] }
        : policy;
      expect(() => helperMod.validateSystemUnitText('web', text, testPolicy, resolveUid), label).toThrow();
    }

    const validTimer = `[Unit]
Description=Timer for ahpd service web

[Timer]
Unit=ahpd-sys-web.service
OnCalendar=*-*-* 02:00:00
Persistent=true

[Install]
WantedBy=timers.target
`;
    expect(() => helperMod.validateTimerText('web', validTimer, policy)).not.toThrow();

    const badTimers: [string, string][] = [
      ['timer [Unit] Conflicts=ssh.service', validTimer.replace('Description=Timer for ahpd service web', 'Description=Timer for ahpd service web\nConflicts=ssh.service')],
      ['timer [Unit] After=ssh.service', validTimer.replace('Description=Timer for ahpd service web', 'Description=Timer for ahpd service web\nAfter=ssh.service')],
      ['timer [Unit] unknown key', validTimer.replace('Description=Timer for ahpd service web', 'Description=Timer for ahpd service web\nOnFailure=evil.service')],
      ['timer [Timer] wrong Unit=', validTimer.replace('Unit=ahpd-sys-web.service', 'Unit=ssh.service')],
      ['timer [Timer] unknown key', validTimer.replace('Persistent=true', 'Persistent=true\nWakeSystem=true')],
      ['timer [Install] Alias=', validTimer.replace('WantedBy=timers.target', 'WantedBy=timers.target\nAlias=foo.timer')],
      ['timer [Install] wrong WantedBy=', validTimer.replace('WantedBy=timers.target', 'WantedBy=multi-user.target')],
      ['timer unknown section', `${validTimer}\n[Service]\nExecStart=/bin/sh\n`],
    ];
    for (const [label, text] of badTimers) {
      expect(() => helperMod.validateTimerText('web', text, policy), label).toThrow();
    }
  });

  it('refuses symlinks, non-root credentialsDir/unitDir, and wrong cred-dir modes without writing outside credentialsDir', () => {
    const unitDir = join(dir, 'units');
    const credDir = join(dir, 'creds');
    const outsideDir = join(dir, 'outside');
    const policyFile = join(dir, 'systemd-helper.conf');
    mkdirSync(unitDir, { recursive: true });
    mkdirSync(credDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const outsideSecret = join(outsideDir, 'target.txt');
    writeFileSync(outsideSecret, 'original-outside-data');

    const normUnitDir = unitDir.replace(/\\/gu, '/');
    const normCredDir = credDir.replace(/\\/gu, '/');
    writeFileSync(policyFile, JSON.stringify({
      unitDir: normUnitDir,
      credentialsDir: normCredDir,
      prefix: 'ahpd-sys-',
      allowedUsers: ['svc-web'],
    }));

    const scriptPath = '/usr/local/libexec/ahpd-systemd-helper';
    const execPath = '/usr/bin/node';
    const policyPath = '/etc/ahpd/systemd-helper.conf';
    const realFs = require('node:fs') as typeof import('node:fs');
    const policyText = readFileSync(policyFile, 'utf8');
    const mkFs = (overrides: Record<string, { uid?: number; mode?: number; isSymlink?: boolean; isDirectory?: boolean; isFile?: boolean }> = {}) => ({
      ...makeRootFsOps(overrides, realFs),
      readFileSync: (p: string, enc: BufferEncoding) => (p === policyPath ? policyText : realFs.readFileSync(p, enc)),
    });
    const okExec = () => ({ code: 0, stdout: '', stderr: '' });

    // 1. credentialsDir owned by a non-root user -> refused on write-cred, nothing written.
    const nonRootCredDir = helperMod.runHelper(['write-cred', 'web', 'API_KEY'], {
      env: {},
      fsOps: mkFs({ [normCredDir]: { uid: 1000, mode: 0o40700, isDirectory: true } }),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
      stdinBuffer: Buffer.from('secret-value'),
    });
    expect(nonRootCredDir.code).toBe(1);
    expect(nonRootCredDir.stderr).toMatch(/owned by uid 1000/i);
    expect(existsSync(join(credDir, 'web', 'API_KEY'))).toBe(false);

    // 2. unitDir owned by non-root user -> refused on write-unit and remove-unit.
    const validUnit = `[Unit]
Description=ahpd service web

[Service]
Type=simple
User=svc-web
ExecStart=/usr/bin/node /srv/web/server.js

[Install]
WantedBy=multi-user.target
`;
    const nonRootUnitDir = helperMod.runHelper(['write-unit', 'web'], {
      env: {},
      fsOps: mkFs({ [normUnitDir]: { uid: 1000, mode: 0o40755, isDirectory: true } }),
      execFn: okExec,
      resolveUid: () => 1001,
      scriptPath,
      execPath,
      policyPath,
      stdinBuffer: Buffer.from(validUnit),
    });
    expect(nonRootUnitDir.code).toBe(1);
    expect(nonRootUnitDir.stderr).toMatch(/owned by uid 1000/i);
    expect(existsSync(join(unitDir, 'ahpd-sys-web.service'))).toBe(false);

    // 3. <credentialsDir>/<name> as a symlink to an outside directory -> refused, nothing written outside!
    const symSvcDir = join(credDir, 'symapp');
    const normSymSvcDir = symSvcDir.replace(/\\/gu, '/');
    let usedRealSymlink = false;
    if (process.platform !== 'win32') {
      symlinkSync(outsideDir, symSvcDir);
      usedRealSymlink = true;
    }
    const symDirOverrides = usedRealSymlink ? {} : { [normSymSvcDir]: { uid: 0, mode: 0o120777, isSymlink: true } };
    const symDirWrite = helperMod.runHelper(['write-cred', 'symapp', 'ESCAPED'], {
      env: {},
      fsOps: mkFs(symDirOverrides),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
      stdinBuffer: Buffer.from('pwned'),
    });
    expect(symDirWrite.code).toBe(1);
    expect(symDirWrite.stderr).toMatch(/must not be a symlink/i);
    expect(existsSync(join(outsideDir, 'ESCAPED'))).toBe(false);

    const symDirPrune = helperMod.runHelper(['prune-creds', 'symapp'], {
      env: {},
      fsOps: mkFs(symDirOverrides),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(symDirPrune.code).toBe(1);
    expect(symDirPrune.stderr).toMatch(/must not be a symlink/i);
    expect(readFileSync(outsideSecret, 'utf8')).toBe('original-outside-data');

    // 4. <credentialsDir>/<name> with wrong mode (0755 instead of 0700) -> refused.
    const badModeDir = join(credDir, 'badmode');
    mkdirSync(badModeDir, { mode: 0o755 });
    const badModeRes = helperMod.runHelper(['write-cred', 'badmode', 'K'], {
      env: {},
      fsOps: mkFs({ [badModeDir.replace(/\\/gu, '/')]: { uid: 0, mode: 0o40755, isDirectory: true } }),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
      stdinBuffer: Buffer.from('v'),
    });
    expect(badModeRes.code).toBe(1);
    expect(badModeRes.stderr).toMatch(/must be 0700/i);

    // 5. A credential file that is a symlink -> write-cred, remove-cred, and prune-creds ALL refuse and leave target untouched!
    const realSvcDir = join(credDir, 'web');
    mkdirSync(realSvcDir, { mode: 0o700 });
    const symCredFile = join(realSvcDir, 'API_KEY');
    const normSymCredFile = symCredFile.replace(/\\/gu, '/');
    let usedRealFileSymlink = false;
    if (process.platform !== 'win32') {
      symlinkSync(outsideSecret, symCredFile);
      usedRealFileSymlink = true;
    } else {
      writeFileSync(symCredFile, 'placeholder');
    }
    const symFileOverrides = usedRealFileSymlink ? {} : { [normSymCredFile]: { uid: 0, mode: 0o120777, isSymlink: true } };

    const symFileWrite = helperMod.runHelper(['write-cred', 'web', 'API_KEY'], {
      env: {},
      fsOps: mkFs(symFileOverrides),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
      stdinBuffer: Buffer.from('overwritten'),
    });
    expect(symFileWrite.code).toBe(1);
    expect(symFileWrite.stderr).toMatch(/refusing to write through symlink/i);
    expect(readFileSync(outsideSecret, 'utf8')).toBe('original-outside-data');

    const symFileRemove = helperMod.runHelper(['remove-cred', 'web', 'API_KEY'], {
      env: {},
      fsOps: mkFs(symFileOverrides),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(symFileRemove.code).toBe(1);
    expect(symFileRemove.stderr).toMatch(/refusing to delete symlink/i);
    expect(readFileSync(outsideSecret, 'utf8')).toBe('original-outside-data');

    const symFilePrune = helperMod.runHelper(['prune-creds', 'web'], {
      env: {},
      fsOps: mkFs(symFileOverrides),
      execFn: okExec,
      scriptPath,
      execPath,
      policyPath,
    });
    expect(symFilePrune.code).toBe(1);
    expect(symFilePrune.stderr).toMatch(/refusing to delete symlink/i);
    expect(readFileSync(outsideSecret, 'utf8')).toBe('original-outside-data');
  });

  it('sets a fixed PATH (/usr/sbin:/usr/bin:/sbin:/bin) for every child process regardless of caller PATH', () => {
    const unitDir = join(dir, 'units');
    const credDir = join(dir, 'creds');
    const policyFile = join(dir, 'systemd-helper.conf');
    mkdirSync(unitDir, { recursive: true });
    mkdirSync(credDir, { recursive: true });
    writeFileSync(policyFile, JSON.stringify({
      unitDir: unitDir.replace(/\\/gu, '/'),
      credentialsDir: credDir.replace(/\\/gu, '/'),
      prefix: 'ahpd-sys-',
      allowedUsers: ['svc-web'],
    }));

    const scriptPath = '/usr/local/libexec/ahpd-systemd-helper';
    const execPath = '/usr/bin/node';
    const policyPath = '/etc/ahpd/systemd-helper.conf';
    const realFs = require('node:fs') as typeof import('node:fs');
    const policyText = readFileSync(policyFile, 'utf8');
    const fsOps = {
      ...makeRootFsOps({}, realFs),
      readFileSync: (p: string, enc: BufferEncoding) => (p === policyPath ? policyText : realFs.readFileSync(p, enc)),
    };

    const seenCalls: { cmd: string; path: string | undefined }[] = [];
    const execFn = (cmd: string, args: string[], env: Record<string, string | undefined>): CommandResult => {
      seenCalls.push({ cmd, path: env.PATH });
      if (cmd === 'id') return { code: 0, stdout: '1001\n', stderr: '' };
      if (cmd === 'systemctl' && args[0] === '--version') return { code: 0, stdout: 'systemd 249\n', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };

    const validUnit = `[Unit]
Description=ahpd service web

[Service]
Type=simple
User=svc-web
ExecStart=/usr/bin/node /srv/web/server.js

[Install]
WantedBy=multi-user.target
`;
    const res = helperMod.runHelper(['write-unit', 'web'], {
      env: { PATH: '/tmp/evil:/home/ahpd/bin' },
      fsOps,
      execFn,
      scriptPath,
      execPath,
      policyPath,
      stdinBuffer: Buffer.from(validUnit),
    });
    expect(res.code).toBe(0);
    expect(seenCalls.map((c) => c.cmd)).toEqual(['id', 'systemctl']);
    for (const c of seenCalls) {
      expect(c.path).toBe('/usr/sbin:/usr/bin:/sbin:/bin');
    }
  });
});

describe('strict allowedUsers policy fix across all kinds', () => {
  it('refuses unlisted non-root OS users, numeric UIDs, and root even when supportsUser is true', () => {
    expect(() => validateOsUser('root', ['root', 'svc-web'])).toThrow(/never allowed/i);
    expect(() => validateOsUser('0', ['0', 'svc-web'])).toThrow(/POSIX username/i);
    expect(() => validateOsUser('1000', ['1000'])).toThrow(/POSIX username/i);
    expect(() => validateOsUser('postgres', ['svc-web'])).toThrow(/refused unless listed in allowedUsers/i);
    expect(validateOsUser('svc-web', ['svc-web'])).toBe('svc-web');

    // Verify `validateCapabilities` closes the old policy.ts:297 gap for any kind with supportsUser: true.
    expect(() => validateCapabilities(
      { name: 'app', exec: { argv: ['/usr/bin/node'] }, user: 'postgres' },
      SYSTEMD_SYSTEM_CAPABILITIES,
      'systemd-system',
      { machine: 'vps', plainEnv: [], remoteCommands: true, allowedUsers: ['svc-web'], changeLog: join(dir, 'log'), checkEveryMs: 60_000 },
      'ahpd',
    )).toThrow(/refused unless listed in allowedUsers/i);
  });
});

describe('systemd-system kind end-to-end with LoadCredential= and helper', () => {
  it('stays off by default on Linux, leaves systemd --user unchanged, and enforces manifest readOnly markers', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      ahpd: {
        contracts: { kinds: string[] };
        optionsSchema: { properties: Record<string, Record<string, unknown>> };
      };
    };
    expect(pkg.ahpd.contracts.kinds).toContain('systemd-system');
    const sysProps = pkg.ahpd.optionsSchema.properties['systemdSystem']?.['properties'] as Record<string, Record<string, unknown>>;
    for (const k of ['unitDir', 'credentialsDir', 'prefix', 'helperPath']) {
      expect(sysProps[k]?.['readOnly'], `systemdSystem.${k} must be readOnly`).toBe(true);
    }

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
    apply(p.host, {}, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      runCommand: async () => ({ code: 0, stdout: '', stderr: '' }),
    });
    const folded = foldHostOptions({ path: dir, agents: [] }, [p.contribution]);
    expect(folded.problems).toEqual([]);
    closers.push(async () => { for (const c of folded.options.closers ?? []) await c.close(); });
    const chan = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const kinds = chan.channel.kinds!() as Record<string, unknown>;
    expect(Object.keys(kinds)).toEqual(['systemd']);
  });

  it('creates, syncs LoadCredential= via stdin, prunes removed secrets, re-checks bindings on start, refuses exec actions/health/file-delivery, and reports journalctl permissions clearly', async () => {
    const unitDir = join(dir, 'etc-systemd-system');
    const credDir = join(dir, 'var-lib-creds');
    const policyFile = join(dir, 'systemd-helper.conf');
    mkdirSync(unitDir, { recursive: true });
    mkdirSync(credDir, { recursive: true });
    const normUnitDir = unitDir.replace(/\\/gu, '/');
    const normCredDir = credDir.replace(/\\/gu, '/');
    writeFileSync(policyFile, JSON.stringify({
      unitDir: normUnitDir,
      credentialsDir: normCredDir,
      prefix: 'ahpd-sys-',
      allowedUsers: ['svc-web'],
    }));

    const vaultMap = new Map<string, string>([['host:db_url', 'postgres://prod-secret-value']]);
    const vault: Vault = {
      get: async (k) => vaultMap.get(k),
      set: async (k, v) => { vaultMap.set(k, v); },
      delete: async (k) => vaultMap.delete(k),
      list: async () => [...vaultMap.keys()],
    };
    const allowedBindings = new Set<string>(['service:web|host:db_url']);
    const helperCalls: { argv: string[]; hasStdin: boolean }[] = [];
    const systemctlLog: string[][] = [];
    let journalDenied = false;

    const realFs = require('node:fs') as typeof import('node:fs');
    const runCommand: RunCommand = async (cmd, argv, stdin) => {
      if (cmd === 'sudo' && argv[0] === '-n') {
        const helperArgs = argv.slice(2);
        helperCalls.push({ argv: helperArgs, hasStdin: stdin !== undefined });
        return helperMod.runHelper(helperArgs, {
          env: { PATH: '/usr/bin:/bin' },
          fsOps: makeRootFsOps({}, realFs),
          execFn: (c, a) => {
            if (c === 'systemctl' && a[0] === '--version') return { code: 0, stdout: 'systemd 249\n', stderr: '' };
            if (c === 'systemctl' && a[0] === 'is-system-running') return { code: 0, stdout: 'running\n', stderr: '' };
            if (c === 'systemctl') systemctlLog.push(a);
            return { code: 0, stdout: '', stderr: '' };
          },
          resolveUid: (u) => (u === 'svc-web' ? 1001 : undefined),
          scriptPath: '/usr/local/libexec/ahpd-systemd-helper',
          execPath: '/usr/bin/node',
          policyPath: policyFile.replace(/\\/gu, '/'),
          stdinBuffer: stdin === undefined ? Buffer.alloc(0) : Buffer.isBuffer(stdin) ? stdin : Buffer.from(stdin, 'utf8'),
        });
      }
      if (cmd === 'systemctl' && argv[0] === 'show') {
        return {
          code: 0,
          stdout: 'Id=ahpd-sys-web.service\nActiveState=inactive\nSubState=dead\nMainPID=0\nNRestarts=0\nType=simple\n',
          stderr: '',
        };
      }
      if (cmd === 'journalctl') {
        if (journalDenied) {
          return { code: 1, stdout: '', stderr: 'Hint: You are currently not seeing messages from other users and the system.\nNo journal files were opened due to insufficient permissions.\n' };
        }
        return { code: 0, stdout: '2026-12-26T21:00:00Z vps web[123]: ready\n', stderr: '' };
      }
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
    const p = pluginHost('services', ctx, {
      grants: ['operation:invoke'],
      vault: () => vault,
      vaultBindingAllows: async (label, secret) => allowedBindings.has(`${label}|${secret}`),
    });
    apply(p.host, {
      kinds: ['systemd-system'],
      allowedUsers: ['svc-web'],
      remoteCommands: true,
      plainEnv: ['NODE_ENV'],
      systemdSystem: {
        unitDir: normUnitDir,
        credentialsDir: normCredDir,
        prefix: 'ahpd-sys-',
        helperPath: '/usr/local/libexec/ahpd-systemd-helper',
      },
    }, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      runCommand,
    });

    const folded = foldHostOptions(
      { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } }, vault },
      [p.contribution],
    );
    expect(folded.problems).toEqual([]);
    closers.push(async () => { for (const c of folded.options.closers ?? []) await c.close(); });

    const op = invokeOperation({
      channels: () => pluginOperationChannels(folded.options.channels),
      check: () => {},
    });
    const admin = user('alice', ['service:get', 'service:put', 'service:delete', 'service:command', 'service:configure', 'service:control', 'service:logs']);

    // 1. Refuses exec actions, exec health probes, and settings.deliver.file (Decision 6A).
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/create',
      input: {
        name: 'bad1',
        user: 'svc-web',
        exec: { argv: ['/usr/bin/node', '/srv/app.js'] },
        actions: [{ id: 'migrate', exec: { argv: ['/usr/bin/node', 'migrate.js'] }, grant: 'service:action' }],
      },
    }, admin, 'c1')).rejects.toThrow(/does not support exec row actions/i);

    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/create',
      input: {
        name: 'bad2',
        user: 'svc-web',
        exec: { argv: ['/usr/bin/node', '/srv/app.js'] },
        health: { readiness: { kind: 'exec', argv: ['/usr/bin/true'] } },
      },
    }, admin, 'c1')).rejects.toThrow(/does not support exec health checks/i);

    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/create',
      input: {
        name: 'bad3',
        user: 'svc-web',
        exec: { argv: ['/usr/bin/node', '/srv/app.js'] },
        settings: { deliver: { file: '/tmp/app.json', format: 'json' } },
      },
    }, admin, 'c1')).rejects.toThrow(/does not support settings\.deliver\.file/i);

    // 2. Create a valid cross-user service with own secret + bound shared secret + http health check.
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/create',
      input: {
        name: 'web',
        user: 'svc-web',
        exec: { argv: ['/usr/bin/node', '/srv/web/server.js'] },
        plainEnv: { NODE_ENV: 'production' },
        env: {
          API_KEY: 'own-secret-api-key',
          DB_URL: { $secret: 'host:db_url' },
        },
        boot: true,
        health: { readiness: { kind: 'http', url: 'http://127.0.0.1:3000/healthz' } },
      },
    }, admin, 'c1');

    const unitText = readFileSync(join(unitDir, 'ahpd-sys-web.service'), 'utf8');
    expect(unitText).toContain('User=svc-web');
    expect(unitText).toContain(`LoadCredential=API_KEY:${normCredDir}/web/API_KEY`);
    expect(unitText).toContain(`LoadCredential=DB_URL:${normCredDir}/web/DB_URL`);
    expect(unitText).toContain('ExecStart=/usr/bin/node /srv/web/server.js');
    expect(unitText).toContain('WantedBy=multi-user.target');
    expect(unitText).not.toContain('vault exec');

    // Secret files written via stdin (never in argv or change log!), mode 0600 inside mode 0700 dir.
    expect(readFileSync(join(credDir, 'web', 'API_KEY'), 'utf8')).toBe('own-secret-api-key');
    expect(readFileSync(join(credDir, 'web', 'DB_URL'), 'utf8')).toBe('postgres://prod-secret-value');
    if (process.platform !== 'win32') {
      expect(statSync(join(credDir, 'web')).mode & 0o777).toBe(0o700);
      expect(statSync(join(credDir, 'web', 'API_KEY')).mode & 0o777).toBe(0o600);
    }
    for (const c of helperCalls) {
      expect(c.argv.join(' ')).not.toContain('own-secret-api-key');
      expect(c.argv.join(' ')).not.toContain('postgres://prod-secret-value');
    }
    const changeLogText = readFileSync(join(dir, 'services', 'changes.jsonl'), 'utf8');
    expect(changeLogText).not.toContain('own-secret-api-key');
    expect(changeLogText).not.toContain('postgres://prod-secret-value');

    // 3. Removing a secret on `configure` deletes its credential file on disk.
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/configure',
      target: { id: 'web' },
      input: { env: { DB_URL: { $secret: 'host:db_url' } } },
    }, admin, 'c1');
    expect(existsSync(join(credDir, 'web', 'API_KEY'))).toBe(false);
    expect(existsSync(join(credDir, 'web', 'DB_URL'))).toBe(true);

    // 4. Unbinding shared secret causes `start` to fail closed.
    allowedBindings.clear();
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/start',
      target: { id: 'web' },
    }, admin, 'c1')).rejects.toThrow(/not bound to service:web.*ahpd vault bind/i);

    // Re-binding allows `start`.
    allowedBindings.add('service:web|host:db_url');
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/start',
      target: { id: 'web' },
    }, admin, 'c1');
    expect(systemctlLog).toContainEqual(['start', 'ahpd-sys-web.service']);

    // 5. journalctl permission denied reports clear systemd-journal/adm message.
    journalDenied = true;
    const logRes = await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/logs',
      target: { id: 'web' },
      input: { lines: 20 },
    }, admin, 'c1') as { process: string };
    await new Promise((r) => setTimeout(r, 30));
    const procChan = folded.options.channels!['x-ahpd-processes'] as ServedChannel;
    const logSnap = await procChan.channel.snapshot(logRes.process, admin, 'c1') as {
      process?: { lifecycle?: string; error?: string };
    };
    expect(logSnap.process?.lifecycle).toBe('failed');
    expect(logSnap.process?.error).toMatch(/systemd-journal.*adm.*every system log/i);

    // 6. Removing the service cleans up unit and credential directory.
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/remove',
      target: { id: 'web' },
    }, admin, 'c1');
    expect(existsSync(join(unitDir, 'ahpd-sys-web.service'))).toBe(false);
    expect(existsSync(join(credDir, 'web'))).toBe(false);
  });

  it('detects User= and LoadCredential= drift as service:command', () => {
    const base = renderServiceUnit(
      { name: 'web', user: 'svc-web', exec: { argv: ['/usr/bin/node', '/srv/app.js'] }, env: { DB_URL: { $secret: 'host:db_url' } } },
      'ahpd-sys-',
      'ahpd',
      undefined,
      undefined,
      { scope: 'system', credentialsDir: '/var/lib/ahpd/credentials' },
    );
    const parsedBase = parseServiceUnit(base, 'ahpd-sys-');
    const sidecar = {
      version: 1 as const,
      acceptedRevision: 'old-rev',
      acceptedUnit: parsedBase,
      record: { name: 'web', user: 'svc-web', exec: { argv: ['/usr/bin/node', '/srv/app.js'] } },
    };

    const editedUser = base.replace('User=svc-web', 'User=svc-other');
    const userDrift = classifyUnitDrift(editedUser, parseServiceUnit(editedUser, 'ahpd-sys-'), sidecar);
    expect(userDrift.drifted).toBe(true);
    expect(userDrift.fields).toContain('user');
    expect(userDrift.requiredGrant).toBe('service:command');

    const editedCred = base.replace('/var/lib/ahpd/credentials/web/DB_URL', '/etc/shadow');
    const credDrift = classifyUnitDrift(editedCred, parseServiceUnit(editedCred, 'ahpd-sys-'), sidecar);
    expect(credDrift.drifted).toBe(true);
    expect(credDrift.fields).toContain('env');
    expect(credDrift.requiredGrant).toBe('service:command');
  });

  it('enforces remoteCommands: false, supports disk-first accept for allowed users (refusing unlisted/root), and refuses sibling systemd row collisions', async () => {
    const userUnitDir = join(dir, 'user-units');
    const sysUnitDir = join(dir, 'sys-units');
    const credDir = join(dir, 'sys-creds');
    const policyFile = join(dir, 'systemd-helper.conf');
    mkdirSync(userUnitDir, { recursive: true });
    mkdirSync(sysUnitDir, { recursive: true });
    mkdirSync(credDir, { recursive: true });
    const normSysUnitDir = sysUnitDir.replace(/\\/gu, '/');
    const normCredDir = credDir.replace(/\\/gu, '/');
    writeFileSync(policyFile, JSON.stringify({
      unitDir: normSysUnitDir,
      credentialsDir: normCredDir,
      prefix: 'ahpd-sys-',
      allowedUsers: ['svc-web'],
    }));

    // Existing user-scope unit named `shared` (will collide with systemd-system/create `shared`).
    writeFileSync(join(userUnitDir, 'ahpd-shared.service'), `[Unit]
Description=user service shared

[Service]
Type=simple
ExecStart=/usr/bin/node /srv/shared.js
`);

    // Hand-written system unit for disk-first adoption under remoteCommands: false.
    const handWritten = `[Unit]
Description=hand written api

[Service]
Type=simple
User=svc-web
ExecStart=/usr/bin/node /srv/api/server.js

[Install]
WantedBy=multi-user.target
`;
    writeFileSync(join(sysUnitDir, 'ahpd-sys-api.service'), handWritten);

    // Hand-written system unit with unlisted user — must be refused on accept.
    const rogueUnit = handWritten.replace('User=svc-web', 'User=postgres');
    writeFileSync(join(sysUnitDir, 'ahpd-sys-rogue.service'), rogueUnit);

    const realFs = require('node:fs') as typeof import('node:fs');
    const runCommand: RunCommand = async (cmd, argv, stdin) => {
      if (cmd === 'sudo' && argv[0] === '-n') {
        return helperMod.runHelper(argv.slice(2), {
          env: { PATH: '/usr/bin:/bin' },
          fsOps: makeRootFsOps({}, realFs),
          execFn: (c, a) => {
            if (c === 'systemctl' && a[0] === '--version') return { code: 0, stdout: 'systemd 249\n', stderr: '' };
            if (c === 'systemctl' && a[0] === 'is-system-running') return { code: 0, stdout: 'running\n', stderr: '' };
            return { code: 0, stdout: '', stderr: '' };
          },
          resolveUid: (u) => (u === 'svc-web' ? 1001 : undefined),
          scriptPath: '/usr/local/libexec/ahpd-systemd-helper',
          execPath: '/usr/bin/node',
          policyPath: policyFile.replace(/\\/gu, '/'),
          stdinBuffer: stdin === undefined ? Buffer.alloc(0) : Buffer.isBuffer(stdin) ? stdin : Buffer.from(stdin, 'utf8'),
        });
      }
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
    const p = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(p.host, {
      kinds: ['systemd', 'systemd-system'],
      allowedUsers: ['ahpd', 'svc-web'],
      remoteCommands: false,
      systemd: { unitDir: userUnitDir, prefix: 'ahpd-' },
      systemdSystem: {
        unitDir: normSysUnitDir,
        credentialsDir: normCredDir,
        prefix: 'ahpd-sys-',
        helperPath: '/usr/local/libexec/ahpd-systemd-helper',
      },
    }, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      runCommand,
    });

    const folded = foldHostOptions(
      { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
      [p.contribution],
    );
    expect(folded.problems).toEqual([]);
    closers.push(async () => { for (const c of folded.options.closers ?? []) await c.close(); });

    const op = invokeOperation({
      channels: () => pluginOperationChannels(folded.options.channels),
      check: () => {},
    });
    const rootPrincipal: Principal = { id: 'root', roles: ['root'], can: () => true };

    // 1. remoteCommands: false blocks create even for root.
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/create',
      input: { name: 'fresh', user: 'svc-web', exec: { argv: ['/usr/bin/node', '/srv/fresh.js'] } },
    }, rootPrincipal, 'c1')).rejects.toThrow(/remoteCommands/i);

    // 2. Snapshot sees drifted hand-written units with row-level `accept` operation.
    const chan = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const snap = await chan.channel.snapshot('x-ahpd-services://', rootPrincipal, 'c1') as {
      records?: { id: string; record: Record<string, unknown>; rowOperations?: { id: string; grant: string }[] }[];
    };
    const apiRow = snap.records?.find((r) => r.id === 'api');
    expect(apiRow).toBeDefined();
    expect(apiRow!.record['drifted']).toBe(true);
    expect(apiRow!.rowOperations?.find((o) => o.id === 'systemd-system/accept')?.grant).toBe('service:command');

    // 3. Accepting `api` succeeds even with remoteCommands: false.
    await op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/accept',
      target: { id: 'api' },
      input: { ifVersion: sha256(handWritten) },
    }, rootPrincipal, 'c1');

    // 4. Accepting `rogue` (User=postgres, not in allowedUsers) is refused.
    const rogueRow = snap.records?.find((r) => r.id === 'rogue');
    expect(rogueRow?.record['drifted']).toBe(true);
    await expect(op.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/accept',
      target: { id: 'rogue' },
      input: { ifVersion: sha256(rogueUnit) },
    }, rootPrincipal, 'c1')).rejects.toThrow(/allowedUsers/i);

    // 5. Even with remoteCommands: true, colliding with a sibling `systemd` row name is refused.
    const p2 = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    apply(p2.host, {
      kinds: ['systemd', 'systemd-system'],
      allowedUsers: ['ahpd', 'svc-web'],
      remoteCommands: true,
      systemd: { unitDir: userUnitDir, prefix: 'ahpd-' },
      systemdSystem: {
        unitDir: normSysUnitDir,
        credentialsDir: normCredDir,
        prefix: 'ahpd-sys-',
        helperPath: '/usr/local/libexec/ahpd-systemd-helper',
      },
    }, {
      platform: 'linux',
      currentOsUser: 'ahpd',
      runCommand,
    });
    const folded2 = foldHostOptions(
      { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
      [p2.contribution],
    );
    closers.push(async () => { for (const c of folded2.options.closers ?? []) await c.close(); });
    const op2 = invokeOperation({
      channels: () => pluginOperationChannels(folded2.options.channels),
      check: () => {},
    });
    await expect(op2.handle({
      channel: 'x-ahpd-services://',
      operationId: 'systemd-system/create',
      input: { name: 'shared', user: 'svc-web', exec: { argv: ['/usr/bin/node', '/srv/shared.js'] } },
    }, rootPrincipal, 'c1')).rejects.toThrow(/already used by another systemd kind on this host/i);
  });
});
