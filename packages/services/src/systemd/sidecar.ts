/**
 * Atomic sidecar JSON persistence (`<configDir>/services/systemd/<name>.json`,
 * mode 0600) and drift classification for the `systemd` kind.
 */

import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonObject, writeJsonAtomic } from '@ahpd/sdk';
import type { ServiceDrift, ServiceRecord } from '../core/types.js';
import { sha256, type ParsedUnit } from './units.js';

const OWNER_ONLY = 0o600;

export interface SystemdSidecar {
  version: 1;
  acceptedRevision: string;
  acceptedUnit: ParsedUnit;
  record: ServiceRecord;
}

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export const sidecarPath = (sidecarDir: string, name: string): string =>
  join(sidecarDir, `${name}.json`);

export const readSidecar = (sidecarDir: string, name: string): SystemdSidecar | undefined => {
  const file = sidecarPath(sidecarDir, name);
  const res = readJsonObject(file);
  if (!res.ok) return undefined;
  const val = res.value;
  if (val['version'] !== 1 || typeof val['acceptedRevision'] !== 'string' || typeof val['record'] !== 'object') {
    return undefined;
  }
  return val as unknown as SystemdSidecar;
};

export const writeSidecar = (sidecarDir: string, name: string, sidecar: SystemdSidecar): void => {
  writeJsonAtomic(sidecarPath(sidecarDir, name), sidecar, { mode: OWNER_ONLY });
};

export const removeSidecar = (sidecarDir: string, name: string): void => {
  const file = sidecarPath(sidecarDir, name);
  if (existsSync(file)) unlinkSync(file);
};

/**
 * Classify on-disk unit drift against the last accepted sidecar.
 *
 * - Missing sidecar (prefixed unit written directly on disk): drifted,
 *   `unadopted: true`, requires `service:command` to adopt via `accept`.
 * - Command or unclassified changes: requires `service:command`.
 * - Configure-only changes (`restart`, `dependsOn`, `memory`, `stop`, `boot`,
 *   `plainEnv`, signal `reload`): requires `service:configure`.
 */
export const classifyUnitDrift = (
  unitText: string,
  parsed: ParsedUnit | undefined,
  sidecar: SystemdSidecar | undefined,
): ServiceDrift => {
  const revision = sha256(unitText);

  if (sidecar === undefined) {
    return {
      drifted: true,
      unadopted: true,
      revision,
      fields: ['unadopted'],
      requiredGrant: 'service:command',
      summary: 'prefixed unit found on disk with no accepted sidecar (adopt with accept)',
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
      summary: 'unit file changed on disk and could not be parsed',
    };
  }

  const prev = sidecar.acceptedUnit;
  const changed: string[] = [];
  let needsCommand = false;

  if (!deepEqual(parsed.exec, prev.exec)) { changed.push('exec'); needsCommand = true; }
  if (parsed.user !== prev.user) { changed.push('user'); needsCommand = true; }
  if (parsed.rawCwd !== prev.rawCwd) {
    if (parsed.rawCwd !== undefined) changed.push('unclassified');
    else changed.push('cwd');
    needsCommand = true;
  } else if (parsed.cwd !== prev.cwd) {
    changed.push('cwd');
    needsCommand = true;
  }
  if (parsed.type !== prev.type) { changed.push('type'); needsCommand = true; }
  if (!deepEqual(parsed.envSecrets, prev.envSecrets)) {
    changed.push('env');
    const prevKeys = new Set(Object.keys(prev.envSecrets));
    const added = Object.keys(parsed.envSecrets).some((k) => !prevKeys.has(k));
    if (added) needsCommand = true;
  }
  if (!deepEqual(parsed.credentials ?? {}, prev.credentials ?? {})) {
    if (!changed.includes('env')) changed.push('env');
    const prevCreds = prev.credentials ?? {};
    const nextCreds = parsed.credentials ?? {};
    for (const [k, v] of Object.entries(nextCreds)) {
      if (!(k in prevCreds) || prevCreds[k] !== v) needsCommand = true;
    }
  }
  if (!deepEqual(parsed.reload, prev.reload)) {
    changed.push('reload');
    if (parsed.reload?.argv !== undefined || prev.reload?.argv !== undefined) needsCommand = true;
  }
  if (parsed.extraLinesHash !== prev.extraLinesHash) {
    changed.push('unclassified');
    needsCommand = true;
  }

  if (!deepEqual(parsed.plainEnv, prev.plainEnv)) changed.push('plainEnv');
  if (!deepEqual(parsed.restart, prev.restart)) changed.push('restart');
  if (!deepEqual(parsed.dependsOn, prev.dependsOn)) changed.push('dependsOn');
  if (!deepEqual(parsed.memory, prev.memory)) changed.push('memory');
  if (!deepEqual(parsed.stop, prev.stop)) changed.push('stop');
  if (parsed.boot !== prev.boot) changed.push('boot');

  // If the file bytes changed (e.g. formatting/comments) with no managed diff,
  // classify conservatively as unclassified command drift.
  if (changed.length === 0) {
    changed.push('unclassified');
    needsCommand = true;
  }

  return {
    drifted: true,
    revision,
    fields: changed,
    requiredGrant: needsCommand ? 'service:command' : 'service:configure',
    summary: `unit file changed on disk: ${changed.join(', ')}`,
  };
};
