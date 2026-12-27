/**
 * Comment-preserving `process-compose` YAML reader, mapper, and writer.
 *
 * Uses the workspace `yaml` package (`parseDocument`) so comments, untouched
 * processes, and unknown `x-*` keys survive edits. Per-row revisions hash the
 * individual process mapping rather than the whole file, so editing one row
 * never marks sibling rows as drifted or `pendingApply`.
 */

import { createHash } from 'node:crypto';
import { isRecord, RpcError } from '@ahpd/sdk';
import { isMap, parseDocument, stringify } from 'yaml';
import type {
  ServiceDependency,
  ServiceExec,
  ServiceHealth,
  ServiceHealthCheck,
  ServiceRecord,
  ServiceRestart,
  ServiceSchedule,
  ServiceStop,
} from '../core/types.js';
import { collectUnitEnv } from '../systemd/units.js';

const INVALID_PARAMS = -32602;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;

/** POSIX signal name -> numeric signal mapping for `process-compose` `shutdown.signal`. */
const SIGNAL_TO_NUM: Record<string, number> = {
  HUP: 1, SIGHUP: 1,
  INT: 2, SIGINT: 2,
  QUIT: 3, SIGQUIT: 3,
  KILL: 9, SIGKILL: 9,
  USR1: 10, SIGUSR1: 10,
  USR2: 12, SIGUSR2: 12,
  TERM: 15, SIGTERM: 15,
};

const NUM_TO_SIGNAL: Record<number, string> = {
  1: 'SIGHUP',
  2: 'SIGINT',
  3: 'SIGQUIT',
  9: 'SIGKILL',
  10: 'SIGUSR1',
  12: 'SIGUSR2',
  15: 'SIGTERM',
};

const DEP_COND_TO_PC: Record<ServiceDependency['condition'], string> = {
  started: 'process_started',
  ready: 'process_healthy',
  completed: 'process_completed',
};

const PC_TO_DEP_COND: Record<string, ServiceDependency['condition']> = {
  process_started: 'started',
  process_healthy: 'ready',
  process_completed: 'completed',
  process_completed_successfully: 'completed',
};

/** Go `types.RestartPolicy` int enum values used by `process-compose` JSON API (`POST /process`). */
const RESTART_POLICY_TO_JSON_ENUM: Record<string, number> = {
  no: 0,
  always: 1,
  on_failure: 2,
  exit_on_failure: 3,
};

/** Go `types.ProcessCondition` int enum values used by `process-compose` JSON API (`POST /process`). */
const DEP_CONDITION_TO_JSON_ENUM: Record<string, number> = {
  process_completed: 0,
  process_completed_successfully: 1,
  process_healthy: 2,
  process_started: 3,
  process_log_ready: 4,
};

/** Keys under `processes.<name>` managed by `@ahpd/services`. */
export const MANAGED_COMPOSE_KEYS = new Set([
  'command',
  'working_dir',
  'environment',
  'availability',
  'depends_on',
  'readiness_probe',
  'liveness_probe',
  'shutdown',
  'schedule',
  'x-ahpd-exec-mode',
]);

/** Compute sha256 hex digest for a single process YAML entry. */
export const composeSha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const assertNoControlChars = (value: string, label: string): void => {
  if (CONTROL_CHAR_RE.test(value)) {
    throw new RpcError(INVALID_PARAMS, `process-compose ${label} must not contain control characters`);
  }
};

/** POSIX single-quote escaping for argv tokens in a `process-compose` `command` string. */
export const quotePosixArg = (arg: string): string => {
  assertNoControlChars(arg, 'command argument');
  if (arg.length > 0 && /^[a-zA-Z0-9_./:@%+=,-]+$/u.test(arg)) return arg;
  return `'${arg.replace(/'/gu, "'\\''")}'`;
};

const UNQUOTED_SHELL_META_RE = /[|&;<>()$`\n\r]/u;

/**
 * Parse a simple POSIX shell command string into argv tokens.
 * Returns `undefined` when unquoted shell metacharacters or syntax appear so
 * callers fall back to `{ shell: command }`.
 */
export const parsePosixShellWords = (cmd: string): string[] | undefined => {
  const tokens: string[] = [];
  let cur = '';
  let inToken = false;
  let quote: "'" | '"' | undefined;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    if (quote === "'") {
      if (ch === "'") quote = undefined;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"' ) {
        quote = undefined;
      } else if (ch === '\\' && i + 1 < cmd.length) {
        cur += cmd[++i]!;
      } else if (ch === '$' || ch === '`') {
        return undefined;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < cmd.length) {
      cur += cmd[++i]!;
      inToken = true;
      continue;
    }
    if (UNQUOTED_SHELL_META_RE.test(ch)) {
      return undefined;
    }
    if (/\s/u.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = '';
        inToken = false;
      }
      continue;
    }
    cur += ch;
    inToken = true;
  }
  if (quote !== undefined) return undefined;
  if (inToken) tokens.push(cur);
  return tokens;
};

