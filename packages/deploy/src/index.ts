export { apply, defaults, name, title } from './plugin.js';
export type { DeployRuntimeOverrides } from './plugin.js';
export { acquireDeployLock } from './lock.js';
export type { DeployLockHandle, DeployLockInfo } from './lock.js';
export {
  artifactSourceAllowed,
  assertHttpsUrl,
  assertNoControlChars,
  assertSafeServiceName,
  CONFLICT,
  DEFAULT_KINDS,
  DEFAULT_PASS_ENV,
  DEFAULT_STRATEGIES,
  DENIED,
  gitRepoAllowed,
  INVALID_PARAMS,
  normalizeDeployOptions,
  parseDeployDeclaration,
  parseDurationMs,
  parseSha256Hex,
  requireAllowedUser,
  validateArtifactVersionSegment,
  validateGitRepoSpec,
  validateVersionInput,
} from './options.js';
export { executeDeploy, executeRollback, switchCurrentSymlink } from './pipeline.js';
export type { PipelineDeps } from './pipeline.js';
export { appendDeployLog, buildStepEnv, runStepProcess, scrubLogText, wrapArgvWithVaultExec } from './runner.js';
export type { StepProcessOptions, StepProcessResult } from './runner.js';
export { createDeployStore } from './store.js';
export type { DeployStore, ServiceDeployPaths } from './store.js';
export {
  fetchArtifactRelease,
  fetchGitRelease,
  pruneGitWorktrees,
  resolveArtifactRelease,
  resolveGitRelease,
} from './strategies.js';
export type { FetchContext, ResolvedReleaseSource } from './strategies.js';
export { createDeployTools } from './tools.js';
export type { DeployToolsHandle } from './tools.js';
export { safeUntar, sanitizeTarPath } from './untar.js';
export { whoAskedOf } from './types.js';
export type {
  DeployCheckConfig,
  DeployDeclaration,
  DeploymentOutcome,
  DeploymentRecord,
  DeploymentStepRecord,
  DeployOptions,
  DeployStepCommand,
  DeployStepName,
  DeployStrategy,
  DeployTimeouts,
  DeployToolsOptions,
  ReleaseRecord,
  TargetServiceInfo,
  ToolsReadMode,
  ToolsWriteMode,
} from './types.js';
