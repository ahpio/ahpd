/**
 * Option normalization, allowlist checks, control-character defense,
 * `allowedUsers` guard, and deploy-declaration validation for `@ahpd/deploy`.
 */

import { isAbsolute, normalize, resolve } from 'node:path';
import { isRecord, RpcError, secretRef } from '@ahpd/sdk';
import type { PluginHost } from '@ahpd/sdk';
import type {
  DeployCheckConfig,
  DeployDeclaration,
  DeployImageAuth,
  DeployOptions,
  DeployStepCommand,
  DeployStrategy,
  DeployToolsOptions,
  ImageRuntime,
  ToolsReadMode,
  ToolsWriteMode,
} from './types.js';

export const INVALID_PARAMS = -32602;
export const DENIED = -32009;
export const CONFLICT = -32010;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const SERVICE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;
const SHA256_HEX_RE = /^(?:sha256:)?([0-9a-fA-F]{64})$/u;

export const DEFAULT_PASS_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ'];
export const DEFAULT_KINDS = ['systemd', 'launchd', 'process-compose'];
export const DEFAULT_STRATEGIES: DeployStrategy[] = ['git', 'artifact'];
export const DEFAULT_IMAGE_RUNTIME: ImageRuntime = 'docker';

const OCI_REGISTRY_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/u;
const OCI_REPO_SEGMENT_RE = /^[a-z0-9]+(?:(?:[._]|__|[-]+)[a-z0-9]+)*$/u;
const OCI_TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/u;

/** Parse a duration string (`30s`, `5m`, `1h`) or positive ms number. */
export const parseDurationMs = (raw: unknown, fallbackMs: number): number => {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw !== 'string') return fallbackMs;
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/iu.exec(raw.trim());
  if (m === null) return fallbackMs;
  const num = Number(m[1]);
  if (num <= 0) return fallbackMs;
  const unit = (m[2] ?? 'ms').toLowerCase();
  if (unit === 'h') return Math.round(num * 3_600_000);
  if (unit === 'm') return Math.round(num * 60_000);
  if (unit === 's') return Math.round(num * 1000);
  return Math.round(num);
};

/** Refuse any ASCII control characters in a string value. */
export const assertNoControlChars = (value: string, label: string): string => {
  if (CONTROL_CHAR_RE.test(value)) {
    throw new RpcError(INVALID_PARAMS, `${label} contains a newline or control character`);
  }
  return value;
};

/** Validate a service name segment (no slashes, traversal, or control chars). */
export const assertSafeServiceName = (name: string): string => {
  if (!SERVICE_NAME_RE.test(name) || name === '.' || name.includes('..')) {
    throw new RpcError(INVALID_PARAMS, `invalid service name ${JSON.stringify(name)}`);
  }
  return name;
};

/**
 * Validate a requested deploy version string.
 * Refuses control characters, whitespace, leading `-` (prevents git flag
 * injection), `..` path traversal, and NUL bytes.
 */
export const validateVersionInput = (raw: unknown): string => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200) {
    throw new RpcError(INVALID_PARAMS, 'deploy requires a non-empty version string (1-200 characters)');
  }
  assertNoControlChars(raw, 'version');
  if (/\s/u.test(raw)) {
    throw new RpcError(INVALID_PARAMS, 'version must not contain whitespace');
  }
  if (raw.startsWith('-')) {
    throw new RpcError(INVALID_PARAMS, 'version must not start with "-"');
  }
  if (raw.includes('..') || raw.includes('\\') || raw.includes('\0')) {
    throw new RpcError(INVALID_PARAMS, 'version must not contain "..", "\\", or control characters');
  }
  return raw;
};

/** Validate a version used inside an artifact `{version}` URL placeholder (single safe segment). */
export const validateArtifactVersionSegment = (version: string): string => {
  validateVersionInput(version);
  if (version.includes('/') || version.includes('?') || version.includes('#') || version.includes('@')) {
    throw new RpcError(INVALID_PARAMS, 'artifact version must not contain "/", "?", "#", or "@"');
  }
  return version;
};

/** Parse and normalize a SHA-256 hex digest (`<64-hex>` or `sha256:<64-hex>`). */
export const parseSha256Hex = (raw: string, label = 'checksum'): string => {
  const m = SHA256_HEX_RE.exec(raw.trim());
  if (m === null) {
    throw new RpcError(INVALID_PARAMS, `${label} must be a 64-character SHA-256 hex digest (optionally prefixed with "sha256:")`);
  }
  return m[1]!.toLowerCase();
};

