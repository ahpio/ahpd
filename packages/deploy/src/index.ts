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
  DEFAULT_IMAGE_RUNTIME,
  DEFAULT_KINDS,
  DEFAULT_PASS_ENV,
  DEFAULT_STRATEGIES,
  DENIED,
  gitRepoAllowed,
  imageRegistryOf,
  imageRepoAllowed,
  INVALID_PARAMS,
  localImageRepo,
  normalizeDeployOptions,
  parseDeployDeclaration,
  parseDurationMs,
  parseSha256Hex,
  requireAllowedUser,
  validateArtifactVersionSegment,
  validateGitRepoSpec,
  validateImageRepo,
  validateImageVersion,
  validateVersionInput,
} from './options.js';
export { executeDeploy, executeRollback, switchCurrentSymlink } from './pipeline.js';
export type { PipelineDeps } from './pipeline.js';
export { appendDeployLog, buildStepEnv, runStepProcess, scrubLogText, wrapArgvWithVaultExec } from './runner.js';
export type { StepProcessOptions, StepProcessResult } from './runner.js';
export { createDeployStore } from './store.js';
export type { DeployStore, ServiceDeployPaths } from './store.js';
export {
  checkImageDaemonRootless,
  extractImageDigest,
  fetchArtifactRelease,
  fetchGitRelease,
  fetchImageRelease,
  inspectLocalImage,
  isDockerSecurityOptionsRootless,
  isPodmanInfoRootless,
  pruneGitWorktrees,
  readImageReleaseMetadata,
  resolveArtifactRelease,
  resolveGitRelease,
  resolveImageBinary,
  resolveImageDaemonEndpoint,
  resolveImageRelease,
  switchImageTag,
  untagImageRelease,
} from './strategies.js';
export type { FetchContext, ImageReleaseMetadata, ImageRuntimeContext, ResolvedReleaseSource } from './strategies.js';
export { createDeployTools } from './tools.js';
export type { DeployToolsHandle } from './tools.js';
export { safeUntar, sanitizeTarPath } from './untar.js';
export { whoAskedOf } from './types.js';
export type {
  DeployCheckConfig,
  DeployDeclaration,
  DeployImageAuth,
  DeploymentOutcome,
  DeploymentRecord,
  DeploymentStepRecord,
  DeployOptions,
  DeployStepCommand,
  DeployStepName,
  DeployStrategy,
  DeployTimeouts,
  DeployToolsOptions,
  ImageRuntime,
  ReleaseRecord,
  TargetServiceInfo,
  ToolsReadMode,
  ToolsWriteMode,
} from './types.js';
