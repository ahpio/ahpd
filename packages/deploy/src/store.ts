/**
 * Persistent mode-0600 storage for `deployments.json` and `releases.json`,
 * startup incomplete-deploy recovery, and per-service deploy folder layout:
 *
 *   <stateDir>/deploy/
 *     deployments.json
 *     releases.json
 *     <service>/
 *       objects/
 *       releases/<folder>/
 *       current -> releases/<folder>
 *       deploy.log (mode 0600)
 *       deploy.lock
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertSafeServiceName } from './options.js';
import type { DeploymentRecord, DeployStepName, ReleaseRecord } from './types.js';

interface DeploymentsFile {
  version: 1;
  seq: number;
  rows: DeploymentRecord[];
}

interface ReleasesFile {
  version: 1;
  seq: number;
  rows: ReleaseRecord[];
}

const writeJsonAtomic = (file: string, data: unknown): void => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp.${String(process.pid)}.${String(Date.now())}`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
};

export interface ServiceDeployPaths {
  root: string;
  objectsDir: string;
  releasesDir: string;
  currentLink: string;
  logFile: string;
  lockFile: string;
}

export interface DeployStore {
  readonly baseDir: string;
  servicePaths(service: string): ServiceDeployPaths;
  /** Mark any deployment still `running` from a prior crash as `outcome unknown at <step>`. */
  recoverIncomplete(): DeploymentRecord[];

  nextDeploymentId(): string;
  nextReleaseId(shortSha: string): string;

  listDeployments(service?: string): DeploymentRecord[];
  readDeployment(service: string, id: string): DeploymentRecord | undefined;
  upsertDeployment(row: DeploymentRecord): void;

  listReleases(service?: string): ReleaseRecord[];
  readRelease(service: string, id: string): ReleaseRecord | undefined;
  currentRelease(service: string): ReleaseRecord | undefined;
  upsertRelease(row: ReleaseRecord): void;
  /** Mark `releaseId` as current for `service`, moving prior current to `previous`. */
  markCurrentRelease(service: string, releaseId: string): ReleaseRecord[];
  /** Update `pinned` flag on a release row. */
  setReleasePinned(service: string, releaseId: string, pinned: boolean): ReleaseRecord | undefined;
  /** Mark a release row `pruned: true` while keeping its history record forever. */
  markReleasePruned(service: string, releaseId: string): ReleaseRecord | undefined;
  /** Every service name that appears in stored deployments or releases. */
  knownServices(): string[];
}

const loadDeploymentsFile = (file: string): DeploymentsFile => {
  if (!existsSync(file)) return { version: 1, seq: 0, rows: [] };
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<DeploymentsFile>;
  if (parsed.version !== 1 || !Array.isArray(parsed.rows)) {
    throw new Error(`corrupt deployments store at ${file}`);
  }
  return {
    version: 1,
    seq: typeof parsed.seq === 'number' && Number.isInteger(parsed.seq) ? parsed.seq : parsed.rows.length,
    rows: parsed.rows,
  };
};

const loadReleasesFile = (file: string): ReleasesFile => {
  if (!existsSync(file)) return { version: 1, seq: 0, rows: [] };
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ReleasesFile>;
  if (parsed.version !== 1 || !Array.isArray(parsed.rows)) {
    throw new Error(`corrupt releases store at ${file}`);
  }
  return {
    version: 1,
    seq: typeof parsed.seq === 'number' && Number.isInteger(parsed.seq) ? parsed.seq : parsed.rows.length,
    rows: parsed.rows,
  };
};

const lastActiveStepOf = (row: DeploymentRecord): DeployStepName => {
  for (let i = row.steps.length - 1; i >= 0; i--) {
    const s = row.steps[i]!;
    if (s.status === 'running') return s.name;
  }
  const last = row.steps.at(-1);
  return last?.name ?? 'resolve';
};