/** Enforce HTTPS-only URLs (refusing `http:`, `file:`, and any other scheme). */
export const assertHttpsUrl = (raw: string, label: string): URL => {
  assertNoControlChars(raw, label);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RpcError(INVALID_PARAMS, `${label} is not a valid URL: ${JSON.stringify(raw)}`);
  }
  if (url.protocol !== 'https:') {
    throw new RpcError(
      INVALID_PARAMS,
      `${label} must use https: (got ${url.protocol}; http: and file: are never allowed)`,
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new RpcError(INVALID_PARAMS, `${label} must not embed credentials in the URL`);
  }
  return url;
};

/** Check whether an HTTPS URL matches at least one entry in `artifact.allowedSources`. */
export const artifactSourceAllowed = (url: URL, allowedSources: readonly string[]): boolean => {
  if (allowedSources.length === 0) return false;
  const href = url.href;
  for (const raw of allowedSources) {
    let prefixUrl: URL;
    try {
      prefixUrl = new URL(raw);
    } catch {
      continue;
    }
    if (prefixUrl.protocol !== 'https:') continue;
    if (prefixUrl.origin !== url.origin) continue;
    const prefixPath = prefixUrl.pathname;
    if (prefixPath === '/' || href.startsWith(prefixUrl.href)) return true;
    const normalizedPrefix = prefixPath.endsWith('/') ? prefixPath : `${prefixPath}/`;
    if (url.pathname === prefixPath || url.pathname.startsWith(normalizedPrefix)) return true;
  }
  return false;
};

const ENCODED_SLASH_OR_BACKSLASH_RE = /%(?:2f|5c|00)/iu;
const WINDOWS_DRIVE_PATH_RE = /^[A-Za-z]:[/\\]/u;
const URL_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//u;
const SCP_REPO_RE = /^[^/\\]+:/u;

/**
 * Extract the raw path portion of a git repository URL or filesystem path and
 * refuse empty, `.`, or `..` segments (including percent-encoded forms such as
 * `%2e`, `%2E`, `%2f`, `%2F`).
 *
 * When `allowTrailingWildcard` is true (for `git.allowedRepos` entries), a
 * single trailing `*` suffix is stripped before validating segments.
 */
