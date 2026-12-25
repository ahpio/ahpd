/**
 * Safe row-action execution (`exec: { argv }` or localhost `http`) and
 * `ListProcesses` tracking for `long: true` actions.
 *
 * Input values fill whole argv items (never passed through a shell).
 */

import { spawn } from 'node:child_process';
import { reason, RpcError } from '@ahpd/sdk';
import type { ListProcess, ListProcesses, ProcessWork } from '@ahpd/sdk';
import type { ActionProcessTracker, ActionRunContext } from './types.js';

const INVALID_PARAMS = -32602;
const MAX_LOG_LINES = 500;
const PLACEHOLDER_RE = /^\{\{([a-zA-Z0-9_.-]+)\}\}$/u;

/**
 * Substitute `{{key}}` whole-item placeholders in `argv` from `input`.
 * Never interpolates into a shell string; rejects missing required placeholders.
 */
export const resolveActionArgv = (
  template: readonly string[],
  input: Record<string, unknown>,
): string[] => template.map((item) => {
  const match = PLACEHOLDER_RE.exec(item);
  if (match === null) return item;
  const key = match[1]!;
  const value = input[key];
  if (value === undefined || value === null) {
    throw new RpcError(INVALID_PARAMS, `action input is missing ${key}`);
  }
  if (typeof value === 'object') {
    throw new RpcError(INVALID_PARAMS, `action input ${key} must be a scalar value`);
  }
  return String(value);
});

/** Create an in-memory `ListProcesses` tracker for `long: true` row actions. */
export function createActionProcesses(): ActionProcessTracker & { asListProcesses(): ListProcesses } {
  const entries = new Map<string, { process: ListProcess; abort: AbortController }>();

  const list = (): ListProcess[] => [...entries.values()]
    .map((one) => ({ ...one.process, ...(one.process.log === undefined ? {} : { log: [...one.process.log] }) }))
    .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));

  const read = (id: string): ListProcess | undefined => {
    const found = entries.get(id);
    if (found === undefined) return undefined;
    return { ...found.process, ...(found.process.log === undefined ? {} : { log: [...found.process.log] }) };
  };

  const stop = (id: string): void => {
    const found = entries.get(id);
    if (found === undefined) return;
    found.abort.abort();
  };

  const track = (rowName: string, actionId: string, work: ProcessWork, abort: AbortController) => {
    const proc: ListProcess = {
      id: work.id,
      title: `${rowName}: ${actionId}`,
      origin: { row: rowName, operation: actionId },
      ...(work.caller?.owner === undefined ? {} : { startedBy: work.caller.owner }),
      ...(work.caller?.actor === undefined ? {} : { actor: work.caller.actor }),
      ...(work.caller?.subject === undefined ? {} : { subject: work.caller.subject }),
      ...(work.caller?.delegationId === undefined ? {} : { delegationId: work.caller.delegationId }),
      lifecycle: 'running',
      startedAt: new Date().toISOString(),
      log: [],
    };
    entries.set(work.id, { process: proc, abort });
    work.signal.addEventListener('abort', () => { abort.abort(); }, { once: true });

    return {
      appendLine(line: string): void {
        const log = proc.log ?? (proc.log = []);
        log.push(line);
        if (log.length > MAX_LOG_LINES) log.shift();
        work.report({ line });
      },
      finish(lifecycle: 'completed' | 'failed' | 'stopped', error?: string): void {
        proc.lifecycle = lifecycle;
        proc.endedAt = new Date().toISOString();
        if (error !== undefined) proc.error = error;
        work.report({ lifecycle, ...(error === undefined ? {} : { error }) });
      },
    };
  };

  return {
    list,
    read,
    stop,
    track,
    asListProcesses: () => ({
      list: () => list(),
      read: (id) => read(id),
      stop: (id) => { stop(id); },
    }),
  };
}