/** Create or open the persistent deploy store rooted at `<stateDir>/deploy/`. */
export function createDeployStore(stateDir: string): DeployStore {
  const baseDir = join(stateDir, 'deploy');
  const deploymentsFile = join(baseDir, 'deployments.json');
  const releasesFile = join(baseDir, 'releases.json');

  const deployments = loadDeploymentsFile(deploymentsFile);
  const releases = loadReleasesFile(releasesFile);

  const saveDeployments = (): void => { writeJsonAtomic(deploymentsFile, deployments); };
  const saveReleases = (): void => { writeJsonAtomic(releasesFile, releases); };

  const servicePaths = (service: string): ServiceDeployPaths => {
    const safe = assertSafeServiceName(service);
    const root = join(baseDir, safe);
    return {
      root,
      objectsDir: join(root, 'objects'),
      releasesDir: join(root, 'releases'),
      currentLink: join(root, 'current'),
      logFile: join(root, 'deploy.log'),
      lockFile: join(root, 'deploy.lock'),
    };
  };

  return {
    baseDir,
    servicePaths,

    recoverIncomplete(): DeploymentRecord[] {
      const recovered: DeploymentRecord[] = [];
      const now = new Date().toISOString();
      for (const row of deployments.rows) {
        if (row.outcome !== 'running') continue;
        const step = lastActiveStepOf(row);
        row.outcome = `outcome unknown at ${step}`;
        row.finishedAt = now;
        for (const s of row.steps) {
          if (s.status === 'running') {
            s.status = 'failed';
            s.finishedAt = now;
            s.detail = 'host restarted before step finished';
          }
        }
        recovered.push({ ...row });
      }
      if (recovered.length > 0) saveDeployments();
      return recovered;
    },

    nextDeploymentId(): string {
      deployments.seq += 1;
      const num = String(deployments.seq).padStart(4, '0');
      const stamp = Date.now().toString(36).slice(-5);
      saveDeployments();
      return `dep-${num}-${stamp}`;
    },

    nextReleaseId(shortSha: string): string {
      releases.seq += 1;
      const num = String(releases.seq).padStart(4, '0');
      const clean = shortSha.replace(/[^a-zA-Z0-9._-]/gu, '').slice(0, 12) || 'rel';
      saveReleases();
      return `${num}-${clean}`;
    },

    listDeployments(service?: string): DeploymentRecord[] {
      const list = service === undefined
        ? deployments.rows
        : deployments.rows.filter((r) => r.service === service);
      return [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    },

    readDeployment(service: string, id: string): DeploymentRecord | undefined {
      return deployments.rows.find((r) => r.service === service && r.id === id);
    },

    upsertDeployment(row: DeploymentRecord): void {
      const idx = deployments.rows.findIndex((r) => r.service === row.service && r.id === row.id);
      const copy: DeploymentRecord = { ...row, steps: row.steps.map((s) => ({ ...s })) };
      if (idx === -1) deployments.rows.push(copy);
      else deployments.rows[idx] = copy;
      saveDeployments();
    },

    listReleases(service?: string): ReleaseRecord[] {
      const list = service === undefined
        ? releases.rows
        : releases.rows.filter((r) => r.service === service);
      return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    readRelease(service: string, id: string): ReleaseRecord | undefined {
      return releases.rows.find((r) => r.service === service && r.id === id);
    },

    currentRelease(service: string): ReleaseRecord | undefined {
      return releases.rows.find((r) => r.service === service && r.current);
    },

    upsertRelease(row: ReleaseRecord): void {
      const idx = releases.rows.findIndex((r) => r.service === row.service && r.id === row.id);
      const copy: ReleaseRecord = { ...row };
      if (idx === -1) releases.rows.push(copy);
      else releases.rows[idx] = copy;
      saveReleases();
    },

    markCurrentRelease(service: string, releaseId: string): ReleaseRecord[] {
      const touched: ReleaseRecord[] = [];
      const priorCurrent = releases.rows.find((r) => r.service === service && r.current && r.id !== releaseId);
      for (const r of releases.rows) {
        if (r.service !== service) continue;
        const nextCurrent = r.id === releaseId;
        const nextPrevious = priorCurrent !== undefined && r.id === priorCurrent.id;
        if (r.current !== nextCurrent || r.previous !== nextPrevious) {
          r.current = nextCurrent;
          r.previous = nextPrevious;
          touched.push({ ...r });
        }
      }
      saveReleases();
      return touched;
    },

    setReleasePinned(service: string, releaseId: string, pinned: boolean): ReleaseRecord | undefined {
      const row = releases.rows.find((r) => r.service === service && r.id === releaseId);
      if (row === undefined) return undefined;
      row.pinned = pinned;
      saveReleases();
      return { ...row };
    },

    markReleasePruned(service: string, releaseId: string): ReleaseRecord | undefined {
      const row = releases.rows.find((r) => r.service === service && r.id === releaseId);
      if (row === undefined) return undefined;
      row.pruned = true;
      saveReleases();
      return { ...row };
    },

    knownServices(): string[] {
      const names = new Set<string>();
      for (const d of deployments.rows) names.add(d.service);
      for (const r of releases.rows) names.add(r.service);
      return [...names].sort();
    },
  };
}