export const validateGitRepoSpec = (
  raw: string,
  label: string,
  allowTrailingWildcard = false,
): string => {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new RpcError(INVALID_PARAMS, `${label} must be a non-empty repository URL or path`);
  }
  assertNoControlChars(raw, label);
  if (raw.startsWith('-')) {
    throw new RpcError(INVALID_PARAMS, `${label} must not start with "-"`);
  }

  let candidate = raw;
  if (allowTrailingWildcard && candidate.endsWith('*')) {
    candidate = candidate.slice(0, -1);
    if (candidate.length === 0) {
      throw new RpcError(INVALID_PARAMS, `${label} must not be a bare "*" wildcard`);
    }
  }

  // Strip query/fragment before checking path segments on URL forms.
  let isWindowsLocal = false;
  let pathPart: string;
  if (URL_SCHEME_RE.test(candidate)) {
    const schemeEnd = candidate.indexOf('://') + 3;
    const withoutQuery = candidate.split(/[?#]/u, 1)[0]!;
    if (withoutQuery.includes('\\')) {
      throw new RpcError(INVALID_PARAMS, `${label} must not contain backslashes`);
    }
    if (withoutQuery.toLowerCase().startsWith('file://')) {
      pathPart = withoutQuery.slice('file://'.length);
      if (pathPart.startsWith('/')) pathPart = pathPart.slice(1);
    } else {
      const slashAt = withoutQuery.indexOf('/', schemeEnd);
      if (slashAt === -1) return raw; // origin-only prefix (e.g. https://github.com)
      pathPart = withoutQuery.slice(slashAt + 1);
      if (pathPart === '') return raw; // origin with single trailing slash (e.g. https://github.com/)
    }
  } else if (WINDOWS_DRIVE_PATH_RE.test(candidate)) {
    isWindowsLocal = true;
    pathPart = candidate.slice(3);
  } else if (candidate.startsWith('/')) {
    if (candidate.includes('\\')) {
      throw new RpcError(INVALID_PARAMS, `${label} must not contain backslashes`);
    }
    pathPart = candidate.slice(1);
  } else if (SCP_REPO_RE.test(candidate)) {
    if (candidate.includes('\\')) {
      throw new RpcError(INVALID_PARAMS, `${label} must not contain backslashes`);
    }
    const colonAt = candidate.indexOf(':');
    pathPart = candidate.slice(colonAt + 1);
    if (pathPart.startsWith('/')) pathPart = pathPart.slice(1);
  } else {
    if (candidate.includes('\\')) {
      throw new RpcError(INVALID_PARAMS, `${label} must not contain backslashes`);
    }
    pathPart = candidate;
  }

  // Allow at most one trailing separator on prefix entries (e.g. https://github.com/acme/).
  // A double trailing slash (https://github.com/acme//) still leaves an empty segment and is refused.
  if (isWindowsLocal) {
    if (pathPart.endsWith('\\') || pathPart.endsWith('/')) pathPart = pathPart.slice(0, -1);
  } else if (pathPart.endsWith('/')) {
    pathPart = pathPart.slice(0, -1);
  }

  if (pathPart === '') return raw;

  const segments = isWindowsLocal ? pathPart.split(/[/\\]/u) : pathPart.split('/');
  for (const seg of segments) {
    if (seg === '') {
      throw new RpcError(INVALID_PARAMS, `${label} contains an empty path segment: ${JSON.stringify(raw)}`);
    }
    if (ENCODED_SLASH_OR_BACKSLASH_RE.test(seg)) {
      throw new RpcError(INVALID_PARAMS, `${label} contains an encoded path separator or NUL: ${JSON.stringify(raw)}`);
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      throw new RpcError(INVALID_PARAMS, `${label} contains malformed percent-encoding: ${JSON.stringify(raw)}`);
    }
    if (
      decoded === ''
      || decoded === '.'
      || decoded === '..'
      || decoded.includes('/')
      || decoded.includes('\\')
      || CONTROL_CHAR_RE.test(decoded)
    ) {
      throw new RpcError(
        INVALID_PARAMS,
        `${label} contains an unsafe path segment (${JSON.stringify(seg)}): ${JSON.stringify(raw)}`,
      );
    }
  }
  return raw;
};

/**
 * Validate a fully-qualified OCI `registry/repository` reference (no short names,
 * no `:tag`, no `@digest`, no scheme, no `..`, and no uppercase repository segments).
 *
 * When `allowTrailingSlash` is true (for `image.allowedImages` prefix entries),
 * a single trailing `/` is stripped and normalized away.
 */
export const validateImageRepo = (
  raw: string,
  label: string,
  allowTrailingSlash = false,
): string => {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256) {
    throw new RpcError(INVALID_PARAMS, `${label} must be a non-empty fully-qualified registry/repository image name`);
  }
  assertNoControlChars(raw, label);
  if (/\s/u.test(raw) || raw.startsWith('-') || raw.includes('\\')) {
    throw new RpcError(INVALID_PARAMS, `${label} must not contain whitespace, backslashes, or start with "-"`);
  }
  if (raw.includes('://') || raw.includes('@') || raw.includes('?') || raw.includes('#') || raw.includes('%') || raw.includes('*')) {
    throw new RpcError(
      INVALID_PARAMS,
      `${label} must be a plain registry/repository without scheme, tag, digest, query, wildcard, or encoding: ${JSON.stringify(raw)}`,
    );
  }
  const slashAt = raw.indexOf('/');
  if (slashAt <= 0) {
    throw new RpcError(
      INVALID_PARAMS,
      `${label} (${JSON.stringify(raw)}) must be a fully-qualified registry/repository (short names are refused)`,
    );
  }
  const registry = raw.slice(0, slashAt);
  let repoPath = raw.slice(slashAt + 1);

  // Per OCI / Docker distribution rules, a registry hostname must contain `.` or `:` or equal `localhost`.
  if (registry !== 'localhost' && !registry.includes('.') && !registry.includes(':')) {
    throw new RpcError(
      INVALID_PARAMS,
      `${label} (${JSON.stringify(raw)}) is an unqualified short image name; specify an explicit registry host (for example docker.io/${raw})`,
    );
  }
  const colonAt = registry.indexOf(':');
  if (colonAt !== -1) {
    if (registry.indexOf(':', colonAt + 1) !== -1) {
      throw new RpcError(INVALID_PARAMS, `${label} has an invalid registry host: ${JSON.stringify(registry)}`);
    }
    const host = registry.slice(0, colonAt);
    const portStr = registry.slice(colonAt + 1);
    if (!OCI_REGISTRY_HOST_RE.test(host) || !/^\d{1,5}$/u.test(portStr)) {
      throw new RpcError(INVALID_PARAMS, `${label} has an invalid registry host or port: ${JSON.stringify(registry)}`);
    }
    const port = Number(portStr);
    if (port < 1 || port > 65535) {
      throw new RpcError(INVALID_PARAMS, `${label} registry port out of range: ${JSON.stringify(registry)}`);
    }
  } else if (!OCI_REGISTRY_HOST_RE.test(registry)) {
    throw new RpcError(INVALID_PARAMS, `${label} has an invalid registry host: ${JSON.stringify(registry)}`);
  }

  if (allowTrailingSlash && repoPath.endsWith('/')) {
    repoPath = repoPath.slice(0, -1);
  }
  if (repoPath.length === 0) {
    throw new RpcError(INVALID_PARAMS, `${label} must include a repository path segment after registry ${JSON.stringify(registry)}`);
  }
  if (repoPath.includes(':')) {
    throw new RpcError(INVALID_PARAMS, `${label} must not include a tag (supply tags in the deploy version instead): ${JSON.stringify(raw)}`);
  }
  const segments = repoPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..' || !OCI_REPO_SEGMENT_RE.test(seg)) {
      throw new RpcError(
        INVALID_PARAMS,
        `${label} contains an invalid repository segment (${JSON.stringify(seg)}): ${JSON.stringify(raw)}`,
      );
    }
  }
  return `${registry}/${repoPath}`;
};

