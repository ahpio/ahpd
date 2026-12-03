import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { certThumbprint } from '@ahpio/sandbox-runtime';
import { clearFolder } from '../../../tools/holders.ts';
import { hostSandboxPlace, sandboxSettingsOf } from '../src/sandbox.js';
import { createSandboxCa, sandboxCaPaths, terminates, type Run, type SandboxCaDeps } from '../src/sandboxca.js';

/*
 * The host's CA and its OS trust, against a store each test makes of its own:
 * `run` is replaced by a fake of the platform's trust commands, and the Linux
 * trust folder is a temporary one, so nothing here reaches the machine's own
 * store.
 */

const folders: string[] = [];
afterEach(() => {
  for (const one of folders.splice(0)) clearFolder(one);
});
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-sandboxca-'));
  folders.push(dir);
  return dir;
};

const TERMINATING = { enabled: 'on', 'advanced.runtime': { credentials: { github: {} } } } as const;

interface Fake {
  deps: SandboxCaDeps;
  /** The commands run, in order, as `program arg arg`. */
  calls: string[];
  /** The certificates the fake store trusts, by thumbprint. */
  store: Set<string>;
  /** The programs that fail, by name. */
  failing: Set<string>;
  configDir: string;
  trustDir: string;
}

const fake = (platform: NodeJS.Platform, more: Partial<SandboxCaDeps> = {}): Fake => {
  const configDir = temp();
  const trustDir = join(temp(), 'trust');
  const calls: string[] = [];
  const store = new Set<string>();
  const failing = new Set<string>();
  const fileThumb = (path: string): string => certThumbprint(readFileSync(path, 'utf8'));
  const run: Run = async (command, args) => {
    calls.push([command, ...args].join(' '));
    if (failing.has(command)) return { code: 1, out: `${command} refused` };
    const last = args[args.length - 1] ?? '';
    if (command === 'security' && args[0] === 'add-trusted-cert') store.add(fileThumb(last));
    else if (command === 'security' && args[0] === 'verify-cert') return { code: store.has(fileThumb(args[2] ?? '')) ? 0 : 1, out: '' };
    else if (command === 'security' && args[0] === 'remove-trusted-cert') return { code: store.delete(fileThumb(last)) ? 0 : 1, out: '' };
    else if (command === 'certutil' && args[1] === '-addstore') store.add(fileThumb(last));
    else if (command === 'certutil' && args[1] === '-store') return { code: store.has(last) ? 0 : 1, out: '' };
    else if (command === 'certutil' && args[1] === '-delstore') return { code: store.delete(last) ? 0 : 1, out: '' };
    return { code: 0, out: '' };
  };
  const deps: SandboxCaDeps = { configDir, platform, root: platform === 'linux', home: join(configDir, 'home'), linuxTrustDir: trustDir, run, now: () => Date.now(), ...more };
  return { deps, calls, store, failing, configDir, trustDir };
};

it('keeps the CA in the configuration folder owner-only, and makes it once', async () => {
  const f = fake('linux');
  const ca = createSandboxCa(f.deps);
  const first = await ca.ensure();
  const { certPath, keyPath } = sandboxCaPaths(f.configDir);
  expect(first).toEqual({ certPath, keyPath });
  const cert = readFileSync(first.certPath, 'utf8');
  await ca.ensure();
  expect(readFileSync(first.certPath, 'utf8')).toBe(cert);
  if (process.platform !== 'win32') {
    expect(statSync(first.keyPath).mode & 0o077).toBe(0);
    expect(statSync(sandboxCaPaths(f.configDir).dir).mode & 0o077).toBe(0);
  }
});