/** Validate all `process-compose`-specific field limits before writing YAML. */
export const validateProcessComposeRecord = (record: ServiceRecord): void => {
  if (record.user !== undefined) {
    throw new RpcError(
      INVALID_PARAMS,
      'process-compose does not support the user field (processes run as ahpd\'s OS user)',
    );
  }
  if (record.boot === true) {
    throw new RpcError(INVALID_PARAMS, 'process-compose does not support boot (enable/disable at host boot)');
  }
  if (record.memory !== undefined) {
    throw new RpcError(INVALID_PARAMS, 'process-compose does not support memory limits');
  }
  if (record.reload !== undefined) {
    throw new RpcError(INVALID_PARAMS, 'process-compose does not support reload');
  }
  if (record.type === 'notify') {
    throw new RpcError(INVALID_PARAMS, 'process-compose does not support type "notify"');
  }
  if (record.cwd !== undefined) {
    assertNoControlChars(record.cwd, 'cwd');
  }
  if (record.exec.shell !== undefined) {
    if (record.exec.shell.includes('\0') || record.exec.shell.includes('\r')) {
      throw new RpcError(INVALID_PARAMS, 'process-compose exec.shell must not contain NUL or CR bytes');
    }
  } else {
    for (const arg of record.exec.argv) assertNoControlChars(arg, 'exec.argv');
  }
  for (const [k, v] of Object.entries(record.plainEnv ?? {})) {
    assertNoControlChars(k, 'plainEnv key');
    assertNoControlChars(v, `plainEnv.${k}`);
  }
  if (record.stop?.signal !== undefined) {
    const key = record.stop.signal.toUpperCase();
    if (!(key in SIGNAL_TO_NUM) && !/^\d+$/u.test(key)) {
      throw new RpcError(
        INVALID_PARAMS,
        `process-compose does not support stop.signal ${JSON.stringify(record.stop.signal)} (use TERM, INT, HUP, QUIT, KILL, USR1, USR2, or a numeric POSIX signal)`,
      );
    }
  }
  if (record.health !== undefined) {
    if (record.health.startup !== undefined) {
      throw new RpcError(INVALID_PARAMS, 'process-compose does not support health.startup (use readiness or liveness)');
    }
    for (const probeName of ['readiness', 'liveness'] as const) {
      const probe = record.health[probeName];
      if (probe === undefined) continue;
      if (probe.kind === 'http') {
        assertNoControlChars(probe.url, `health.${probeName}.url`);
        let parsed: URL;
        try {
          parsed = new URL(probe.url);
        } catch {
          throw new RpcError(INVALID_PARAMS, `health.${probeName}.url (${JSON.stringify(probe.url)}) is not a valid URL`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new RpcError(INVALID_PARAMS, `health.${probeName}.url must use http: or https:`);
        }
      } else {
        for (const arg of probe.argv) assertNoControlChars(arg, `health.${probeName}.argv`);
      }
    }
  }
  if (record.schedule !== undefined) {
    if (record.schedule.interval !== undefined) {
      throw new RpcError(INVALID_PARAMS, 'process-compose does not support schedule.interval (use schedule.cron)');
    }
    if (record.schedule.runOnStart === true) {
      throw new RpcError(INVALID_PARAMS, 'process-compose does not support schedule.runOnStart');
    }
    if (record.schedule.cron !== undefined) assertNoControlChars(record.schedule.cron, 'schedule.cron');
    if (record.schedule.timezone !== undefined) assertNoControlChars(record.schedule.timezone, 'schedule.timezone');
  }
};

/** Parsed representation of one process entry in a `process-compose` YAML file. */
export interface ParsedComposeProcess {
  exec: ServiceExec;
  cwd?: string;
  envSecrets: Record<string, { $secret: string }>;
  plainEnv: Record<string, string>;
  restart?: ServiceRestart;
  dependsOn?: ServiceDependency[];
  health?: ServiceHealth;
  stop?: ServiceStop;
  schedule?: ServiceSchedule;
  /** True when the `command` uses a malformed or foreign `vault exec` wrapper. */
  malformedVaultWrapper?: boolean;
  /** Hash of unmanaged keys in this process entry for drift detection. */
  extraKeysHash: string;
}

export interface ComposeFileEntry {
  name: string;
  /** Raw plain JS object for `processes.<name>`. */
  raw: Record<string, unknown>;
  /** Canonical sha256 revision of this single process entry. */
  revision: string;
  parsed?: ParsedComposeProcess;
}

const parseProbe = (raw: unknown): ServiceHealthCheck | undefined => {
  if (!isRecord(raw)) return undefined;
  const period = typeof raw['period_seconds'] === 'number' ? raw['period_seconds'] : undefined;
  const timeout = typeof raw['timeout_seconds'] === 'number' ? raw['timeout_seconds'] : undefined;
  const retries = typeof raw['failure_threshold'] === 'number' ? raw['failure_threshold'] : undefined;
  const common = {
    ...(period === undefined ? {} : { intervalSeconds: period }),
    ...(timeout === undefined ? {} : { timeoutSeconds: timeout }),
    ...(retries === undefined ? {} : { retries }),
  };

  if (isRecord(raw['http_get'])) {
    const hg = raw['http_get'];
    const scheme = typeof hg['scheme'] === 'string' && hg['scheme'] !== '' ? hg['scheme'] : 'http';
    const host = typeof hg['host'] === 'string' && hg['host'] !== '' ? hg['host'] : '127.0.0.1';
    const port = typeof hg['port'] === 'number' || typeof hg['port'] === 'string' ? String(hg['port']) : '';
    const rawPath = typeof hg['path'] === 'string' && hg['path'] !== '' ? hg['path'] : '/';
    const urlPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const portPart = port !== '' ? `:${port}` : '';
    return { kind: 'http', url: `${scheme}://${host}${portPart}${urlPath}`, ...common };
  }

  if (isRecord(raw['exec']) && typeof raw['exec']['command'] === 'string' && raw['exec']['command'] !== '') {
    const words = parsePosixShellWords(raw['exec']['command']);
    const argv = words !== undefined && words.length > 0 ? words : ['/bin/sh', '-c', raw['exec']['command']];
    return { kind: 'exec', argv, ...common };
  }

  return undefined;
};

const renderProbe = (probe: ServiceHealthCheck): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (probe.kind === 'http') {
    const parsed = new URL(probe.url);
    const scheme = parsed.protocol === 'https:' ? 'https' : 'http';
    const port = parsed.port !== '' ? Number(parsed.port) : (scheme === 'https' ? 443 : 80);
    out['http_get'] = {
      host: parsed.hostname,
      port,
      path: `${parsed.pathname}${parsed.search}`,
      scheme,
    };
  } else {
    out['exec'] = { command: probe.argv.map(quotePosixArg).join(' ') };
  }
  if (probe.intervalSeconds !== undefined) out['period_seconds'] = probe.intervalSeconds;
  if (probe.timeoutSeconds !== undefined) out['timeout_seconds'] = probe.timeoutSeconds;
  if (probe.retries !== undefined) out['failure_threshold'] = probe.retries;
  return out;
};

