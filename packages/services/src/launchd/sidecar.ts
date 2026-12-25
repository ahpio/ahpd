/**
 * Atomic sidecar JSON persistence (`<configDir>/services/launchd/<name>.json`,
 * mode 0600) and drift classification for the `launchd` kind.
 *
 * Tracks both `acceptedRevision` (on-disk drift baseline) and optional
 * `appliedRevision` (last revision bootstrapped into `launchd`) so saved-versus-
 * applied state (`pendingApply`) is visible without implicit restarts.
 */

import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonObject, writeJsonAtomic } from '@ahpd/sdk';
import type { ServiceDrift, ServiceRecord } from '../core/types.js';
import { plistSha256, type ParsedPlist } from './plist.js';

const OWNER_ONLY = 0o600;

export interface LaunchdSidecar {
  version: 1;
  acceptedRevision: string;
  appliedRevision?: string;
  acceptedPlist: ParsedPlist;
  record: ServiceRecord;
}

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export const launchdSidecarPath = (sidecarDir: string, name: string): string =>
  join(sidecarDir, `${name}.json`);

export const readLaunchdSidecar = (sidecarDir: string, name: string): LaunchdSidecar | undefined => {
  const file = launchdSidecarPath(sidecarDir, name);
  const res = readJsonObject(file);
  if (!res.ok) return undefined;
  const val = res.value;
  if (val['version'] !== 1 || typeof val['acceptedRevision'] !== 'string' || typeof val['record'] !== 'object') {
    return undefined;
  }
  return val as unknown as LaunchdSidecar;
};

export const writeLaunchdSidecar = (sidecarDir: string, name: string, sidecar: LaunchdSidecar): void => {
  writeJsonAtomic(launchdSidecarPath(sidecarDir, name), sidecar, { mode: OWNER_ONLY });
};

export const removeLaunchdSidecar = (sidecarDir: string, name: string): void => {
  const file = launchdSidecarPath(sidecarDir, name);
  if (existsSync(file)) unlinkSync(file);
};

/**
 * Classify on-disk `.plist` drift against the last accepted sidecar.
 *
 * - Missing sidecar (prefixed plist written directly on disk): drifted,
 *   `unadopted: true`, requires `service:command` to adopt via `accept`.
 * - Command or unclassified changes (`exec`, `cwd`, new `env` keys, log path,
 *   unmanaged plist keys, unparseable XML): requires `service:command`.
 * - Configure-only changes (`plainEnv`, `restart`, `schedule`, `stop`, `boot`):
 *   requires `service:configure`.
 */
export const classifyPlistDrift = (
  plistText: string,
  parsed: ParsedPlist | undefined,
  sidecar: LaunchdSidecar | undefined,
): ServiceDrift => {
  const revision = plistSha256(plistText);

  if (sidecar === undefined) {
    return {
      drifted: true,
      unadopted: true,
      revision,
      fields: ['unadopted'],
      requiredGrant: 'service:command',
      summary: 'prefixed LaunchAgent plist found on disk with no accepted sidecar (adopt with accept)',
    };
  }

  if (revision === sidecar.acceptedRevision) {
    return {
      drifted: false,
      revision,
      fields: [],
      requiredGrant: 'service:configure',
    };
  }

  if (parsed === undefined) {
    return {
      drifted: true,
      revision,
      fields: ['unclassified'],
      requiredGrant: 'service:command',
      summary: 'plist file changed on disk and could not be parsed',
    };
  }

  const prev = sidecar.acceptedPlist;
  const changed: string[] = [];
  let needsCommand = false;

  if (!deepEqual(parsed.exec, prev.exec)) { changed.push('exec'); needsCommand = true; }
  if (parsed.cwd !== prev.cwd) { changed.push('cwd'); needsCommand = true; }
  if (!deepEqual(parsed.envSecrets, prev.envSecrets)) {
    changed.push('env');
    const prevKeys = new Set(Object.keys(prev.envSecrets));
    const added = Object.keys(parsed.envSecrets).some((k) => !prevKeys.has(k));
    if (added) needsCommand = true;
  }
  if (parsed.logPath !== prev.logPath || parsed.extraKeysHash !== prev.extraKeysHash || parsed.label !== prev.label) {
    changed.push('unclassified');
    needsCommand = true;
  }

  if (!deepEqual(parsed.plainEnv, prev.plainEnv)) changed.push('plainEnv');
  if (!deepEqual(parsed.restart, prev.restart)) changed.push('restart');
  if (!deepEqual(parsed.schedule, prev.schedule)) changed.push('schedule');
  if (!deepEqual(parsed.stop, prev.stop)) changed.push('stop');
  if (parsed.boot !== prev.boot) changed.push('boot');

  if (changed.length === 0) {
    changed.push('unclassified');
    needsCommand = true;
  }

  return {
    drifted: true,
    revision,
    fields: changed,
    requiredGrant: needsCommand ? 'service:command' : 'service:configure',
    summary: `plist file changed on disk: ${changed.join(', ')}`,
  };
};
