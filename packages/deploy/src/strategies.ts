/**
 * Deploy fetch strategies:
 * - `git`: bare object store per repo under `<service>/objects/` + clean
 *   detached worktree checkout at the resolved commit SHA.
 * - `artifact`: HTTPS-only download (never `http:` or `file:`) with `{version}`
 *   expansion, mandatory SHA-256 verification, and zero-dependency safe `untar`.
 * - `image`: OCI image pull via `docker` or `podman` (rootless by default unless
 *   file-only `allowRootfulDaemon: true`), isolated temp `DOCKER_CONFIG` /
 *   `REGISTRY_AUTH_FILE` with vault-backed `--password-stdin` login, immutable
 *   `RepoDigests` pinning, and local `ahpd-deploy/<service>:<releaseId>` + `:current` tags.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RpcError } from '@ahpd/sdk';
import {
  artifactSourceAllowed,
  assertHttpsUrl,
  assertNoControlChars,
  DENIED,
  imageRegistryOf,
  imageRepoAllowed,
  INVALID_PARAMS,
  localImageRepo,
  parseSha256Hex,
  validateArtifactVersionSegment,
  validateImageRepo,
  validateImageVersion,
} from './options.js';
import { appendDeployLog, runStepProcess } from './runner.js';
import { safeUntar } from './untar.js';
import type { DeployDeclaration, DeployOptions } from './types.js';

const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
const FULL_SHA_RE = /^[0-9a-f]{40}$/u;

/**
 * Single-line Node helper invoked via `ahpd vault exec` so the registry
 * password arrives only via `process.env.AHPD_REGISTRY_PASSWORD` and is piped
 * to `<runtime> login --password-stdin` with `shell: false` (never in argv).
 */
const REGISTRY_LOGIN_HELPER_JS =
  'const{spawnSync}=require("node:child_process");'
  + 'const[reg,user,bin,...prefix]=process.argv.slice(1);'
  + 'const pw=process.env.AHPD_REGISTRY_PASSWORD??"";'
  + 'if(!pw){process.stderr.write("missing registry password\\n");process.exit(1);}'
  + 'const r=spawnSync(bin,[...prefix,"login","--username",user,"--password-stdin",reg],{input:pw+"\\n",stdio:["pipe","inherit","inherit"],shell:false});'
  + 'if(r.error){process.stderr.write(r.error.message+"\\n");process.exit(1);}'
  + 'process.exit(r.status??1);';

export interface ImageReleaseMetadata {
  version: 1;
  image: string;
  repository: string;
  digest: string;
  versionAsked: string;
  localTag: string;
  currentTag: string;
}

export interface FetchContext {
  service: string;
  deployId: string;
  versionAsked: string;
  declaration: DeployDeclaration;
  options: DeployOptions;
  objectsDir: string;
  releaseDir: string;
  logFile: string;
  gitBin: string;
  /** Optional test override for the container runtime binary (`options.image.binary ?? options.image.runtime`). */
  imageBin?: string | readonly string[];
  /** Explicit daemon endpoint pinned for every runtime call in this deploy (`DOCKER_HOST` / `CONTAINER_HOST`). */
  daemonEndpoint?: string;
  vaultExecBin: string | readonly string[];
  vaultExecEnv?: Record<string, string>;
  baseEnv?: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
}

export interface ResolvedReleaseSource {
  sha: string;
  versionResolved: string;
  /** For `git`, path to the bare object store so `fetch` checks out from it. */
  bareRepoDir?: string;
  /** For `artifact`, validated HTTPS artifact URL and mandatory expected SHA-256. */
  artifactUrl?: URL;
  expectedChecksum?: string;
  /** For `image`, validated `registry/repository` and immutable `<repo>@sha256:<64-hex>` reference. */
  imageRepository?: string;
  imageRef?: string;
  /** For `image`, resolved daemon endpoint pinned across all runtime calls in this deploy. */
  daemonEndpoint?: string;
}

