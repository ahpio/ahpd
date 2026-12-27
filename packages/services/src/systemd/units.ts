/**
 * INI-preserving systemd user `.service` and `.timer` unit parser and writer.
 *
 * Only files matching `<prefix><name>.service` (default prefix `ahpd-`) are
 * touched. Unknown sections, unknown keys, comments, and original line order
 * are preserved on edits; malformed files are refused rather than corrupted.
 */

import { createHash } from 'node:crypto';
import { isRecord, RpcError, secretRef } from '@ahpd/sdk';
import type {
  ServiceDependency,
  ServiceExec,
  ServiceMemory,
  ServiceRecord,
  ServiceReload,
  ServiceRestart,
  ServiceSchedule,
  ServiceStop,
} from '../core/types.js';

const INVALID_PARAMS = -32602;
const INI_CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
export const DEFAULT_SYSTEMD_PREFIX = 'ahpd-';

/** Format one INI `Key=Value` directive, refusing any newline or control character. */
const formatIniDirective = (key: string, value: string): string => {
  if (INI_CONTROL_CHAR_RE.test(key)) {
    throw new RpcError(INVALID_PARAMS, 'systemd unit directive key contains a control character');
  }
  if (INI_CONTROL_CHAR_RE.test(value)) {
    throw new RpcError(INVALID_PARAMS, `systemd unit directive ${key}= contains a newline or control character`);
  }
  return `${key}=${value}`;
};

/** Escape systemd `%` specifiers in a single value (e.g. `WorkingDirectory=`). */
const escapeSystemdSpecifiers = (value: string): string => value.replace(/%/gu, '%%');

/** Decode escaped systemd `%%` specifiers back to `%`. */
const unescapeSystemdSpecifiers = (value: string): string => value.replace(/%%/gu, '%');

/** Whether a raw systemd value contains any unescaped `%` (not paired as `%%`). */
export const hasUnescapedSystemdSpecifier = (raw: string): boolean => {
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '%') continue;
    if (raw[i + 1] === '%') { i++; continue; }
    return true;
  }
  return false;
};

/** Compute sha256 hex digest for unit file revisions. */
export const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** Unit file name for a service row (`<prefix><name>.service`). */
export const unitFileName = (prefix: string, name: string): string => `${prefix}${name}.service`;

/** Timer unit file name for a scheduled service row (`<prefix><name>.timer`). */
export const timerFileName = (prefix: string, name: string): string => `${prefix}${name}.timer`;

/** Extract row name if `fileName` belongs to this prefix, else `undefined`. */
export const serviceNameFromUnitFile = (prefix: string, fileName: string): string | undefined => {
  if (!fileName.startsWith(prefix) || !fileName.endsWith('.service')) return undefined;
  const name = fileName.slice(prefix.length, -'.service'.length);
  return name.length > 0 && !name.includes('/') ? name : undefined;
};