/** Parse one `processes.<name>` YAML object into `ParsedComposeProcess`. */
export const parseComposeProcess = (
  name: string,
  raw: Record<string, unknown>,
): ParsedComposeProcess => {
  const command = raw['command'];
  if (typeof command !== 'string' || command.trim() === '') {
    throw new RpcError(INVALID_PARAMS, `process "${name}" is missing a non-empty command string`);
  }

  const execModeHint = raw['x-ahpd-exec-mode'];
  const envSecrets: Record<string, { $secret: string }> = {};
  let exec: ServiceExec;
  let malformedVaultWrapper = false;

  const words = parsePosixShellWords(command);
  const looksLikeVaultExec = words !== undefined && words.length >= 3 && words[1] === 'vault' && words[2] === 'exec';

  if (looksLikeVaultExec) {
    const dashDash = words.indexOf('--', 4);
    const label = words[3];
    if (label !== `service:${name}` || dashDash < 0 || dashDash === words.length - 1) {
      malformedVaultWrapper = true;
      exec = { shell: command };
    } else {
      for (let i = 4; i < dashDash; i++) {
        const flag = words[i]!;
        let pair: string | undefined;
        if (flag === '--env' && i + 1 < dashDash) {
          pair = words[++i];
        } else if (flag.startsWith('--env=')) {
          pair = flag.slice('--env='.length);
        } else {
          malformedVaultWrapper = true;
          break;
        }
        if (pair !== undefined) {
          const eq = pair.indexOf('=');
          if (eq > 0) envSecrets[pair.slice(0, eq)] = { $secret: pair.slice(eq + 1) };
          else malformedVaultWrapper = true;
        }
      }
      const rest = words.slice(dashDash + 1);
      if (malformedVaultWrapper || rest.length === 0) {
        exec = { shell: command };
      } else if (rest.length === 3 && rest[0] === '/bin/sh' && rest[1] === '-c') {
        exec = { shell: rest[2]! };
      } else {
        exec = { argv: rest };
      }
    }
  } else if (execModeHint === 'shell' || words === undefined || words.length === 0) {
    exec = { shell: command };
  } else {
    exec = { argv: words };
  }

  const cwd = typeof raw['working_dir'] === 'string' && raw['working_dir'] !== '' ? raw['working_dir'] : undefined;

  const plainEnv: Record<string, string> = {};
  const rawEnv = raw['environment'];
  if (Array.isArray(rawEnv)) {
    for (const item of rawEnv) {
      if (typeof item !== 'string') continue;
      const eq = item.indexOf('=');
      if (eq > 0) plainEnv[item.slice(0, eq)] = item.slice(eq + 1);
    }
  } else if (isRecord(rawEnv)) {
    for (const [k, v] of Object.entries(rawEnv)) {
      if (v !== undefined && v !== null) plainEnv[k] = String(v);
    }
  }

  let restart: ServiceRestart | undefined;
  if (isRecord(raw['availability'])) {
    const av = raw['availability'];
    const policy = av['restart'];
    if (policy === 'always' || policy === 'on_failure' || policy === 'no') {
      const backoffSeconds = typeof av['backoff_seconds'] === 'number' ? av['backoff_seconds'] : undefined;
      const maxRestarts = typeof av['max_restarts'] === 'number' ? av['max_restarts'] : undefined;
      restart = {
        policy,
        ...(backoffSeconds === undefined ? {} : { backoffSeconds }),
        ...(maxRestarts === undefined ? {} : { maxRestarts }),
      };
    }
  }

  const dependsOn: ServiceDependency[] = [];
  if (isRecord(raw['depends_on'])) {
    for (const [depName, depCfg] of Object.entries(raw['depends_on'])) {
      const condRaw = isRecord(depCfg) && typeof depCfg['condition'] === 'string'
        ? depCfg['condition']
        : 'process_started';
      const condition = PC_TO_DEP_COND[condRaw] ?? 'started';
      dependsOn.push({ name: depName, condition });
    }
    dependsOn.sort((a, b) => a.name.localeCompare(b.name));
  }

  const readiness = parseProbe(raw['readiness_probe']);
  const liveness = parseProbe(raw['liveness_probe']);
  const health: ServiceHealth | undefined = readiness !== undefined || liveness !== undefined
    ? {
        ...(readiness === undefined ? {} : { readiness }),
        ...(liveness === undefined ? {} : { liveness }),
      }
    : undefined;

  let stop: ServiceStop | undefined;
  if (isRecord(raw['shutdown'])) {
    const sh = raw['shutdown'];
    let signal: string | undefined;
    if (typeof sh['signal'] === 'number') {
      signal = NUM_TO_SIGNAL[sh['signal']] ?? String(sh['signal']);
    } else if (typeof sh['signal'] === 'string' && sh['signal'] !== '') {
      signal = sh['signal'];
    }
    const timeoutSeconds = typeof sh['timeout_seconds'] === 'number' ? sh['timeout_seconds'] : undefined;
    if (signal !== undefined || timeoutSeconds !== undefined) {
      stop = {
        ...(signal === undefined ? {} : { signal }),
        ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
      };
    }
  }

  let schedule: ServiceSchedule | undefined;
  if (isRecord(raw['schedule']) && typeof raw['schedule']['cron'] === 'string' && raw['schedule']['cron'] !== '') {
    const tz = typeof raw['schedule']['timezone'] === 'string' && raw['schedule']['timezone'] !== ''
      ? raw['schedule']['timezone']
      : undefined;
    schedule = {
      cron: raw['schedule']['cron'],
      ...(tz === undefined ? {} : { timezone: tz }),
    };
  }

  const unmanaged: Record<string, unknown> = {};
  for (const key of Object.keys(raw).sort()) {
    if (!MANAGED_COMPOSE_KEYS.has(key)) unmanaged[key] = raw[key];
  }

  return {
    exec,
    ...(cwd === undefined ? {} : { cwd }),
    envSecrets,
    plainEnv,
    ...(restart === undefined ? {} : { restart }),
    ...(dependsOn.length === 0 ? {} : { dependsOn }),
    ...(health === undefined ? {} : { health }),
    ...(stop === undefined ? {} : { stop }),
    ...(schedule === undefined ? {} : { schedule }),
    ...(malformedVaultWrapper ? { malformedVaultWrapper: true } : {}),
    extraKeysHash: composeSha256(JSON.stringify(unmanaged)),
  };
};

