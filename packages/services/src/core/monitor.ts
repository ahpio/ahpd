/**
 * Periodic and on-demand monitor for drift, gave-up restarts, memory alarms,
 * and health checks across all registered supervisor kinds.
 *
 * Maintains a per-row drift cache so list snapshots do not re-read every unit
 * file on disk, raises/clears host alerts (`services-drift:<name>`,
 * `services-gave-up:<name>`, `services-memory:<name>`), and emits trigger
 * events when health or failure states change.
 */

import { spawn } from 'node:child_process';
import { reason } from '@ahpd/sdk';
import type { PluginHost } from '@ahpd/sdk';
import type {
  ServiceAdapterRow,
  ServiceDrift,
  ServiceHealthCheck,
  ServiceHealthResult,
  ServiceHealthResults,
  ServiceKindAdapter,
  ServiceLiveReading,
} from './types.js';

export interface ServiceMonitor {
  /** Run one full check across all tracked adapters (startup, post-op, periodic). */
  checkAll(): Promise<void>;
  /** Check one row and refresh its drift/alert/health cache. */
  checkRow(adapter: ServiceKindAdapter, name: string): Promise<void>;
  /** Return cached drift for `name`, reading once if uncached. */
  cachedDrift(adapter: ServiceKindAdapter, name: string): Promise<ServiceDrift | undefined>;
  /** Store freshly read drift in the cache without re-reading disk. */
  rememberDrift(kindName: string, name: string, drift: ServiceDrift): void;
  /** Invalidate cached drift for `name` (or all rows of `adapter`). */
  invalidateDrift(kindName: string, name?: string): void;
  /** Latest cached health check outcomes for `name`. */
  healthOf(kindName: string, name: string): ServiceHealthResults | undefined;
  /** Start periodic polling timer. */
  start(everyMs: number): void;
  /** Stop periodic polling timer. */
  stop(): void;
}