/** Shared context for local OCI runtime commands (rootless check, tag, inspect, untag). */
export interface ImageRuntimeContext {
  service: string;
  cwd: string;
  logFile: string;
  options: DeployOptions;
  imageBin?: string | readonly string[];
  /** Explicit daemon endpoint pinned for every runtime call (`DOCKER_HOST` for docker, `CONTAINER_HOST` for podman). */
  daemonEndpoint?: string;
  baseEnv?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

const repoHash = (repo: string): string =>
  createHash('sha256').update(repo, 'utf8').digest('hex').slice(0, 16);

const runGit = async (
  ctx: FetchContext,
  stepName: string,
  gitArgs: string[],
  captureStdout = false,
): Promise<{ stdout: string }> => {
  mkdirSync(ctx.objectsDir, { recursive: true, mode: 0o700 });
  const res = await runStepProcess({
    service: ctx.service,
    stepName,
    argv: [ctx.gitBin, ...gitArgs],
    cwd: ctx.objectsDir,
    logFile: ctx.logFile,
    passEnv: ctx.options.passEnv,
    ...(ctx.baseEnv === undefined ? {} : { baseEnv: ctx.baseEnv }),
    ...(ctx.declaration.fetchEnv === undefined ? {} : { secretEnv: ctx.declaration.fetchEnv }),
    vaultExecBin: ctx.vaultExecBin,
    ...(ctx.vaultExecEnv === undefined ? {} : { vaultExecEnv: ctx.vaultExecEnv }),
    timeoutMs: ctx.options.timeouts.fetchMs,
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
    captureStdout,
  });
  if (res.timedOut) throw new Error(`${stepName} timed out after ${String(ctx.options.timeouts.fetchMs)}ms; see deploy.log on the machine`);
  if (res.aborted) throw new Error(`${stepName} aborted`);
  if (res.code !== 0) {
    throw new Error(`${stepName} exited with code ${String(res.code)}; see deploy.log on the machine`);
  }
  return { stdout: (res.stdout ?? '').trim() };
};

/** Resolve a `git` version to its 40-char commit SHA using the service's bare object store. */
export async function resolveGitRelease(ctx: FetchContext): Promise<ResolvedReleaseSource> {
  const repo = ctx.declaration.repo;
  if (repo === undefined) throw new RpcError(INVALID_PARAMS, 'git deploy requires deploy.repo');
  const bareRepoDir = join(ctx.objectsDir, `${repoHash(repo)}.git`);

  if (!existsSync(bareRepoDir)) {
    await runGit(ctx, 'resolve', ['clone', '--bare', '--', repo, bareRepoDir]);
  } else {
    await runGit(ctx, 'resolve', [
      '--git-dir', bareRepoDir,
      'fetch', '--prune', 'origin',
      '+refs/heads/*:refs/heads/*',
      '+refs/tags/*:refs/tags/*',
    ]);
  }

  let sha: string | undefined;
  try {
    const out = await runGit(ctx, 'resolve', [
      '--git-dir', bareRepoDir,
      'rev-parse', '--verify', '--end-of-options', `${ctx.versionAsked}^{commit}`,
    ], true);
    if (FULL_SHA_RE.test(out.stdout)) sha = out.stdout;
  } catch {
    // Try fetching the specific ref or commit directly from origin.
    await runGit(ctx, 'resolve', ['--git-dir', bareRepoDir, 'fetch', 'origin', '--', ctx.versionAsked]);
    const out = await runGit(ctx, 'resolve', [
      '--git-dir', bareRepoDir,
      'rev-parse', '--verify', 'FETCH_HEAD^{commit}',
    ], true);
    if (FULL_SHA_RE.test(out.stdout)) sha = out.stdout;
  }

  if (sha === undefined) {
    throw new Error(`resolve could not resolve git version ${JSON.stringify(ctx.versionAsked)} to a commit SHA`);
  }
  return { sha, versionResolved: sha, bareRepoDir };
}

/** Check out a clean detached worktree at `resolved.sha` into `ctx.releaseDir`. */
export async function fetchGitRelease(
  ctx: FetchContext,
  resolved: ResolvedReleaseSource,
): Promise<void> {
  if (resolved.bareRepoDir === undefined) {
    throw new Error('internal error: missing bareRepoDir for git fetch');
  }
  mkdirSync(ctx.releaseDir, { recursive: true, mode: 0o755 });
  await runGit(ctx, 'fetch', [
    '--git-dir', resolved.bareRepoDir,
    'worktree', 'add', '--detach', '--force', ctx.releaseDir, resolved.sha,
  ]);
}

/** Prune stale worktree metadata inside `<service>/objects/*.git` after removing release folders. */
export async function pruneGitWorktrees(
  ctx: Pick<FetchContext, 'service' | 'objectsDir' | 'logFile' | 'gitBin' | 'options' | 'baseEnv'>,
): Promise<void> {
  if (!existsSync(ctx.objectsDir)) return;
  const { readdirSync } = await import('node:fs');
  for (const entry of readdirSync(ctx.objectsDir)) {
    if (!entry.endsWith('.git')) continue;
    const bare = join(ctx.objectsDir, entry);
    try {
      await runStepProcess({
        service: ctx.service,
        stepName: 'prune',
        argv: [ctx.gitBin, '--git-dir', bare, 'worktree', 'prune'],
        cwd: ctx.objectsDir,
        logFile: ctx.logFile,
        passEnv: ctx.options.passEnv,
        ...(ctx.baseEnv === undefined ? {} : { baseEnv: ctx.baseEnv }),
        timeoutMs: 30_000,
      });
    } catch {
      // Best-effort metadata cleanup.
    }
  }
}

const expandVersionTemplate = (template: string, version: string): string =>
  template.replaceAll('{version}', version);

const parseChecksumBody = (body: string): string => {
  const firstToken = body.trim().split(/\s+/u)[0] ?? '';
  return parseSha256Hex(firstToken, 'checksumUrl response');
};

/** Resolve an `artifact` release: validate HTTPS URL, allowlist, and mandatory SHA-256. */
export async function resolveArtifactRelease(ctx: FetchContext): Promise<ResolvedReleaseSource> {
  const version = validateArtifactVersionSegment(ctx.versionAsked);
  const sourceTemplate = ctx.declaration.source;
  if (sourceTemplate === undefined) {
    throw new RpcError(INVALID_PARAMS, 'artifact deploy requires deploy.source');
  }
  const expandedUrl = expandVersionTemplate(sourceTemplate, version);
  const artifactUrl = assertHttpsUrl(expandedUrl, 'deploy.source');
  if (!artifactSourceAllowed(artifactUrl, ctx.options.artifact.allowedSources)) {
    throw new RpcError(
      DENIED,
      `artifact URL ${artifactUrl.href} is not allowed by artifact.allowedSources`,
    );
  }

  let expectedChecksum = ctx.declaration.checksum;
  if (expectedChecksum === undefined && ctx.declaration.checksumUrl !== undefined) {
    const checksumExpanded = expandVersionTemplate(ctx.declaration.checksumUrl, version);
    const checksumUrl = assertHttpsUrl(checksumExpanded, 'deploy.checksumUrl');
    if (!artifactSourceAllowed(checksumUrl, ctx.options.artifact.allowedSources)) {
      throw new RpcError(
        DENIED,
        `checksum URL ${checksumUrl.href} is not allowed by artifact.allowedSources`,
      );
    }
    const res = await ctx.fetchImpl(checksumUrl.href, {
      signal: ctx.signal ?? AbortSignal.timeout(ctx.options.timeouts.fetchMs),
    });
    if (!res.ok) {
      throw new Error(`failed to fetch checksum from ${checksumUrl.href} (HTTP ${String(res.status)})`);
    }
    if (res.url !== '') {
      const finalUrl = assertHttpsUrl(res.url, 'checksum redirect target');
      if (!artifactSourceAllowed(finalUrl, ctx.options.artifact.allowedSources)) {
        throw new RpcError(DENIED, `checksum redirect target ${finalUrl.href} is not allowed by artifact.allowedSources`);
      }
    }
    expectedChecksum = parseChecksumBody(await res.text());
  }

  if (expectedChecksum === undefined) {
    throw new RpcError(INVALID_PARAMS, 'artifact deploy requires a SHA-256 checksum');
  }
  const normalizedSha = parseSha256Hex(expectedChecksum, 'deploy.checksum');
  return {
    sha: normalizedSha,
    versionResolved: version,
    artifactUrl,
    expectedChecksum: normalizedSha,
  };
}

/** Download the HTTPS artifact, verify SHA-256, and unpack via safe zero-dependency `untar`. */
export async function fetchArtifactRelease(
  ctx: FetchContext,
  resolved: ResolvedReleaseSource,
): Promise<void> {
  if (resolved.artifactUrl === undefined || resolved.expectedChecksum === undefined) {
    throw new Error('internal error: missing artifactUrl or expectedChecksum');
  }
  appendDeployLog(ctx.logFile, `\n[${new Date().toISOString()}] step=fetch artifact=${resolved.artifactUrl.href}\n`);

  const res = await ctx.fetchImpl(resolved.artifactUrl.href, {
    signal: ctx.signal ?? AbortSignal.timeout(ctx.options.timeouts.fetchMs),
  });
  if (!res.ok) {
    throw new Error(`artifact download failed with HTTP ${String(res.status)}; see deploy.log on the machine`);
  }
  if (res.url !== '') {
    const finalUrl = assertHttpsUrl(res.url, 'artifact redirect target');
    if (!artifactSourceAllowed(finalUrl, ctx.options.artifact.allowedSources)) {
      throw new RpcError(DENIED, `artifact redirect target ${finalUrl.href} is not allowed by artifact.allowedSources`);
    }
  }

  const rawBytes = Buffer.from(await res.arrayBuffer());
  if (rawBytes.length > MAX_ARTIFACT_BYTES) {
    throw new RpcError(INVALID_PARAMS, `artifact exceeds maximum size (${String(MAX_ARTIFACT_BYTES)} bytes)`);
  }

  const actualHex = createHash('sha256').update(rawBytes).digest('hex');
  const expectedBuf = Buffer.from(resolved.expectedChecksum, 'hex');
  const actualBuf = Buffer.from(actualHex, 'hex');
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    throw new RpcError(
      INVALID_PARAMS,
      `artifact SHA-256 mismatch: expected ${resolved.expectedChecksum}, got ${actualHex}`,
    );
  }