/** Build the managed key/value map to write under `processes.<name>`. */
export const buildComposeProcessFields = (
  record: ServiceRecord,
  vaultExecBin: string,
): Record<string, unknown> => {
  validateProcessComposeRecord(record);
  const { secretRefs, plainEntries } = collectUnitEnv(record);
  const out: Record<string, unknown> = {};

  if (secretRefs.length > 0) {
    const innerArgv = record.exec.shell !== undefined
      ? ['/bin/sh', '-c', record.exec.shell]
      : record.exec.argv;
    const wrappedArgv = [
      vaultExecBin,
      'vault',
      'exec',
      `service:${record.name}`,
      ...secretRefs.flatMap(([k, ref]) => ['--env', `${k}=${ref}`]),
      '--',
      ...innerArgv,
    ];
    out['command'] = wrappedArgv.map(quotePosixArg).join(' ');
  } else if (record.exec.shell !== undefined) {
    out['command'] = record.exec.shell;
    out['x-ahpd-exec-mode'] = 'shell';
  } else {
    out['command'] = record.exec.argv.map(quotePosixArg).join(' ');
  }

  if (record.cwd !== undefined) {
    out['working_dir'] = record.cwd;
  }

  if (plainEntries.length > 0) {
    out['environment'] = plainEntries.map(([k, v]) => `${k}=${v}`);
  }

  if (record.restart !== undefined) {
    const av: Record<string, unknown> = { restart: record.restart.policy };
    if (record.restart.backoffSeconds !== undefined) av['backoff_seconds'] = record.restart.backoffSeconds;
    if (record.restart.maxRestarts !== undefined) av['max_restarts'] = record.restart.maxRestarts;
    out['availability'] = av;
  }

  if (record.dependsOn !== undefined && record.dependsOn.length > 0) {
    const deps: Record<string, { condition: string }> = {};
    for (const dep of [...record.dependsOn].sort((a, b) => a.name.localeCompare(b.name))) {
      deps[dep.name] = { condition: DEP_COND_TO_PC[dep.condition] };
    }
    out['depends_on'] = deps;
  }

  if (record.health?.readiness !== undefined) {
    out['readiness_probe'] = renderProbe(record.health.readiness);
  }
  if (record.health?.liveness !== undefined) {
    out['liveness_probe'] = renderProbe(record.health.liveness);
  }

  if (record.stop !== undefined) {
    const sh: Record<string, unknown> = {};
    if (record.stop.signal !== undefined) {
      const upper = record.stop.signal.toUpperCase();
      sh['signal'] = upper in SIGNAL_TO_NUM ? SIGNAL_TO_NUM[upper]! : Number(upper);
    }
    if (record.stop.timeoutSeconds !== undefined) {
      sh['timeout_seconds'] = record.stop.timeoutSeconds;
    }
    if (Object.keys(sh).length > 0) out['shutdown'] = sh;
  }

  if (record.schedule?.cron !== undefined) {
    out['schedule'] = {
      cron: record.schedule.cron,
      ...(record.schedule.timezone === undefined ? {} : { timezone: record.schedule.timezone }),
    };
  }

  return out;
};

