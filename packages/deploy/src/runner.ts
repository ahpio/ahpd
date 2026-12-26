/**
 * Detached process-group step runner for `@ahpd/deploy`.
 *
 * - Runs every command with `shell: false` and `detached: true` (POSIX) so
 *   timeouts and aborts stop the entire process group (`-pid`).
 * - Starts from an empty environment containing only `passEnv` variables plus
 *   non-secret deploy metadata (`AHPD_SERVICE`, `AHPD_RELEASE_DIR`, etc.).
 * - Routes any step declaring `{ "$secret": "<ref>" }` env entries through
 *   `ahpd vault exec service:<service> --env ... -- <argv>`.
 * - Scrubs sensitive env values and appends step output ONLY to mode-0600
 *   `deploy.log`, never returning raw step output in RPC responses.
 */

import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';
import { RpcError, secretRef } from '@ahpd/sdk';
import { assertNoControlChars, INVALID_PARAMS } from './options.js';

const NON_SECRET_PASS_ENV = new Set(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'USER', 'LOGNAME', 'TMPDIR', 'TERM']);

export interface StepProcessOptions {
  service: string;
  stepName: string;
  argv: string[];
  cwd: string;
  logFile: string;
  passEnv: readonly string[];
  /** Base environment to select `passEnv` entries from (defaults to `process.env`). */
  baseEnv?: NodeJS.ProcessEnv;
  /** Extra non-secret metadata env vars (e.g. `AHPD_SERVICE`, `AHPD_RELEASE_DIR`). */
  extraEnv?: Record<string, string>;
  /** Secret references (`{ "$secret": "<ref>" }`) delivered through `ahpd vault exec`. */
  secretEnv?: Record<string, unknown>;
  /** Path, binary name, or argv prefix for `ahpd` when running `vault exec` (defaults to `'ahpd'`). */
  vaultExecBin?: string | readonly string[];
  /** Extra env vars needed only by the `vault exec` wrapper in tests (e.g. configDir). */
  vaultExecEnv?: Record<string, string>;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Capture stdout for internal commands (such as `git rev-parse`), never exposed to RPC clients. */
  captureStdout?: boolean;
  /** Extra values to scrub from `deploy.log`. */
  scrubValues?: readonly string[];
}

export interface StepProcessResult {
  code: number;
  signal?: NodeJS.Signals;
  timedOut: boolean;
  aborted: boolean;
  stdout?: string;
}

/** Build a scrubbed step environment containing only `passEnv` keys + `extraEnv`. */
export const buildStepEnv = (
  passEnv: readonly string[],
  baseEnv: NodeJS.ProcessEnv,
  extraEnv: Record<string, string> = {},
): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const key of passEnv) {
    const val = baseEnv[key];
    if (val !== undefined) out[key] = val;
  }
  for (const [k, v] of Object.entries(extraEnv)) {
    out[k] = v;
  }
  return out;
};

/** Build argv wrapped through `ahpd vault exec service:<name>` when `secretEnv` is non-empty. */
export const wrapArgvWithVaultExec = (
  vaultExecBin: string | readonly string[],
  service: string,
  argv: readonly string[],
  secretEnv: Record<string, unknown> | undefined,
): { program: string; args: string[]; wrapped: boolean } => {
  if (argv.length === 0) {
    throw new RpcError(INVALID_PARAMS, 'step command argv must not be empty');
  }
  for (const arg of argv) {
    assertNoControlChars(arg, 'step argv');
  }
  const entries = secretEnv === undefined ? [] : Object.entries(secretEnv);
  if (entries.length === 0) {
    return { program: argv[0]!, args: argv.slice(1), wrapped: false };
  }
  const binArgv = Array.isArray(vaultExecBin) ? vaultExecBin : [vaultExecBin];
  if (binArgv.length === 0 || binArgv[0] === '') {
    throw new RpcError(INVALID_PARAMS, 'vaultExecBin must not be empty');
  }
  const args: string[] = [...binArgv.slice(1), 'vault', 'exec', `service:${service}`];
  for (const [k, v] of entries) {
    const ref = secretRef(v);
    if (ref === undefined) {
      throw new RpcError(INVALID_PARAMS, `step env ${k} must be a { "$secret": "<ref>" } reference`);
    }
    assertNoControlChars(k, `step env key ${k}`);
    assertNoControlChars(ref, `step env ref ${k}`);
    args.push('--env', `${k}=${ref}`);
  }
  args.push('--', ...argv);
  return { program: binArgv[0]!, args, wrapped: true };
};