/** Extract the registry host (with optional `:port`) from a validated `registry/path` image repository. */
export const imageRegistryOf = (validatedRepo: string): string => {
  const slashAt = validatedRepo.indexOf('/');
  return slashAt === -1 ? validatedRepo : validatedRepo.slice(0, slashAt);
};

/** Check whether a fully-qualified `registry/repository` matches at least one segment prefix in `image.allowedImages`. */
export const imageRepoAllowed = (repo: string, allowedImages: readonly string[]): boolean => {
  if (allowedImages.length === 0) return false;
  let normalizedRepo: string;
  try {
    normalizedRepo = validateImageRepo(repo, 'deploy.image', false);
  } catch {
    return false;
  }
  for (const raw of allowedImages) {
    let allowed: string;
    try {
      allowed = validateImageRepo(raw, 'image.allowedImages', true);
    } catch {
      continue;
    }
    if (normalizedRepo === allowed || normalizedRepo.startsWith(`${allowed}/`)) {
      return true;
    }
  }
  return false;
};

/**
 * Validate a requested `image` deploy version: either an OCI tag (`v1.2.3`) or
 * an immutable digest (`sha256:<64-hex>`). Never allows switching repositories.
 */
export const validateImageVersion = (raw: unknown): { kind: 'tag' | 'digest'; value: string } => {
  const version = validateVersionInput(raw);
  if (version.startsWith('sha256:')) {
    const hex = parseSha256Hex(version, 'image version digest');
    return { kind: 'digest', value: `sha256:${hex}` };
  }
  if (version.includes('/') || version.includes(':') || version.includes('@') || !OCI_TAG_RE.test(version)) {
    throw new RpcError(
      INVALID_PARAMS,
      `image version (${JSON.stringify(version)}) must be a valid OCI tag or sha256:<64-hex> digest`,
    );
  }
  return { kind: 'tag', value: version };
};

/** Local OCI repository name managed by `@ahpd/deploy` for one service (`ahpd-deploy/<service>`). */
export const localImageRepo = (service: string): string => {
  const safe = assertSafeServiceName(service);
  return `ahpd-deploy/${safe.toLowerCase()}`;
};

/** Check whether a git repository matches at least one entry in `git.allowedRepos`. */
export const gitRepoAllowed = (repo: string, allowedRepos: readonly string[]): boolean => {
  if (allowedRepos.length === 0) return false;
  try {
    validateGitRepoSpec(repo, 'deploy.repo', false);
  } catch {
    return false;
  }
  const normalized = repo.endsWith('/') || (WINDOWS_DRIVE_PATH_RE.test(repo) && repo.endsWith('\\'))
    ? repo.slice(0, -1)
    : repo;
  for (const raw of allowedRepos) {
    try {
      validateGitRepoSpec(raw, 'git.allowedRepos', true);
    } catch {
      continue;
    }
    const allowed = raw.endsWith('/') || (WINDOWS_DRIVE_PATH_RE.test(raw) && raw.endsWith('\\'))
      ? raw.slice(0, -1)
      : raw;
    if (allowed === '') continue;
    if (normalized === allowed) return true;
    if (allowed.endsWith('*')) {
      const prefix = allowed.slice(0, -1);
      if (prefix !== '' && normalized.startsWith(prefix)) return true;
    } else if (normalized.startsWith(`${allowed}/`)) {
      return true;
    }
  }
  return false;
};

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.length > 0) : [];

