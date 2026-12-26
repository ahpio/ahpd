/**
 * Deploy fetch strategies:
 * - `git`: bare object store per repo under `<service>/objects/` + clean
 *   detached worktree checkout at the resolved commit SHA.
 * - `artifact`: HTTPS-only download (never `http:` or `file:`) with `{version}`
 *   expansion, mandatory SHA-256 verification, and zero-dependency safe `untar`.
 * - `image`: refused as planned for a later release.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RpcError } from '@ahpd/sdk';
import {
  artifactSourceAllowed,
  assertHttpsUrl,
  DENIED,
  INVALID_PARAMS,
  parseSha256Hex,
  validateArtifactVersionSegment,
} from './options.js';
import { appendDeployLog, runStepProcess } from './runner.js';
import { safeUntar } from './untar.js';
import type { DeployDeclaration, DeployOptions } from './types.js';

const MAX_ARTIFACT_BYTES = 512 * 1024 * 1024;
const FULL_SHA_RE = /^[0-9a-f]{40}$/u;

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