/** Compute the canonical per-row revision hash for one process entry object. */
export const composeEntryRevision = (entry: Record<string, unknown>): string =>
  composeSha256(stringify(entry, { sortMapEntries: true }));

/** Parse a `process-compose` YAML file into a map of process entries. */
export const readComposeYaml = (yamlText: string): Map<string, ComposeFileEntry> => {
  const result = new Map<string, ComposeFileEntry>();
  if (yamlText.trim() === '') return result;

  const doc = parseDocument(yamlText);
  if (doc.errors.length > 0) {
    throw new RpcError(INVALID_PARAMS, `process-compose YAML parse error: ${doc.errors[0]!.message}`);
  }
  const js = doc.toJS();
  if (js === null || js === undefined) return result;
  if (!isRecord(js)) {
    throw new RpcError(INVALID_PARAMS, 'process-compose YAML root must be a mapping');
  }
  const procs = js['processes'];
  if (procs === undefined || procs === null) return result;
  if (!isRecord(procs)) {
    throw new RpcError(INVALID_PARAMS, 'process-compose YAML "processes" must be a mapping');
  }

  for (const [name, raw] of Object.entries(procs)) {
    if (!isRecord(raw)) continue;
    const revision = composeEntryRevision(raw);
    let parsed: ParsedComposeProcess | undefined;
    try {
      parsed = parseComposeProcess(name, raw);
    } catch {
      parsed = undefined;
    }
    result.set(name, { name, raw, revision, ...(parsed === undefined ? {} : { parsed }) });
  }
  return result;
};