/** Escape one argument for a systemd `ExecStart=` / `ExecReload=` line. */
export const systemdQuoteArg = (arg: string): string => {
  const escaped = arg
    .replace(/\\/gu, '\\\\')
    .replace(/"/gu, '\\"')
    .replace(/\$/gu, '$$$$')
    .replace(/%/gu, '%%')
    .replace(/\n/gu, '\\n')
    .replace(/\r/gu, '\\r')
    .replace(/\t/gu, '\\t');
  if (arg === '' || /[\s"'\\$;#]/u.test(arg)) return `"${escaped}"`;
  return escaped;
};

/** Parse a systemd `ExecStart=` / `ExecReload=` command line into argv tokens. */
export const systemdParseArgv = (line: string): string[] => {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote !== undefined) {
      if (ch === '\\' && quote === '"' && i + 1 < line.length) {
        const next = line[++i]!;
        if (next === 'n') current += '\n';
        else if (next === 'r') current += '\r';
        else if (next === 't') current += '\t';
        else current += next;
      } else if (ch === '$' && line[i + 1] === '$') {
        current += '$';
        i++;
      } else if (ch === '%' && line[i + 1] === '%') {
        current += '%';
        i++;
      } else if (ch === quote) {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < line.length) {
      current += line[++i]!;
      inToken = true;
      continue;
    }
    if (ch === '$' && line[i + 1] === '$') {
      current += '$';
      inToken = true;
      i++;
      continue;
    }
    if (ch === '%' && line[i + 1] === '%') {
      current += '%';
      inToken = true;
      i++;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }
  if (quote !== undefined) throw new RpcError(INVALID_PARAMS, 'unterminated quote in systemd ExecStart line');
  if (inToken) tokens.push(current);
  return tokens;
};

/** Escape a systemd `Environment="KEY=VALUE"` assignment. */
const systemdQuoteEnv = (key: string, value: string): string => {
  const escaped = `${key}=${value}`
    .replace(/\\/gu, '\\\\')
    .replace(/"/gu, '\\"')
    .replace(/%/gu, '%%')
    .replace(/\n/gu, '\\n');
  return `"${escaped}"`;
};

/** Parse one systemd `Environment=` value (single quoted or plain `KEY=VALUE`). */
const parseEnvLine = (raw: string): [string, string] | undefined => {
  const trimmed = raw.trim();
  const unquoted = trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).replace(/%%/gu, '%').replace(/\\n/gu, '\n').replace(/\\"/gu, '"').replace(/\\\\/gu, '\\')
    : trimmed;
  const eq = unquoted.indexOf('=');
  if (eq <= 0) return undefined;
  return [unquoted.slice(0, eq), unquoted.slice(eq + 1)];
};

/** Parsed representation of all managed directives in a `.service` unit file. */
export interface ParsedUnit {
  exec: ServiceExec;
  cwd?: string;
  /** Raw on-disk `WorkingDirectory=` value when it contained an unescaped systemd specifier (e.g. `%h`). */
  rawCwd?: string;
  /** Target OS user (`[Service] User=`) for system-scope units. */
  user?: string;
  envSecrets: Record<string, { $secret: string }>;
  /** Plain `LoadCredential=<VAR>:<path>` entries parsed from system-scope units. */
  credentials?: Record<string, string>;
  plainEnv: Record<string, string>;
  restart?: ServiceRestart;
  dependsOn?: ServiceDependency[];
  memory?: ServiceMemory;
  stop?: ServiceStop;
  reload?: ServiceReload;
  boot: boolean;
  type?: 'simple' | 'notify' | 'oneshot';
  /** Normalized digest of unmanaged/unknown lines so edits to them are detected as unclassified drift. */
  extraLinesHash: string;
}

/** Optional rendering mode for `renderServiceUnit` (defaults to `'user'` scope). */
export interface SystemdUnitRenderOptions {
  scope?: 'user' | 'system';
  /** Persistent root-only credential directory used for `LoadCredential=` in `'system'` scope. */
  credentialsDir?: string;
}

const MANAGED_UNIT_KEYS = new Set(['Description', 'After', 'Wants', 'Requires', 'StartLimitBurst']);
const MANAGED_SERVICE_KEYS = new Set([
  'Type', 'NotifyAccess', 'User', 'WorkingDirectory', 'ExecStart', 'ExecReload',
  'Environment', 'LoadCredential', 'Restart', 'RestartSec', 'KillSignal', 'TimeoutStopSec',
  'MemoryHigh', 'MemoryMax',
]);
const MANAGED_INSTALL_KEYS = new Set(['WantedBy']);

const parseMemoryMb = (raw: string | undefined): number | undefined => {
  if (raw === undefined) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*([KMG]?)(?:B)?$/iu.exec(raw.trim());
  if (m === null) return undefined;
  const num = Number(m[1]);
  const unit = (m[2] ?? '').toUpperCase();
  if (unit === 'G') return num * 1024;
  if (unit === 'K') return num / 1024;
  if (unit === '') return num / (1024 * 1024);
  return num;
};

const parseSeconds = (raw: string | undefined): number | undefined => {
  if (raw === undefined) return undefined;
  const m = /^(\d+(?:\.\d+)?)\s*(s|sec|ms|min|m)?$/iu.exec(raw.trim());
  if (m === null) return undefined;
  const num = Number(m[1]);
  const unit = (m[2] ?? 's').toLowerCase();
  if (unit === 'ms') return num / 1000;
  if (unit === 'm' || unit === 'min') return num * 60;
  return num;
};

/** Parse a `.service` unit file, validating its structure and decoding `ahpd vault exec`. */
export const parseServiceUnit = (text: string, prefix: string): ParsedUnit => {
  const lines = text.split(/\r?\n/u);
  let section: string | undefined;
  const entries: { section: string; key: string; value: string }[] = [];
  const unmanagedLines: string[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx]!;
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = trimmed.slice(1, -1).trim();
      if (section === '') throw new RpcError(INVALID_PARAMS, `empty section header at line ${String(idx + 1)}`);
      continue;
    }
    if (section === undefined) {
      throw new RpcError(INVALID_PARAMS, `unit file has key outside any [Section] at line ${String(idx + 1)}`);
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      throw new RpcError(INVALID_PARAMS, `unit file has unparseable line ${String(idx + 1)}`);
    }
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    entries.push({ section, key, value });
    const isManaged = (section === 'Unit' && MANAGED_UNIT_KEYS.has(key))
      || (section === 'Service' && MANAGED_SERVICE_KEYS.has(key))
      || (section === 'Install' && MANAGED_INSTALL_KEYS.has(key));
    if (!isManaged) unmanagedLines.push(`[${section}] ${key}=${value}`);
  }

  const allOf = (sec: string, key: string): string[] =>
    entries.filter((e) => e.section === sec && e.key === key).map((e) => e.value);
  const lastOf = (sec: string, key: string): string | undefined => {
    const found = allOf(sec, key);
    return found.length === 0 ? undefined : found[found.length - 1];
  };

  const execStartRaw = lastOf('Service', 'ExecStart');
  if (execStartRaw === undefined || execStartRaw === '') {
    throw new RpcError(INVALID_PARAMS, 'unit file is missing [Service] ExecStart=');
  }
  const tokens = systemdParseArgv(execStartRaw);
  const envSecrets: Record<string, { $secret: string }> = {};
  let argv = tokens;

  // Unwrap `<bin> vault exec service:<name> --env K=<ref> ... -- <argv...>`.
  if (tokens.length >= 5 && tokens[1] === 'vault' && tokens[2] === 'exec') {
    const dashDash = tokens.indexOf('--', 4);
    if (dashDash < 0 || dashDash === tokens.length - 1) {
      throw new RpcError(INVALID_PARAMS, 'unit file has malformed vault exec wrapper in ExecStart=');
    }
    for (let i = 4; i < dashDash; i++) {
      const flag = tokens[i]!;
      let pair: string | undefined;
      if (flag === '--env' && i + 1 < dashDash) {
        pair = tokens[++i];
      } else if (flag.startsWith('--env=')) {
        pair = flag.slice('--env='.length);
      }
      if (pair !== undefined) {
        const eq = pair.indexOf('=');
        if (eq > 0) envSecrets[pair.slice(0, eq)] = { $secret: pair.slice(eq + 1) };
      }
    }
    argv = tokens.slice(dashDash + 1);
  }

  const exec: ServiceExec = argv.length === 3 && argv[0] === '/bin/sh' && argv[1] === '-c'
    ? { shell: argv[2]! }
    : { argv };

  const plainEnv: Record<string, string> = {};
  for (const rawEnv of allOf('Service', 'Environment')) {
    const parsed = parseEnvLine(rawEnv);
    if (parsed !== undefined) plainEnv[parsed[0]] = parsed[1];
  }

  const credentials: Record<string, string> = {};
  for (const rawCred of allOf('Service', 'LoadCredential')) {
    const colon = rawCred.indexOf(':');
    if (colon <= 0 || colon === rawCred.length - 1) {
      throw new RpcError(INVALID_PARAMS, `unit file has malformed LoadCredential= line: ${JSON.stringify(rawCred)}`);
    }
    const id = rawCred.slice(0, colon).trim();
    const credPath = rawCred.slice(colon + 1).trim();
    if (id === '' || credPath === '') {
      throw new RpcError(INVALID_PARAMS, `unit file has malformed LoadCredential= line: ${JSON.stringify(rawCred)}`);
    }
    credentials[id] = credPath;
  }

  const userRaw = lastOf('Service', 'User');
  const user = userRaw !== undefined && userRaw !== '' ? userRaw : undefined;

  const rawCwdValue = lastOf('Service', 'WorkingDirectory');
  const hasSpecifierCwd = rawCwdValue !== undefined && hasUnescapedSystemdSpecifier(rawCwdValue);
  const cwd = rawCwdValue === undefined
    ? undefined
    : hasSpecifierCwd ? rawCwdValue : unescapeSystemdSpecifiers(rawCwdValue);
  const rawType = lastOf('Service', 'Type');
  const type = rawType === 'simple' || rawType === 'notify' || rawType === 'oneshot' ? rawType : undefined;

  const rawRestart = lastOf('Service', 'Restart');
  const backoff = parseSeconds(lastOf('Service', 'RestartSec'));
  const burstRaw = lastOf('Unit', 'StartLimitBurst');
  const maxRestarts = burstRaw !== undefined && /^\d+$/u.test(burstRaw) ? Number(burstRaw) : undefined;
  let restart: ServiceRestart | undefined;
  if (rawRestart === 'always' || rawRestart === 'on-failure' || rawRestart === 'no') {
    restart = {
      policy: rawRestart === 'on-failure' ? 'on_failure' : rawRestart,
      ...(backoff === undefined ? {} : { backoffSeconds: backoff }),
      ...(maxRestarts === undefined ? {} : { maxRestarts }),
    };
  }

  const wants = new Set(allOf('Unit', 'Wants').flatMap((v) => v.split(/\s+/u)).filter(Boolean));
  const requires = new Set(allOf('Unit', 'Requires').flatMap((v) => v.split(/\s+/u)).filter(Boolean));
  const after = allOf('Unit', 'After').flatMap((v) => v.split(/\s+/u)).filter(Boolean);
  const dependsOn: ServiceDependency[] = [];
  for (const unit of after) {
    const depName = serviceNameFromUnitFile(prefix, unit);
    if (depName === undefined) continue;
    if (requires.has(unit)) dependsOn.push({ name: depName, condition: 'completed' });
    else if (wants.has(unit)) dependsOn.push({ name: depName, condition: 'started' });
  }

  const alarm = parseMemoryMb(lastOf('Service', 'MemoryHigh'));
  const kill = parseMemoryMb(lastOf('Service', 'MemoryMax'));
  const memory: ServiceMemory | undefined = alarm !== undefined || kill !== undefined
    ? { ...(alarm === undefined ? {} : { alarm }), ...(kill === undefined ? {} : { kill }) }
    : undefined;

  const stopSig = lastOf('Service', 'KillSignal');
  const stopTimeout = parseSeconds(lastOf('Service', 'TimeoutStopSec'));
  const stop: ServiceStop | undefined = stopSig !== undefined || stopTimeout !== undefined
    ? { ...(stopSig === undefined ? {} : { signal: stopSig }), ...(stopTimeout === undefined ? {} : { timeoutSeconds: stopTimeout }) }
    : undefined;

  const reloadRaw = lastOf('Service', 'ExecReload');
  let reload: ServiceReload | undefined;
  if (reloadRaw !== undefined && reloadRaw !== '') {
    const reloadTokens = systemdParseArgv(reloadRaw);
    if (reloadTokens.length === 4 && reloadTokens[0] === '/bin/kill' && reloadTokens[1] === '-s' && reloadTokens[3] === '$MAINPID') {
      reload = { signal: reloadTokens[2]! };
    } else if (reloadTokens.length > 0) {
      reload = { argv: reloadTokens };
    }
  }

  const boot = allOf('Install', 'WantedBy').some((v) =>
    v.split(/\s+/u).some((t) => t === 'default.target' || t === 'multi-user.target'),
  );

  return {
    exec,
    ...(cwd === undefined ? {} : { cwd }),
    ...(hasSpecifierCwd ? { rawCwd: rawCwdValue } : {}),
    ...(user === undefined ? {} : { user }),
    envSecrets,
    ...(Object.keys(credentials).length === 0 ? {} : { credentials }),
    plainEnv,
    ...(restart === undefined ? {} : { restart }),
    ...(dependsOn.length === 0 ? {} : { dependsOn }),
    ...(memory === undefined ? {} : { memory }),
    ...(stop === undefined ? {} : { stop }),
    ...(reload === undefined ? {} : { reload }),
    boot,
    ...(type === undefined ? {} : { type }),
    extraLinesHash: sha256(unmanagedLines.join('\n')),
  };
};

/** Collect secret env refs and plain env entries to render into a systemd unit. */
export const collectUnitEnv = (
  record: ServiceRecord,
): { secretRefs: [string, string][]; plainEntries: [string, string][] } => {
  const secretPairs: [string, string][] = [];
  const plainPairs: [string, string][] = [];

  for (const [k, v] of Object.entries(record.env ?? {})) {
    const ref = secretRef(v);
    if (ref !== undefined) secretPairs.push([k, ref]);
  }
  for (const [k, v] of Object.entries(record.plainEnv ?? {})) {
    plainPairs.push([k, v]);
  }

  // Deliver settings values via env when settings.deliver is omitted or 'env'.
  const deliver = record.settings?.deliver ?? 'env';
  if (deliver === 'env' && isRecord(record.settings?.values)) {
    const seenSecret = new Set(secretPairs.map(([k]) => k));
    const seenPlain = new Set(plainPairs.map(([k]) => k));
    for (const [k, v] of Object.entries(record.settings!.values!)) {
      if (v === undefined || v === null) continue;
      const ref = secretRef(v);
      if (ref !== undefined) {
        if (!seenSecret.has(k)) secretPairs.push([k, ref]);
      } else if (!seenPlain.has(k) && !seenSecret.has(k)) {
        plainPairs.push([k, typeof v === 'string' ? v : JSON.stringify(v)]);
      }
    }
  }

  secretPairs.sort(([a], [b]) => a.localeCompare(b));
  plainPairs.sort(([a], [b]) => a.localeCompare(b));
  return { secretRefs: secretPairs, plainEntries: plainPairs };
};

/** Build the managed `[Unit]`, `[Service]`, and `[Install]` directive lines for `record`. */
const buildManagedSections = (
  record: ServiceRecord,
  prefix: string,
  vaultExecBin: string,
  preservedRawCwd?: string,
  renderOpts?: SystemdUnitRenderOptions,
): Record<'Unit' | 'Service' | 'Install', { key: string; value: string }[]> => {
  const isSystem = renderOpts?.scope === 'system';
  const unit: { key: string; value: string }[] = [
    { key: 'Description', value: `ahpd service ${record.name}` },
  ];
  const afterUnits: string[] = [];
  const wantsUnits: string[] = [];
  const requiresUnits: string[] = [];
  for (const dep of record.dependsOn ?? []) {
    const depFile = unitFileName(prefix, dep.name);
    afterUnits.push(depFile);
    if (dep.condition === 'completed') requiresUnits.push(depFile);
    else wantsUnits.push(depFile);
  }
  if (afterUnits.length > 0) unit.push({ key: 'After', value: afterUnits.join(' ') });
  if (wantsUnits.length > 0) unit.push({ key: 'Wants', value: wantsUnits.join(' ') });
  if (requiresUnits.length > 0) unit.push({ key: 'Requires', value: requiresUnits.join(' ') });
  if (record.restart?.maxRestarts !== undefined) {
    unit.push({ key: 'StartLimitBurst', value: String(record.restart.maxRestarts) });
  }

  const service: { key: string; value: string }[] = [];
  const unitType = record.type ?? (record.schedule !== undefined ? 'oneshot' : 'simple');
  service.push({ key: 'Type', value: unitType });
  // NotifyAccess=all is added ONLY when Type=notify on user units (where vault exec wraps the process).
  if (!isSystem && unitType === 'notify') {
    service.push({ key: 'NotifyAccess', value: 'all' });
  }
  if (isSystem) {
    if (typeof record.user !== 'string' || record.user === '') {
      throw new RpcError(INVALID_PARAMS, 'systemd-system units require an explicit non-root user');
    }
    service.push({ key: 'User', value: record.user });
  }
  if (record.cwd !== undefined) {
    service.push({
      key: 'WorkingDirectory',
      value: preservedRawCwd ?? escapeSystemdSpecifiers(record.cwd),
    });
  }

  const { secretRefs, plainEntries } = collectUnitEnv(record);
  for (const [k, v] of plainEntries) {
    service.push({ key: 'Environment', value: systemdQuoteEnv(k, v) });
  }

  const baseArgv = record.exec.shell !== undefined
    ? ['/bin/sh', '-c', record.exec.shell]
    : record.exec.argv;
  if (isSystem) {
    if (secretRefs.length > 0) {
      const credDir = (renderOpts?.credentialsDir ?? '/var/lib/ahpd/credentials').replace(/\/+$/u, '');
      for (const [k] of secretRefs) {
        service.push({ key: 'LoadCredential', value: `${k}:${credDir}/${record.name}/${k}` });
      }
    }
    service.push({ key: 'ExecStart', value: baseArgv.map(systemdQuoteArg).join(' ') });
  } else {
    const finalArgv = secretRefs.length > 0
      ? [vaultExecBin, 'vault', 'exec', `service:${record.name}`, ...secretRefs.flatMap(([k, ref]) => ['--env', `${k}=${ref}`]), '--', ...baseArgv]
      : baseArgv;
    service.push({ key: 'ExecStart', value: finalArgv.map(systemdQuoteArg).join(' ') });
  }

  if (record.reload !== undefined) {
    if (record.reload.signal !== undefined) {
      service.push({ key: 'ExecReload', value: `/bin/kill -s ${record.reload.signal} $MAINPID` });
    } else if (record.reload.argv !== undefined) {
      service.push({ key: 'ExecReload', value: record.reload.argv.map(systemdQuoteArg).join(' ') });
    }
  }
  if (record.restart !== undefined) {
    service.push({ key: 'Restart', value: record.restart.policy === 'on_failure' ? 'on-failure' : record.restart.policy });
    if (record.restart.backoffSeconds !== undefined) {
      service.push({ key: 'RestartSec', value: `${String(record.restart.backoffSeconds)}s` });
    }
  }
  if (record.stop?.signal !== undefined) {
    service.push({ key: 'KillSignal', value: record.stop.signal });
  }
  if (record.stop?.timeoutSeconds !== undefined) {
    service.push({ key: 'TimeoutStopSec', value: `${String(record.stop.timeoutSeconds)}s` });
  }
  if (record.memory?.alarm !== undefined) {
    service.push({ key: 'MemoryHigh', value: `${String(record.memory.alarm)}M` });
  }
  if (record.memory?.kill !== undefined) {
    service.push({ key: 'MemoryMax', value: `${String(record.memory.kill)}M` });
  }

  const install: { key: string; value: string }[] = [];
  if (record.boot === true) {
    install.push({ key: 'WantedBy', value: isSystem ? 'multi-user.target' : 'default.target' });
  }

  return { Unit: unit, Service: service, Install: install };
};

/**
 * Render a `.service` unit file. When `existingText` is provided, splices only
 * managed directives while preserving unknown sections, unknown keys, comments,
 * and section order.
 */
export const renderServiceUnit = (
  record: ServiceRecord,
  prefix: string,
  vaultExecBin: string,
  existingText?: string,
  preservedRawCwd?: string,
  renderOpts?: SystemdUnitRenderOptions,
): string => {
  const managed = buildManagedSections(record, prefix, vaultExecBin, preservedRawCwd, renderOpts);
  const managedSet: Record<string, Set<string>> = {
    Unit: MANAGED_UNIT_KEYS,
    Service: MANAGED_SERVICE_KEYS,
    Install: MANAGED_INSTALL_KEYS,
  };

  if (existingText === undefined) {
    const blocks: string[] = [];
    for (const sec of ['Unit', 'Service', 'Install'] as const) {
      if (managed[sec].length === 0) continue;
      blocks.push([`[${sec}]`, ...managed[sec].map(({ key, value }) => formatIniDirective(key, value))].join('\n'));
    }
    return `${blocks.join('\n\n')}\n`;
  }

  // Validate existing file first so malformed files are refused before editing.
  parseServiceUnit(existingText, prefix);

  // Split into sections while preserving comments, blank lines, and unmanaged keys.
  const lines = existingText.split(/\r?\n/u);
  const sections: { header?: string; name?: string; lines: string[] }[] = [];
  let current: { header?: string; name?: string; lines: string[] } = { lines: [] };
  sections.push(current);

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const name = trimmed.slice(1, -1).trim();
      current = { header: line, name, lines: [] };
      sections.push(current);
    } else {
      current.lines.push(line);
    }
  }

  const seenSections = new Set<string>();
  const outBlocks: string[] = [];

  for (const sec of sections) {
    if (sec.name === undefined) {
      const kept = sec.lines.filter((l, i, arr) => !(i === arr.length - 1 && l === ''));
      if (kept.length > 0) outBlocks.push(kept.join('\n'));
      continue;
    }
    seenSections.add(sec.name);
    const managedKeys = managedSet[sec.name];
    const nextManaged = sec.name === 'Unit' || sec.name === 'Service' || sec.name === 'Install'
      ? managed[sec.name]
      : undefined;

    if (managedKeys === undefined || nextManaged === undefined) {
      // Unknown section: preserve verbatim.
      const trimmedLines = [...sec.lines];
      while (trimmedLines.length > 0 && trimmedLines[trimmedLines.length - 1] === '') trimmedLines.pop();
      outBlocks.push([sec.header!, ...trimmedLines].join('\n'));
      continue;
    }

    // Keep comments and unmanaged keys in this section, stripping old managed keys.
    const preserved: string[] = [];
    for (const line of sec.lines) {
      const t = line.trim();
      if (t === '') continue;
      if (t.startsWith('#') || t.startsWith(';')) {
        preserved.push(line);
        continue;
      }
      const eq = t.indexOf('=');
      const key = eq > 0 ? t.slice(0, eq).trim() : '';
      if (!managedKeys.has(key)) preserved.push(line);
    }

    const bodyLines = [...preserved, ...nextManaged.map(({ key, value }) => formatIniDirective(key, value))];
    if (bodyLines.length > 0) {
      outBlocks.push([sec.header!, ...bodyLines].join('\n'));
    }
  }

  for (const sec of ['Unit', 'Service', 'Install'] as const) {
    if (seenSections.has(sec) || managed[sec].length === 0) continue;
    outBlocks.push([`[${sec}]`, ...managed[sec].map(({ key, value }) => formatIniDirective(key, value))].join('\n'));
  }

  return `${outBlocks.join('\n\n')}\n`;
};

/** Render a `.timer` unit for a scheduled service row. */
export const renderTimerUnit = (name: string, prefix: string, schedule: ServiceSchedule): string => {
  const unitLines = [
    '[Unit]',
    formatIniDirective('Description', `Timer for ahpd service ${name}`),
    '',
    '[Timer]',
    formatIniDirective('Unit', unitFileName(prefix, name)),
  ];
  if (schedule.cron !== undefined) {
    const spec = schedule.timezone === undefined ? schedule.cron : `${schedule.cron} ${schedule.timezone}`;
    unitLines.push(formatIniDirective('OnCalendar', spec));
  } else if (schedule.interval !== undefined) {
    unitLines.push(formatIniDirective('OnUnitActiveSec', schedule.interval));
  }
  if (schedule.runOnStart === true) {
    unitLines.push(formatIniDirective('Persistent', 'true'));
  }
  unitLines.push('', '[Install]', formatIniDirective('WantedBy', 'timers.target'), '');
  return unitLines.join('\n');
};
