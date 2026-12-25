/**
 * Zero-dependency XML plist 1.0 parser and renderer for the macOS `launchd`
 * user-agent kind (`~/Library/LaunchAgents/<labelPrefix><name>.plist`).
 *
 * Every key and string value written to a plist is XML-escaped (`&`, `<`, `>`,
 * `"`, `'`) and every ASCII control character (`0x00–0x1F`, `0x7F`) is refused
 * with `INVALID_PARAMS` before any XML is emitted. Unmanaged top-level `<dict>`
 * keys are preserved verbatim across edits and hashed into `extraKeysHash` so
 * hand-edits to them are detected as unclassified `service:command` drift.
 */

import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isRecord, RpcError, secretRef } from '@ahpd/sdk';
import type {
  ServiceExec,
  ServiceRecord,
  ServiceRestart,
  ServiceSchedule,
  ServiceStop,
} from '../core/types.js';

const INVALID_PARAMS = -32602;
const PLIST_CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;

export const DEFAULT_LAUNCHD_LABEL_PREFIX = 'dev.ahpd.svc.';

/** Compute sha256 hex digest for plist revisions. */
export const plistSha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/** LaunchAgent label (`<labelPrefix><name>`). */
export const launchdLabel = (labelPrefix: string, name: string): string => `${labelPrefix}${name}`;

/** LaunchAgent plist filename (`<labelPrefix><name>.plist`). */
export const plistFileName = (labelPrefix: string, name: string): string => `${labelPrefix}${name}.plist`;

/** Combined log path for a launchd service (`<logDir>/<name>.log`). */
export const launchdLogFile = (logDir: string, name: string): string => join(logDir, `${name}.log`);

/** Extract row name if `fileName` belongs to `labelPrefix`, else `undefined`. */
export const serviceNameFromPlistFile = (labelPrefix: string, fileName: string): string | undefined => {
  if (!fileName.startsWith(labelPrefix) || !fileName.endsWith('.plist')) return undefined;
  const name = fileName.slice(labelPrefix.length, -'.plist'.length);
  return name.length > 0 && !name.includes('/') ? name : undefined;
};

/**
 * Validate and XML-escape one plist string/key value.
 * Refuses any newline or ASCII control character before emitting XML.
 */
export const escapePlistXml = (value: string, fieldName: string): string => {
  if (PLIST_CONTROL_CHAR_RE.test(value)) {
    throw new RpcError(INVALID_PARAMS, `launchd plist ${fieldName} contains a newline or control character`);
  }
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
};

/** Decode standard XML 1.0 character references. */
const decodeXmlEntities = (raw: string): string =>
  raw
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

/** Structured value inside a plist `<dict>` (including preserved `<data>` and `<date>` tags). */
export type PlistValue =
  | string
  | number
  | boolean
  | PlistValue[]
  | { [key: string]: PlistValue }
  | { readonly __plistData: string }
  | { readonly __plistDate: string };

const isPlistData = (v: PlistValue): v is { readonly __plistData: string } =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && '__plistData' in v;

const isPlistDate = (v: PlistValue): v is { readonly __plistDate: string } =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && '__plistDate' in v;

/** Parse a duration string (`30s`, `5m`, `1h`, `2d`, `1h 30m`) into whole positive seconds. */
export const parseIntervalSeconds = (raw: string): number => {
  const trimmed = raw.trim();
  if (trimmed === '') throw new RpcError(INVALID_PARAMS, 'launchd schedule.interval must not be empty');
  const parts = trimmed.split(/\s+/u);
  let total = 0;
  for (const part of parts) {
    const m = /^(\d+)(s|sec|m|min|h|hr|d)?$/iu.exec(part);
    if (m === null) {
      throw new RpcError(INVALID_PARAMS, `launchd schedule.interval "${raw}" must be a whole number of seconds, minutes, hours, or days`);
    }
    const n = Number(m[1]);
    const unit = (m[2] ?? 's').toLowerCase();
    if (unit === 'd') total += n * 86_400;
    else if (unit === 'h' || unit === 'hr') total += n * 3_600;
    else if (unit === 'm' || unit === 'min') total += n * 60;
    else total += n;
  }
  if (!Number.isInteger(total) || total <= 0) {
    throw new RpcError(INVALID_PARAMS, `launchd schedule.interval "${raw}" must be at least 1 second`);
  }
  return total;
};