const normalizeToolsOptions = (raw: unknown): DeployToolsOptions => {
  if (raw === undefined) return { read: 'on', write: 'optIn' };
  if (!isRecord(raw)) throw new Error('tools option must be an object with read and write modes');
  const readRaw = raw['read'] ?? 'on';
  const writeRaw = raw['write'] ?? 'optIn';
  if (readRaw !== 'on' && readRaw !== 'optIn' && readRaw !== 'off') {
    throw new Error(`tools.read (${JSON.stringify(readRaw)}) must be "on", "optIn", or "off"`);
  }
  if (writeRaw !== 'optIn' && writeRaw !== 'off') {
    throw new Error(`tools.write (${JSON.stringify(writeRaw)}) must be "optIn" or "off" (write tools can never be "on")`);
  }
  return { read: readRaw as ToolsReadMode, write: writeRaw as ToolsWriteMode };
};

/** Normalize and strictly validate `@ahpd/deploy` plugin options at load. */
export const normalizeDeployOptions = (
  host: PluginHost,
  rawOptions: Record<string, unknown>,
): DeployOptions => {
  const machine = typeof rawOptions['machine'] === 'string' && rawOptions['machine'] !== ''
    ? assertNoControlChars(rawOptions['machine'], 'machine')
    : host.hostName;

  const stateDirRaw = rawOptions['stateDir'];
  let stateDir: string;
  if (stateDirRaw === undefined || stateDirRaw === '') {
    stateDir = host.configDir;
  } else if (typeof stateDirRaw === 'string') {
    assertNoControlChars(stateDirRaw, 'stateDir');
    stateDir = resolve(stateDirRaw);
  } else {
    throw new Error('stateDir must be a string path');
  }

  const strategiesRaw = rawOptions['strategies'];
  let strategies: DeployStrategy[];
  if (strategiesRaw === undefined) {
    strategies = [...DEFAULT_STRATEGIES];
  } else if (Array.isArray(strategiesRaw)) {
    strategies = [];
    for (const item of strategiesRaw) {
      if (item !== 'git' && item !== 'artifact' && item !== 'image') {
        throw new Error(`unsupported deploy strategy ${JSON.stringify(item)} (supported: git, artifact, image)`);
      }
      if (!strategies.includes(item)) strategies.push(item);
    }
  } else {
    throw new Error('strategies must be an array of strategy names');
  }

  const kindsRaw = rawOptions['kinds'];
  const kinds = kindsRaw === undefined
    ? [...DEFAULT_KINDS]
    : stringList(kindsRaw).map((k) => assertNoControlChars(k, 'kinds'));

  const passEnvRaw = rawOptions['passEnv'];
  const passEnv = passEnvRaw === undefined
    ? [...DEFAULT_PASS_ENV]
    : stringList(passEnvRaw).map((k) => {
        if (!ENV_NAME_RE.test(k)) throw new Error(`passEnv entry ${JSON.stringify(k)} is not a valid env variable name`);
        return k;
      });

  const allowedUsers = stringList(rawOptions['allowedUsers']).map((u) => assertNoControlChars(u, 'allowedUsers'));

  const keepRaw = rawOptions['keep'];
  const keep = typeof keepRaw === 'number' && Number.isInteger(keepRaw) && keepRaw >= 1 ? keepRaw : 3;

  const timeoutsRaw = isRecord(rawOptions['timeouts']) ? rawOptions['timeouts'] : {};
  const timeouts = {
    fetchMs: parseDurationMs(timeoutsRaw['fetch'], 5 * 60_000),
    buildMs: parseDurationMs(timeoutsRaw['build'], 10 * 60_000),
    beforeSwitchMs: parseDurationMs(timeoutsRaw['beforeSwitch'], 5 * 60_000),
    checkMs: parseDurationMs(timeoutsRaw['check'], 60_000),
  };

  const gitRaw = isRecord(rawOptions['git']) ? rawOptions['git'] : {};
  const allowedRepos = stringList(gitRaw['allowedRepos']).map((r) => validateGitRepoSpec(r, 'git.allowedRepos', true));

  const artifactRaw = isRecord(rawOptions['artifact']) ? rawOptions['artifact'] : {};
  const allowedSources = stringList(artifactRaw['allowedSources']).map((s) => {
    const parsed = assertHttpsUrl(s, 'artifact.allowedSources');
    return parsed.href;
  });

  const imageRaw = isRecord(rawOptions['image']) ? rawOptions['image'] : {};
  const runtimeRaw = imageRaw['runtime'] ?? DEFAULT_IMAGE_RUNTIME;
  if (runtimeRaw !== 'docker' && runtimeRaw !== 'podman') {
    throw new Error(`image.runtime (${JSON.stringify(runtimeRaw)}) must be "docker" or "podman"`);
  }
  let imageBinary: string | undefined;
  if (imageRaw['binary'] !== undefined && imageRaw['binary'] !== '') {
    if (typeof imageRaw['binary'] !== 'string') {
      throw new Error('image.binary must be an absolute path string');
    }
    assertNoControlChars(imageRaw['binary'], 'image.binary');
    if (imageRaw['binary'].trim() !== imageRaw['binary'] || !isAbsolute(imageRaw['binary'])) {
      throw new Error(`image.binary (${JSON.stringify(imageRaw['binary'])}) must be an absolute path with no surrounding whitespace`);
    }
    imageBinary = imageRaw['binary'];
  }
  const allowedImages = stringList(imageRaw['allowedImages']).map((entry) =>
    validateImageRepo(entry, 'image.allowedImages', true),
  );
  const allowRootfulRaw = imageRaw['allowRootfulDaemon'] ?? false;
  if (typeof allowRootfulRaw !== 'boolean') {
    throw new Error('image.allowRootfulDaemon must be a boolean');
  }

  const tools = normalizeToolsOptions(rawOptions['tools']);

  return {
    machine,
    stateDir,
    allowedUsers,
    strategies,
    kinds,
    passEnv,
    keep,
    timeouts,
    git: { allowedRepos },
    artifact: { allowedSources },
    image: {
      runtime: runtimeRaw,
      ...(imageBinary === undefined ? {} : { binary: imageBinary }),
      allowedImages,
      allowRootfulDaemon: allowRootfulRaw,
    },
    tools,
  };
};