  const files = safeUntar(rawBytes, ctx.releaseDir);
  appendDeployLog(
    ctx.logFile,
    `[${new Date().toISOString()}] verified sha256=${actualHex} unpacked ${String(files.length)} files\n`,
  );
}

/** Resolve the container CLI argv prefix (`imageBin` test override, file-only `image.binary`, or `image.runtime`). */
export const resolveImageBinary = (
  options: DeployOptions,
  overrideBin?: string | readonly string[],
): string[] => {
  if (overrideBin !== undefined) return typeof overrideBin === 'string' ? [overrideBin] : [...overrideBin];
  return [options.image.binary ?? options.image.runtime];
};

const runtimeBaseExtraEnv = (
  options: DeployOptions,
  baseEnv: NodeJS.ProcessEnv | undefined,
  authDir?: string,
  daemonEndpoint?: string,
): Record<string, string> => {
  const out: Record<string, string> = {};
  const src = baseEnv ?? process.env;
  if (typeof src['XDG_RUNTIME_DIR'] === 'string' && src['XDG_RUNTIME_DIR'] !== '') {
    out['XDG_RUNTIME_DIR'] = src['XDG_RUNTIME_DIR'];
  }
  if (daemonEndpoint !== undefined && daemonEndpoint !== '') {
    if (options.image.runtime === 'podman') out['CONTAINER_HOST'] = daemonEndpoint;
    else out['DOCKER_HOST'] = daemonEndpoint;
  }
  if (authDir !== undefined) {
    out['DOCKER_CONFIG'] = authDir;
    out['REGISTRY_AUTH_FILE'] = join(authDir, 'auth.json');
  }
  return out;
};

