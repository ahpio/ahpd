/**
 * Unix-socket-only client for `process-compose` (`>= 1.124.0`).
 *
 * - Connects strictly over a Unix domain socket (`node:http` `socketPath`),
 *   never TCP. URLs (`http://`, `https://`, `tcp://`) and relative paths are
 *   refused.
 * - Optional `tokenFile` (`--token-file`, `>= 20` chars) is sent via the
 *   `X-PC-Token-Key` header over the Unix socket and via `--token-file <path>`
 *   to CLI `project update` (never the token value in argv or error logs).
 * - Enforces minimum `process-compose` version `1.124.0` (`--token-file` in
 *   `1.94.0`, cron in `1.87.0`, first `project update` fix in `1.124.0`).
 * - Compares `GET /project/state` `fileNames` against configured `baseFiles + file`
 *   before every `project update`.
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { isAbsolute, resolve } from 'node:path';
import { isRecord } from '@ahpd/sdk';
import { defaultRunCommand, type RunCommand } from '../systemd/systemctl.js';

export const MIN_PROCESS_COMPOSE_VERSION = '1.124.0';
export const MIN_TOKEN_LENGTH = 20;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//u;

export interface ProcessComposeProcessState {
  name: string;
  status: string;
  is_running?: boolean;
  pid?: number;
  restarts?: number;
  exit_code?: number;
  system_time?: string;
  is_ready?: string;
  mem?: number;
}

export interface ProcessComposeProjectState {
  fileNames: string[];
  version?: string;
  hostName?: string;
}

export interface ProcessComposeClientOptions {
  socket: string;
  tokenFile?: string;
  binary?: string;
  runCommand?: RunCommand;
  timeoutMs?: number;
}

/** Validate an absolute filesystem path option with no control characters. */
export const validateComposePath = (value: unknown, optionName: string): string => {
  if (
    typeof value !== 'string'
    || value.length === 0
    || CONTROL_CHAR_RE.test(value)
    || URL_SCHEME_RE.test(value)
    || !isAbsolute(value)
  ) {
    throw new Error(`${optionName} (${JSON.stringify(value)}) must be an absolute filesystem path (URLs and relative paths are refused)`);
  }
  return value;
};

/** Validate the Unix domain socket path (strictly Unix socket, never TCP/HTTP). */
export const validateComposeSocket = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0 || CONTROL_CHAR_RE.test(value)) {
    throw new Error(`processCompose.socket (${JSON.stringify(value)}) must be an absolute Unix domain socket path`);
  }
  if (URL_SCHEME_RE.test(value) || /^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+/iu.test(value)) {
    throw new Error(
      `processCompose.socket (${JSON.stringify(value)}) must be a Unix domain socket path; TCP/HTTP addresses are refused`,
    );
  }
  if (!isAbsolute(value)) {
    throw new Error(`processCompose.socket (${JSON.stringify(value)}) must be an absolute Unix domain socket path`);
  }
  return value;
};

/** Parse semver `major.minor.patch` from `process-compose version` output. */
export const parseSemver = (text: string): [number, number, number] | undefined => {
  const m = /\bv?(\d+)\.(\d+)\.(\d+)\b/u.exec(text);
  if (m === null) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
};

/** Compare two semver triples: returns `< 0`, `0`, or `> 0`. */
export const compareSemver = (a: [number, number, number], b: [number, number, number]): number => {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
};

const MIN_VER_TUPLE = parseSemver(MIN_PROCESS_COMPOSE_VERSION)!;

/** Resolve a path via `realpathSync` (falling back to `path.resolve`) with normalized separators. */
export const resolveCanonicalPath = (p: string): string => {
  let resolved: string;
  try {
    resolved = realpathSync(p);
  } catch {
    resolved = resolve(p);
  }
  return resolved.replace(/\\/gu, '/');
};

/**
 * Compare active `GET /project/state` `fileNames` against configured
 * `baseFiles + file` as resolved absolute paths in exact order.
 */
export const projectFileNamesMatch = (
  activeFileNames: readonly string[],
  expectedFiles: readonly string[],
): { match: boolean; activeResolved: string[]; expectedResolved: string[] } => {
  const activeResolved = activeFileNames.map(resolveCanonicalPath);
  const expectedResolved = expectedFiles.map(resolveCanonicalPath);
  if (activeResolved.length !== expectedResolved.length) {
    return { match: false, activeResolved, expectedResolved };
  }
  for (let i = 0; i < activeResolved.length; i++) {
    if (activeResolved[i] !== expectedResolved[i]) {
      return { match: false, activeResolved, expectedResolved };
    }
  }
  return { match: true, activeResolved, expectedResolved };
};