/**
 * Enforce file-only `allowedUsers` guard on both `deploy` and `rollback`.
 * Because deploy/rollback steps run as `ahpd`'s own OS user, the operator must
 * opt in by naming that user in `config.json`.
 */
export const requireAllowedUser = (
  options: DeployOptions,
  currentOsUser: string,
  operation: 'deploy' | 'rollback',
): void => {
  if (options.allowedUsers.includes(currentOsUser)) return;
  throw new RpcError(
    DENIED,
    `Cannot run ${operation}: steps run as ahpd's own OS user (${currentOsUser}). Opt in by adding "${currentOsUser}" to plugins[].options.allowedUsers in config.json.`,
  );
};

const validateStepEnvSecrets = (rawEnv: unknown, label: string): Record<string, { $secret: string }> | undefined => {
  if (rawEnv === undefined) return undefined;
  if (!isRecord(rawEnv)) throw new RpcError(INVALID_PARAMS, `${label} must be an object mapping env names to { "$secret": "<ref>" }`);
  const out: Record<string, { $secret: string }> = {};
  for (const [k, v] of Object.entries(rawEnv)) {
    if (!ENV_NAME_RE.test(k)) {
      throw new RpcError(INVALID_PARAMS, `${label}.${k} is not a valid environment variable name`);
    }
    const ref = secretRef(v);
    if (ref === undefined) {
      throw new RpcError(
        INVALID_PARAMS,
        `${label}.${k} must be a { "$secret": "<ref>" } reference (plain values and fromEnv are refused in deploy steps)`,
      );
    }
    assertNoControlChars(ref, `${label}.${k}`);
    out[k] = { $secret: ref };
  }
  return out;
};

const validateStepCommand = (raw: unknown, label: string): DeployStepCommand => {
  if (!isRecord(raw)) throw new RpcError(INVALID_PARAMS, `${label} must be an object with argv`);
  if (!Array.isArray(raw['argv']) || raw['argv'].length === 0) {
    throw new RpcError(INVALID_PARAMS, `${label}.argv must be a non-empty array of strings (shell commands are not allowed)`);
  }
  const argv: string[] = [];
  for (const arg of raw['argv']) {
    if (typeof arg !== 'string' || arg.length === 0) {
      throw new RpcError(INVALID_PARAMS, `${label}.argv entries must be non-empty strings`);
    }
    assertNoControlChars(arg, `${label}.argv`);
    argv.push(arg);
  }
  let cwd: string | undefined;
  if (raw['cwd'] !== undefined) {
    if (typeof raw['cwd'] !== 'string' || raw['cwd'].length === 0) {
      throw new RpcError(INVALID_PARAMS, `${label}.cwd must be a relative path inside the release folder`);
    }
    assertNoControlChars(raw['cwd'], `${label}.cwd`);
    if (isAbsolute(raw['cwd']) || raw['cwd'].includes('\\')) {
      throw new RpcError(INVALID_PARAMS, `${label}.cwd must be a relative path inside the release folder`);
    }
    const norm = normalize(raw['cwd']);
    if (norm === '..' || norm.startsWith('../')) {
      throw new RpcError(INVALID_PARAMS, `${label}.cwd must not escape the release folder`);
    }
    cwd = norm;
  }
  const env = validateStepEnvSecrets(raw['env'], `${label}.env`);
  const timeoutSeconds = typeof raw['timeoutSeconds'] === 'number' && raw['timeoutSeconds'] > 0
    ? raw['timeoutSeconds']
    : undefined;
  return {
    argv,
    ...(cwd === undefined ? {} : { cwd }),
    ...(env === undefined ? {} : { env }),
    ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
  };
};