const runImageCli = async (
  ctx: ImageRuntimeContext,
  stepName: string,
  args: string[],
  opts: {
    captureStdout?: boolean;
    timeoutMs?: number;
    authDir?: string;
    allowNonZero?: boolean;
    skipDaemonEndpoint?: boolean;
  } = {},
): Promise<{ code: number; stdout: string }> => {
  mkdirSync(ctx.cwd, { recursive: true, mode: 0o700 });
  const binArgv = resolveImageBinary(ctx.options, ctx.imageBin);
  const timeoutMs = opts.timeoutMs ?? ctx.options.timeouts.fetchMs;
  const res = await runStepProcess({
    service: ctx.service,
    stepName,
    argv: [...binArgv, ...args],
    cwd: ctx.cwd,
    logFile: ctx.logFile,
    passEnv: ctx.options.passEnv,
    ...(ctx.baseEnv === undefined ? {} : { baseEnv: ctx.baseEnv }),
    extraEnv: runtimeBaseExtraEnv(
      ctx.options,
      ctx.baseEnv,
      opts.authDir,
      opts.skipDaemonEndpoint === true ? undefined : ctx.daemonEndpoint,
    ),
    timeoutMs,
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
    ...(opts.captureStdout === true ? { captureStdout: true } : {}),
  });
  if (res.timedOut) throw new Error(`${stepName} timed out after ${String(timeoutMs)}ms; see deploy.log on the machine`);
  if (res.aborted) throw new Error(`${stepName} aborted`);
  if (res.code !== 0 && opts.allowNonZero !== true) {
    throw new Error(`${stepName} exited with code ${String(res.code)}; see deploy.log on the machine`);
  }
  return { code: res.code, stdout: (res.stdout ?? '').trim() };
};

