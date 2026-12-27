/**
 * Neutral data structures, option types, and deploy declaration contracts for
 * `@ahpd/deploy`.
 */

import type { OperationCaller } from '@ahpd/sdk';

/** Supported deploy fetch strategies. */
export type DeployStrategy = 'git' | 'artifact' | 'image';

/** Supported OCI container runtime CLIs for `strategy: "image"`. */
export type ImageRuntime = 'docker' | 'podman';

/** Registry credentials for pulling a private OCI image (vault secret only). */
export interface DeployImageAuth {
  username: string;
  password: { $secret: string };
}

/** Ordered pipeline steps of a deploy run. */
export type DeployStepName =
  | 'resolve'
  | 'fetch'
  | 'build'
  | 'beforeSwitch'
  | 'switch'
  | 'restart'
  | 'check'
  | 'prune';

/** Command step declared on a service's `deploy` field (argv only, never a shell). */
export interface DeployStepCommand {
  argv: string[];
  /** Optional relative subdirectory inside the unpacked release directory. */
  cwd?: string;
  /** Secret references only (`{ "$secret": "<ref>" }`), delivered via `ahpd vault exec`. */
  env?: Record<string, unknown>;
  /** Optional timeout override in seconds (capped by plugin timeout if desired). */
  timeoutSeconds?: number;
}

/** Health check run after restarting the service on the new release. */
export type DeployCheckConfig =
  | {
      kind: 'http';
      url: string;
      timeoutSeconds?: number;
      retries?: number;
      intervalSeconds?: number;
    }
  | {
      kind: 'exec';
      argv: string[];
      env?: Record<string, unknown>;
      timeoutSeconds?: number;
      retries?: number;
      intervalSeconds?: number;
    };

/** The `deploy` field declared on a service row (written under `service:command`). */
export interface DeployDeclaration {
  strategy: 'git' | 'artifact' | 'image';
  /** Git repository URL or allowed path (for `strategy: "git"`). */
  repo?: string;
  /** HTTPS URL template containing `{version}` (for `strategy: "artifact"`). */
  source?: string;
  /** Mandatory SHA-256 hex digest (`sha256:<hex>` or `<64-hex>`) for `artifact`. */
  checksum?: string;
  /** Optional HTTPS URL template (with `{version}`) returning a SHA-256 checksum for `artifact`. */
  checksumUrl?: string;
  /** Fully-qualified OCI `registry/repository` name (for `strategy: "image"`). */
  image?: string;
  /** Optional vault-backed registry credentials (for `strategy: "image"`). */
  auth?: DeployImageAuth;
  /** Optional `$secret` references for git/artifact fetch authentication. */
  fetchEnv?: Record<string, unknown>;
  /** Optional build step executed inside the release folder before switching. */
  build?: DeployStepCommand;
  /** Optional pre-switch step (such as DB migrations) executed inside the release folder. */
  beforeSwitch?: DeployStepCommand;
  /** Switch-back only runs on check failure when `migrations === 'expand-only'` and a check is set. */
  migrations?: 'expand-only' | 'forward-only';
  /** Optional post-restart check (HTTP or exec). */
  check?: DeployCheckConfig;
  /** Lifecycle verb on the target service row (defaults to `'restart'`). */
  restartVerb?: 'restart' | 'reload';
}

/** Status of a single step within one deployment run. */
export interface DeploymentStepRecord {
  name: DeployStepName;
  status: 'running' | 'ok' | 'failed' | 'skipped';
  startedAt: string;
  finishedAt?: string;
  detail?: string;
}

/** Final or in-progress outcome string of a deployment row. */
export type DeploymentOutcome =
  | 'running'
  | 'switched, checked'
  | 'switched, unchecked'
  | 'switched back'
  | `failed at ${DeployStepName}`
  | `outcome unknown at ${DeployStepName}`;

/** One persistent row in the `deployments` instance list (`deployment://<service>/<id>`). */
export interface DeploymentRecord {
  id: string;
  service: string;
  machine: string;
  strategy: DeployStrategy;
  versionAsked: string;
  versionResolved?: string;
  from?: string;
  to?: string;
  whoAsked: string;
  startedAt: string;
  finishedAt?: string;
  steps: DeploymentStepRecord[];
  outcome: DeploymentOutcome;
  rollbackOf?: string;
  error?: string;
}

/** One persistent row in the `releases` instance list (`release://<service>/<id>`). */
export interface ReleaseRecord {
  id: string;
  service: string;
  sha: string;
  version: string;
  strategy: DeployStrategy;
  /** Folder name inside `<stateDir>/deploy/<service>/releases/` (never absolute path outside stateDir). */
  folder: string;
  createdAt: string;
  current: boolean;
  previous: boolean;
  pinned: boolean;
  pruned: boolean;
  deploymentId: string;
}

/** Registration mode for read agent tools (`on`, `optIn`, or `off`). */
export type ToolsReadMode = 'on' | 'optIn' | 'off';

/** Registration mode for mutating agent tools (`optIn` or `off`; never always `on`). */
export type ToolsWriteMode = 'optIn' | 'off';

/** Normalized `tools` plugin option for `@ahpd/deploy`. */
export interface DeployToolsOptions {
  read: ToolsReadMode;
  write: ToolsWriteMode;
}

/** Step timeout budgets in milliseconds. */
export interface DeployTimeouts {
  fetchMs: number;
  buildMs: number;
  beforeSwitchMs: number;
  checkMs: number;
}

/** Normalized plugin options for `@ahpd/deploy`. */
export interface DeployOptions {
  machine: string;
  stateDir: string;
  allowedUsers: string[];
  strategies: DeployStrategy[];
  kinds: string[];
  passEnv: string[];
  keep: number;
  timeouts: DeployTimeouts;
  git: {
    allowedRepos: string[];
  };
  artifact: {
    allowedSources: string[];
  };
  image: {
    runtime: ImageRuntime;
    binary?: string;
    allowedImages: string[];
    allowRootfulDaemon: boolean;
  };
  tools: DeployToolsOptions;
}

/** Summary of a service row read from `x-ahpd-services://`. */
export interface TargetServiceInfo {
  name: string;
  kind: string;
  record: Record<string, unknown>;
}

/** Helper extracting a human-readable actor label from an `OperationCaller`. */
export const whoAskedOf = (caller: OperationCaller | undefined): string => {
  if (caller === undefined) return 'root';
  if (caller.subject !== undefined && caller.owner !== undefined) {
    return `${caller.subject} (for ${caller.owner})`;
  }
  if (caller.owner !== undefined) return caller.owner;
  if (caller.id !== undefined) return caller.id;
  return 'root';
};
