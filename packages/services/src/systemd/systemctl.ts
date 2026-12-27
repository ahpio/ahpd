/**
 * Injectable `systemctl --user` and `journalctl --user` client for the
 * `systemd` kind.
 */

import { spawn } from 'node:child_process';
import type { RuntimeStatus } from '@ahpd/sdk';
import type { ServiceLiveReading, SupervisorStatus } from '../core/types.js';

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type RunCommand = (command: string, argv: string[], stdin?: string | Buffer) => Promise<CommandResult>;

/** Default process runner invoking binaries directly with `shell: false`. */
export const defaultRunCommand: RunCommand = (command, argv, stdin) => new Promise((resolve) => {
  const child = spawn(command, argv, {
    shell: false,
    stdio: [stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  const out: string[] = [];
  const err: string[] = [];
  if (stdin !== undefined && child.stdin !== null) {
    child.stdin.on('error', () => { /* ignore EPIPE if helper exits early */ });
    child.stdin.end(stdin);
  }
  child.stdout?.on('data', (c: Buffer) => { out.push(c.toString('utf8')); });
  child.stderr?.on('data', (c: Buffer) => { err.push(c.toString('utf8')); });
  child.on('error', (error: NodeJS.ErrnoException) => {
    resolve({ code: error.code === 'ENOENT' ? 127 : 1, stdout: '', stderr: error.message });
  });
  child.on('close', (code) => {
    resolve({ code: code ?? 1, stdout: out.join(''), stderr: err.join('') });
  });
});

const SHOW_PROPERTIES = [
  'Id',
  'ActiveState',
  'SubState',
  'MainPID',
  'NRestarts',
  'ExecMainStartTimestamp',
  'MemoryCurrent',
  'Result',
  'Type',
].join(',');

export const MIN_SYSTEMD_VERSION = 232;

const mapStatus = (props: Record<string, string>): RuntimeStatus => {
  const active = props['ActiveState'];
  const sub = props['SubState'];
  const type = props['Type'];
  if (active === 'active') return 'running';
  if (active === 'activating') return sub === 'auto-restart' ? 'backoff' : 'starting';
  if (active === 'reloading') return 'running';
  if (active === 'deactivating') return 'running';
  if (active === 'failed') return 'failed';
  if (active === 'inactive') {
    if (type === 'oneshot' && props['Result'] === 'success' && sub === 'dead') return 'completed';
    return 'stopped';
  }
  return 'unreachable';
};

const parseShowBlock = (block: string): { id?: string; reading: ServiceLiveReading } => {
  const props: Record<string, string> = {};
  for (const line of block.split(/\r?\n/u)) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    props[line.slice(0, eq)] = line.slice(eq + 1);
  }
  const pidRaw = props['MainPID'];
  const pid = pidRaw !== undefined && /^\d+$/u.test(pidRaw) && Number(pidRaw) > 0 ? Number(pidRaw) : undefined;
  const restartsRaw = props['NRestarts'];
  const restarts = restartsRaw !== undefined && /^\d+$/u.test(restartsRaw) ? Number(restartsRaw) : undefined;
  const memRaw = props['MemoryCurrent'];
  const memoryBytes = memRaw !== undefined && /^\d+$/u.test(memRaw) && Number(memRaw) < 1e15 ? Number(memRaw) : undefined;
  const ts = props['ExecMainStartTimestamp'];
  const startedAt = ts !== undefined && ts !== '' && ts !== 'n/a' ? ts : undefined;
  const result = props['Result'];

  return {
    ...(props['Id'] === undefined ? {} : { id: props['Id'] }),
    reading: {
      status: mapStatus(props),
      ...(pid === undefined ? {} : { pid }),
      ...(restarts === undefined ? {} : { restarts }),
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(memoryBytes === undefined ? {} : { memoryBytes }),
      ...(result === 'start-limit-hit' ? { gaveUp: true } : {}),
      ...(result === 'oom-kill' ? { oomKilled: true } : {}),
    },
  };
};

export interface SystemctlClient {
  checkSupervisor(): Promise<SupervisorStatus>;
  showBatch(units: readonly string[]): Promise<Map<string, ServiceLiveReading>>;
  daemonReload(): Promise<void>;
  start(unit: string): Promise<void>;
  stop(unit: string): Promise<void>;
  restart(unit: string): Promise<void>;
  reload(unit: string): Promise<void>;
  enable(unit: string): Promise<void>;
  disable(unit: string): Promise<void>;
  readLogs(unit: string, lines: number): Promise<string[]>;
}

const isUnreachableStderr = (stderr: string, code: number): boolean =>
  code === 127
  || /Failed to connect to bus|System has not been booted with systemd|not found|No medium found/iu.test(stderr);

export function createSystemctlClient(run: RunCommand = defaultRunCommand): SystemctlClient {
  const execOrThrow = async (argv: string[]): Promise<string> => {
    const res = await run('systemctl', ['--user', ...argv]);
    if (res.code !== 0) {
      throw new Error(`systemctl --user ${argv.join(' ')} failed (${String(res.code)}): ${res.stderr.trim() || res.stdout.trim()}`);
    }
    return res.stdout;
  };

  return {
    async checkSupervisor(): Promise<SupervisorStatus> {
      const ver = await run('systemctl', ['--user', '--version']);
      if (ver.code !== 0) {
        return {
          reachable: false,
          reason: ver.stderr.trim() || `systemctl --user exited with code ${String(ver.code)}`,
        };
      }
      const match = /systemd\s+(\d+)/u.exec(ver.stdout);
      const major = match === null ? undefined : Number(match[1]);
      // Confirm user bus is reachable.
      const ping = await run('systemctl', ['--user', 'is-system-running']);
      if (isUnreachableStderr(ping.stderr, ping.code)) {
        return {
          reachable: false,
          ...(major === undefined ? {} : { version: String(major) }),
          reason: ping.stderr.trim() || 'systemd user manager unreachable',
        };
      }
      if (major !== undefined && major < MIN_SYSTEMD_VERSION) {
        return {
          reachable: true,
          version: String(major),
          watchOnly: true,
          reason: `systemd ${String(major)} is below minimum supported version ${String(MIN_SYSTEMD_VERSION)}; rows are watch-only`,
        };
      }
      return {
        reachable: true,
        ...(major === undefined ? {} : { version: String(major) }),
      };
    },

    async showBatch(units: readonly string[]): Promise<Map<string, ServiceLiveReading>> {
      const out = new Map<string, ServiceLiveReading>();
      if (units.length === 0) return out;
      const res = await run('systemctl', ['--user', 'show', ...units, `--property=${SHOW_PROPERTIES}`]);
      if (res.code !== 0) {
        for (const u of units) out.set(u, { status: 'unreachable' });
        return out;
      }
      const blocks = res.stdout.split(/\r?\n\r?\n+/u).filter((b) => b.trim() !== '');
      for (let i = 0; i < blocks.length; i++) {
        const parsed = parseShowBlock(blocks[i]!);
        const key = parsed.id ?? units[i];
        if (key !== undefined) out.set(key, parsed.reading);
      }
      for (const u of units) {
        if (!out.has(u)) out.set(u, { status: 'stopped' });
      }
      return out;
    },

    async daemonReload(): Promise<void> { await execOrThrow(['daemon-reload']); },
    async start(unit: string): Promise<void> { await execOrThrow(['start', unit]); },
    async stop(unit: string): Promise<void> { await execOrThrow(['stop', unit]); },
    async restart(unit: string): Promise<void> { await execOrThrow(['restart', unit]); },
    async reload(unit: string): Promise<void> { await execOrThrow(['reload', unit]); },
    async enable(unit: string): Promise<void> { await execOrThrow(['enable', unit]); },
    async disable(unit: string): Promise<void> { await execOrThrow(['disable', unit]); },

    async readLogs(unit: string, lines: number): Promise<string[]> {
      const bounded = Math.max(1, Math.min(1000, Math.floor(lines)));
      const res = await run('journalctl', ['--user', '-u', unit, '-n', String(bounded), '--no-pager', '--output=short-iso']);
      if (res.code !== 0) {
        throw new Error(`journalctl --user -u ${unit} failed (${String(res.code)}): ${res.stderr.trim()}`);
      }
      const rawLines = res.stdout.split(/\r?\n/u).filter((l) => l.length > 0);
      return rawLines.slice(-bounded);
    },
  };
}

/** Read-only `systemctl show` batch query for PID 1 system units (runs directly without `sudo`). */
export async function showSystemBatch(
  units: readonly string[],
  run: RunCommand = defaultRunCommand,
): Promise<Map<string, ServiceLiveReading>> {
  const out = new Map<string, ServiceLiveReading>();
  if (units.length === 0) return out;
  const res = await run('systemctl', ['show', ...units, `--property=${SHOW_PROPERTIES}`]);
  if (res.code !== 0) {
    for (const u of units) out.set(u, { status: 'unreachable' });
    return out;
  }
  const blocks = res.stdout.split(/\r?\n\r?\n+/u).filter((b) => b.trim() !== '');
  for (let i = 0; i < blocks.length; i++) {
    const parsed = parseShowBlock(blocks[i]!);
    const key = parsed.id ?? units[i];
    if (key !== undefined) out.set(key, parsed.reading);
  }
  for (const u of units) {
    if (!out.has(u)) out.set(u, { status: 'stopped' });
  }
  return out;
}

const isJournalPermissionDenied = (stderr: string, stdout: string): boolean =>
  /insufficient permissions|permission denied|not seeing messages from other users|no journal files were opened/iu.test(`${stderr}\n${stdout}`);

/** Read bounded logs for a PID 1 system unit via direct `journalctl -u` (no `sudo`). */
export async function readSystemUnitLogs(
  unit: string,
  lines: number,
  run: RunCommand = defaultRunCommand,
): Promise<string[]> {
  const bounded = Math.max(1, Math.min(1000, Math.floor(lines)));
  const res = await run('journalctl', ['-u', unit, '-n', String(bounded), '--no-pager', '--output=short-iso']);
  if (res.code !== 0) {
    if (isJournalPermissionDenied(res.stderr, res.stdout)) {
      throw new Error(
        `System logs for ${unit} are unavailable: add ahpd's OS user to the "systemd-journal" (or "adm") group to read system journal logs (note: that group lets ahpd read every system log on this machine).`,
      );
    }
    throw new Error(`journalctl -u ${unit} failed (${String(res.code)}): ${res.stderr.trim() || res.stdout.trim()}`);
  }
  if (isJournalPermissionDenied(res.stderr, '')) {
    throw new Error(
      `System logs for ${unit} are unavailable: add ahpd's OS user to the "systemd-journal" (or "adm") group to read system journal logs (note: that group lets ahpd read every system log on this machine).`,
    );
  }
  const rawLines = res.stdout.split(/\r?\n/u).filter((l) => l.length > 0);
  return rawLines.slice(-bounded);
}