/**
 * Resolve the container daemon endpoint once at the start of a deploy or
 * rollback so `info`, `login`, `pull`, `inspect`, `tag`, and `rm` all target
 * the exact same daemon even when `DOCKER_CONFIG` is isolated to a temp dir.
 *
 * - For `docker`: uses `DOCKER_HOST` if set in `baseEnv`, otherwise queries
 *   `docker context inspect --format '{{.Endpoints.docker.Host}}'` using the
 *   user's normal Docker config (which honours `currentContext`, e.g. `rootless`).
 * - For `podman`: uses `CONTAINER_HOST` if set in `baseEnv`; otherwise `undefined`
 *   (`REGISTRY_AUTH_FILE` only changes registry auth and does not alter Podman's
 *   connection or `$XDG_RUNTIME_DIR/podman/podman.sock`).
 */
export async function resolveImageDaemonEndpoint(
  ctx: ImageRuntimeContext,
): Promise<string | undefined> {
  const src = ctx.baseEnv ?? process.env;
  if (ctx.options.image.runtime === 'podman') {
    const raw = src['CONTAINER_HOST'];
    if (typeof raw === 'string' && raw.trim() !== '') {
      return assertNoControlChars(raw.trim(), 'CONTAINER_HOST');
    }
    return undefined;
  }
  const envHost = src['DOCKER_HOST'];
  if (typeof envHost === 'string' && envHost.trim() !== '') {
    return assertNoControlChars(envHost.trim(), 'DOCKER_HOST');
  }
  const res = await runImageCli(
    ctx,
    'resolve',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    {
      captureStdout: true,
      timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 30_000),
      skipDaemonEndpoint: true,
    },
  );
  const endpoint = res.stdout.trim();
  if (endpoint === '') {
    throw new Error('docker context inspect returned no daemon endpoint; set DOCKER_HOST or check the active docker context');
  }
  return assertNoControlChars(endpoint, 'docker context endpoint');
}

/** Parse `docker info --format '{{json .SecurityOptions}}'` output for rootless mode. */
export const isDockerSecurityOptionsRootless = (stdout: string): boolean => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed)) return false;
  return parsed.some(
    (entry) => typeof entry === 'string'
      && (entry === 'rootless' || entry === 'name=rootless' || entry.startsWith('name=rootless,')),
  );
};

/** Parse `podman info --format '{{json .Host.Security.Rootless}}'` output for rootless mode. */
export const isPodmanInfoRootless = (stdout: string): boolean => {
  try {
    return JSON.parse(stdout) === true;
  } catch {
    return false;
  }
};

/**
 * Enforce the rootless daemon guard before any `image` pull or rollback.
 *
 * Rootless Docker and Podman work with no opt-in. A rootful daemon is refused
 * unless file-only `image.allowRootfulDaemon: true` is set in `config.json`.
 */
export async function checkImageDaemonRootless(ctx: ImageRuntimeContext): Promise<void> {
  if (ctx.options.image.allowRootfulDaemon) return;
  const runtime = ctx.options.image.runtime;
  const format = runtime === 'podman'
    ? '{{json .Host.Security.Rootless}}'
    : '{{json .SecurityOptions}}';
  const res = await runImageCli(ctx, 'resolve', ['info', '--format', format], {
    captureStdout: true,
    timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 30_000),
  });
  const rootless = runtime === 'podman'
    ? isPodmanInfoRootless(res.stdout)
    : isDockerSecurityOptionsRootless(res.stdout);
  if (!rootless) {
    throw new RpcError(
      DENIED,
      `Refusing to use rootful ${runtime} daemon: container operations through a rootful daemon can escalate to host root. Use rootless ${runtime}, or opt in by setting "image": { "allowRootfulDaemon": true } in config.json (file-only).`,
    );
  }
}