it('puts the CA in the settings of a chat that terminates, over the paths in advanced.runtime, and the key in denyRead', () => {
  const configDir = temp();
  const place = { ...hostSandboxPlace('ahp-chat:/one', configDir), home: '/home/me', platform: 'linux' as const };
  const paths = sandboxCaPaths(configDir);
  const settings = sandboxSettingsOf(
    { enabled: 'on', 'advanced.runtime': { network: { tlsTerminate: { caCertPath: '/other.pem', caKeyPath: '/other-key.pem', hosts: ['a.test'] } } } },
    place, '/work', '/tmp/s.json',
  ) as { network: { tlsTerminate: Record<string, unknown> }; filesystem: { denyRead: string[] } };
  expect(settings.network.tlsTerminate).toMatchObject({ caCertPath: paths.certPath, caKeyPath: paths.keyPath, hosts: ['a.test'] });
  expect(settings.filesystem.denyRead).toContain(paths.keyPath);
  const plain = sandboxSettingsOf({ enabled: 'on' }, place, '/work', '/tmp/s.json') as { network: { tlsTerminate?: unknown } };
  expect(plain.network.tlsTerminate).toBeUndefined();
});

it('asks for termination by network.tlsTerminate or credentials only', () => {
  expect(terminates({ enabled: 'on' })).toBe(false);
  expect(terminates({ enabled: 'on', 'advanced.runtime': { network: { allowedDomains: [] } } })).toBe(false);
  expect(terminates({ enabled: 'on', 'advanced.runtime': { network: { tlsTerminate: {} } } })).toBe(true);
  expect(terminates(TERMINATING)).toBe(true);
});

it('says each state of the status', async () => {
  const f = fake('linux');
  const ca = createSandboxCa(f.deps);
  expect((await ca.status({ enabled: 'on' }, false)).state).toBe('notRequired');
  expect((await ca.status({ ...TERMINATING, enabled: 'off' }, false)).state).toBe('notRequired');
  expect(await ca.status(TERMINATING, true)).toMatchObject({ scopeId: 'host', state: 'unsupported', canInstall: false });
  expect((await ca.status({ ...TERMINATING, allowNetwork: true }, false)).state).toBe('unsupported');
  expect((await createSandboxCa(fake('linux', { bun: '1.3.0' }).deps).status(TERMINATING, false)).state).toBe('unsupported');
  expect(await ca.status(TERMINATING, false)).toMatchObject({ state: 'notInstalled', canInstall: true, requiresRotation: false });
  await ca.install();
  // Two chats of one scope say the same.
  expect(await ca.status(TERMINATING, false)).toMatchObject({ scopeId: 'host', state: 'installed', requiresRotation: false });
  expect(await ca.status({ ...TERMINATING, 'advanced.runtime': { credentials: { other: {} } } }, false)).toMatchObject({ scopeId: 'host', state: 'installed' });
  expect((await createSandboxCa(fake('linux', { root: false }).deps).status(TERMINATING, false)).canInstall).toBe(false);
});

it('says a CA ending within 30 days needs rotation, and a broken pair does too', async () => {
  const soon = fake('linux', { now: () => Date.now() + 10 * 365 * 86_400_000 });
  const late = createSandboxCa(soon.deps);
  await late.install();
  expect((await late.status(TERMINATING, false)).requiresRotation).toBe(true);

  const broken = fake('linux');
  const paths = sandboxCaPaths(broken.configDir);
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.certPath, 'not a certificate');
  writeFileSync(paths.keyPath, 'not a key');
  expect(await createSandboxCa(broken.deps).status(TERMINATING, false)).toMatchObject({ state: 'notInstalled', requiresRotation: true });
});