/** Scrub secret/env values from a log chunk before writing to `deploy.log`. */
export const scrubLogText = (text: string, values: readonly string[]): string => {
  let out = text;
  for (const raw of values) {
    if (raw.length < 4) continue;
    if (out.includes(raw)) out = out.replaceAll(raw, '[REDACTED]');
  }
  return out;
};

/** Append text to `deploy.log` ensuring mode `0600`. */
export const appendDeployLog = (logFile: string, text: string, scrubValues: readonly string[] = []): void => {
  mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });
  if (!existsSync(logFile)) {
    const fd = openSync(logFile, 'a', 0o600);
    closeSync(fd);
    try { chmodSync(logFile, 0o600); } catch { /* ignore on platforms without POSIX chmod */ }
  }
  appendFileSync(logFile, scrubLogText(text, scrubValues), { encoding: 'utf8', mode: 0o600 });
};

const killProcessGroup = (pid: number | undefined, sig: NodeJS.Signals): void => {
  if (pid === undefined || pid <= 0) return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, sig);
      return;
    } catch {
      // Fall back to direct child kill if group is already gone.
    }
  }
  try {
    process.kill(pid, sig);
  } catch {
    // Process already exited.
  }
};

/** Run one deploy step in an isolated detached process group with timeout and log scrubbing. */
export async function runStepProcess(opts: StepProcessOptions): Promise<StepProcessResult> {
  const baseEnv = opts.baseEnv ?? process.env;
  const vaultExecBin = opts.vaultExecBin ?? 'ahpd';
  const { program, args, wrapped } = wrapArgvWithVaultExec(
    vaultExecBin,
    opts.service,
    opts.argv,
    opts.secretEnv,
  );

  const env = buildStepEnv(
    opts.passEnv,
    baseEnv,
    {
      ...(opts.extraEnv ?? {}),
      ...(wrapped && opts.vaultExecEnv !== undefined ? opts.vaultExecEnv : {}),
    },
  );

  const scrubValues: string[] = [...(opts.scrubValues ?? [])];
  for (const key of opts.passEnv) {
    if (NON_SECRET_PASS_ENV.has(key)) continue;
    const val = env[key];
    if (val !== undefined && val.length >= 4) scrubValues.push(val);
  }

  appendDeployLog(
    opts.logFile,
    `\n[${new Date().toISOString()}] step=${opts.stepName} cmd=${program}${wrapped ? ' (via vault exec)' : ''}\n`,
    scrubValues,
  );

  if (opts.signal?.aborted) {
    return { code: 130, aborted: true, timedOut: false };
  }

  return await new Promise<StepProcessResult>((resolvePromise, rejectPromise) => {
    const child = spawn(program, args, {
      cwd: opts.cwd,
      env,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let timedOut = false;
    let aborted = false;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stdoutChunks: Buffer[] = [];

    const triggerStop = (why: 'timeout' | 'abort'): void => {
      if (settled) return;
      if (why === 'timeout') timedOut = true;
      else aborted = true;
      killProcessGroup(child.pid, 'SIGTERM');
      killTimer = setTimeout(() => {
        killProcessGroup(child.pid, 'SIGKILL');
      }, 1_500);
      killTimer.unref?.();
    };

    const timer = setTimeout(() => { triggerStop('timeout'); }, Math.max(1, opts.timeoutMs));
    timer.unref?.();

    const onAbort = (): void => { triggerStop('abort'); };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (opts.captureStdout) stdoutChunks.push(chunk);
      appendDeployLog(opts.logFile, chunk.toString('utf8'), scrubValues);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      appendDeployLog(opts.logFile, chunk.toString('utf8'), scrubValues);
    });

    const cleanup = (): void => {
      clearTimeout(timer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      opts.signal?.removeEventListener('abort', onAbort);
    };

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      appendDeployLog(opts.logFile, `[spawn error] ${error.message}\n`, scrubValues);
      rejectPromise(new Error(`${opts.stepName} failed to start (${error.message}); see deploy.log on the machine`));
    });

    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (timedOut || aborted) {
        // Ensure any remaining grandchildren in the detached process group are terminated.
        killProcessGroup(child.pid, 'SIGKILL');
      }
      if (timedOut) {
        appendDeployLog(opts.logFile, `[timeout after ${String(opts.timeoutMs)}ms]\n`, scrubValues);
      } else if (aborted) {
        appendDeployLog(opts.logFile, `[aborted]\n`, scrubValues);
      }
      resolvePromise({
        code: code ?? (signal !== null ? 128 : 1),
        ...(signal === null ? {} : { signal }),
        timedOut,
        aborted,
        ...(opts.captureStdout ? { stdout: Buffer.concat(stdoutChunks).toString('utf8') } : {}),
      });
    });
  });
}
