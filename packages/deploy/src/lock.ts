/**
 * Exclusive per-service `deploy.lock` preventing concurrent deploys/rollbacks
 * on the same service (no queue: second deploy is refused with the active id).
 */

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { RpcError } from '@ahpd/sdk';
import { CONFLICT } from './options.js';

export interface DeployLockInfo {
  deployId: string;
  pid: number;
  startedAt: string;
}

export interface DeployLockHandle {
  readonly deployId: string;
  release(): void;
}

const isPidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
};

const readLockInfo = (lockFile: string): DeployLockInfo | undefined => {
  try {
    const parsed = JSON.parse(readFileSync(lockFile, 'utf8')) as Partial<DeployLockInfo>;
    if (typeof parsed.deployId === 'string' && typeof parsed.pid === 'number') {
      return {
        deployId: parsed.deployId,
        pid: parsed.pid,
        startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : '',
      };
    }
  } catch {
    // Ignore unreadable or half-written lock file.
  }
  return undefined;
};

/**
 * Acquire `<stateDir>/deploy/<service>/deploy.lock` exclusively.
 * Refuses with `CONFLICT` naming the running deploy id if another deploy holds
 * the lock; reclaims a stale lock only when its owning PID is no longer alive.
 */
export function acquireDeployLock(lockFile: string, deployId: string, service: string): DeployLockHandle {
  mkdirSync(dirname(lockFile), { recursive: true, mode: 0o700 });

  const tryCreate = (): boolean => {
    try {
      const fd = openSync(lockFile, 'wx', 0o600);
      try {
        const payload: DeployLockInfo = {
          deployId,
          pid: process.pid,
          startedAt: new Date().toISOString(),
        };
        writeSync(fd, `${JSON.stringify(payload)}\n`, undefined, 'utf8');
      } finally {
        closeSync(fd);
      }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
  };

  if (!tryCreate()) {
    const existing = readLockInfo(lockFile);
    if (existing !== undefined && !isPidAlive(existing.pid)) {
      try { unlinkSync(lockFile); } catch { /* ignore race */ }
      if (!tryCreate()) {
        const raced = readLockInfo(lockFile);
        throw new RpcError(
          CONFLICT,
          `Deploy already running for ${service} (active deploy id: ${raced?.deployId ?? 'unknown'})`,
        );
      }
    } else {
      throw new RpcError(
        CONFLICT,
        `Deploy already running for ${service} (active deploy id: ${existing?.deployId ?? 'unknown'})`,
      );
    }
  }

  let released = false;
  return {
    deployId,
    release(): void {
      if (released) return;
      released = true;
      try {
        if (existsSync(lockFile)) {
          const held = readLockInfo(lockFile);
          if (held === undefined || held.deployId === deployId) {
            unlinkSync(lockFile);
          }
        }
      } catch {
        // Best-effort cleanup.
      }
    },
  };
}
