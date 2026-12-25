/**
 * Injectable `launchctl` (`gui/<uid>`) wrapper and bounded log-file reader for
 * macOS LaunchAgents.
 *
 * Uses the same `RunCommand` contract as `systemd` so every `launchd` path can
 * be tested deterministically on Linux, macOS, and Windows.
 */

import { existsSync, readFileSync } from 'node:fs';
import { RpcError } from '@ahpd/sdk';
import type { ServiceLiveReading, SupervisorStatus } from '../core/types.js';
import type { RunCommand } from '../systemd/systemctl.js';

const INVALID_PARAMS = -32602;

export interface LaunchctlClient {
  readonly domain: string;
  checkSupervisor(): Promise<SupervisorStatus>;
  /** Batch-read live status for a list of labels in one `launchctl list` call. */
  listBatch(labels: readonly string[]): Promise<Map<string, ServiceLiveReading>>;
  /** Check whether a specific label is currently loaded in `launchd`. */
  isLoaded(label: string): Promise<boolean>;
  bootstrap(plistPath: string): Promise<void>;
  bootout(label: string, tolerateNotLoaded?: boolean): Promise<void>;
  kickstart(label: string, killRunning?: boolean): Promise<void>;
  kill(label: string, signal: string): Promise<void>;
  enable(label: string): Promise<void>;
  disable(label: string): Promise<void>;
  readLogLines(logFile: string, lines: number): string[];
}

const normalizeSignal = (sig: string): string => {
  const upper = sig.trim().toUpperCase();
  if (/^\d+$/u.test(upper)) return upper;
  return upper.startsWith('SIG') ? upper : `SIG${upper}`;
};

/** Parse `launchctl list` output (`<PID>\t<Status>\t<Label>`) into a map by label. */
export const parseLaunchctlList = (stdout: string): Map<string, { pid?: number; exitStatus: number }> => {
  const out = new Map<string, { pid?: number; exitStatus: number }>();
  for (const line of stdout.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('PID')) continue;
    const parts = trimmed.split(/\t+/u);
    if (parts.length < 3) continue;
    const pidRaw = parts[0]!.trim();
    const statusRaw = parts[1]!.trim();
    const label = parts.slice(2).join('\t').trim();
    if (label === '') continue;
    const pid = pidRaw !== '-' && /^\d+$/u.test(pidRaw) ? Number(pidRaw) : undefined;
    const exitStatus = /^-?\d+$/u.test(statusRaw) ? Number(statusRaw) : 0;
    out.set(label, { ...(pid === undefined ? {} : { pid }), exitStatus });
  }
  return out;
};

export function createLaunchctlClient(run: RunCommand, uid: number): LaunchctlClient {
  const domain = `gui/${String(uid)}`;
  const serviceTarget = (label: string): string => `${domain}/${label}`;

  const mustRun = async (argv: string[]): Promise<string> => {
    const res = await run('launchctl', argv);
    if (res.code !== 0) {
      const detail = res.stderr.trim() || res.stdout.trim() || `exit ${String(res.code)}`;
      throw new RpcError(INVALID_PARAMS, `launchctl ${argv.join(' ')} failed: ${detail}`);
    }
    return res.stdout;
  };

  return {
    domain,

    async checkSupervisor(): Promise<SupervisorStatus> {
      const res = await run('launchctl', ['print', domain]);
      if (res.code !== 0) {
        const detail = res.stderr.trim() || res.stdout.trim() || `launchctl unavailable (exit ${String(res.code)})`;
        return { reachable: false, reason: detail };
      }
      return { reachable: true };
    },

    async listBatch(labels: readonly string[]): Promise<Map<string, ServiceLiveReading>> {
      const out = new Map<string, ServiceLiveReading>();
      if (labels.length === 0) return out;
      const res = await run('launchctl', ['list']);
      if (res.code !== 0) {
        for (const label of labels) out.set(label, { status: 'unreachable' });
        return out;
      }
      const listed = parseLaunchctlList(res.stdout);
      for (const label of labels) {
        const hit = listed.get(label);
        if (hit === undefined) {
          out.set(label, { status: 'stopped', loaded: false });
        } else if (hit.pid !== undefined && hit.pid > 0) {
          out.set(label, { status: 'running', loaded: true, pid: hit.pid });
        } else if (hit.exitStatus !== 0) {
          out.set(label, { status: 'failed', loaded: true });
        } else {
          out.set(label, { status: 'completed', loaded: true });
        }
      }
      return out;
    },

    async isLoaded(label: string): Promise<boolean> {
      const res = await run('launchctl', ['list']);
      if (res.code !== 0) return false;
      return parseLaunchctlList(res.stdout).has(label);
    },

    async bootstrap(plistPath: string): Promise<void> {
      await mustRun(['bootstrap', domain, plistPath]);
    },

    async bootout(label: string, tolerateNotLoaded = false): Promise<void> {
      const res = await run('launchctl', ['bootout', serviceTarget(label)]);
      if (res.code !== 0 && !tolerateNotLoaded) {
        const detail = res.stderr.trim() || res.stdout.trim() || `exit ${String(res.code)}`;
        throw new RpcError(INVALID_PARAMS, `launchctl bootout ${serviceTarget(label)} failed: ${detail}`);
      }
    },

    async kickstart(label: string, killRunning = false): Promise<void> {
      const argv = killRunning ? ['kickstart', '-k', serviceTarget(label)] : ['kickstart', serviceTarget(label)];
      await mustRun(argv);
    },

    async kill(label: string, signal: string): Promise<void> {
      await mustRun(['kill', normalizeSignal(signal), serviceTarget(label)]);
    },

    async enable(label: string): Promise<void> {
      await mustRun(['enable', serviceTarget(label)]);
    },

    async disable(label: string): Promise<void> {
      await mustRun(['disable', serviceTarget(label)]);
    },

    readLogLines(logFile: string, lines: number): string[] {
      const clamped = Math.max(1, Math.min(1000, Math.floor(lines)));
      if (!existsSync(logFile)) return [];
      const content = readFileSync(logFile, 'utf8');
      const all = content.replace(/\r?\n$/u, '').split(/\r?\n/u);
      if (all.length === 1 && all[0] === '') return [];
      return all.slice(-clamped);
    },
  };
}