const validateCheckConfig = (raw: unknown): DeployCheckConfig => {
  if (!isRecord(raw)) throw new RpcError(INVALID_PARAMS, 'deploy.check must be an object');
  const kind = raw['kind'];
  const timeoutSeconds = typeof raw['timeoutSeconds'] === 'number' && raw['timeoutSeconds'] > 0
    ? raw['timeoutSeconds']
    : undefined;
  const retries = typeof raw['retries'] === 'number' && Number.isInteger(raw['retries']) && raw['retries'] >= 1
    ? raw['retries']
    : undefined;
  const intervalSeconds = typeof raw['intervalSeconds'] === 'number' && raw['intervalSeconds'] > 0
    ? raw['intervalSeconds']
    : undefined;

  if (kind === 'http') {
    if (typeof raw['url'] !== 'string' || raw['url'].length === 0) {
      throw new RpcError(INVALID_PARAMS, 'deploy.check.url is required for kind "http"');
    }
    assertNoControlChars(raw['url'], 'deploy.check.url');
    let parsed: URL;
    try {
      parsed = new URL(raw['url']);
    } catch {
      throw new RpcError(INVALID_PARAMS, `deploy.check.url is not a valid URL: ${JSON.stringify(raw['url'])}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new RpcError(INVALID_PARAMS, `deploy.check.url must use http: or https: (got ${parsed.protocol})`);
    }
    return {
      kind: 'http',
      url: raw['url'],
      ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
      ...(retries === undefined ? {} : { retries }),
      ...(intervalSeconds === undefined ? {} : { intervalSeconds }),
    };
  }
  if (kind === 'exec') {
    const cmd = validateStepCommand({ argv: raw['argv'], env: raw['env'] }, 'deploy.check');
    return {
      kind: 'exec',
      argv: cmd.argv,
      ...(cmd.env === undefined ? {} : { env: cmd.env }),
      ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
      ...(retries === undefined ? {} : { retries }),
      ...(intervalSeconds === undefined ? {} : { intervalSeconds }),
    };
  }
  throw new RpcError(INVALID_PARAMS, `deploy.check.kind must be "http" or "exec" (got ${JSON.stringify(kind)})`);
};

/** Parse and validate a service row's `deploy` declaration. */
export const parseDeployDeclaration = (
  raw: unknown,
  options: DeployOptions,
): DeployDeclaration => {
  if (!isRecord(raw)) {
    throw new RpcError(INVALID_PARAMS, 'service has no deploy declaration');
  }
  const strategy = raw['strategy'];
  if (strategy !== 'git' && strategy !== 'artifact' && strategy !== 'image') {
    throw new RpcError(INVALID_PARAMS, `unsupported deploy strategy ${JSON.stringify(strategy)} (supported: git, artifact, image)`);
  }
  if (!options.strategies.includes(strategy)) {
    throw new RpcError(DENIED, `deploy strategy "${strategy}" is disabled in plugin options`);
  }

  let repo: string | undefined;
  let source: string | undefined;
  let checksum: string | undefined;
  let checksumUrl: string | undefined;
  let image: string | undefined;
  let auth: DeployImageAuth | undefined;

  if (strategy === 'git') {
    if (typeof raw['repo'] !== 'string' || raw['repo'].length === 0) {
      throw new RpcError(INVALID_PARAMS, 'git deploy requires deploy.repo');
    }
    validateGitRepoSpec(raw['repo'], 'deploy.repo', false);
    if (!gitRepoAllowed(raw['repo'], options.git.allowedRepos)) {
      throw new RpcError(
        DENIED,
        `git repository ${JSON.stringify(raw['repo'])} is not allowed by git.allowedRepos`,
      );
    }
    repo = raw['repo'];
  }

  if (strategy === 'artifact') {
    if (typeof raw['source'] !== 'string' || raw['source'].length === 0) {
      throw new RpcError(INVALID_PARAMS, 'artifact deploy requires deploy.source');
    }
    assertNoControlChars(raw['source'], 'deploy.source');
    source = raw['source'];
    if (typeof raw['checksum'] === 'string' && raw['checksum'].length > 0) {
      checksum = parseSha256Hex(raw['checksum'], 'deploy.checksum');
    }
    if (typeof raw['checksumUrl'] === 'string' && raw['checksumUrl'].length > 0) {
      assertNoControlChars(raw['checksumUrl'], 'deploy.checksumUrl');
      checksumUrl = raw['checksumUrl'];
    }
    if (checksum === undefined && checksumUrl === undefined) {
      throw new RpcError(INVALID_PARAMS, 'artifact deploy requires deploy.checksum or deploy.checksumUrl (SHA-256 is mandatory)');
    }
  }

  if (strategy === 'image') {
    if (typeof raw['image'] !== 'string' || raw['image'].length === 0) {
      throw new RpcError(INVALID_PARAMS, 'image deploy requires deploy.image (a fully-qualified registry/repository)');
    }
    image = validateImageRepo(raw['image'], 'deploy.image', false);
    if (!imageRepoAllowed(image, options.image.allowedImages)) {
      throw new RpcError(
        DENIED,
        `image repository ${JSON.stringify(image)} is not allowed by image.allowedImages`,
      );
    }
    if (raw['build'] !== undefined) {
      throw new RpcError(INVALID_PARAMS, 'deploy.build is not supported for strategy "image" (images are pre-built)');
    }
    if (raw['auth'] !== undefined) {
      if (!isRecord(raw['auth'])) {
        throw new RpcError(INVALID_PARAMS, 'deploy.auth must be an object with username and { "$secret": "<ref>" } password');
      }
      const username = raw['auth']['username'];
      if (typeof username !== 'string' || username.length === 0) {
        throw new RpcError(INVALID_PARAMS, 'deploy.auth.username must be a non-empty string');
      }
      assertNoControlChars(username, 'deploy.auth.username');
      if (username.startsWith('-')) {
        throw new RpcError(INVALID_PARAMS, 'deploy.auth.username must not start with "-"');
      }
      const passwordRef = secretRef(raw['auth']['password']);
      if (passwordRef === undefined) {
        throw new RpcError(
          INVALID_PARAMS,
          'deploy.auth.password must be a { "$secret": "<ref>" } reference (plain values and fromEnv are refused)',
        );
      }
      assertNoControlChars(passwordRef, 'deploy.auth.password');
      auth = { username, password: { $secret: passwordRef } };
    }
  }

  const fetchEnv = validateStepEnvSecrets(raw['fetchEnv'], 'deploy.fetchEnv');
  const build = raw['build'] !== undefined ? validateStepCommand(raw['build'], 'deploy.build') : undefined;
  const beforeSwitch = raw['beforeSwitch'] !== undefined
    ? validateStepCommand(raw['beforeSwitch'], 'deploy.beforeSwitch')
    : undefined;
  const check = raw['check'] !== undefined ? validateCheckConfig(raw['check']) : undefined;

  let migrations: 'expand-only' | 'forward-only' | undefined;
  if (raw['migrations'] !== undefined) {
    if (raw['migrations'] !== 'expand-only' && raw['migrations'] !== 'forward-only') {
      throw new RpcError(INVALID_PARAMS, `deploy.migrations must be "expand-only" or "forward-only"`);
    }
    migrations = raw['migrations'];
  }

  let restartVerb: 'restart' | 'reload' | undefined;
  if (raw['restartVerb'] !== undefined) {
    if (raw['restartVerb'] !== 'restart' && raw['restartVerb'] !== 'reload') {
      throw new RpcError(INVALID_PARAMS, `deploy.restartVerb must be "restart" or "reload"`);
    }
    restartVerb = raw['restartVerb'];
  }

  return {
    strategy,
    ...(repo === undefined ? {} : { repo }),
    ...(source === undefined ? {} : { source }),
    ...(checksum === undefined ? {} : { checksum }),
    ...(checksumUrl === undefined ? {} : { checksumUrl }),
    ...(image === undefined ? {} : { image }),
    ...(auth === undefined ? {} : { auth }),
    ...(fetchEnv === undefined ? {} : { fetchEnv }),
    ...(build === undefined ? {} : { build }),
    ...(beforeSwitch === undefined ? {} : { beforeSwitch }),
    ...(migrations === undefined ? {} : { migrations }),
    ...(check === undefined ? {} : { check }),
    ...(restartVerb === undefined ? {} : { restartVerb }),
  };
};