/** Parse a simple 5-field cron expression (no ranges, steps, or lists) into a `StartCalendarInterval` dict. */
export const parseSimpleCronToCalendar = (cron: string): Record<string, number> => {
  const trimmed = cron.trim();
  if (trimmed.startsWith('@')) {
    throw new RpcError(INVALID_PARAMS, `launchd does not support cron macro "${trimmed}"; use a 5-field cron expression without ranges or steps`);
  }
  const fields = trimmed.split(/\s+/u);
  if (fields.length !== 5) {
    throw new RpcError(INVALID_PARAMS, `launchd schedule.cron "${cron}" must have 5 fields (minute hour day month weekday) with no ranges or steps`);
  }
  const specs: { name: string; key: string; min: number; max: number }[] = [
    { name: 'minute', key: 'Minute', min: 0, max: 59 },
    { name: 'hour', key: 'Hour', min: 0, max: 23 },
    { name: 'day', key: 'Day', min: 1, max: 31 },
    { name: 'month', key: 'Month', min: 1, max: 12 },
    { name: 'weekday', key: 'Weekday', min: 0, max: 7 },
  ];
  const out: Record<string, number> = {};
  for (let i = 0; i < 5; i++) {
    const raw = fields[i]!;
    const spec = specs[i]!;
    if (raw === '*') continue;
    if (/[-/,]/u.test(raw)) {
      throw new RpcError(INVALID_PARAMS, `launchd does not support cron ranges, steps, or lists in ${spec.name} ("${raw}")`);
    }
    if (!/^\d+$/u.test(raw)) {
      throw new RpcError(INVALID_PARAMS, `launchd schedule.cron ${spec.name} "${raw}" must be "*" or an integer`);
    }
    let val = Number(raw);
    if (val < spec.min || val > spec.max) {
      throw new RpcError(INVALID_PARAMS, `launchd schedule.cron ${spec.name} "${raw}" is out of range (${String(spec.min)}–${String(spec.max)})`);
    }
    if (spec.key === 'Weekday' && val === 7) val = 0;
    out[spec.key] = val;
  }
  return out;
};

/** Format a `StartCalendarInterval` dict back into a 5-field cron expression. */
const calendarToCron = (cal: Record<string, PlistValue>): string => {
  const field = (key: string): string => {
    const v = cal[key];
    return typeof v === 'number' && Number.isInteger(v) ? String(v) : '*';
  };
  return `${field('Minute')} ${field('Hour')} ${field('Day')} ${field('Month')} ${field('Weekday')}`;
};

/**
 * Validate `launchd`-specific field limits before any plist is written.
 * Refuses every unsupported field by name (Decision 4A).
 */
export const validateLaunchdRecord = (record: ServiceRecord): void => {
  if (record.dependsOn !== undefined && record.dependsOn.length > 0) {
    throw new RpcError(INVALID_PARAMS, 'launchd does not support dependsOn');
  }
  if (record.memory !== undefined) {
    throw new RpcError(INVALID_PARAMS, 'launchd does not support memory limits');
  }
  if (record.user !== undefined) {
    throw new RpcError(INVALID_PARAMS, 'launchd does not support the user field (LaunchAgents run as ahpd\'s own OS user once listed in allowedUsers)');
  }
  if (record.type === 'notify') {
    throw new RpcError(INVALID_PARAMS, 'launchd does not support type "notify"');
  }
  if (record.stop?.signal !== undefined) {
    const normalized = record.stop.signal.toUpperCase();
    if (normalized !== 'TERM' && normalized !== 'SIGTERM') {
      throw new RpcError(INVALID_PARAMS, `launchd does not support custom stop.signal "${record.stop.signal}" (launchd always stops agents with SIGTERM)`);
    }
  }
  if (record.reload?.argv !== undefined) {
    throw new RpcError(INVALID_PARAMS, 'launchd does not support reload.argv (use reload.signal or declare a row action)');
  }
  if (record.schedule !== undefined) {
    if (record.schedule.timezone !== undefined) {
      throw new RpcError(INVALID_PARAMS, 'launchd does not support schedule.timezone (StartCalendarInterval always uses local machine time)');
    }
    if (record.schedule.cron !== undefined) {
      parseSimpleCronToCalendar(record.schedule.cron);
    }
    if (record.schedule.interval !== undefined) {
      parseIntervalSeconds(record.schedule.interval);
    }
  }
};