/** Run one declared row action (`exec: { argv }` with no shell, or localhost `http`). */
export async function runServiceAction(
  ctx: ActionRunContext,
  tracker: ActionProcessTracker,
  options: {
    vaultExecBin?: string;
    onChanged?: (processId: string) => void;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<string> {
  const { row, action, input, work } = ctx;
  const abort = new AbortController();
  const tracked = work === undefined ? undefined : tracker.track(row.name, action.id, work, abort);

  try {
    if (action.http !== undefined) {
      const { method = 'POST', port, path, timeoutSeconds = 30 } = action.http;
      const url = `http://127.0.0.1:${String(port)}${path}`;
      const timer = setTimeout(() => { abort.abort(); }, timeoutSeconds * 1000);
      try {
        const fetcher = options.fetchImpl ?? fetch;
        const hasBody = method !== 'GET' && Object.keys(input).length > 0;
        const response = await fetcher(url, {
          method,
          ...(hasBody ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) } : {}),
          signal: abort.signal,
        });
        const text = await response.text();
        if (tracked !== undefined) {
          for (const line of text.split(/\r?\n/u)) {
            if (line !== '') tracked.appendLine(line);
          }
        }
        if (!response.ok) {
          throw new Error(`HTTP ${String(response.status)} from ${url}: ${text.slice(0, 300)}`);
        }
        tracked?.finish('completed');
        if (work !== undefined) options.onChanged?.(work.id);
        return text;
      } finally {
        clearTimeout(timer);
      }
    }

    if (action.exec !== undefined) {
      const resolvedArgv = resolveActionArgv(action.exec.argv, input);
      const envRefs = Object.entries(row.env ?? {})
        .filter(([, v]) => typeof v === 'object' && v !== null && '$secret' in v && typeof (v as { $secret?: unknown }).$secret === 'string')
        .map(([k, v]) => `${k}=${(v as { $secret: string }).$secret}`);

      let program = resolvedArgv[0]!;
      let args = resolvedArgv.slice(1);
      if (envRefs.length > 0) {
        program = options.vaultExecBin ?? 'ahpd';
        args = ['vault', 'exec', `service:${row.name}`, ...envRefs.flatMap((pair) => ['--env', pair]), '--', ...resolvedArgv];
      }

      const timeoutMs = (action.exec.timeoutSeconds ?? 300) * 1000;
      const output = await new Promise<string>((resolve, reject) => {
        const child = spawn(program, args, {
          shell: false,
          ...(row.cwd === undefined ? {} : { cwd: row.cwd }),
          env: { ...process.env, ...(row.plainEnv ?? {}) },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        const chunks: string[] = [];
        const onData = (chunk: Buffer): void => {
          const text = chunk.toString('utf8');
          chunks.push(text);
          if (tracked !== undefined) {
            for (const line of text.split(/\r?\n/u)) {
              if (line !== '') tracked.appendLine(line);
            }
          }
        };
        child.stdout?.on('data', onData);
        child.stderr?.on('data', onData);

        const onAbort = (): void => { child.kill('SIGTERM'); };
        abort.signal.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => { abort.abort(); }, timeoutMs);

        child.on('error', (err) => {
          clearTimeout(timer);
          abort.signal.removeEventListener('abort', onAbort);
          reject(err);
        });
        child.on('close', (code, signal) => {
          clearTimeout(timer);
          abort.signal.removeEventListener('abort', onAbort);
          const combined = chunks.join('');
          if (abort.signal.aborted) {
            reject(new Error(`action ${action.id} aborted`));
            return;
          }
          if (code === 0) {
            resolve(combined);
            return;
          }
          reject(new Error(`action ${action.id} exited with ${signal !== null ? `signal ${signal}` : `code ${String(code)}`}: ${combined.slice(-300)}`));
        });
      });

      tracked?.finish('completed');
      if (work !== undefined) options.onChanged?.(work.id);
      return output;
    }

    throw new RpcError(INVALID_PARAMS, `action ${action.id} has neither exec nor http`);
  } catch (error) {
    const msg = reason(error);
    tracked?.finish(abort.signal.aborted ? 'stopped' : 'failed', msg);
    if (work !== undefined) options.onChanged?.(work.id);
    throw error;
  }
}
