/**
 * Atomic sidecar JSON persistence (`<configDir>/services/process-compose/<name>.json`,
 * mode 0600) and drift classification for the `process-compose` kind.
 *
 * Tracks both `acceptedRevision` (on-disk YAML entry drift baseline) and optional
 * `appliedRevision` (last entry revision pushed to `process-compose`) so
 * `pendingApply` is visible per row without implicit restarts.
 */

import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonObject, writeJsonAtomic } from '@ahpd/sdk';
import type { ServiceDrift, ServiceRecord } from '../core/types.js';
import type { ParsedComposeProcess } from './yaml.js';

const OWNER_ONLY = 0o600;

export interface ProcessComposeSidecar {
  version: 1;
  acceptedRevision: string;
  appliedRevision?: string;
  acceptedProcess: ParsedComposeProcess;
  record: ServiceRecord;
}

const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export const composeSidecarPath = (sidecarDir: string, name: string): string =>
  join(sidecarDir, `${name}.json`);

export const readComposeSidecar = (sidecarDir: string, name: string): ProcessComposeSidecar | undefined => {
  const file = composeSidecarPath(sidecarDir, name);
  const res = readJsonObject(file);
  if (!res.ok) return undefined;
  const val = res.value;
  if (val['version'] !== 1 || typeof val['acceptedRevision'] !== 'string' || typeof val['record'] !== 'object') {
    return undefined;
  }
  return val as unknown as ProcessComposeSidecar;
};

export const writeComposeSidecar = (sidecarDir: string, name: string, sidecar: ProcessComposeSidecar): void => {
  writeJsonAtomic(composeSidecarPath(sidecarDir, name), sidecar, { mode: OWNER_ONLY });
};

export const removeComposeSidecar = (sidecarDir: string, name: string): void => {
  const file = composeSidecarPath(sidecarDir, name);
  if (existsSync(file)) unlinkSync(file);
};

/**
 * Classify on-disk process YAML drift against the last accepted sidecar.
 *
 * - Missing sidecar (process written directly into `file`): drifted,
 *   `unadopted: true`, requires `service:command` to adopt via `accept`.
 * - Command or unclassified changes (`exec`, `cwd`, new `env` keys, exec health
 *   probe, malformed `vault exec` wrapper, unmanaged keys): requires `service:command`.
 * - Configure-only changes (`plainEnv`, `restart`, `dependsOn`, HTTP health
 *   probes, `stop`, `schedule`): requires `service:configure`.
 */
export const classifyComposeDrift = (
  revision: string,
  parsed: ParsedComposeProcess | undefined,
  sidecar: ProcessComposeSidecar | undefined,
): ServiceDrift => {
  if (sidecar === undefined) {
    return {
      drifted: true,
      unadopted: true,
      revision,
      fields: ['unadopted'],
      requiredGrant: 'service:command',
      summary: 'process entry found in process-compose YAML with no accepted sidecar (adopt with accept)',
    };
  }

  if (parsed === undefined) {
    return {
      drifted: true,
      revision,
      fields: ['unclassified'],
      requiredGrant: 'service:command',
      summary: 'process entry in YAML changed on disk and could not be parsed',
    };
  }

  if (parsed.malformedVaultWrapper === true) {
    return {
      drifted: true,
      revision,
      fields: ['unclassified'],
      requiredGrant: 'service:command',
      summary: 'process command uses a malformed or foreign vault exec wrapper',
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

  const prev = sidecar.acceptedProcess;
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
  if (parsed.extraKeysHash !== prev.extraKeysHash) {
    changed.push('unclassified');
    needsCommand = true;
  }
  if (!deepEqual(parsed.health, prev.health)) {
    changed.push('health');
    if (
      parsed.health?.readiness?.kind === 'exec'
      || parsed.health?.liveness?.kind === 'exec'
      || prev.health?.readiness?.kind === 'exec'
      || prev.health?.liveness?.kind === 'exec'
    ) {
      needsCommand = true;
    }
  }

  if (!deepEqual(parsed.plainEnv, prev.plainEnv)) changed.push('plainEnv');
  if (!deepEqual(parsed.restart, prev.restart)) changed.push('restart');
  if (!deepEqual(parsed.dependsOn, prev.dependsOn)) changed.push('dependsOn');
  if (!deepEqual(parsed.stop, prev.stop)) changed.push('stop');
  if (!deepEqual(parsed.schedule, prev.schedule)) changed.push('schedule');

  if (changed.length === 0) {
    changed.push('unclassified');
    needsCommand = true;
  }

  return {
    drifted: true,
    revision,
    fields: changed,
    requiredGrant: needsCommand ? 'service:command' : 'service:configure',
    summary: `process-compose YAML entry changed on disk: ${changed.join(', ')}`,
  };
};