/**
 * Upsert one process entry in `existingYaml` while preserving YAML comments,
 * untouched processes, and unmanaged keys on that process.
 */
export const upsertProcessInYaml = (
  existingYaml: string | undefined,
  record: ServiceRecord,
  vaultExecBin: string,
): { yamlText: string; entry: ComposeFileEntry } => {
  const fields = buildComposeProcessFields(record, vaultExecBin);
  const doc = existingYaml !== undefined && existingYaml.trim() !== ''
    ? parseDocument(existingYaml)
    : parseDocument('version: "0.5"\nprocesses: {}\n');

  if (doc.errors.length > 0) {
    throw new RpcError(INVALID_PARAMS, `process-compose YAML parse error: ${doc.errors[0]!.message}`);
  }
  if (!isMap(doc.contents)) {
    throw new RpcError(INVALID_PARAMS, 'process-compose YAML root must be a mapping');
  }

  let procsNode = doc.get('processes', true);
  if (procsNode === undefined || procsNode === null) {
    procsNode = doc.createNode({});
    doc.set('processes', procsNode);
  }
  if (!isMap(procsNode)) {
    throw new RpcError(INVALID_PARAMS, 'process-compose YAML "processes" must be a mapping');
  }

  const existingProcNode = procsNode.get(record.name, true);
  let targetMap = isMap(existingProcNode) ? existingProcNode : undefined;
  if (targetMap === undefined) {
    const fresh = doc.createNode(fields);
    procsNode.set(record.name, fresh);
  } else {
    // Update or remove managed keys in-place while preserving comments and unmanaged keys.
    for (const key of MANAGED_COMPOSE_KEYS) {
      if (key in fields) {
        targetMap.set(key, doc.createNode(fields[key]));
      } else {
        targetMap.delete(key);
      }
    }
  }

  const yamlText = doc.toString({ lineWidth: 0 });
  const parsedMap = readComposeYaml(yamlText);
  const entry = parsedMap.get(record.name);
  if (entry === undefined || entry.parsed === undefined) {
    throw new RpcError(INVALID_PARAMS, `rendered process-compose entry "${record.name}" failed round-trip parse`);
  }
  return { yamlText, entry };
};

/** Remove one process entry from `existingYaml` while preserving comments and sibling processes. */
export const removeProcessFromYaml = (
  existingYaml: string,
  name: string,
): string => {
  if (existingYaml.trim() === '') return existingYaml;
  const doc = parseDocument(existingYaml);
  if (doc.errors.length > 0) {
    throw new RpcError(INVALID_PARAMS, `process-compose YAML parse error: ${doc.errors[0]!.message}`);
  }
  if (!isMap(doc.contents)) {
    throw new RpcError(INVALID_PARAMS, 'process-compose YAML root must be a mapping');
  }
  const procsNode = doc.get('processes', true);
  if (isMap(procsNode)) {
    procsNode.delete(name);
  }
  return doc.toString({ lineWidth: 0 });
};

