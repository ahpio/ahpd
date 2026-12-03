import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SandboxCertificatePort, SandboxCertificateStatus, SandboxConfigValue } from '@ahpd/sdk';

/*
 * The CA a chat's sandbox signs with when it terminates TLS, and the host's
 * OS trust of it. The host keeps one CA for its runtime scope, made with the
 * sandbox runtime's `generateCa` and kept owner-only in the configuration
 * folder, because the runtime's own CA is ephemeral on macOS and Linux and no
 * OS store can follow one. The status, the install, the rotation and the
 * removal are VS Code's four sandbox certificate methods, which manage the
 * host's OS trust of that CA.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotSandboxCertificate.ts#L66-L113
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotSandboxCertificate.ts#L135-L170
 */

/** The runtime scope this host's CA belongs to, which a client names in each method. */
export const SANDBOX_CA_SCOPE = 'host';

/** A CA ending within this many days needs rotation, VS Code's status doc. */
export const SANDBOX_CA_ROTATE_DAYS = 30;

/** The file name the CA has in a Linux trust folder. */
const LINUX_TRUST_FILE = 'ahpd-sandbox-ca.crt';

/** Where the host keeps its CA, which a sandbox must not read the key of. */
export const sandboxCaPaths = (configDir: string): { dir: string; certPath: string; keyPath: string } => {
  const dir = join(configDir, 'sandbox-ca');
  return { dir, certPath: join(dir, 'ca.pem'), keyPath: join(dir, 'ca-key.pem') };
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether a chat's settings ask for TLS termination: `network.tlsTerminate`
 * or `credentials` in its `advanced.runtime`, as VS Code relates a chat to
 * the certificate by its credential settings.
 */
export const terminates = (sandbox: SandboxConfigValue): boolean => {
  const runtime = sandbox['advanced.runtime'];
  if (!isObject(runtime)) return false;
  const network = runtime['network'];
  return (isObject(network) && isObject(network['tlsTerminate'])) || isObject(runtime['credentials']);
};

/** What a program the trust commands run answered. */
export interface RunResult {
  code: number;
  out: string;
}

/** How the trust commands run, which a test replaces so none reaches the machine's own store. */
export type Run = (command: string, args: string[]) => Promise<RunResult>;

/** Runs a program of the machine this host runs on. */
export const runProgram: Run = async (command, args) =>
  await new Promise((done) => {
    // An OS that asks the person to allow the change waits for the answer.
    execFile(command, args, { encoding: 'utf8', timeout: 120_000 }, (error, stdout, stderr) => {
      done({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1, out: `${stdout}${stderr}`.trim() || (error?.message ?? '') });
    });
  });

/** Everything the CA reads of the machine, so a test names each of them. */
export interface SandboxCaDeps {
  /** The configuration folder the CA is kept in. */
  configDir: string;
  platform: NodeJS.Platform;
  /** Whether this host runs as root, which Linux needs to trust a CA. */
  root: boolean;
  /** The user's home, where macOS keeps the login keychain. */
  home: string;
  /** The folder Linux trusts a CA from. */
  linuxTrustDir: string;
  /** The version of Bun this host runs on, absent on Node. */
  bun?: string | undefined;
  run: Run;
  /** The time now, as a wall-clock millisecond. */
  now(): number;
}

/** The dependencies of the machine this host runs on. */
export const hostSandboxCaDeps = (configDir: string): SandboxCaDeps => ({
  configDir,
  platform: process.platform,
  root: typeof process.getuid === 'function' && process.getuid() === 0,
  home: homedir(),
  linuxTrustDir: '/usr/local/share/ca-certificates',
  bun: process.versions['bun'],
  run: runProgram,
  now: () => Date.now(),
});

/** Whether the runtime's TLS termination runs here: it needs Node, or Bun 1.4 or later. */
const canTerminate = (bun: string | undefined): boolean => {
  if (bun === undefined) return true;
  const [major = 0, minor = 0] = bun.split('.').map(Number);
  return major > 1 || (major === 1 && minor >= 4);
};

/** The CA's own status, and the port the plugin hands to the host. */
export interface SandboxCa extends SandboxCertificatePort {
  /** The CA's paths, and the CA made when it is not there yet. */
  ensure(): Promise<{ certPath: string; keyPath: string }>;
}

/** The host's CA and its trust, one operation at a time. */
export const createSandboxCa = (deps: SandboxCaDeps): SandboxCa => {
  const paths = sandboxCaPaths(deps.configDir);
  const runtime = async () => await import('@ahpio/sandbox-runtime');
  let queue: Promise<unknown> = Promise.resolve();
  /** Operations that change the CA or its trust, one after the other, as VS Code's sequencer runs them. */
  const serial = async <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return await next;
  };

  const readPair = (): { certPem: string; keyPem: string } | undefined =>
    (existsSync(paths.certPath) && existsSync(paths.keyPath)
      ? { certPem: readFileSync(paths.certPath, 'utf8'), keyPem: readFileSync(paths.keyPath, 'utf8') }
      : undefined);

  /** A new CA written owner-only, over the one that was there. */
  const make = async (): Promise<{ certPem: string; keyPem: string }> => {
    const { generateCa } = await runtime();
    const made = generateCa({ cn: 'ahpd sandbox CA' });
    mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
    writeFileSync(paths.keyPath, made.keyPem, { mode: 0o600 });
    writeFileSync(paths.certPath, made.certPem, { mode: 0o600 });
    return { certPem: made.certPem, keyPem: made.keyPem };
  };

  const canInstall = (): boolean => deps.platform === 'darwin' || deps.platform === 'win32' || (deps.platform === 'linux' && deps.root);
  const keychain = (): string => join(deps.home, 'Library', 'Keychains', 'login.keychain-db');
  const linuxFile = (): string => join(deps.linuxTrustDir, LINUX_TRUST_FILE);

  /** Whether the host's OS store trusts the CA with this certificate and thumbprint. */
  const trusted = async (certPem: string, thumbprint: string, certPath: string = paths.certPath): Promise<boolean> => {
    if (deps.platform === 'darwin') return (await deps.run('security', ['verify-cert', '-c', certPath, '-q'])).code === 0;
    if (deps.platform === 'win32') return (await deps.run('certutil', ['-user', '-store', 'Root', thumbprint])).code === 0;
    return existsSync(linuxFile()) && readFileSync(linuxFile(), 'utf8') === certPem;
  };

  /** A command of the trust that failed, said in its own words. */
  const checked = (what: string, result: RunResult): void => {
    if (result.code !== 0) throw new Error(result.out === '' ? `${what} failed` : `${what} failed: ${result.out}`);
  };

  /** Trusts the CA in the host's OS store, which can ask the person to allow it. */
  const trust = async (certPem: string): Promise<void> => {
    if (deps.platform === 'darwin') {
      checked('security add-trusted-cert', await deps.run('security', ['add-trusted-cert', '-r', 'trustRoot', '-k', keychain(), paths.certPath]));
    }
    else if (deps.platform === 'win32') {
      checked('certutil -addstore', await deps.run('certutil', ['-user', '-addstore', 'Root', paths.certPath]));
    }
    else if (deps.platform === 'linux' && deps.root) {
      mkdirSync(deps.linuxTrustDir, { recursive: true });
      writeFileSync(linuxFile(), certPem, { mode: 0o644 });
      checked('update-ca-certificates', await deps.run('update-ca-certificates', []));
    }
    else throw new Error('This platform cannot trust the sandbox certificate: Linux trusts a CA only as root.');
  };

  /** Removes the trust of the CA with this certificate and thumbprint, keeping the CA files. */
  const untrust = async (certPem: string, thumbprint: string, certPath: string): Promise<void> => {
    if (deps.platform === 'darwin') {
      const gone = await deps.run('security', ['remove-trusted-cert', certPath]);
      // A certificate with no trust setting left has nothing to remove.
      if (gone.code !== 0 && await trusted(certPem, thumbprint, certPath)) checked('security remove-trusted-cert', gone);
    }
    else if (deps.platform === 'win32') {
      const gone = await deps.run('certutil', ['-user', '-delstore', 'Root', thumbprint]);
      if (gone.code !== 0 && await trusted(certPem, thumbprint)) checked('certutil -delstore', gone);
    }
    else if (deps.platform === 'linux' && deps.root) {
      if (!existsSync(linuxFile())) return;
      rmSync(linuxFile(), { force: true });
      checked('update-ca-certificates', await deps.run('update-ca-certificates', ['--fresh']));
    }
    else throw new Error('This platform cannot remove the sandbox certificate: Linux trusts a CA only as root.');
  };

  const status = async (sandbox: SandboxConfigValue, machine: boolean): Promise<SandboxCertificateStatus> => {
    const said = (state: SandboxCertificateStatus['state'], more: Partial<SandboxCertificateStatus> = {}): SandboxCertificateStatus =>
      ({ scopeId: SANDBOX_CA_SCOPE, state, canInstall: false, requiresRotation: false, ...more });
    if (sandbox.enabled !== 'on' || !terminates(sandbox)) return said('notRequired');
    if (machine) return said('unsupported', { detail: 'A chat whose sandbox runs in a machine uses the machine\'s own certificate store.' });
    if (sandbox.allowNetwork === true) return said('unsupported', { detail: 'The network is allowed whole, so no proxy terminates TLS.' });
    if (!canTerminate(deps.bun)) return said('unsupported', { detail: 'TLS termination needs Node, or Bun 1.4 or later.' });
    try {
      const { validateCaPair, certThumbprint } = await runtime();
      const can = canInstall();
      const pair = readPair();
      // No CA yet: nothing is trusted, and an install makes one.
      if (pair === undefined) return said('notInstalled', { canInstall: can });
      const checkedPair = validateCaPair(pair.certPem, pair.keyPem);
      if (!checkedPair.ok) {
        const trustedNow = await (async () => await trusted(pair.certPem, certThumbprint(pair.certPem)))().catch(() => false);
        return trustedNow
          ? said('error', { canInstall: can, requiresRotation: true, detail: checkedPair.reason })
          : said('notInstalled', { canInstall: can, requiresRotation: true, detail: checkedPair.reason });
      }
      const ends = checkedPair.notAfter.getTime() - deps.now() < SANDBOX_CA_ROTATE_DAYS * 86_400_000;
      const held = await trusted(pair.certPem, checkedPair.thumbprint);
      return said(held ? 'installed' : 'notInstalled', { canInstall: can, requiresRotation: ends });
    }
    catch (error) {
      return said('error', { canInstall: canInstall(), detail: error instanceof Error ? error.message : String(error) });
    }
  };

  /** The CA the host keeps, made when it is missing or fails its check. */
  const ensure = async (): Promise<{ certPem: string; keyPem: string; thumbprint: string }> => {
    const { validateCaPair } = await runtime();
    const pair = readPair();
    const checkedPair = pair === undefined ? undefined : validateCaPair(pair.certPem, pair.keyPem);
    if (pair !== undefined && checkedPair?.ok === true) return { ...pair, thumbprint: checkedPair.thumbprint };
    const made = await make();
    const again = validateCaPair(made.certPem, made.keyPem);
    if (!again.ok) throw new Error(`The sandbox CA made is not usable: ${again.reason}`);
    return { ...made, thumbprint: again.thumbprint };
  };

  /** What the store must say after a change, so a command that exited 0 and changed nothing is an error. */
  const confirm = async (certPem: string, thumbprint: string, want: boolean): Promise<void> => {
    if ((await trusted(certPem, thumbprint)) !== want) {
      throw new Error(want
        ? 'The agent host did not confirm that the sandbox certificate is trusted.'
        : 'The agent host did not confirm that the sandbox certificate was removed from OS trust.');
    }
  };

  return {
    status,
    ensure: async () => {
      await serial(ensure);
      return { certPath: paths.certPath, keyPath: paths.keyPath };
    },
    install: async () => await serial(async () => {
      if (!canInstall()) throw new Error('The sandbox certificate cannot be installed for this configuration.');
      const { certThumbprint } = await runtime();
      const before = readPair();
      const kept = await ensure();
      // A CA the check replaced leaves the old one's trust behind, which is removed with it.
      if (before !== undefined && before.certPem !== kept.certPem) await untrust(before.certPem, certThumbprint(before.certPem), paths.certPath).catch(() => undefined);
      if (!await trusted(kept.certPem, kept.thumbprint)) await trust(kept.certPem);
      await confirm(kept.certPem, kept.thumbprint, true);
    }),
    rotate: async () => await serial(async () => {
      if (!canInstall()) throw new Error('The sandbox certificate cannot be rotated for this configuration.');
      const { certThumbprint } = await runtime();
      const old = readPair();
      const made = await make();
      const thumbprint = certThumbprint(made.certPem);
      // The old CA's trust goes first, by the old certificate, which the files no longer hold.
      if (old !== undefined) {
        const oldFile = join(deps.configDir, 'sandbox-ca', 'previous.pem');
        writeFileSync(oldFile, old.certPem, { mode: 0o600 });
        try { await untrust(old.certPem, certThumbprint(old.certPem), oldFile); }
        finally { rmSync(oldFile, { force: true }); }
      }
      await trust(made.certPem);
      await confirm(made.certPem, thumbprint, true);
    }),
    remove: async () => await serial(async () => {
      const pair = readPair();
      if (pair === undefined) return;
      const { certThumbprint } = await runtime();
      const thumbprint = certThumbprint(pair.certPem);
      await untrust(pair.certPem, thumbprint, paths.certPath);
      await confirm(pair.certPem, thumbprint, false);
    }),
  };
};
