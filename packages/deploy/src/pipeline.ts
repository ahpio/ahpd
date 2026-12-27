/**
 * End-to-end deploy and rollback pipelines for `@ahpd/deploy`.
 *
 * Deploy steps:
 *   resolve -> fetch -> build -> beforeSwitch -> switch -> restart -> check -> prune
 *
 * Rollback steps:
 *   resolve (verify release folder) -> switch -> restart -> check
 */

import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { RpcError } from '@ahpd/sdk';
import type { OperationCaller, ProcessWork } from '@ahpd/sdk';
import { acquireDeployLock } from './lock.js';
import {
  assertSafeServiceName,
  INVALID_PARAMS,
  parseDeployDeclaration,
  requireAllowedUser,
  validateVersionInput,
} from './options.js';
import { appendDeployLog, runStepProcess } from './runner.js';
import type { DeployStore } from './store.js';
import {
  checkImageDaemonRootless,
  fetchArtifactRelease,
  fetchGitRelease,
  fetchImageRelease,
  inspectLocalImage,
  pruneGitWorktrees,
  readImageReleaseMetadata,
  resolveArtifactRelease,
  resolveGitRelease,
  resolveImageDaemonEndpoint,
  resolveImageRelease,
  switchImageTag,
  untagImageRelease,
  type FetchContext,
  type ImageRuntimeContext,
  type ResolvedReleaseSource,
} from './strategies.js';
import type {
  DeployCheckConfig,
  DeployDeclaration,
  DeploymentOutcome,
  DeploymentRecord,
  DeploymentStepRecord,
  DeployOptions,
  DeployStepCommand,
  DeployStepName,
  ReleaseRecord,
  TargetServiceInfo,
} from './types.js';
import { whoAskedOf } from './types.js';

export interface PipelineDeps {
  options: DeployOptions;
  store: DeployStore;
  currentOsUser: string;
  gitBin: string;
  /** Optional test override for the OCI runtime CLI binary (`docker` or `podman`). */
  imageBin?: string | readonly string[];
  vaultExecBin: string | readonly string[];
  vaultExecEnv?: Record<string, string>;
  baseEnv?: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  /** Read a service row's kind and record from `x-ahpd-services://`. */
  readService(name: string): Promise<TargetServiceInfo | undefined>;
  /** Restart (or reload) the target service row as `plugin:deploy`. */
  restartService(service: TargetServiceInfo, verb: 'restart' | 'reload'): Promise<void>;
  /** Ensure host-owned service instance exists on `deployments` and `releases`. */
  ensureInstance(service: string): void;
  /** Notify list subscribers that a deployment row changed. */
  onDeploymentChanged(service: string, id: string): void;
  /** Notify list subscribers that a release row changed. */
  onReleaseChanged(service: string, id: string): void;
  /** Emit a `deploy` trigger event (`succeeded`, `failed`, `rolled_back`). */
  emitTrigger(event: 'succeeded' | 'failed' | 'rolled_back', payload: Record<string, unknown>): void;
}

/** Atomically swap `<service>/current` symlink to point at `releases/<folder>`. */
export const switchCurrentSymlink = (currentLink: string, targetFolderPath: string): void => {
  const linkDir = join(currentLink, '..');
  mkdirSync(linkDir, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    const absTarget = resolve(targetFolderPath);
    try {
      lstatSync(currentLink);
      unlinkSync(currentLink);
    } catch {
      // No existing link.
    }
    symlinkSync(absTarget, currentLink, 'junction');
    return;
  }
  const relTarget = relative(linkDir, targetFolderPath);
  const tmpLink = `${currentLink}.tmp.${String(process.pid)}.${String(Date.now())}`;
  symlinkSync(relTarget, tmpLink);
  renameSync(tmpLink, currentLink);
};