it('installs, rotates and removes on Linux, as root, in the trust folder', async () => {
  const f = fake('linux');
  const ca = createSandboxCa(f.deps);
  await ca.install();
  const file = join(f.trustDir, 'ahpd-sandbox-ca.crt');
  const paths = sandboxCaPaths(f.configDir);
  expect(readFileSync(file, 'utf8')).toBe(readFileSync(paths.certPath, 'utf8'));
  expect(f.calls).toEqual(['update-ca-certificates']);
  const before = readFileSync(paths.certPath, 'utf8');
  await ca.rotate();
  expect(readFileSync(paths.certPath, 'utf8')).not.toBe(before);
  expect(readFileSync(file, 'utf8')).toBe(readFileSync(paths.certPath, 'utf8'));
  expect(f.calls.slice(1)).toEqual(['update-ca-certificates --fresh', 'update-ca-certificates']);
  await ca.remove();
  expect(existsSync(file)).toBe(false);
  expect(existsSync(paths.certPath) && existsSync(paths.keyPath)).toBe(true);
  expect(f.calls.at(-1)).toBe('update-ca-certificates --fresh');
  expect((await ca.status(TERMINATING, false)).state).toBe('notInstalled');
});

it('refuses to install on Linux when not root', async () => {
  const f = fake('linux', { root: false });
  await expect(createSandboxCa(f.deps).install()).rejects.toThrow('cannot be installed');
  expect(f.calls).toEqual([]);
  expect(existsSync(f.trustDir)).toBe(false);
});

it('installs, rotates and removes on macOS with the security tool and the login keychain', async () => {
  const f = fake('darwin');
  const ca = createSandboxCa(f.deps);
  const paths = sandboxCaPaths(f.configDir);
  await ca.install();
  expect(f.calls).toContain(`security add-trusted-cert -r trustRoot -k ${join(f.deps.home, 'Library', 'Keychains', 'login.keychain-db')} ${paths.certPath}`);
  const first = certThumbprint(readFileSync(paths.certPath, 'utf8'));
  expect([...f.store]).toEqual([first]);
  expect((await ca.status(TERMINATING, false)).state).toBe('installed');
  await ca.rotate();
  const second = certThumbprint(readFileSync(paths.certPath, 'utf8'));
  expect(second).not.toBe(first);
  expect([...f.store]).toEqual([second]);
  await ca.remove();
  expect(f.store.size).toBe(0);
  expect(f.calls.some((one) => one.startsWith('security remove-trusted-cert'))).toBe(true);
  expect(existsSync(paths.keyPath)).toBe(true);
});

it('installs, rotates and removes on Windows with certutil in the user Root store', async () => {
  const f = fake('win32');
  const ca = createSandboxCa(f.deps);
  const paths = sandboxCaPaths(f.configDir);
  await ca.install();
  expect(f.calls).toContain(`certutil -user -addstore Root ${paths.certPath}`);
  const first = certThumbprint(readFileSync(paths.certPath, 'utf8'));
  await ca.rotate();
  expect(f.calls).toContain(`certutil -user -delstore Root ${first}`);
  const second = certThumbprint(readFileSync(paths.certPath, 'utf8'));
  expect([...f.store]).toEqual([second]);
  await ca.remove();
  expect(f.calls).toContain(`certutil -user -delstore Root ${second}`);
  expect(f.store.size).toBe(0);
});

it('says a failed command in its own words, and a command that changed nothing as not confirmed', async () => {
  const f = fake('darwin');
  const ca = createSandboxCa(f.deps);
  f.failing.add('security');
  await expect(ca.install()).rejects.toThrow('security add-trusted-cert failed: security refused');
  f.failing.delete('security');
  // A tool that exits 0 and trusts nothing.
  const quiet = fake('win32');
  const original = quiet.deps.run;
  const lazy = createSandboxCa({ ...quiet.deps, run: async (command, args) => (args[1] === '-addstore' ? { code: 0, out: '' } : await original(command, args)) });
  await expect(lazy.install()).rejects.toThrow('did not confirm that the sandbox certificate is trusted');
});

it('runs one change at a time', async () => {
  const f = fake('linux');
  const ca = createSandboxCa(f.deps);
  await Promise.all([ca.install(), ca.rotate(), ca.remove()]);
  expect(f.calls).toEqual(['update-ca-certificates', 'update-ca-certificates --fresh', 'update-ca-certificates', 'update-ca-certificates --fresh']);
});