/** Extract the 64-char SHA-256 hex digest matching `repo` from `image inspect --format '{{json .RepoDigests}}'`. */
export const extractImageDigest = (
  stdout: string,
  repo: string,
  expectedDigest?: string,
): string | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const prefix = `${repo}@sha256:`;
  const candidates: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'string' || !entry.startsWith(prefix)) continue;
    const rawHex = entry.slice(prefix.length);
    if (/^[0-9a-fA-F]{64}$/u.test(rawHex)) {
      candidates.push(rawHex.toLowerCase());
    }
  }
  if (expectedDigest !== undefined) {
    const want = parseSha256Hex(expectedDigest, 'expected digest');
    return candidates.includes(want) ? want : undefined;
  }
  return candidates[0];
};

/**
 * Resolve an `image` release:
 * 1. Enforce rootless daemon guard (unless file-only `allowRootfulDaemon: true`).
 * 2. Validate `deploy.image` against `image.allowedImages` and `versionAsked` (tag or `sha256:<64-hex>`).
 * 3. Create an isolated mode-0700 temp auth directory (`DOCKER_CONFIG` / `REGISTRY_AUTH_FILE`) deleted in `finally`.
 * 4. If `deploy.auth` is declared, log in only to `deploy.image`'s registry via `ahpd vault exec` + `--password-stdin`.
 * 5. Pull `<repo>:<tag>` or `<repo>@sha256:<hex>` and read its immutable content digest from `RepoDigests`.
 */
export async function resolveImageRelease(ctx: FetchContext): Promise<ResolvedReleaseSource> {
  if (ctx.declaration.image === undefined) {
    throw new RpcError(INVALID_PARAMS, 'image deploy requires deploy.image');
  }
  const repo = validateImageRepo(ctx.declaration.image, 'deploy.image', false);
  if (!imageRepoAllowed(repo, ctx.options.image.allowedImages)) {
    throw new RpcError(DENIED, `image repository ${JSON.stringify(repo)} is not allowed by image.allowedImages`);
  }
  const version = validateImageVersion(ctx.versionAsked);
  const pullRef = version.kind === 'digest' ? `${repo}@${version.value}` : `${repo}:${version.value}`;

  const baseRtCtx: ImageRuntimeContext = {
    service: ctx.service,
    cwd: ctx.objectsDir,
    logFile: ctx.logFile,
    options: ctx.options,
    ...(ctx.imageBin === undefined ? {} : { imageBin: ctx.imageBin }),
    ...(ctx.daemonEndpoint === undefined ? {} : { daemonEndpoint: ctx.daemonEndpoint }),
    ...(ctx.baseEnv === undefined ? {} : { baseEnv: ctx.baseEnv }),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  };

  const daemonEndpoint = ctx.daemonEndpoint ?? (await resolveImageDaemonEndpoint(baseRtCtx));
  const rtCtx: ImageRuntimeContext = {
    ...baseRtCtx,
    ...(daemonEndpoint === undefined ? {} : { daemonEndpoint }),
  };

  await checkImageDaemonRootless(rtCtx);

  const authDir = mkdtempSync(join(tmpdir(), 'ahpd-deploy-auth-'));
  try {
    try { chmodSync(authDir, 0o700); } catch { /* ignore on platforms without POSIX chmod */ }

    if (ctx.declaration.auth !== undefined) {
      const registry = imageRegistryOf(repo);
      const binArgv = resolveImageBinary(ctx.options, ctx.imageBin);
      mkdirSync(ctx.objectsDir, { recursive: true, mode: 0o700 });
      const loginRes = await runStepProcess({
        service: ctx.service,
        stepName: 'resolve',
        argv: [process.execPath, '-e', REGISTRY_LOGIN_HELPER_JS, registry, ctx.declaration.auth.username, ...binArgv],
        cwd: ctx.objectsDir,
        logFile: ctx.logFile,
        passEnv: ctx.options.passEnv,
        ...(ctx.baseEnv === undefined ? {} : { baseEnv: ctx.baseEnv }),
        extraEnv: runtimeBaseExtraEnv(ctx.options, ctx.baseEnv, authDir, daemonEndpoint),
        secretEnv: { AHPD_REGISTRY_PASSWORD: ctx.declaration.auth.password },
        vaultExecBin: ctx.vaultExecBin,
        ...(ctx.vaultExecEnv === undefined ? {} : { vaultExecEnv: ctx.vaultExecEnv }),
        timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 60_000),
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
      });
      if (loginRes.timedOut) throw new Error('registry login timed out; see deploy.log on the machine');
      if (loginRes.aborted) throw new Error('registry login aborted');
      if (loginRes.code !== 0) {
        throw new Error(`registry login to ${registry} failed with code ${String(loginRes.code)}; see deploy.log on the machine`);
      }
    }

    await runImageCli(rtCtx, 'resolve', ['pull', pullRef], { authDir });
  } finally {
    rmSync(authDir, { recursive: true, force: true });
  }

  const inspected = await runImageCli(
    rtCtx,
    'resolve',
    ['image', 'inspect', '--format', '{{json .RepoDigests}}', pullRef],
    { captureStdout: true, timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 30_000) },
  );
  const sha = extractImageDigest(
    inspected.stdout,
    repo,
    version.kind === 'digest' ? version.value : undefined,
  );
  if (sha === undefined) {
    throw new Error(`image inspect returned no matching RepoDigests for ${repo}; refusing unpinned image`);
  }
  const imageRef = `${repo}@sha256:${sha}`;
  return {
    sha,
    versionResolved: imageRef,
    imageRepository: repo,
    imageRef,
    ...(daemonEndpoint === undefined ? {} : { daemonEndpoint }),
  };
}