export interface ProcessComposeClient {
  readonly socket: string;
  readonly tokenFile?: string;
  readonly binary: string;
  readToken(): string | undefined;
  checkVersion(): Promise<{ ok: boolean; version?: string; reason?: string }>;
  dryRun(files: readonly string[]): Promise<{ ok: boolean; reason?: string }>;
  listProcesses(): Promise<ProcessComposeProcessState[]>;
  getProjectState(): Promise<ProcessComposeProjectState>;
  updateProcess(config: Record<string, unknown>): Promise<void>;
  startProcess(name: string): Promise<void>;
  stopProcess(name: string): Promise<void>;
  restartProcess(name: string): Promise<void>;
  readLogs(name: string, lines: number): Promise<string[]>;
  projectUpdate(files: readonly string[]): Promise<void>;
}

export function createProcessComposeClient(cfg: ProcessComposeClientOptions): ProcessComposeClient {
  const socket = validateComposeSocket(cfg.socket);
  const tokenFile = cfg.tokenFile === undefined ? undefined : validateComposePath(cfg.tokenFile, 'processCompose.tokenFile');
  const binary = cfg.binary === undefined ? 'process-compose' : validateComposePath(cfg.binary, 'processCompose.binary');
  const run = cfg.runCommand ?? defaultRunCommand;
  const timeoutMs = cfg.timeoutMs ?? 10_000;

  const scrub = (msg: string, token?: string): string => {
    if (token === undefined || token.length === 0) return msg;
    return msg.split(token).join('<redacted>');
  };

  const readToken = (): string | undefined => {
    if (tokenFile === undefined) return undefined;
    let raw: string;
    try {
      raw = readFileSync(tokenFile, 'utf8');
    } catch (error) {
      throw new Error(`cannot read processCompose.tokenFile (${tokenFile}): ${error instanceof Error ? error.message : String(error)}`);
    }
    const trimmed = raw.trim();
    if (trimmed.length < MIN_TOKEN_LENGTH) {
      throw new Error(
        `processCompose.tokenFile (${tokenFile}) must contain an API token of at least ${String(MIN_TOKEN_LENGTH)} characters`,
      );
    }
    return trimmed;
  };

  const requestSocket = async (
    method: 'GET' | 'POST' | 'PATCH',
    reqPath: string,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; bodyText: string }> => {
    const token = readToken();
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = {};
    if (token !== undefined) headers['X-PC-Token-Key'] = token;
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(payload, 'utf8'));
    }

    return await new Promise((resolvePromise, rejectPromise) => {
      const req = httpRequest(
        {
          socketPath: socket,
          method,
          path: reqPath,
          headers,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer | string) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
          });
          res.on('end', () => {
            resolvePromise({
              status: res.statusCode ?? 0,
              bodyText: Buffer.concat(chunks).toString('utf8'),
            });
          });
        },
      );
      req.on('timeout', () => {
        req.destroy(new Error(`request ${method} ${reqPath} over ${socket} timed out after ${String(timeoutMs)}ms`));
      });
      req.on('error', (err) => {
        rejectPromise(new Error(scrub(`process-compose socket ${socket} ${method} ${reqPath} failed: ${err.message}`, token)));
      });
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  };

  const requestJson = async (
    method: 'GET' | 'POST' | 'PATCH',
    reqPath: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> => {
    const token = readToken();
    const res = await requestSocket(method, reqPath, body);
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `process-compose rejected ${method} ${reqPath} with HTTP ${String(res.status)} (check processCompose.tokenFile)`,
      );
    }
    if (res.status < 200 || res.status >= 300) {
      const detail = scrub(res.bodyText.trim(), token);
      throw new Error(
        `process-compose ${method} ${reqPath} failed with HTTP ${String(res.status)}${detail ? `: ${detail}` : ''}`,
      );
    }
    if (res.bodyText.trim() === '') return undefined;
    try {
      return JSON.parse(res.bodyText) as unknown;
    } catch {
      return res.bodyText;
    }
  };

  return {
    socket,
    ...(tokenFile === undefined ? {} : { tokenFile }),
    binary,
    readToken,

    async checkVersion(): Promise<{ ok: boolean; version?: string; reason?: string }> {
      const res = await run(binary, ['version']);
      if (res.code !== 0) {
        return {
          ok: false,
          reason: `${binary} version failed (${String(res.code)}): ${res.stderr.trim() || res.stdout.trim() || 'not found'}`,
        };
      }
      const parsed = parseSemver(`${res.stdout}\n${res.stderr}`);
      if (parsed === undefined) {
        return {
          ok: false,
          reason: `could not parse process-compose version from output: ${res.stdout.trim()}`,
        };
      }
      const version = parsed.join('.');
      if (compareSemver(parsed, MIN_VER_TUPLE) < 0) {
        return {
          ok: false,
          version,
          reason: `process-compose ${version} is below minimum ${MIN_PROCESS_COMPOSE_VERSION} (required for --token-file and safe project update); upgrade process-compose`,
        };
      }
      return { ok: true, version };
    },

    async dryRun(files: readonly string[]): Promise<{ ok: boolean; reason?: string }> {
      const existing = files.filter((f) => existsSync(f));
      if (existing.length === 0) return { ok: true };
      const args = ['--dry-run', ...existing.flatMap((f) => ['-f', f])];
      const res = await run(binary, args);
      if (res.code !== 0) {
        return {
          ok: false,
          reason: `process-compose --dry-run failed: ${res.stderr.trim() || res.stdout.trim() || `exit code ${String(res.code)}`}`,
        };
      }
      return { ok: true };
    },

    async listProcesses(): Promise<ProcessComposeProcessState[]> {
      const data = await requestJson('GET', '/processes');
      const items = Array.isArray(data)
        ? data
        : (isRecord(data) && Array.isArray(data['data']) ? data['data'] : []);
      return items.filter((one): one is ProcessComposeProcessState =>
        isRecord(one) && typeof one['name'] === 'string' && typeof one['status'] === 'string');
    },

    async getProjectState(): Promise<ProcessComposeProjectState> {
      const data = await requestJson('GET', '/project/state');
      if (!isRecord(data) || !Array.isArray(data['fileNames'])) {
        throw new Error('process-compose GET /project/state response is missing fileNames array');
      }
      const fileNames = data['fileNames'].filter((one): one is string => typeof one === 'string' && one.length > 0);
      return {
        fileNames,
        ...(typeof data['version'] === 'string' ? { version: data['version'] } : {}),
        ...(typeof data['hostName'] === 'string' ? { hostName: data['hostName'] } : {}),
      };
    },

    async updateProcess(config: Record<string, unknown>): Promise<void> {
      await requestJson('POST', '/process', config);
    },

    async startProcess(name: string): Promise<void> {
      await requestJson('POST', `/process/start/${encodeURIComponent(name)}`);
    },

    async stopProcess(name: string): Promise<void> {
      await requestJson('PATCH', `/process/stop/${encodeURIComponent(name)}`);
    },

    async restartProcess(name: string): Promise<void> {
      await requestJson('POST', `/process/restart/${encodeURIComponent(name)}`);
    },

    async readLogs(name: string, lines: number): Promise<string[]> {
      const bounded = Math.max(1, Math.min(1000, Math.floor(lines)));
      const data = await requestJson('GET', `/process/logs/${encodeURIComponent(name)}/0/${String(bounded)}`);
      if (isRecord(data) && Array.isArray(data['logs'])) {
        return data['logs'].map((l) => String(l));
      }
      if (typeof data === 'string') {
        return data === '' ? [] : data.split(/\r?\n/u);
      }
      return [];
    },

    async projectUpdate(files: readonly string[]): Promise<void> {
      // Pass `--token-file <path>` (never the secret value) and `--use-uds --unix-socket <socket>` (Unix socket only).
      const args = [
        '--use-uds',
        '--unix-socket', socket,
        ...(tokenFile === undefined ? [] : ['--token-file', tokenFile]),
        'project', 'update',
        ...files.flatMap((f) => ['-f', f]),
      ];
      const res = await run(binary, args);
      if (res.code !== 0) {
        const token = tokenFile === undefined ? undefined : (() => { try { return readToken(); } catch { return undefined; } })();
        const detail = scrub(res.stderr.trim() || res.stdout.trim() || `exit code ${String(res.code)}`, token);
        throw new Error(`process-compose project update failed: ${detail}`);
      }
    },
  };
}