const sleepMs = async (ms: number, signal?: AbortSignal): Promise<void> => {
  if (ms <= 0) return;
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
    if (signal !== undefined) {
      const onAbort = (): void => { clearTimeout(t); resolve(); };
      if (signal.aborted) { clearTimeout(t); resolve(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
};

/** Replace exact `{image}` argv tokens with the validated `<repo>@sha256:<64-hex>` reference. */
const expandImageArgv = (argv: readonly string[], imageRef?: string): string[] =>
  imageRef === undefined ? [...argv] : argv.map((arg) => (arg === '{image}' ? imageRef : arg));

const imageStepExtraEnv = (imageRef?: string, imageDigest?: string): Record<string, string> => ({
  ...(imageRef === undefined ? {} : { AHPD_IMAGE: imageRef }),
  ...(imageDigest === undefined ? {} : { AHPD_IMAGE_DIGEST: imageDigest }),
});

const runHealthCheck = async (
  deps: PipelineDeps,
  service: string,
  deployId: string,
  releaseDir: string,
  version: string,
  logFile: string,
  check: DeployCheckConfig,
  signal?: AbortSignal,
  imageRef?: string,
  imageDigest?: string,
): Promise<{ ok: boolean; detail?: string }> => {
  const retries = check.retries ?? 3;
  const intervalMs = Math.round((check.intervalSeconds ?? 1) * 1000);
  const timeoutMs = check.timeoutSeconds !== undefined
    ? Math.round(check.timeoutSeconds * 1000)
    : deps.options.timeouts.checkMs;

  let lastDetail = 'check failed';
  for (let attempt = 1; attempt <= retries; attempt++) {
    if (signal?.aborted) return { ok: false, detail: 'aborted' };

    if (check.kind === 'http') {
      try {
        const res = await deps.fetchImpl(check.url, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        appendDeployLog(
          logFile,
          `[${new Date().toISOString()}] check attempt ${String(attempt)}/${String(retries)} http=${check.url} status=${String(res.status)}\n`,
        );
        if (res.ok) return { ok: true };
        lastDetail = `HTTP ${String(res.status)}`;
      } catch (error) {
        lastDetail = error instanceof Error ? error.message : String(error);
        appendDeployLog(
          logFile,
          `[${new Date().toISOString()}] check attempt ${String(attempt)}/${String(retries)} http=${check.url} error=${lastDetail}\n`,
        );
      }
    } else {
      const res = await runStepProcess({
        service,
        stepName: 'check',
        argv: expandImageArgv(check.argv, imageRef),
        cwd: releaseDir,
        logFile,
        passEnv: deps.options.passEnv,
        ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
        extraEnv: {
          AHPD_SERVICE: service,
          AHPD_RELEASE_DIR: releaseDir,
          AHPD_VERSION: version,
          AHPD_DEPLOY_ID: deployId,
          ...imageStepExtraEnv(imageRef, imageDigest),
        },
        ...(check.env === undefined ? {} : { secretEnv: check.env }),
        vaultExecBin: deps.vaultExecBin,
        ...(deps.vaultExecEnv === undefined ? {} : { vaultExecEnv: deps.vaultExecEnv }),
        timeoutMs,
        ...(signal === undefined ? {} : { signal }),
      });
      if (!res.timedOut && !res.aborted && res.code === 0) return { ok: true };
      lastDetail = res.timedOut
        ? `check timed out after ${String(timeoutMs)}ms`
        : res.aborted
          ? 'check aborted'
          : `check exited with code ${String(res.code)}`;
    }

    if (attempt < retries) await sleepMs(intervalMs, signal);
  }
  return { ok: false, detail: lastDetail };
};

const runCommandStep = async (
  deps: PipelineDeps,
  service: string,
  deployId: string,
  version: string,
  stepName: 'build' | 'beforeSwitch',
  cmd: DeployStepCommand,
  releaseDir: string,
  logFile: string,
  defaultTimeoutMs: number,
  signal?: AbortSignal,
  imageRef?: string,
  imageDigest?: string,
): Promise<void> => {
  const cwd = cmd.cwd !== undefined ? join(releaseDir, cmd.cwd) : releaseDir;
  const timeoutMs = cmd.timeoutSeconds !== undefined
    ? Math.round(cmd.timeoutSeconds * 1000)
    : defaultTimeoutMs;
  const res = await runStepProcess({
    service,
    stepName,
    argv: expandImageArgv(cmd.argv, imageRef),
    cwd,
    logFile,
    passEnv: deps.options.passEnv,
    ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
    extraEnv: {
      AHPD_SERVICE: service,
      AHPD_RELEASE_DIR: releaseDir,
      AHPD_VERSION: version,
      AHPD_DEPLOY_ID: deployId,
      ...imageStepExtraEnv(imageRef, imageDigest),
    },
    ...(cmd.env === undefined ? {} : { secretEnv: cmd.env }),
    vaultExecBin: deps.vaultExecBin,
    ...(deps.vaultExecEnv === undefined ? {} : { vaultExecEnv: deps.vaultExecEnv }),
    timeoutMs,
    ...(signal === undefined ? {} : { signal }),
  });
  if (res.timedOut) {
    throw new Error(`${stepName} timed out after ${String(timeoutMs)}ms; see deploy.log on the machine`);
  }
  if (res.aborted) {
    throw new Error(`${stepName} aborted`);
  }
  if (res.code !== 0) {
    throw new Error(`${stepName} exited with code ${String(res.code)}; see deploy.log on the machine`);
  }
};

const pruneOldReleases = async (
  deps: PipelineDeps,
  service: string,
  logFile: string,
  pinnedDaemonEndpoint?: string,
): Promise<number> => {
  const paths = deps.store.servicePaths(service);
  const all = deps.store.listReleases(service).filter((r) => !r.pruned);
  // Keep latest `keep` releases + current + previous + pinned.
  const keepIds = new Set<string>();
  for (const r of all.slice(0, deps.options.keep)) keepIds.add(r.id);
  for (const r of all) {
    if (r.current || r.previous || r.pinned) keepIds.add(r.id);
  }
  let prunedCount = 0;
  let prunedGit = false;
  let daemonEndpoint = pinnedDaemonEndpoint;
  let endpointResolved = pinnedDaemonEndpoint !== undefined;
  for (const r of all) {
    if (keepIds.has(r.id)) continue;
    const folderPath = join(paths.releasesDir, r.folder);
    if (r.strategy === 'image') {
      // Strictly validate image.json before untagging; refuse tampered/mismatched metadata.
      const meta = readImageReleaseMetadata(folderPath, service, r.id);
      const baseRtCtx: ImageRuntimeContext = {
        service,
        cwd: paths.objectsDir,
        logFile,
        options: deps.options,
        ...(deps.imageBin === undefined ? {} : { imageBin: deps.imageBin }),
        ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
      };
      if (!endpointResolved) {
        daemonEndpoint = await resolveImageDaemonEndpoint(baseRtCtx);
        endpointResolved = true;
      }
      const imageRtCtx: ImageRuntimeContext = {
        ...baseRtCtx,
        ...(daemonEndpoint === undefined ? {} : { daemonEndpoint }),
      };
      try {
        await untagImageRelease(imageRtCtx, meta.localTag);
      } catch {
        // Best-effort untagging during prune; still remove metadata folder and mark pruned.
      }
    } else if (r.strategy === 'git') {
      prunedGit = true;
    }
    try {
      if (existsSync(folderPath)) rmSync(folderPath, { recursive: true, force: true });
    } catch {
      // Best-effort removal; still mark pruned if directory is gone.
    }
    deps.store.markReleasePruned(service, r.id);
    deps.onReleaseChanged(service, r.id);
    prunedCount += 1;
  }
  if (prunedGit) {
    await pruneGitWorktrees({
      service,
      objectsDir: paths.objectsDir,
      logFile,
      gitBin: deps.gitBin,
      options: deps.options,
      ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
    });
  }
  return prunedCount;
};

/** Run a full versioned deploy for one service row. */
export async function executeDeploy(
  deps: PipelineDeps,
  serviceName: string,
  versionRaw: unknown,
  caller: OperationCaller | undefined,
  work?: ProcessWork,
): Promise<DeploymentRecord> {
  const service = assertSafeServiceName(serviceName);
  const versionAsked = validateVersionInput(versionRaw);
  requireAllowedUser(deps.options, deps.currentOsUser, 'deploy');

  const target = await deps.readService(service);
  if (target === undefined) {
    throw new RpcError(INVALID_PARAMS, `service ${service} not found`);
  }
  const decl = parseDeployDeclaration(target.record['deploy'], deps.options);

  deps.ensureInstance(service);
  const paths = deps.store.servicePaths(service);
  const deployId = deps.store.nextDeploymentId();
  const lock = acquireDeployLock(paths.lockFile, deployId, service);

  const priorCurrent = deps.store.currentRelease(service);
  const deployment: DeploymentRecord = {
    id: deployId,
    service,
    machine: deps.options.machine,
    strategy: decl.strategy,
    versionAsked,
    ...(priorCurrent === undefined ? {} : { from: priorCurrent.id }),
    whoAsked: whoAskedOf(caller),
    startedAt: new Date().toISOString(),
    steps: [],
    outcome: 'running',
  };

  const persist = (): void => {
    deps.store.upsertDeployment(deployment);
    deps.onDeploymentChanged(service, deployId);
  };

  const stepProgress: Record<DeployStepName, number> = {
    resolve: 0.1,
    fetch: 0.25,
    build: 0.45,
    beforeSwitch: 0.6,
    switch: 0.72,
    restart: 0.82,
    check: 0.92,
    prune: 0.98,
  };

  const beginStep = (name: DeployStepName): DeploymentStepRecord => {
    const rec: DeploymentStepRecord = { name, status: 'running', startedAt: new Date().toISOString() };
    deployment.steps.push(rec);
    persist();
    work?.report({ progress: stepProgress[name], line: `[${service}] ${name}...` });
    return rec;
  };

  const okStep = (rec: DeploymentStepRecord, detail?: string): void => {
    rec.status = 'ok';
    rec.finishedAt = new Date().toISOString();
    if (detail !== undefined) rec.detail = detail;
    persist();
    work?.report({ line: `[${service}] ${rec.name} ok${detail ? `: ${detail}` : ''}` });
  };

  const skipStep = (name: DeployStepName, detail: string): void => {
    const now = new Date().toISOString();
    deployment.steps.push({ name, status: 'skipped', startedAt: now, finishedAt: now, detail });
    persist();
  };

  const failAt = (rec: DeploymentStepRecord, error: unknown): never => {
    const msg = error instanceof Error ? error.message : String(error);
    rec.status = 'failed';
    rec.finishedAt = new Date().toISOString();
    rec.detail = msg;
    deployment.outcome = `failed at ${rec.name}` as DeploymentOutcome;
    deployment.finishedAt = rec.finishedAt;
    deployment.error = msg;
    persist();
    work?.report({ line: `[${service}] failed at ${rec.name}: ${msg}`, error: msg });
    deps.emitTrigger('failed', {
      deploymentId: deployId,
      service,
      machine: deps.options.machine,
      step: rec.name,
      outcome: deployment.outcome,
    });
    throw error;
  };

  persist();

  let currentStep: DeploymentStepRecord | undefined;
  let releaseRecord: ReleaseRecord | undefined;
  let releaseDir = '';

  try {
    // 1. resolve
    currentStep = beginStep('resolve');
    const fetchCtxBase: Omit<FetchContext, 'releaseDir'> = {
      service,
      deployId,
      versionAsked,
      declaration: decl,
      options: deps.options,
      objectsDir: paths.objectsDir,
      logFile: paths.logFile,
      gitBin: deps.gitBin,
      ...(deps.imageBin === undefined ? {} : { imageBin: deps.imageBin }),
      vaultExecBin: deps.vaultExecBin,
      ...(deps.vaultExecEnv === undefined ? {} : { vaultExecEnv: deps.vaultExecEnv }),
      ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
      fetchImpl: deps.fetchImpl,
      ...(work?.signal === undefined ? {} : { signal: work.signal }),
    };

    const resolved: ResolvedReleaseSource = decl.strategy === 'git'
      ? await resolveGitRelease({ ...fetchCtxBase, releaseDir: paths.releasesDir })
      : decl.strategy === 'artifact'
        ? await resolveArtifactRelease({ ...fetchCtxBase, releaseDir: paths.releasesDir })
        : await resolveImageRelease({ ...fetchCtxBase, releaseDir: paths.releasesDir });

    const releaseId = deps.store.nextReleaseId(resolved.sha.slice(0, 8));
    releaseDir = join(paths.releasesDir, releaseId);
    deployment.versionResolved = resolved.versionResolved;
    deployment.to = releaseId;
    okStep(currentStep, resolved.versionResolved);

    const imageRef = decl.strategy === 'image' ? resolved.imageRef : undefined;
    const imageDigest = decl.strategy === 'image' ? `sha256:${resolved.sha}` : undefined;
    const daemonEndpoint = resolved.daemonEndpoint;
    const imageRtCtx: ImageRuntimeContext = {
      service,
      cwd: paths.objectsDir,
      logFile: paths.logFile,
      options: deps.options,
      ...(deps.imageBin === undefined ? {} : { imageBin: deps.imageBin }),
      ...(daemonEndpoint === undefined ? {} : { daemonEndpoint }),
      ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
      ...(work?.signal === undefined ? {} : { signal: work.signal }),
    };

    // 2. fetch
    currentStep = beginStep('fetch');
    mkdirSync(paths.releasesDir, { recursive: true, mode: 0o755 });
    const fetchCtx: FetchContext = {
      ...fetchCtxBase,
      releaseDir,
      ...(daemonEndpoint === undefined ? {} : { daemonEndpoint }),
    };
    if (decl.strategy === 'git') await fetchGitRelease(fetchCtx, resolved);
    else if (decl.strategy === 'artifact') await fetchArtifactRelease(fetchCtx, resolved);
    else await fetchImageRelease(fetchCtx, resolved, releaseId);
    okStep(currentStep, releaseId);

    // 3. build
    if (decl.build !== undefined) {
      currentStep = beginStep('build');
      await runCommandStep(
        deps,
        service,
        deployId,
        resolved.versionResolved,
        'build',
        decl.build,
        releaseDir,
        paths.logFile,
        deps.options.timeouts.buildMs,
        work?.signal,
      );
      okStep(currentStep);
    } else {
      skipStep('build', 'no build step declared');
    }

    // 4. beforeSwitch
    if (decl.beforeSwitch !== undefined) {
      currentStep = beginStep('beforeSwitch');
      await runCommandStep(
        deps,
        service,
        deployId,
        resolved.versionResolved,
        'beforeSwitch',
        decl.beforeSwitch,
        releaseDir,
        paths.logFile,
        deps.options.timeouts.beforeSwitchMs,
        work?.signal,
        imageRef,
        imageDigest,
      );
      okStep(currentStep);
    } else {
      skipStep('beforeSwitch', 'no beforeSwitch step declared');
    }

    // 5. switch
    currentStep = beginStep('switch');
    if (decl.strategy === 'image') {
      await switchImageTag(imageRtCtx, resolved.imageRef!);
    }
    switchCurrentSymlink(paths.currentLink, releaseDir);
    releaseRecord = {
      id: releaseId,
      service,
      sha: resolved.sha,
      version: versionAsked,
      strategy: decl.strategy,
      folder: releaseId,
      createdAt: new Date().toISOString(),
      current: true,
      previous: false,
      pinned: false,
      pruned: false,
      deploymentId: deployId,
    };
    deps.store.upsertRelease(releaseRecord);
    for (const touched of deps.store.markCurrentRelease(service, releaseId)) {
      deps.onReleaseChanged(service, touched.id);
    }
    deps.onReleaseChanged(service, releaseId);
    okStep(currentStep, releaseId);

    // 6. restart
    currentStep = beginStep('restart');
    await deps.restartService(target, decl.restartVerb ?? 'restart');
    okStep(currentStep);

    // 7. check (and conditional switch-back ONLY when migrations === 'expand-only')
    let switchedBack = false;
    if (decl.check !== undefined) {
      currentStep = beginStep('check');
      const result = await runHealthCheck(
        deps,
        service,
        deployId,
        releaseDir,
        resolved.versionResolved,
        paths.logFile,
        decl.check,
        work?.signal,
        imageRef,
        imageDigest,
      );
      if (result.ok) {
        okStep(currentStep);
      } else if (decl.migrations === 'expand-only' && priorCurrent !== undefined && !priorCurrent.pruned) {
        const priorDir = join(paths.releasesDir, priorCurrent.folder);
        if (existsSync(priorDir)) {
          currentStep.status = 'failed';
          currentStep.finishedAt = new Date().toISOString();
          currentStep.detail = `${result.detail ?? 'check failed'}; switching back to ${priorCurrent.id}`;
          work?.report({ line: `[${service}] check failed; switching back to ${priorCurrent.id}` });
          if (priorCurrent.strategy === 'image') {
            let priorMeta;
            try {
              priorMeta = readImageReleaseMetadata(priorDir, service, priorCurrent.id);
            } catch (metaErr) {
              const reasonMsg = metaErr instanceof Error ? metaErr.message : String(metaErr);
              throw failAt(currentStep, new Error(`health check failed (${result.detail ?? 'unhealthy'}) and previous image metadata is invalid: ${reasonMsg}`));
            }
            const switchBackTarget = (await inspectLocalImage(imageRtCtx, priorMeta.localTag))
              ? priorMeta.localTag
              : (await inspectLocalImage(imageRtCtx, priorMeta.image))
                ? priorMeta.image
                : undefined;
            if (switchBackTarget === undefined) {
              throw failAt(currentStep, new Error(`health check failed (${result.detail ?? 'unhealthy'}) and previous image ${priorMeta.image} is missing locally`));
            }
            await switchImageTag(imageRtCtx, switchBackTarget);
          }
          switchCurrentSymlink(paths.currentLink, priorDir);
          for (const touched of deps.store.markCurrentRelease(service, priorCurrent.id)) {
            deps.onReleaseChanged(service, touched.id);
          }
          await deps.restartService(target, decl.restartVerb ?? 'restart');
          switchedBack = true;
        } else {
          failAt(currentStep, new Error(`health check failed (${result.detail ?? 'unhealthy'}) and previous release folder is absent`));
        }
      } else {
        failAt(currentStep, new Error(`health check failed (${result.detail ?? 'unhealthy'})`));
      }
    } else {
      skipStep('check', 'no health check declared');
    }

    // 8. prune
    currentStep = beginStep('prune');
    const prunedCount = await pruneOldReleases(deps, service, paths.logFile, daemonEndpoint);
    okStep(currentStep, `pruned ${String(prunedCount)}`);

    deployment.outcome = switchedBack
      ? 'switched back'
      : decl.check !== undefined
        ? 'switched, checked'
        : 'switched, unchecked';
    deployment.finishedAt = new Date().toISOString();
    persist();

    work?.report({ progress: 1, line: `[${service}] ${deployment.outcome}` });
    deps.emitTrigger(switchedBack ? 'failed' : 'succeeded', {
      deploymentId: deployId,
      service,
      machine: deps.options.machine,
      releaseId,
      outcome: deployment.outcome,
    });

    return deployment;
  } catch (error) {
    if (deployment.outcome === 'running') {
      const step = currentStep ?? beginStep('resolve');
      failAt(step, error);
    }
    throw error;
  } finally {
    lock.release();
  }
}

/** Roll back a service to any existing unpruned release row on disk. */
export async function executeRollback(
  deps: PipelineDeps,
  serviceName: string,
  releaseId: string,
  caller: OperationCaller | undefined,
): Promise<DeploymentRecord> {
  const service = assertSafeServiceName(serviceName);
  requireAllowedUser(deps.options, deps.currentOsUser, 'rollback');

  const release = deps.store.readRelease(service, releaseId);
  if (release === undefined) {
    throw new RpcError(INVALID_PARAMS, `release ${service}/${releaseId} not found`);
  }
  if (release.pruned) {
    throw new RpcError(INVALID_PARAMS, `release ${service}/${releaseId} has been pruned and is no longer on disk`);
  }
  const paths = deps.store.servicePaths(service);
  const releaseDir = join(paths.releasesDir, release.folder);
  if (!existsSync(releaseDir)) {
    throw new RpcError(INVALID_PARAMS, `release folder for ${service}/${releaseId} is missing on disk`);
  }

  const target = await deps.readService(service);
  if (target === undefined) {
    throw new RpcError(INVALID_PARAMS, `service ${service} not found`);
  }

  let rollbackImageTarget: string | undefined;
  let rollbackImageRef: string | undefined;
  let rollbackImageDigest: string | undefined;
  let rollbackImageRtCtx: ImageRuntimeContext = {
    service,
    cwd: paths.objectsDir,
    logFile: paths.logFile,
    options: deps.options,
    ...(deps.imageBin === undefined ? {} : { imageBin: deps.imageBin }),
    ...(deps.baseEnv === undefined ? {} : { baseEnv: deps.baseEnv }),
  };
  if (release.strategy === 'image') {
    const meta = readImageReleaseMetadata(releaseDir, service, releaseId);
    const rbDaemonEndpoint = await resolveImageDaemonEndpoint(rollbackImageRtCtx);
    rollbackImageRtCtx = {
      ...rollbackImageRtCtx,
      ...(rbDaemonEndpoint === undefined ? {} : { daemonEndpoint: rbDaemonEndpoint }),
    };
    await checkImageDaemonRootless(rollbackImageRtCtx);
    const hasLocalTag = await inspectLocalImage(rollbackImageRtCtx, meta.localTag);
    const hasDigest = hasLocalTag ? false : await inspectLocalImage(rollbackImageRtCtx, meta.image);
    if (!hasLocalTag && !hasDigest) {
      throw new RpcError(
        INVALID_PARAMS,
        `image ${meta.image} (${meta.localTag}) is no longer present locally; rollback never contacts a registry — run deploy with version ${meta.digest} to pull it again`,
      );
    }
    rollbackImageTarget = hasLocalTag ? meta.localTag : meta.image;
    rollbackImageRef = meta.image;
    rollbackImageDigest = meta.digest;
  }
  const declRaw = target.record['deploy'];
  let check: DeployCheckConfig | undefined;
  let restartVerb: 'restart' | 'reload' = 'restart';
  if (declRaw !== undefined) {
    try {
      const parsed: DeployDeclaration = parseDeployDeclaration(declRaw, deps.options);
      check = parsed.check;
      restartVerb = parsed.restartVerb ?? 'restart';
    } catch {
      // Allow rollback even if fetch allowlist changed, as rollback runs no fetch/build code.
    }
  }

  deps.ensureInstance(service);
  const deployId = deps.store.nextDeploymentId();
  const lock = acquireDeployLock(paths.lockFile, deployId, service);

  const priorCurrent = deps.store.currentRelease(service);
  const deployment: DeploymentRecord = {
    id: deployId,
    service,
    machine: deps.options.machine,
    strategy: release.strategy,
    versionAsked: release.version,
    versionResolved: release.sha,
    ...(priorCurrent === undefined ? {} : { from: priorCurrent.id }),
    to: release.id,
    whoAsked: whoAskedOf(caller),
    startedAt: new Date().toISOString(),
    steps: [],
    outcome: 'running',
    rollbackOf: priorCurrent?.deploymentId ?? release.deploymentId,
  };

  const persist = (): void => {
    deps.store.upsertDeployment(deployment);
    deps.onDeploymentChanged(service, deployId);
  };

  const beginStep = (name: DeployStepName): DeploymentStepRecord => {
    const rec: DeploymentStepRecord = { name, status: 'running', startedAt: new Date().toISOString() };
    deployment.steps.push(rec);
    persist();
    return rec;
  };

  const okStep = (rec: DeploymentStepRecord, detail?: string): void => {
    rec.status = 'ok';
    rec.finishedAt = new Date().toISOString();
    if (detail !== undefined) rec.detail = detail;
    persist();
  };

  persist();
  let currentStep: DeploymentStepRecord | undefined;

  try {
    currentStep = beginStep('switch');
    if (release.strategy === 'image' && rollbackImageTarget !== undefined) {
      await switchImageTag(rollbackImageRtCtx, rollbackImageTarget);
    }
    switchCurrentSymlink(paths.currentLink, releaseDir);
    for (const touched of deps.store.markCurrentRelease(service, release.id)) {
      deps.onReleaseChanged(service, touched.id);
    }
    okStep(currentStep, release.id);

    currentStep = beginStep('restart');
    await deps.restartService(target, restartVerb);
    okStep(currentStep);

    if (check !== undefined) {
      currentStep = beginStep('check');
      const res = await runHealthCheck(
        deps,
        service,
        deployId,
        releaseDir,
        rollbackImageRef ?? release.sha,
        paths.logFile,
        check,
        undefined,
        rollbackImageRef,
        rollbackImageDigest,
      );
      if (!res.ok) {
        currentStep.status = 'failed';
        currentStep.finishedAt = new Date().toISOString();
        currentStep.detail = res.detail ?? 'check failed';
        deployment.outcome = 'failed at check';
        deployment.finishedAt = currentStep.finishedAt;
        deployment.error = currentStep.detail;
        persist();
        deps.emitTrigger('failed', {
          deploymentId: deployId,
          service,
          machine: deps.options.machine,
          rollbackOf: deployment.rollbackOf,
          outcome: deployment.outcome,
        });
        throw new Error(`rollback health check failed (${currentStep.detail})`);
      }
      okStep(currentStep);
    }

    deployment.outcome = check !== undefined ? 'switched, checked' : 'switched, unchecked';
    deployment.finishedAt = new Date().toISOString();
    persist();
    deps.emitTrigger('rolled_back', {
      deploymentId: deployId,
      service,
      machine: deps.options.machine,
      releaseId: release.id,
      rollbackOf: deployment.rollbackOf,
      outcome: deployment.outcome,
    });
    return deployment;
  } catch (error) {
    if (deployment.outcome === 'running') {
      const step = currentStep ?? beginStep('switch');
      const msg = error instanceof Error ? error.message : String(error);
      step.status = 'failed';
      step.finishedAt = new Date().toISOString();
      step.detail = msg;
      deployment.outcome = `failed at ${step.name}` as DeploymentOutcome;
      deployment.finishedAt = step.finishedAt;
      deployment.error = msg;
      persist();
      deps.emitTrigger('failed', {
        deploymentId: deployId,
        service,
        machine: deps.options.machine,
        rollbackOf: deployment.rollbackOf,
        outcome: deployment.outcome,
      });
    }
    throw error;
  } finally {
    lock.release();
  }
}