const mapProbeToJson = (raw: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (isRecord(raw['exec'])) {
    const ex: Record<string, unknown> = {};
    if (typeof raw['exec']['command'] === 'string') ex['command'] = raw['exec']['command'];
    if (typeof raw['exec']['working_dir'] === 'string') ex['workingDir'] = raw['exec']['working_dir'];
    out['exec'] = ex;
  }
  if (isRecord(raw['http_get'])) {
    const hg = raw['http_get'];
    const httpGet: Record<string, unknown> = {};
    if (typeof hg['host'] === 'string') httpGet['host'] = hg['host'];
    if (typeof hg['path'] === 'string') httpGet['path'] = hg['path'];
    if (typeof hg['scheme'] === 'string') httpGet['scheme'] = hg['scheme'];
    if (typeof hg['port'] === 'number' || typeof hg['port'] === 'string') {
      httpGet['port'] = String(hg['port']);
      const num = Number(hg['port']);
      if (Number.isInteger(num) && num >= 1 && num <= 65535) httpGet['numPort'] = num;
    }
    if (isRecord(hg['headers'])) httpGet['headers'] = hg['headers'];
    if (typeof hg['status_code'] === 'number') httpGet['statusCode'] = hg['status_code'];
    out['httpGet'] = httpGet;
  }
  if (typeof raw['initial_delay_seconds'] === 'number') out['initialDelay'] = raw['initial_delay_seconds'];
  if (typeof raw['period_seconds'] === 'number') out['periodSeconds'] = raw['period_seconds'];
  if (typeof raw['timeout_seconds'] === 'number') out['timeoutSeconds'] = raw['timeout_seconds'];
  if (typeof raw['success_threshold'] === 'number') out['successThreshold'] = raw['success_threshold'];
  if (typeof raw['failure_threshold'] === 'number') out['failureThreshold'] = raw['failure_threshold'];
  return out;
};

/**
 * Build the single-process `types.ProcessConfig` JSON body for `POST /process`
 * from a saved YAML process entry using explicit YAML-to-JSON camelCase mapping
 * matching `F1bonacc1/process-compose` (`src/types/process.go` and `src/health/probe.go`).
 *
 * - Always sets `name`, `replicaName` (required by `ProjectRunner.UpdateProcess`),
 *   and `replicas` (defaulting to `1` so `UpdateProcess` never calls `ScaleProcess(name, 0)`).
 * - Never sends `executable` or `args` (filled in by the server via `assignExecutableAndArgs`).
 * - Converts Go `RestartPolicy` and `ProcessCondition` enums to their JSON integers.
 */