/** Parse an XML plist 1.0 document into its root `<dict>` object. */
export const parseXmlPlistDict = (text: string): Record<string, PlistValue> => {
  if (text.startsWith('bplist')) {
    throw new RpcError(INVALID_PARAMS, 'binary plist files are not supported; convert to XML plist 1.0');
  }
  if (/<!ENTITY\b/iu.test(text)) {
    throw new RpcError(INVALID_PARAMS, 'plist XML must not declare DTD entities');
  }
  // Strip XML declaration, standard DOCTYPE, and comments.
  const cleaned = text
    .replace(/^\uFEFF/u, '')
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<\?xml[\s\S]*?\?>/giu, '')
    .replace(/<!DOCTYPE\s+plist\b[^>]*>/giu, '');

  let pos = 0;
  const skipWs = (): void => {
    while (pos < cleaned.length && /\s/u.test(cleaned[pos]!)) pos++;
  };

  const readTag = (): { kind: 'open' | 'close' | 'self'; name: string } => {
    skipWs();
    if (cleaned[pos] !== '<') {
      throw new RpcError(INVALID_PARAMS, `malformed plist XML near offset ${String(pos)}`);
    }
    const end = cleaned.indexOf('>', pos);
    if (end < 0) throw new RpcError(INVALID_PARAMS, 'unterminated tag in plist XML');
    const inner = cleaned.slice(pos + 1, end).trim();
    pos = end + 1;
    if (inner.startsWith('/')) {
      return { kind: 'close', name: inner.slice(1).trim() };
    }
    if (inner.endsWith('/')) {
      const name = inner.slice(0, -1).trim().split(/\s+/u)[0] ?? '';
      return { kind: 'self', name };
    }
    const name = inner.split(/\s+/u)[0] ?? '';
    return { kind: 'open', name };
  };

  const readTextUntilClose = (tagName: string): string => {
    const closeToken = `</${tagName}>`;
    const idx = cleaned.indexOf(closeToken, pos);
    if (idx < 0) throw new RpcError(INVALID_PARAMS, `missing </${tagName}> in plist XML`);
    const body = cleaned.slice(pos, idx);
    if (body.includes('<')) throw new RpcError(INVALID_PARAMS, `unexpected nested tag inside <${tagName}> in plist XML`);
    pos = idx + closeToken.length;
    return decodeXmlEntities(body);
  };

  const parseValue = (): PlistValue => {
    const tag = readTag();
    if (tag.kind === 'self') {
      if (tag.name === 'true') return true;
      if (tag.name === 'false') return false;
      if (tag.name === 'string') return '';
      if (tag.name === 'array') return [];
      if (tag.name === 'dict') return {};
      throw new RpcError(INVALID_PARAMS, `unsupported self-closing tag <${tag.name}/> in plist XML`);
    }
    if (tag.kind !== 'open') {
      throw new RpcError(INVALID_PARAMS, `unexpected closing tag </${tag.name}> in plist XML`);
    }
    if (tag.name === 'string') return readTextUntilClose('string');
    if (tag.name === 'integer') {
      const raw = readTextUntilClose('integer').trim();
      const num = Number(raw);
      if (!Number.isInteger(num)) throw new RpcError(INVALID_PARAMS, `invalid <integer> value "${raw}" in plist XML`);
      return num;
    }
    if (tag.name === 'real') {
      const raw = readTextUntilClose('real').trim();
      const num = Number(raw);
      if (!Number.isFinite(num)) throw new RpcError(INVALID_PARAMS, `invalid <real> value "${raw}" in plist XML`);
      return num;
    }
    if (tag.name === 'data') return { __plistData: readTextUntilClose('data').trim() };
    if (tag.name === 'date') return { __plistDate: readTextUntilClose('date').trim() };
    if (tag.name === 'array') {
      const items: PlistValue[] = [];
      while (true) {
        skipWs();
        if (cleaned.startsWith('</array>', pos)) {
          pos += '</array>'.length;
          return items;
        }
        items.push(parseValue());
      }
    }
    if (tag.name === 'dict') {
      const obj: Record<string, PlistValue> = {};
      while (true) {
        skipWs();
        if (cleaned.startsWith('</dict>', pos)) {
          pos += '</dict>'.length;
          return obj;
        }
        const keyTag = readTag();
        if (keyTag.kind !== 'open' || keyTag.name !== 'key') {
          throw new RpcError(INVALID_PARAMS, `expected <key> inside <dict> in plist XML, got <${keyTag.name}>`);
        }
        const key = readTextUntilClose('key');
        obj[key] = parseValue();
      }
    }
    throw new RpcError(INVALID_PARAMS, `unsupported tag <${tag.name}> in plist XML`);
  };

  const rootTag = readTag();
  if (rootTag.kind !== 'open' || rootTag.name !== 'plist') {
    throw new RpcError(INVALID_PARAMS, 'plist XML must start with <plist>');
  }
  const value = parseValue();
  const closePlist = readTag();
  if (closePlist.kind !== 'close' || closePlist.name !== 'plist') {
    throw new RpcError(INVALID_PARAMS, 'plist XML is missing closing </plist>');
  }
  skipWs();
  if (pos < cleaned.length) {
    throw new RpcError(INVALID_PARAMS, 'unexpected trailing content after </plist>');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value) || isPlistData(value) || isPlistDate(value)) {
    throw new RpcError(INVALID_PARAMS, 'plist root element must be a <dict>');
  }
  return value;
};