/** Tag the pulled digest as `ahpd-deploy/<service>:<releaseId>` and persist `releases/<id>/image.json`. */
export async function fetchImageRelease(
  ctx: FetchContext,
  resolved: ResolvedReleaseSource,
  releaseId: string,
): Promise<ImageReleaseMetadata> {
  if (resolved.imageRef === undefined || resolved.imageRepository === undefined) {
    throw new Error('internal error: missing imageRef or imageRepository for image fetch');
  }
  const localRepo = localImageRepo(ctx.service);
  const localTag = `${localRepo}:${releaseId}`;
  const currentTag = `${localRepo}:current`;
  const daemonEndpoint = resolved.daemonEndpoint ?? ctx.daemonEndpoint;
  const rtCtx: ImageRuntimeContext = {
    service: ctx.service,
    cwd: ctx.objectsDir,
    logFile: ctx.logFile,
    options: ctx.options,
    ...(ctx.imageBin === undefined ? {} : { imageBin: ctx.imageBin }),
    ...(daemonEndpoint === undefined ? {} : { daemonEndpoint }),
    ...(ctx.baseEnv === undefined ? {} : { baseEnv: ctx.baseEnv }),
    ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
  };

  await runImageCli(rtCtx, 'fetch', ['tag', resolved.imageRef, localTag], {
    timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 30_000),
  });

  mkdirSync(ctx.releaseDir, { recursive: true, mode: 0o755 });
  const meta: ImageReleaseMetadata = {
    version: 1,
    image: resolved.imageRef,
    repository: resolved.imageRepository,
    digest: `sha256:${resolved.sha}`,
    versionAsked: ctx.versionAsked,
    localTag,
    currentTag,
  };
  writeFileSync(join(ctx.releaseDir, 'image.json'), `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600 });
  return meta;
}

/**
 * Read and strictly validate `releases/<id>/image.json` before rollback,
 * switch-back, or prune uses it.
 *
 * Verifies:
 * - `meta.image` is `<validated repo>@sha256:<64-hex>` matching `meta.repository`,
 * - `meta.digest` matches `sha256:<64-hex>` from `meta.image`,
 * - `meta.localTag` is `ahpd-deploy/<service>:<releaseId>` for this service,
 * - `meta.currentTag` is `ahpd-deploy/<service>:current`.
 *
 * Refuses with a clear `INVALID_PARAMS` error on any missing or mismatched field.
 */
export const readImageReleaseMetadata = (
  releaseDir: string,
  service: string,
  releaseId: string,
): ImageReleaseMetadata => {
  const file = join(releaseDir, 'image.json');
  if (!existsSync(file)) {
    throw new RpcError(INVALID_PARAMS, `image release metadata for ${service}/${releaseId} is missing on disk`);
  }
  let parsed: Partial<ImageReleaseMetadata>;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ImageReleaseMetadata>;
  } catch {
    throw new RpcError(INVALID_PARAMS, `image release metadata for ${service}/${releaseId} is not valid JSON`);
  }
  if (parsed.version !== 1) {
    throw new RpcError(INVALID_PARAMS, `image release metadata for ${service}/${releaseId} has unsupported version`);
  }
  if (typeof parsed.image !== 'string' || typeof parsed.repository !== 'string' || typeof parsed.digest !== 'string') {
    throw new RpcError(INVALID_PARAMS, `image release metadata for ${service}/${releaseId} is missing image, repository, or digest`);
  }
  const validatedRepo = validateImageRepo(parsed.repository, `image.json repository (${service}/${releaseId})`, false);
  const atIdx = parsed.image.indexOf('@');
  if (atIdx <= 0 || parsed.image.indexOf('@', atIdx + 1) !== -1) {
    throw new RpcError(INVALID_PARAMS, `image.json for ${service}/${releaseId} has invalid image reference ${JSON.stringify(parsed.image)}`);
  }
  const imgRepo = validateImageRepo(parsed.image.slice(0, atIdx), `image.json image (${service}/${releaseId})`, false);
  const imgDigestRaw = parsed.image.slice(atIdx + 1);
  if (!imgDigestRaw.startsWith('sha256:')) {
    throw new RpcError(INVALID_PARAMS, `image.json for ${service}/${releaseId} image digest must use sha256:`);
  }
  const hex = parseSha256Hex(imgDigestRaw, `image.json image digest (${service}/${releaseId})`);
  const canonicalDigest = `sha256:${hex}`;
  const canonicalImage = `${imgRepo}@${canonicalDigest}`;
  if (imgRepo !== validatedRepo || parsed.image !== canonicalImage) {
    throw new RpcError(
      INVALID_PARAMS,
      `image.json for ${service}/${releaseId} has mismatched image (${JSON.stringify(parsed.image)}) and repository (${JSON.stringify(parsed.repository)})`,
    );
  }
  if (parsed.digest !== canonicalDigest) {
    throw new RpcError(
      INVALID_PARAMS,
      `image.json for ${service}/${releaseId} digest (${JSON.stringify(parsed.digest)}) does not match image digest (${canonicalDigest})`,
    );
  }
  const expectedLocalTag = `${localImageRepo(service)}:${releaseId}`;
  const expectedCurrentTag = `${localImageRepo(service)}:current`;
  if (parsed.localTag !== expectedLocalTag) {
    throw new RpcError(
      INVALID_PARAMS,
      `image.json for ${service}/${releaseId} localTag (${JSON.stringify(parsed.localTag)}) does not match expected ${JSON.stringify(expectedLocalTag)}`,
    );
  }
  if (parsed.currentTag !== expectedCurrentTag) {
    throw new RpcError(
      INVALID_PARAMS,
      `image.json for ${service}/${releaseId} currentTag (${JSON.stringify(parsed.currentTag)}) does not match expected ${JSON.stringify(expectedCurrentTag)}`,
    );
  }
  return {
    version: 1,
    image: canonicalImage,
    repository: validatedRepo,
    digest: canonicalDigest,
    versionAsked: typeof parsed.versionAsked === 'string' ? parsed.versionAsked : canonicalDigest,
    localTag: expectedLocalTag,
    currentTag: expectedCurrentTag,
  };
};

/** Retag `ahpd-deploy/<service>:current` to `targetRef` (either `<repo>@sha256:<hex>` or local release tag). */
export async function switchImageTag(
  ctx: ImageRuntimeContext,
  targetRef: string,
): Promise<void> {
  const currentTag = `${localImageRepo(ctx.service)}:current`;
  await runImageCli(ctx, 'switch', ['tag', targetRef, currentTag], {
    timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 30_000),
  });
}

/** Check whether an image ref/tag exists locally without contacting any registry. */
export async function inspectLocalImage(
  ctx: ImageRuntimeContext,
  ref: string,
): Promise<boolean> {
  const res = await runImageCli(ctx, 'resolve', ['image', 'inspect', '--format', '{{.Id}}', ref], {
    captureStdout: true,
    timeoutMs: Math.min(ctx.options.timeouts.fetchMs, 30_000),
    allowNonZero: true,
  });
  return res.code === 0 && res.stdout.length > 0;
}

/** Untag a pruned per-release local tag (`ahpd-deploy/<service>:<releaseId>`). Best-effort if already absent. */
export async function untagImageRelease(
  ctx: ImageRuntimeContext,
  localTag: string,
): Promise<void> {
  await runImageCli(ctx, 'prune', ['image', 'rm', localTag], {
    timeoutMs: 30_000,
    allowNonZero: true,
  });
}