export const buildProcessConfigPayload = (
  name: string,
  rawEntry: Record<string, unknown>,
): Record<string, unknown> => {
  const replicas = typeof rawEntry['replicas'] === 'number' && rawEntry['replicas'] >= 1
    ? rawEntry['replicas']
    : 1;
  const payload: Record<string, unknown> = {
    name,
    replicaName: name,
    replicas,
  };

  if (typeof rawEntry['command'] === 'string') payload['command'] = rawEntry['command'];
  if (Array.isArray(rawEntry['entrypoint'])) payload['entrypoint'] = rawEntry['entrypoint'];
  if (typeof rawEntry['working_dir'] === 'string') payload['workingDir'] = rawEntry['working_dir'];
  if (Array.isArray(rawEntry['environment'])) {
    payload['environment'] = rawEntry['environment'].map((e) => String(e));
  } else if (isRecord(rawEntry['environment'])) {
    payload['environment'] = Object.entries(rawEntry['environment']).map(([k, v]) => `${k}=${String(v)}`);
  }
  if (typeof rawEntry['env_file'] === 'string') payload['envFile'] = rawEntry['env_file'];
  if (typeof rawEntry['disabled'] === 'boolean') payload['disabled'] = rawEntry['disabled'];
  if (typeof rawEntry['is_daemon'] === 'boolean') payload['isDaemon'] = rawEntry['is_daemon'];
  if (typeof rawEntry['is_foreground'] === 'boolean') payload['isForeground'] = rawEntry['is_foreground'];
  if (typeof rawEntry['is_tty'] === 'boolean') payload['isTty'] = rawEntry['is_tty'];
  if (typeof rawEntry['is_elevated'] === 'boolean') payload['isElevated'] = rawEntry['is_elevated'];
  if (typeof rawEntry['is_interactive'] === 'boolean') payload['isInteractive'] = rawEntry['is_interactive'];
  if (typeof rawEntry['is_disabled'] === 'string') payload['isDisabled'] = rawEntry['is_disabled'];
  if (typeof rawEntry['is_dotenv_disabled'] === 'boolean') payload['disableDotEnv'] = rawEntry['is_dotenv_disabled'];
  if (typeof rawEntry['is_template_disabled'] === 'boolean') payload['disableCommandRendering'] = rawEntry['is_template_disabled'];
  if (typeof rawEntry['launch_timeout_seconds'] === 'number') payload['launchTimeout'] = rawEntry['launch_timeout_seconds'];
  if (typeof rawEntry['log_location'] === 'string') payload['logLocation'] = rawEntry['log_location'];
  if (typeof rawEntry['truncate_log'] === 'boolean') payload['truncateLog'] = rawEntry['truncate_log'];
  if (typeof rawEntry['disable_ansi_colors'] === 'boolean') payload['disableAnsiColors'] = rawEntry['disable_ansi_colors'];
  if (typeof rawEntry['disable_stderr_color'] === 'boolean') payload['disableStderrColor'] = rawEntry['disable_stderr_color'];
  if (typeof rawEntry['ready_log_line'] === 'string') payload['readyLogLine'] = rawEntry['ready_log_line'];
  if (typeof rawEntry['color'] === 'string' || typeof rawEntry['color'] === 'number') payload['color'] = String(rawEntry['color']);
  if (typeof rawEntry['description'] === 'string') payload['description'] = rawEntry['description'];
  if (rawEntry['namespace'] !== undefined) payload['namespace'] = rawEntry['namespace'];
  if (isRecord(rawEntry['vars'])) payload['vars'] = rawEntry['vars'];
  if (Array.isArray(rawEntry['success_exit_codes'])) payload['successExitCodes'] = rawEntry['success_exit_codes'];

  if (isRecord(rawEntry['availability'])) {
    const av = rawEntry['availability'];
    const rp: Record<string, unknown> = {};
    if (typeof av['restart'] === 'string' && av['restart'] in RESTART_POLICY_TO_JSON_ENUM) {
      rp['restart'] = RESTART_POLICY_TO_JSON_ENUM[av['restart']];
    } else if (typeof av['restart'] === 'number') {
      rp['restart'] = av['restart'];
    }
    if (typeof av['backoff_seconds'] === 'number') rp['backoffSeconds'] = av['backoff_seconds'];
    if (typeof av['max_restarts'] === 'number') rp['maxRestarts'] = av['max_restarts'];
    if (typeof av['exit_on_end'] === 'boolean') rp['exitOnEnd'] = av['exit_on_end'];
    if (typeof av['exit_on_skipped'] === 'boolean') rp['exitOnSkipped'] = av['exit_on_skipped'];
    payload['restartPolicy'] = rp;
  }

  if (isRecord(rawEntry['depends_on'])) {
    const deps: Record<string, { condition: number }> = {};
    for (const [depName, depCfg] of Object.entries(rawEntry['depends_on'])) {
      const condRaw = isRecord(depCfg) ? depCfg['condition'] : 'process_started';
      const condNum = typeof condRaw === 'number'
        ? condRaw
        : (typeof condRaw === 'string' && condRaw in DEP_CONDITION_TO_JSON_ENUM
          ? DEP_CONDITION_TO_JSON_ENUM[condRaw]!
          : DEP_CONDITION_TO_JSON_ENUM['process_started']!);
      deps[depName] = { condition: condNum };
    }
    payload['dependsOn'] = deps;
  }

  if (isRecord(rawEntry['readiness_probe'])) {
    payload['readinessProbe'] = mapProbeToJson(rawEntry['readiness_probe']);
  }
  if (isRecord(rawEntry['liveness_probe'])) {
    payload['livenessProbe'] = mapProbeToJson(rawEntry['liveness_probe']);
  }

  if (isRecord(rawEntry['shutdown'])) {
    const sh = rawEntry['shutdown'];
    const shutDownParams: Record<string, unknown> = {};
    if (typeof sh['command'] === 'string') shutDownParams['shutDownCommand'] = sh['command'];
    if (typeof sh['timeout_seconds'] === 'number') shutDownParams['shutDownTimeout'] = sh['timeout_seconds'];
    if (typeof sh['signal'] === 'number') shutDownParams['signal'] = sh['signal'];
    if (typeof sh['parent_only'] === 'boolean') shutDownParams['parentOnly'] = sh['parent_only'];
    if (typeof sh['send_keys'] === 'string') shutDownParams['sendKeys'] = sh['send_keys'];
    payload['shutDownParams'] = shutDownParams;
  }

  if (isRecord(rawEntry['schedule'])) {
    const sc = rawEntry['schedule'];
    const sched: Record<string, unknown> = {};
    if (typeof sc['cron'] === 'string') sched['cron'] = sc['cron'];
    if (typeof sc['timezone'] === 'string') sched['timezone'] = sc['timezone'];
    if (typeof sc['interval'] === 'string') sched['interval'] = sc['interval'];
    if (typeof sc['run_on_start'] === 'boolean') sched['runOnStart'] = sc['run_on_start'];
    if (typeof sc['max_concurrent'] === 'number') sched['maxConcurrent'] = sc['max_concurrent'];
    payload['schedule'] = sched;
  }

  return payload;
};