/** Serialize a `PlistValue` to indented XML plist 1.0 lines, escaping all text and refusing control chars. */
const serializePlistValue = (value: PlistValue, indent: string, fieldName: string): string => {
  if (typeof value === 'string') {
    return `${indent}<string>${escapePlistXml(value, fieldName)}</string>`;
  }
  if (typeof value === 'boolean') {
    return `${indent}<${value ? 'true' : 'false'}/>`;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RpcError(INVALID_PARAMS, `launchd plist ${fieldName} must be a finite number`);
    }
    return Number.isInteger(value)
      ? `${indent}<integer>${String(value)}</integer>`
      : `${indent}<real>${String(value)}</real>`;
  }
  if (isPlistData(value)) {
    return `${indent}<data>${escapePlistXml(value.__plistData, fieldName)}</data>`;
  }
  if (isPlistDate(value)) {
    return `${indent}<date>${escapePlistXml(value.__plistDate, fieldName)}</date>`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return `${indent}<array/>`;
    const inner = value.map((item, idx) => serializePlistValue(item, `${indent}\t`, `${fieldName}[${String(idx)}]`)).join('\n');
    return `${indent}<array>\n${inner}\n${indent}</array>`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return `${indent}<dict/>`;
  const inner = entries.map(([k, v]) => {
    const safeKey = escapePlistXml(k, `${fieldName}.${k} (key)`);
    return `${indent}\t<key>${safeKey}</key>\n${serializePlistValue(v, `${indent}\t`, `${fieldName}.${k}`)}`;
  }).join('\n');
  return `${indent}<dict>\n${inner}\n${indent}</dict>`;
};

const MANAGED_PLIST_KEYS = new Set([
  'Label',
  'ProgramArguments',
  'WorkingDirectory',
  'EnvironmentVariables',
  'KeepAlive',
  'ThrottleInterval',
  'RunAtLoad',
  'StartInterval',
  'StartCalendarInterval',
  'ExitTimeOut',
  'StandardOutPath',
  'StandardErrorPath',
]);

/** Parsed representation of all managed keys in a `.plist` file. */
export interface ParsedPlist {
  label: string;
  exec: ServiceExec;
  cwd?: string;
  envSecrets: Record<string, { $secret: string }>;
  plainEnv: Record<string, string>;
  restart?: ServiceRestart;
  schedule?: ServiceSchedule;
  stop?: ServiceStop;
  boot: boolean;
  logPath?: string;
  /** Deterministic digest of all unmanaged keys so external edits are caught as unclassified drift. */
  extraKeysHash: string;
}

const canonicalizeExtra = (dict: Record<string, PlistValue>): Record<string, PlistValue> => {
  const out: Record<string, PlistValue> = {};
  for (const key of Object.keys(dict).sort()) {
    if (!MANAGED_PLIST_KEYS.has(key)) out[key] = dict[key]!;
  }
  return out;
};