const runOneHealthCheck = async (
  check: ServiceHealthCheck,
  cwd: string | undefined,
  fetchImpl: typeof fetch,
): Promise<ServiceHealthResult> => {
  const checkedAt = new Date().toISOString();
  const timeoutMs = (check.timeoutSeconds ?? 5) * 1000;
  const abort = new AbortController();
  const timer = setTimeout(() => { abort.abort(); }, timeoutMs);
  try {
    if (check.kind === 'http') {
      const response = await fetchImpl(check.url, { signal: abort.signal });
      if (response.ok) return { status: 'healthy', checkedAt };
      return { status: 'unhealthy', checkedAt, detail: `HTTP ${String(response.status)}` };
    }
    const ok = await new Promise<{ ok: boolean; detail?: string }>((resolve) => {
      const child = spawn(check.argv[0]!, check.argv.slice(1), {
        shell: false,
        ...(cwd === undefined ? {} : { cwd }),
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      const stderr: string[] = [];
      child.stderr?.on('data', (chunk: Buffer) => { stderr.push(chunk.toString('utf8')); });
      const onAbort = (): void => { child.kill('SIGTERM'); };
      abort.signal.addEventListener('abort', onAbort, { once: true });
      child.on('error', (err) => {
        abort.signal.removeEventListener('abort', onAbort);
        resolve({ ok: false, detail: reason(err) });
      });
      child.on('close', (code) => {
        abort.signal.removeEventListener('abort', onAbort);
        if (code === 0) resolve({ ok: true });
        else resolve({ ok: false, detail: stderr.join('').trim() || `exit ${String(code)}` });
      });
    });
    return ok.ok ? { status: 'healthy', checkedAt } : { status: 'unhealthy', checkedAt, ...(ok.detail === undefined ? {} : { detail: ok.detail }) };
  } catch (error) {
    return { status: 'unhealthy', checkedAt, detail: reason(error) };
  } finally {
    clearTimeout(timer);
  }
};

export function createServiceMonitor(options: {
  host: PluginHost;
  machine: string;
  adapters(): ServiceKindAdapter[];
  onRowChanged(kindName: string, name: string): void;
  onTrigger?(event: string, payload: Record<string, unknown>): void;
  fetchImpl?: typeof fetch;
}): ServiceMonitor {
  const { host, machine, adapters, onRowChanged, onTrigger } = options;
  const fetchImpl = options.fetchImpl ?? fetch;

  const driftCache = new Map<string, ServiceDrift>();
  const healthCache = new Map<string, ServiceHealthResults>();
  const lastHealthStatus = new Map<string, string>();
  const lastFailed = new Set<string>();
  const activeAlertRefs = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;

  const keyFor = (kindName: string, name: string): string => `${kindName}/${name}`;

  const setAlert = (ref: string, level: 'warning' | 'error', text: string): void => {
    activeAlertRefs.add(ref);
    host.alert({ level, ref, text });
  };

  const clearAlert = (ref: string): void => {
    if (!activeAlertRefs.delete(ref)) return;
    host.clearAlert(ref);
  };

  const evaluateRow = async (
    adapter: ServiceKindAdapter,
    row: ServiceAdapterRow,
    live: ServiceLiveReading,
  ): Promise<void> => {
    const k = keyFor(adapter.name, row.id);
    driftCache.set(k, row.drift);

    // Drift alert.
    const driftRef = `services-drift:${row.id}`;
    if (row.drift.drifted) {
      const detail = row.drift.summary ?? `fields changed on disk: ${row.drift.fields.join(', ')}`;
      setAlert(driftRef, 'warning', `[${machine}] service ${row.id} has unaccepted drift (${detail})`);
    } else {
      clearAlert(driftRef);
    }

    // Gave-up alert.
    const gaveUpRef = `services-gave-up:${row.id}`;
    if (live.gaveUp === true) {
      setAlert(gaveUpRef, 'error', `[${machine}] service ${row.id} stopped restarting (gave up)`);
    } else {
      clearAlert(gaveUpRef);
    }

    // Failed trigger.
    if (live.status === 'failed' && !lastFailed.has(k)) {
      lastFailed.add(k);
      onTrigger?.('failed', { machine, kind: adapter.name, service: row.id, restarts: live.restarts });
    } else if (live.status !== 'failed') {
      lastFailed.delete(k);
    }

    // Memory alarm / OOM-kill alert.
    const memRef = `services-memory:${row.id}`;
    const alarmMb = row.record.memory?.alarm;
    const currentMb = live.memoryBytes === undefined ? undefined : live.memoryBytes / (1024 * 1024);
    if (live.oomKilled === true) {
      setAlert(memRef, 'error', `[${machine}] service ${row.id} was killed for exceeding its memory limit`);
    } else if (alarmMb !== undefined && currentMb !== undefined && currentMb >= alarmMb) {
      setAlert(memRef, 'warning', `[${machine}] service ${row.id} memory ${currentMb.toFixed(1)} MiB exceeded alarm ${String(alarmMb)} MiB`);
    } else {
      clearAlert(memRef);
    }

    // Health checks (only when running and declared).
    if (live.status === 'running' && row.record.health !== undefined) {
      const results: ServiceHealthResults = {};
      for (const probe of ['startup', 'readiness', 'liveness'] as const) {
        const def = row.record.health[probe];
        if (def === undefined) continue;
        results[probe] = await runOneHealthCheck(def, row.record.cwd, fetchImpl);
      }
      healthCache.set(k, results);
      const summary = `${results.startup?.status ?? '-'}|${results.readiness?.status ?? '-'}|${results.liveness?.status ?? '-'}`;
      const prev = lastHealthStatus.get(k);
      lastHealthStatus.set(k, summary);
      if (prev !== undefined && prev !== summary) {
        onTrigger?.('health_changed', { machine, kind: adapter.name, service: row.id, health: results });
        onRowChanged(adapter.name, row.id);
      }
    } else {
      healthCache.delete(k);
    }
  };

  const checkRow = async (adapter: ServiceKindAdapter, name: string): Promise<void> => {
    const row = await adapter.readRow(name);
    const k = keyFor(adapter.name, name);
    if (row === undefined) {
      driftCache.delete(k);
      healthCache.delete(k);
      lastHealthStatus.delete(k);
      lastFailed.delete(k);
      clearAlert(`services-drift:${name}`);
      clearAlert(`services-gave-up:${name}`);
      clearAlert(`services-memory:${name}`);
      return;
    }
    const live = await adapter.readLive(row);
    await evaluateRow(adapter, row, live);
  };

  const checkAll = async (): Promise<void> => {
    const present = new Set<string>();
    for (const adapter of adapters()) {
      let rows: ServiceAdapterRow[];
      try {
        rows = await adapter.listRows();
      } catch (error) {
        host.log.warn(`services monitor: ${adapter.name} listRows failed: ${reason(error)}`);
        continue;
      }
      const liveByName = await adapter.readLiveBatch(rows);
      for (const row of rows) {
        present.add(row.id);
        const live = liveByName.get(row.id) ?? { status: 'unreachable' };
        await evaluateRow(adapter, row, live);
      }
    }
    // Clear stale alerts for rows that no longer exist.
    for (const ref of [...activeAlertRefs]) {
      const colon = ref.indexOf(':');
      if (colon < 0) continue;
      const serviceName = ref.slice(colon + 1);
      if (!present.has(serviceName)) clearAlert(ref);
    }
  };

  const cachedDrift = async (adapter: ServiceKindAdapter, name: string): Promise<ServiceDrift | undefined> => {
    const k = keyFor(adapter.name, name);
    const hit = driftCache.get(k);
    if (hit !== undefined) return hit;
    const fresh = await adapter.readDrift(name, true);
    if (fresh !== undefined) driftCache.set(k, fresh);
    return fresh;
  };

  const rememberDrift = (kindName: string, name: string, drift: ServiceDrift): void => {
    driftCache.set(keyFor(kindName, name), drift);
  };

  const invalidateDrift = (kindName: string, name?: string): void => {
    if (name !== undefined) {
      driftCache.delete(keyFor(kindName, name));
      return;
    }
    const prefix = `${kindName}/`;
    for (const key of [...driftCache.keys()]) {
      if (key.startsWith(prefix)) driftCache.delete(key);
    }
  };

  return {
    checkAll,
    checkRow,
    cachedDrift,
    rememberDrift,
    invalidateDrift,
    healthOf: (kindName, name) => healthCache.get(keyFor(kindName, name)),
    start(everyMs: number): void {
      if (timer !== undefined) clearInterval(timer);
      if (everyMs <= 0) return;
      timer = setInterval(() => { void checkAll(); }, everyMs);
      timer.unref?.();
    },
    stop(): void {
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    },
  };
}