/** Parse a `.plist` LaunchAgent file into neutral managed fields + `extraKeysHash`. */
export const parseLaunchdPlist = (text: string): ParsedPlist => {
  const dict = parseXmlPlistDict(text);

  const label = dict['Label'];
  if (typeof label !== 'string' || label === '') {
    throw new RpcError(INVALID_PARAMS, 'launchd plist is missing <key>Label</key>');
  }

  const rawArgs = dict['ProgramArguments'];
  if (!Array.isArray(rawArgs) || rawArgs.length === 0 || !rawArgs.every((a): a is string => typeof a === 'string')) {
    throw new RpcError(INVALID_PARAMS, 'launchd plist is missing a non-empty <key>ProgramArguments</key> string array');
  }

  const envSecrets: Record<string, { $secret: string }> = {};
  let argv: string[] = [...rawArgs];

  // Unwrap `[vaultExecBin, 'vault', 'exec', 'service:<name>', '--env', 'K=<ref>', ..., '--', ...baseArgv]`.
  if (argv.length >= 5 && argv[1] === 'vault' && argv[2] === 'exec') {
    const dashDash = argv.indexOf('--', 4);
    if (dashDash < 0 || dashDash === argv.length - 1) {
      throw new RpcError(INVALID_PARAMS, 'launchd plist has malformed vault exec wrapper in ProgramArguments');
    }
    for (let i = 4; i < dashDash; i++) {
      const flag = argv[i]!;
      let pair: string | undefined;
      if (flag === '--env' && i + 1 < dashDash) {
        pair = argv[++i];
      } else if (flag.startsWith('--env=')) {
        pair = flag.slice('--env='.length);
      }
      if (pair !== undefined) {
        const eq = pair.indexOf('=');
        if (eq > 0) envSecrets[pair.slice(0, eq)] = { $secret: pair.slice(eq + 1) };
      }
    }
    argv = argv.slice(dashDash + 1);
  }

  const exec: ServiceExec = argv.length === 3 && argv[0] === '/bin/sh' && argv[1] === '-c'
    ? { shell: argv[2]! }
    : { argv };

  const cwd = typeof dict['WorkingDirectory'] === 'string' ? dict['WorkingDirectory'] : undefined;

  const plainEnv: Record<string, string> = {};
  const rawEnv = dict['EnvironmentVariables'];
  if (typeof rawEnv === 'object' && rawEnv !== null && !Array.isArray(rawEnv) && !isPlistData(rawEnv) && !isPlistDate(rawEnv)) {
    for (const [k, v] of Object.entries(rawEnv)) {
      if (typeof v === 'string') plainEnv[k] = v;
    }
  }

  const throttle = typeof dict['ThrottleInterval'] === 'number' ? dict['ThrottleInterval'] : undefined;
  const keepAlive = dict['KeepAlive'];
  let restart: ServiceRestart | undefined;
  if (keepAlive === true) {
    restart = { policy: 'always', ...(throttle === undefined ? {} : { backoffSeconds: throttle }) };
  } else if (keepAlive === false) {
    restart = { policy: 'no', ...(throttle === undefined ? {} : { backoffSeconds: throttle }) };
  } else if (typeof keepAlive === 'object' && keepAlive !== null && !Array.isArray(keepAlive) && !isPlistData(keepAlive) && !isPlistDate(keepAlive)) {
    if (keepAlive['SuccessfulExit'] === false) {
      restart = { policy: 'on_failure', ...(throttle === undefined ? {} : { backoffSeconds: throttle }) };
    }
  }

  const runAtLoad = dict['RunAtLoad'] === true;
  let schedule: ServiceSchedule | undefined;
  if (typeof dict['StartInterval'] === 'number' && Number.isInteger(dict['StartInterval']) && dict['StartInterval'] > 0) {
    schedule = {
      interval: `${String(dict['StartInterval'])}s`,
      ...(runAtLoad ? { runOnStart: true } : {}),
    };
  } else if (
    typeof dict['StartCalendarInterval'] === 'object'
    && dict['StartCalendarInterval'] !== null
    && !Array.isArray(dict['StartCalendarInterval'])
    && !isPlistData(dict['StartCalendarInterval'])
    && !isPlistDate(dict['StartCalendarInterval'])
  ) {
    schedule = {
      cron: calendarToCron(dict['StartCalendarInterval']),
      ...(runAtLoad ? { runOnStart: true } : {}),
    };
  }

  const exitTimeout = typeof dict['ExitTimeOut'] === 'number' ? dict['ExitTimeOut'] : undefined;
  const stop: ServiceStop | undefined = exitTimeout === undefined ? undefined : { timeoutSeconds: exitTimeout };

  const stdOut = typeof dict['StandardOutPath'] === 'string' ? dict['StandardOutPath'] : undefined;
  const extraKeysHash = plistSha256(JSON.stringify(canonicalizeExtra(dict)));

  return {
    label,
    exec,
    ...(cwd === undefined ? {} : { cwd }),
    envSecrets,
    plainEnv,
    ...(restart === undefined ? {} : { restart }),
    ...(schedule === undefined ? {} : { schedule }),
    ...(stop === undefined ? {} : { stop }),
    boot: runAtLoad,
    ...(stdOut === undefined ? {} : { logPath: stdOut }),
    extraKeysHash,
  };
};

/** Collect secret env refs and plain env entries for a launchd plist. */
const collectPlistEnv = (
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

/**
 * Render a `.plist` LaunchAgent file.
 *
 * When `existingText` is provided, preserves any unmanaged top-level keys from
 * the existing plist while replacing managed keys cleanly. Every emitted value
 * is XML-escaped and checked for ASCII control characters.
 */
export const renderLaunchdPlist = (
  record: ServiceRecord,
  labelPrefix: string,
  logDir: string,
  vaultExecBin: string,
  existingText?: string,
): string => {
  let preservedExtra: Record<string, PlistValue> = {};
  if (existingText !== undefined) {
    // Validate existing plist before editing so malformed plists are never corrupted.
    const existingDict = parseXmlPlistDict(existingText);
    preservedExtra = canonicalizeExtra(existingDict);
  }

  const dict: Record<string, PlistValue> = {};
  dict['Label'] = launchdLabel(labelPrefix, record.name);

  const { secretRefs, plainEntries } = collectPlistEnv(record);
  const baseArgv = record.exec.shell !== undefined
    ? ['/bin/sh', '-c', record.exec.shell]
    : record.exec.argv;
  const finalArgv = secretRefs.length > 0
    ? [vaultExecBin, 'vault', 'exec', `service:${record.name}`, ...secretRefs.flatMap(([k, ref]) => ['--env', `${k}=${ref}`]), '--', ...baseArgv]
    : baseArgv;
  dict['ProgramArguments'] = finalArgv;

  if (record.cwd !== undefined) {
    dict['WorkingDirectory'] = record.cwd;
  }

  if (plainEntries.length > 0) {
    const envDict: Record<string, PlistValue> = {};
    for (const [k, v] of plainEntries) envDict[k] = v;
    dict['EnvironmentVariables'] = envDict;
  }

  if (record.restart !== undefined) {
    if (record.restart.policy === 'always') dict['KeepAlive'] = true;
    else if (record.restart.policy === 'on_failure') dict['KeepAlive'] = { SuccessfulExit: false };
    else dict['KeepAlive'] = false;
    if (record.restart.backoffSeconds !== undefined) {
      dict['ThrottleInterval'] = Math.max(0, Math.round(record.restart.backoffSeconds));
    }
  }

  if (record.boot === true || record.schedule?.runOnStart === true) {
    dict['RunAtLoad'] = true;
  }

  if (record.schedule !== undefined) {
    if (record.schedule.interval !== undefined) {
      dict['StartInterval'] = parseIntervalSeconds(record.schedule.interval);
    } else if (record.schedule.cron !== undefined) {
      dict['StartCalendarInterval'] = parseSimpleCronToCalendar(record.schedule.cron);
    }
  }

  if (record.stop?.timeoutSeconds !== undefined) {
    dict['ExitTimeOut'] = Math.max(1, Math.round(record.stop.timeoutSeconds));
  }

  // Decision 3A: one combined log file `<logDir>/<name>.log`.
  const logPath = launchdLogFile(logDir, record.name);
  dict['StandardOutPath'] = logPath;
  dict['StandardErrorPath'] = logPath;

  // Preserve unmanaged keys from an existing plist verbatim.
  for (const [k, v] of Object.entries(preservedExtra)) {
    dict[k] = v;
  }

  const body = serializePlistValue(dict, '', 'plist');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${body}\n</plist>\n`;
};
