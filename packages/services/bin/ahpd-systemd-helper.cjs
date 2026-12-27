#!/usr/bin/node
'use strict';

/**
 * Self-contained root helper for `@ahpd/services` `systemd-system` units.
 *
 * Security invariants:
 * - Imports ONLY Node.js built-ins (`node:child_process`, `node:crypto`, `node:fs`, `node:path`)
 *   and nothing from `@ahpd/*` or `node_modules`.
 * - Uses a fixed root-owned interpreter shebang (`#!/usr/bin/node`), never `env node`.
 * - Refuses to run if `NODE_OPTIONS` or `NODE_PATH` is set, or if this script,
 *   `process.execPath`, `/etc/ahpd/systemd-helper.conf`, or any ancestor folder
 *   above them is owned by non-root or writable by group/others.
 * - CLI execution ALWAYS reads hardcoded `/etc/ahpd/systemd-helper.conf`
 *   (no `--config` flag or environment override).
 * - Uses a strict allowlist of sections and directives for both `.service` and `.timer`
 *   units (matching only what `@ahpd/services` `units.ts` renders), pins unit/target
 *   references, refuses `Group=` and every unlisted directive, enforces `User=` in
 *   root-owned `allowedUsers` with UID !== 0, and confines `LoadCredential=` paths
 *   to `<credentialsDir>/<name>/<VAR>`.
 * - Verifies `unitDir` and `credentialsDir` root-only ownership chains, enforces
 *   `lstat`-verified root-owned mode `0700` `<credentialsDir>/<name>`, uses exclusive
 *   (`wx`) temp files, and refuses to write or delete through any symlink.
 * - Always runs child processes (`systemctl`, `id`) with a fixed `PATH`
 *   (`/usr/sbin:/usr/bin:/sbin:/bin`).
 */

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_POLICY_PATH = '/etc/ahpd/systemd-helper.conf';
const MIN_SYSTEMD_VERSION = 247;
const FIXED_CHILD_PATH = '/usr/sbin:/usr/bin:/sbin:/bin';

const SERVICE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;
const ENV_VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const POSIX_USERNAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/u;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
const UNSAFE_PREFIX_RE = /[/\\\s\u0000-\u001f\u007f]/u;
const SIGNAL_RE = /^(SIG)?[A-Z0-9+]{1,16}$/u;
const SECONDS_RE = /^\d+s?$/u;
const MEMORY_RE = /^\d+[KMGTP]?$/u;

const ALLOWED_SYSTEMCTL_VERBS = new Set([
  'daemon-reload',
  'start',
  'stop',
  'restart',
  'reload',
  'enable',
  'disable',
]);

const ALLOWED_UNIT_TARGETS = new Set([
  'network.target',
  'network-online.target',
]);

const UNIT_REF_KEYS = new Set(['After', 'Wants', 'Requires', 'BindsTo']);

const ALLOWED_SERVICE_SECTIONS = new Set(['Unit', 'Service', 'Install']);
const ALLOWED_TIMER_SECTIONS = new Set(['Unit', 'Timer', 'Install']);

const ALLOWED_UNIT_KEYS_SERVICE = new Set([
  'Description',
  'After',
  'Wants',
  'Requires',
  'BindsTo',
  'StartLimitBurst',
]);

const ALLOWED_UNIT_KEYS_TIMER = new Set([
  'Description',
  'After',
  'Wants',
  'Requires',
  'BindsTo',
]);

const ALLOWED_SERVICE_KEYS = new Set([
  'Type',
  'User',
  'WorkingDirectory',
  'Environment',
  'LoadCredential',
  'ExecStart',
  'ExecReload',
  'Restart',
  'RestartSec',
  'KillSignal',
  'TimeoutStopSec',
  'MemoryHigh',
  'MemoryMax',
]);

const ALLOWED_TIMER_KEYS = new Set([
  'Unit',
  'OnCalendar',
  'OnUnitActiveSec',
  'Persistent',
]);

const ALLOWED_INSTALL_KEYS = new Set(['WantedBy']);

const ALLOWED_SERVICE_TYPES = new Set(['simple', 'notify', 'oneshot']);
const ALLOWED_RESTART_POLICIES = new Set(['no', 'on-failure', 'always']);

function isSymlinkStat(st) {
  return typeof st.isSymbolicLink === 'function'
    ? st.isSymbolicLink()
    : ((st.mode & 0o170000) === 0o120000);
}

function isDirectoryStat(st) {
  return typeof st.isDirectory === 'function'
    ? st.isDirectory()
    : ((st.mode & 0o170000) === 0o040000);
}

function isRegularFileStat(st) {
  return typeof st.isFile === 'function'
    ? st.isFile()
    : ((st.mode & 0o170000) === 0o100000);
}

function lstatOrNull(fsOps, p) {
  try {
    return fsOps.lstatSync(p);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function checkEnv(env) {
  const issues = [];
  for (const key of ['NODE_OPTIONS', 'NODE_PATH']) {
    if (typeof env[key] === 'string' && env[key].length > 0) {
      issues.push(`refusing to run while ${key} is set in the environment`);
    }
  }
  return issues;
}

function ancestorsOf(absPath) {
  const isPosix = absPath.startsWith('/');
  const norm = isPosix ? path.posix.normalize(absPath) : path.normalize(absPath);
  const dirnameFn = isPosix ? path.posix.dirname : path.dirname;
  const chain = [];
  let cur = norm;
  while (true) {
    chain.push(cur);
    const parent = dirnameFn(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return chain;
}

/**
 * Verify that `targetPath`, its resolved `realpath`, and every ancestor folder
 * up to `/` are owned by root (`uid === 0`) and not writable by group or others
 * (`(mode & 0o022) === 0`).
 */
function verifyRootOnlyChain(targetPath, label, fsOps) {
  const issues = [];
  if (typeof targetPath !== 'string' || !path.isAbsolute(targetPath)) {
    return [`${label} (${String(targetPath)}) must be an absolute path`];
  }
  const checked = new Set();
  const inspectOne = (p) => {
    if (checked.has(p)) return;
    checked.add(p);
    let st;
    try {
      st = fsOps.lstatSync(p);
    } catch (err) {
      issues.push(`${label}: cannot stat ${p}: ${err && err.message ? err.message : String(err)}`);
      return;
    }
    if (st.uid !== 0) {
      issues.push(`${label}: ${p} is owned by uid ${String(st.uid)}, must be owned by root (uid 0)`);
    }
    // Symlinks themselves have mode 0777 on Linux; ownership is checked above and target is checked via realpath.
    if (!isSymlinkStat(st) && (st.mode & 0o022) !== 0) {
      issues.push(`${label}: ${p} is writable by non-root (mode 0${(st.mode & 0o777).toString(8)})`);
    }
  };

  for (const p of ancestorsOf(targetPath)) {
    inspectOne(p);
  }
  try {
    const real = fsOps.realpathSync(targetPath);
    if (typeof real === 'string' && path.isAbsolute(real)) {
      for (const p of ancestorsOf(real)) {
        inspectOne(p);
      }
    }
  } catch (err) {
    issues.push(`${label}: cannot resolve realpath of ${targetPath}: ${err && err.message ? err.message : String(err)}`);
  }
  return issues;
}

/**
 * Verify that `dirPath` (or its deepest existing ancestor when `requireExisting`
 * is false) is a real root-owned directory (never a symlink) whose entire
 * ancestor chain is owned by root and not writable by group or others.
 */
function verifyRootOnlyDir(dirPath, label, fsOps, opts = {}) {
  const requireExisting = opts.requireExisting !== false;
  if (typeof dirPath !== 'string' || !path.isAbsolute(dirPath)) {
    return [`${label} (${String(dirPath)}) must be an absolute path`];
  }
  let st;
  try {
    st = lstatOrNull(fsOps, dirPath);
  } catch (err) {
    return [`${label}: cannot stat ${dirPath}: ${err && err.message ? err.message : String(err)}`];
  }
  if (st !== null) {
    if (isSymlinkStat(st)) {
      return [`${label}: ${dirPath} must not be a symlink`];
    }
    if (!isDirectoryStat(st)) {
      return [`${label}: ${dirPath} must be a directory`];
    }
    return verifyRootOnlyChain(dirPath, label, fsOps);
  }
  if (requireExisting) {
    return [`${label}: directory ${dirPath} does not exist`];
  }
  // Find the deepest existing ancestor and check its root-only chain.
  const chain = ancestorsOf(dirPath);
  for (const anc of chain.slice(1)) {
    let ancSt;
    try {
      ancSt = lstatOrNull(fsOps, anc);
    } catch (err) {
      return [`${label}: cannot stat ancestor ${anc}: ${err && err.message ? err.message : String(err)}`];
    }
    if (ancSt !== null) {
      if (isSymlinkStat(ancSt)) {
        return [`${label}: ancestor ${anc} must not be a symlink`];
      }
      if (!isDirectoryStat(ancSt)) {
        return [`${label}: ancestor ${anc} must be a directory`];
      }
      return verifyRootOnlyChain(anc, label, fsOps);
    }
  }
  return [`${label}: no existing root ancestor found for ${dirPath}`];
}

function assertRootOnlyDir(dirPath, label, fsOps, opts = {}) {
  const issues = verifyRootOnlyDir(dirPath, label, fsOps, opts);
  if (issues.length > 0) {
    throw new Error(issues.join('; '));
  }
}

/**
 * Ensure `policy.credentialsDir` exists (creating missing segments one by one
 * only under verified root-only ancestors) and passes `verifyRootOnlyDir`.
 */
function ensureSafeCredentialsRoot(policy, fsOps, createIfMissing) {
  assertRootOnlyDir(policy.credentialsDir, 'policy credentialsDir', fsOps, { requireExisting: false });
  const existing = lstatOrNull(fsOps, policy.credentialsDir);
  if (existing !== null) {
    return true;
  }
  if (!createIfMissing) return false;

  // Create missing segments from the deepest existing ancestor downward without following symlinks.
  const chain = ancestorsOf(policy.credentialsDir).reverse();
  for (const seg of chain) {
    const st = lstatOrNull(fsOps, seg);
    if (st === null) {
      fsOps.mkdirSync(seg, { mode: 0o700 });
      try { fsOps.chmodSync(seg, 0o700); } catch { /* ignore */ }
    } else if (isSymlinkStat(st) || !isDirectoryStat(st)) {
      throw new Error(`policy credentialsDir: ${seg} is not a real directory`);
    }
  }
  assertRootOnlyDir(policy.credentialsDir, 'policy credentialsDir', fsOps, { requireExisting: true });
  return true;
}

/**
 * Verify `<credentialsDir>/<name>` with `lstat`: must be a real directory (not a
 * symlink), owned by root (`uid === 0`), with exact mode `0700`.
 * When `createIfMissing` is true and it does not exist, creates it with mode `0700`
 * and re-verifies via `lstat`.
 */
function ensureSafeServiceCredDir(policy, name, fsOps, createIfMissing) {
  const rootExists = ensureSafeCredentialsRoot(policy, fsOps, createIfMissing);
  if (!rootExists) return null;

  const svcCredDir = path.join(policy.credentialsDir, name);
  let st = lstatOrNull(fsOps, svcCredDir);
  if (st === null) {
    if (!createIfMissing) return null;
    fsOps.mkdirSync(svcCredDir, { mode: 0o700 });
    try { fsOps.chmodSync(svcCredDir, 0o700); } catch { /* ignore */ }
    st = fsOps.lstatSync(svcCredDir);
  }

  if (isSymlinkStat(st)) {
    throw new Error(`credential directory ${svcCredDir} must not be a symlink`);
  }
  if (!isDirectoryStat(st)) {
    throw new Error(`credential directory ${svcCredDir} must be a directory`);
  }
  if (st.uid !== 0) {
    throw new Error(`credential directory ${svcCredDir} is owned by uid ${String(st.uid)}, must be owned by root (uid 0)`);
  }
  if ((st.mode & 0o777) !== 0o700) {
    throw new Error(`credential directory ${svcCredDir} has mode 0${(st.mode & 0o777).toString(8)}, must be 0700`);
  }
  return svcCredDir;
}

function validateSafePrefix(value) {
  if (typeof value !== 'string' || value.length === 0 || value === '.' || value.includes('..') || UNSAFE_PREFIX_RE.test(value)) {
    throw new Error(`policy prefix (${JSON.stringify(value)}) must be a safe non-empty filename prefix`);
  }
  return value;
}

function validateServiceName(name) {
  if (typeof name !== 'string' || !SERVICE_NAME_RE.test(name) || name === '.' || name.includes('..')) {
    throw new Error(`invalid service name ${JSON.stringify(name)}`);
  }
  return name;
}

function validateCredVarName(name) {
  if (typeof name !== 'string' || !ENV_VAR_RE.test(name)) {
    throw new Error(`invalid credential variable name ${JSON.stringify(name)}`);
  }
  return name;
}

function loadPolicy(policyPath, fsOps) {
  let rawText;
  try {
    rawText = fsOps.readFileSync(policyPath, 'utf8');
  } catch (err) {
    throw new Error(`cannot read policy ${policyPath}: ${err && err.message ? err.message : String(err)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`policy ${policyPath} is not valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`policy ${policyPath} must be a JSON object`);
  }

  const unitDir = parsed.unitDir === undefined ? '/etc/systemd/system' : parsed.unitDir;
  if (typeof unitDir !== 'string' || !path.isAbsolute(unitDir) || CONTROL_CHAR_RE.test(unitDir)) {
    throw new Error(`policy unitDir (${JSON.stringify(unitDir)}) must be an absolute path`);
  }
  const credentialsDir = parsed.credentialsDir === undefined ? '/var/lib/ahpd/credentials' : parsed.credentialsDir;
  if (typeof credentialsDir !== 'string' || !path.isAbsolute(credentialsDir) || CONTROL_CHAR_RE.test(credentialsDir)) {
    throw new Error(`policy credentialsDir (${JSON.stringify(credentialsDir)}) must be an absolute path`);
  }
  const prefix = validateSafePrefix(parsed.prefix === undefined ? 'ahpd-sys-' : parsed.prefix);

  if (!Array.isArray(parsed.allowedUsers)) {
    throw new Error('policy allowedUsers must be an array of POSIX usernames');
  }
  const allowedUsers = [];
  for (const u of parsed.allowedUsers) {
    if (typeof u !== 'string' || !POSIX_USERNAME_RE.test(u)) {
      throw new Error(`policy allowedUsers entry ${JSON.stringify(u)} must be a strict lowercase POSIX username`);
    }
    if (u === 'root') {
      throw new Error('policy allowedUsers must never include "root"');
    }
    if (!allowedUsers.includes(u)) allowedUsers.push(u);
  }

  return {
    unitDir: unitDir.replace(/\/+$/u, '') || '/',
    credentialsDir: credentialsDir.replace(/\/+$/u, '') || '/',
    prefix,
    allowedUsers,
  };
}

function hasPrivilegedExecPrefix(value) {
  let i = 0;
  while (i < value.length && (value[i] === '@' || value[i] === '-' || value[i] === ':' || value[i] === '+' || value[i] === '!')) {
    if (value[i] === '+' || value[i] === '!') return true;
    i += 1;
  }
  return false;
}

/** Unfold systemd trailing-backslash continuation lines (skipping interleaved comments). */
function unfoldUnitLines(unitText) {
  const rawLines = unitText.split(/\r?\n/u);
  const logical = [];
  let acc = null;
  let accStart = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const trimmed = line.trim();
    if (acc === null) {
      if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
      if (line.endsWith('\\')) {
        acc = line.slice(0, -1);
        accStart = i + 1;
      } else {
        logical.push({ lineNo: i + 1, text: trimmed });
      }
    } else {
      // Systemd ignores comment lines inside a line continuation.
      if (trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
      if (line.endsWith('\\')) {
        acc = `${acc} ${line.slice(0, -1)}`;
      } else {
        logical.push({ lineNo: accStart, text: `${acc} ${line}`.trim() });
        acc = null;
      }
    }
  }
  if (acc !== null) {
    logical.push({ lineNo: accStart, text: acc.trim() });
  }
  return logical;
}

function isAllowedUnitRefToken(token, policy) {
  if (ALLOWED_UNIT_TARGETS.has(token)) return true;
  if (!token.startsWith(policy.prefix) || !token.endsWith('.service')) return false;
  const inner = token.slice(policy.prefix.length, -'.service'.length);
  return SERVICE_NAME_RE.test(inner) && inner !== '.' && !inner.includes('..');
}

function validateUnitDirective(key, value, policy, allowedUnitKeys) {
  if (!allowedUnitKeys.has(key)) {
    throw new Error(`[Unit] directive ${key}= is not allowed in managed system units`);
  }
  if (value === '' || CONTROL_CHAR_RE.test(value)) {
    throw new Error(`[Unit] directive ${key}= must be non-empty with no control characters`);
  }
  if (UNIT_REF_KEYS.has(key)) {
    const tokens = value.split(/\s+/u).filter(Boolean);
    if (tokens.length === 0) {
      throw new Error(`[Unit] directive ${key}= must list at least one allowed unit`);
    }
    for (const token of tokens) {
      if (!isAllowedUnitRefToken(token, policy)) {
        throw new Error(
          `[Unit] ${key}=${JSON.stringify(token)} is not allowed (only ${policy.prefix}*.service, network.target, or network-online.target)`,
        );
      }
    }
  } else if (key === 'StartLimitBurst') {
    if (!/^\d+$/u.test(value)) {
      throw new Error(`[Unit] StartLimitBurst=${JSON.stringify(value)} must be a non-negative integer`);
    }
  }
}

function validateInstallDirective(key, value, expectedWantedBy) {
  if (!ALLOWED_INSTALL_KEYS.has(key)) {
    throw new Error(`[Install] directive ${key}= is not allowed in managed system units`);
  }
  if (value !== expectedWantedBy) {
    throw new Error(`[Install] WantedBy=${JSON.stringify(value)} must equal ${JSON.stringify(expectedWantedBy)}`);
  }
}

function validateSystemUnitText(name, unitText, policy, resolveUid) {
  if (typeof unitText !== 'string' || unitText.length === 0) {
    throw new Error('unit text must not be empty');
  }
  if (unitText.includes('\0')) {
    throw new Error('unit text must not contain NUL bytes');
  }
  const lines = unfoldUnitLines(unitText);
  let section;
  let userValue;
  let userCount = 0;
  let hasExecStart = false;

  for (const { lineNo, text: trimmed } of lines) {
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = trimmed.slice(1, -1).trim();
      if (!ALLOWED_SERVICE_SECTIONS.has(section)) {
        throw new Error(`section [${section}] at line ${String(lineNo)} is not allowed in managed system service units`);
      }
      continue;
    }
    if (section === undefined) {
      throw new Error(`directive outside section at line ${String(lineNo)}`);
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      throw new Error(`malformed unit line ${String(lineNo)}`);
    }
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();

    if (section === 'Unit') {
      validateUnitDirective(key, value, policy, ALLOWED_UNIT_KEYS_SERVICE);
      continue;
    }
    if (section === 'Install') {
      validateInstallDirective(key, value, 'multi-user.target');
      continue;
    }

    // section === 'Service'
    if (!ALLOWED_SERVICE_KEYS.has(key)) {
      throw new Error(`[Service] directive ${key}= is not allowed in managed system units`);
    }
    if (value === '' || CONTROL_CHAR_RE.test(value)) {
      throw new Error(`[Service] directive ${key}= must be non-empty with no control characters`);
    }

    if (key === 'Type') {
      if (!ALLOWED_SERVICE_TYPES.has(value)) {
        throw new Error(`[Service] Type=${JSON.stringify(value)} is not allowed`);
      }
    } else if (key === 'ExecStart' || key === 'ExecReload') {
      if (hasPrivilegedExecPrefix(value)) {
        throw new Error(`[Service] ${key}= must not use privileged "+" or "!" execution prefixes`);
      }
      if (key === 'ExecStart') hasExecStart = true;
    } else if (key === 'User') {
      userCount += 1;
      userValue = value;
    } else if (key === 'LoadCredential') {
      const colon = value.indexOf(':');
      if (colon <= 0 || colon === value.length - 1) {
        throw new Error(`malformed LoadCredential= directive: ${JSON.stringify(value)}`);
      }
      const credId = validateCredVarName(value.slice(0, colon).trim());
      const credPath = value.slice(colon + 1).trim();
      const expectedPath = `${policy.credentialsDir}/${name}/${credId}`;
      if (credPath !== expectedPath) {
        throw new Error(`LoadCredential=${credId} path (${JSON.stringify(credPath)}) must equal ${JSON.stringify(expectedPath)}`);
      }
    } else if (key === 'Restart') {
      if (!ALLOWED_RESTART_POLICIES.has(value)) {
        throw new Error(`[Service] Restart=${JSON.stringify(value)} is not allowed`);
      }
    } else if (key === 'RestartSec' || key === 'TimeoutStopSec') {
      if (!SECONDS_RE.test(value)) {
        throw new Error(`[Service] ${key}=${JSON.stringify(value)} must be an integer seconds value`);
      }
    } else if (key === 'KillSignal') {
      if (!SIGNAL_RE.test(value)) {
        throw new Error(`[Service] KillSignal=${JSON.stringify(value)} is not a valid signal`);
      }
    } else if (key === 'MemoryHigh' || key === 'MemoryMax') {
      if (!MEMORY_RE.test(value)) {
        throw new Error(`[Service] ${key}=${JSON.stringify(value)} is not a valid memory limit`);
      }
    }
  }

  if (!hasExecStart) {
    throw new Error('unit file is missing [Service] ExecStart=');
  }
  if (userCount !== 1 || typeof userValue !== 'string' || userValue === '') {
    throw new Error('unit file must declare exactly one [Service] User=<username> directive');
  }
  if (!POSIX_USERNAME_RE.test(userValue) || userValue === 'root') {
    throw new Error(`unit User=${JSON.stringify(userValue)} must be a non-root POSIX username`);
  }
  if (!policy.allowedUsers.includes(userValue)) {
    throw new Error(`unit User=${JSON.stringify(userValue)} is not listed in ${DEFAULT_POLICY_PATH} allowedUsers`);
  }
  const uid = resolveUid(userValue);
  if (typeof uid !== 'number' || !Number.isInteger(uid) || uid <= 0) {
    throw new Error(`unit User=${JSON.stringify(userValue)} resolved to invalid or root UID (${String(uid)})`);
  }
}

function validateTimerText(name, timerText, policy) {
  if (typeof timerText !== 'string' || timerText.length === 0 || timerText.includes('\0')) {
    throw new Error('timer text is empty or invalid');
  }
  const expectedUnit = `${policy.prefix}${name}.service`;
  const lines = unfoldUnitLines(timerText);
  let section;
  let foundUnit;
  for (const { lineNo, text: trimmed } of lines) {
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = trimmed.slice(1, -1).trim();
      if (!ALLOWED_TIMER_SECTIONS.has(section)) {
        throw new Error(`section [${section}] at line ${String(lineNo)} is not allowed in managed system timer units`);
      }
      continue;
    }
    if (section === undefined) {
      throw new Error(`directive outside section at line ${String(lineNo)}`);
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) throw new Error(`malformed timer line ${String(lineNo)}`);
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();

    if (section === 'Unit') {
      validateUnitDirective(key, val, policy, ALLOWED_UNIT_KEYS_TIMER);
      continue;
    }
    if (section === 'Install') {
      validateInstallDirective(key, val, 'timers.target');
      continue;
    }

    // section === 'Timer'
    if (!ALLOWED_TIMER_KEYS.has(key)) {
      throw new Error(`[Timer] directive ${key}= is not allowed in managed system timer units`);
    }
    if (val === '' || CONTROL_CHAR_RE.test(val)) {
      throw new Error(`[Timer] directive ${key}= must be non-empty with no control characters`);
    }
    if (key === 'Unit') {
      foundUnit = val;
    } else if (key === 'Persistent') {
      if (val !== 'true' && val !== 'false') {
        throw new Error(`[Timer] Persistent=${JSON.stringify(val)} must be "true" or "false"`);
      }
    }
  }
  if (foundUnit !== expectedUnit) {
    throw new Error(`timer Unit= (${JSON.stringify(foundUnit)}) must equal ${JSON.stringify(expectedUnit)}`);
  }
}

function cleanChildEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k === 'NODE_OPTIONS' || k === 'NODE_PATH' || k === 'PATH' || v === undefined) continue;
    out[k] = v;
  }
  out.PATH = FIXED_CHILD_PATH;
  return out;
}

function defaultExec(cmd, args, env) {
  const res = spawnSync(cmd, args, {
    shell: false,
    encoding: 'utf8',
    env: cleanChildEnv(env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.error) {
    return { code: res.error.code === 'ENOENT' ? 127 : 1, stdout: '', stderr: res.error.message };
  }
  return { code: res.status ?? 1, stdout: res.stdout || '', stderr: res.stderr || '' };
}

function defaultResolveUid(username, execFn, childEnv) {
  const res = execFn('id', ['-u', '--', username], childEnv);
  if (res.code !== 0) return undefined;
  const trimmed = res.stdout.trim();
  if (!/^\d+$/u.test(trimmed)) return undefined;
  return Number(trimmed);
}

/**
 * Atomically write `content` to `filePath` inside an already-verified directory:
 * - Refuses if `filePath` is an existing symlink or non-regular file.
 * - Creates the temp file exclusively (`flag: 'wx'`) with a random name.
 * - Re-checks `filePath` via `lstat` before renaming into place.
 */
function writeFileSafe(fsOps, filePath, content, mode) {
  const existing = lstatOrNull(fsOps, filePath);
  if (existing !== null) {
    if (isSymlinkStat(existing)) {
      throw new Error(`refusing to write through symlink ${filePath}`);
    }
    if (!isRegularFileStat(existing)) {
      throw new Error(`refusing to overwrite non-regular file ${filePath}`);
    }
  }
  const nonce = crypto.randomBytes(8).toString('hex');
  const tmp = `${filePath}.tmp.${String(process.pid)}.${nonce}`;
  fsOps.writeFileSync(tmp, content, { mode, flag: 'wx' });
  try {
    try { fsOps.chmodSync(tmp, mode); } catch { /* ignore on non-POSIX */ }
    const beforeRename = lstatOrNull(fsOps, filePath);
    if (beforeRename !== null) {
      if (isSymlinkStat(beforeRename)) {
        throw new Error(`refusing to write through symlink ${filePath}`);
      }
      if (!isRegularFileStat(beforeRename)) {
        throw new Error(`refusing to overwrite non-regular file ${filePath}`);
      }
    }
    fsOps.renameSync(tmp, filePath);
  } catch (err) {
    try {
      const tmpSt = lstatOrNull(fsOps, tmp);
      if (tmpSt !== null && !isSymlinkStat(tmpSt) && isRegularFileStat(tmpSt)) {
        fsOps.unlinkSync(tmp);
      }
    } catch { /* best-effort cleanup */ }
    throw err;
  }
}

/**
 * Delete `filePath` only after `lstat` confirms it is a regular file (never a
 * symlink or directory).
 */
function unlinkRegularSafe(fsOps, filePath) {
  const st = lstatOrNull(fsOps, filePath);
  if (st === null) return;
  if (isSymlinkStat(st)) {
    throw new Error(`refusing to delete symlink ${filePath}`);
  }
  if (!isRegularFileStat(st)) {
    throw new Error(`refusing to delete non-regular file ${filePath}`);
  }
  fsOps.unlinkSync(filePath);
}

function runHelper(argv, opts = {}) {
  const env = opts.env || process.env;
  const childEnv = cleanChildEnv(env);
  const fsOps = opts.fsOps || fs;
  const execFn = opts.execFn || defaultExec;
  const resolveUid = opts.resolveUid || ((u) => defaultResolveUid(u, execFn, childEnv));
  const scriptPath = opts.scriptPath || __filename;
  const execPath = opts.execPath || process.execPath;
  const policyPath = opts.policyPath || DEFAULT_POLICY_PATH;
  const stdinBuffer = opts.stdinBuffer !== undefined ? opts.stdinBuffer : Buffer.alloc(0);

  const subcommand = argv[0];

  const envIssues = checkEnv(env);
  const scriptIssues = verifyRootOnlyChain(scriptPath, 'helper script', fsOps);
  const execIssues = verifyRootOnlyChain(execPath, 'node interpreter', fsOps);
  const policyFileIssues = verifyRootOnlyChain(policyPath, 'helper policy', fsOps);

  if (subcommand === 'check') {
    const errors = [...envIssues, ...scriptIssues, ...execIssues, ...policyFileIssues];
    let policy;
    try {
      policy = loadPolicy(policyPath, fsOps);
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err));
    }
    const unitDirIssues = policy !== undefined
      ? verifyRootOnlyDir(policy.unitDir, 'policy unitDir', fsOps, { requireExisting: true })
      : [];
    const credDirIssues = policy !== undefined
      ? verifyRootOnlyDir(policy.credentialsDir, 'policy credentialsDir', fsOps, { requireExisting: false })
      : [];
    errors.push(...unitDirIssues, ...credDirIssues);

    let systemdVersion;
    let systemdOk = false;
    const ver = execFn('systemctl', ['--version'], childEnv);
    if (ver.code !== 0) {
      errors.push(`systemctl --version failed: ${ver.stderr.trim() || String(ver.code)}`);
    } else {
      const m = /systemd\s+(\d+)/u.exec(ver.stdout);
      systemdVersion = m ? Number(m[1]) : undefined;
      if (systemdVersion !== undefined && systemdVersion < MIN_SYSTEMD_VERSION) {
        errors.push(`systemd ${String(systemdVersion)} is below minimum ${String(MIN_SYSTEMD_VERSION)} required for LoadCredential=`);
      } else {
        const ping = execFn('systemctl', ['is-system-running'], childEnv);
        if (ping.code === 127 || /Failed to connect to bus|System has not been booted with systemd/iu.test(ping.stderr)) {
          errors.push(`systemd system manager unreachable: ${ping.stderr.trim() || String(ping.code)}`);
        } else {
          systemdOk = true;
        }
      }
    }
    const ok = errors.length === 0;
    const payload = {
      ok,
      checks: {
        env: envIssues.length === 0 ? 'ok' : envIssues.join('; '),
        script: scriptIssues.length === 0 ? 'ok' : scriptIssues.join('; '),
        execPath: execIssues.length === 0 ? 'ok' : execIssues.join('; '),
        policyFile: policyFileIssues.length === 0 ? 'ok' : policyFileIssues.join('; '),
        policy: policy !== undefined ? 'ok' : 'invalid',
        unitDir: policy === undefined ? 'unchecked' : (unitDirIssues.length === 0 ? 'ok' : unitDirIssues.join('; ')),
        credentialsDir: policy === undefined ? 'unchecked' : (credDirIssues.length === 0 ? 'ok' : credDirIssues.join('; ')),
        systemd: systemdOk ? 'ok' : 'unavailable',
      },
      ...(systemdVersion === undefined ? {} : { version: String(systemdVersion) }),
      ...(policy === undefined ? {} : { unitDir: policy.unitDir, credentialsDir: policy.credentialsDir, prefix: policy.prefix }),
      errors,
    };
    return { code: ok ? 0 : 1, stdout: `${JSON.stringify(payload)}\n`, stderr: ok ? '' : `${errors.join('\n')}\n` };
  }

  // Every non-check command fails closed on ANY startup security check failure.
  const startupErrors = [...envIssues, ...scriptIssues, ...execIssues, ...policyFileIssues];
  if (startupErrors.length > 0) {
    return { code: 1, stdout: '', stderr: `${startupErrors.join('\n')}\n` };
  }

  let policy;
  try {
    policy = loadPolicy(policyPath, fsOps);
  } catch (err) {
    return { code: 1, stdout: '', stderr: `${err && err.message ? err.message : String(err)}\n` };
  }

  const runSystemctl = (sArgs) => {
    const res = execFn('systemctl', sArgs, childEnv);
    if (res.code !== 0) {
      throw new Error(`systemctl ${sArgs.join(' ')} failed (${String(res.code)}): ${res.stderr.trim() || res.stdout.trim()}`);
    }
  };

  try {
    if (subcommand === 'write-unit') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: write-unit <name>');
      const unitText = stdinBuffer.toString('utf8');
      validateSystemUnitText(name, unitText, policy, resolveUid);
      assertRootOnlyDir(policy.unitDir, 'policy unitDir', fsOps, { requireExisting: true });
      const dest = path.join(policy.unitDir, `${policy.prefix}${name}.service`);
      writeFileSafe(fsOps, dest, unitText, 0o644);
      runSystemctl(['daemon-reload']);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'write-timer') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: write-timer <name>');
      const timerText = stdinBuffer.toString('utf8');
      validateTimerText(name, timerText, policy);
      assertRootOnlyDir(policy.unitDir, 'policy unitDir', fsOps, { requireExisting: true });
      const dest = path.join(policy.unitDir, `${policy.prefix}${name}.timer`);
      writeFileSafe(fsOps, dest, timerText, 0o644);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'remove-timer') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: remove-timer <name>');
      assertRootOnlyDir(policy.unitDir, 'policy unitDir', fsOps, { requireExisting: true });
      const dest = path.join(policy.unitDir, `${policy.prefix}${name}.timer`);
      unlinkRegularSafe(fsOps, dest);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'remove-unit') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: remove-unit <name>');
      assertRootOnlyDir(policy.unitDir, 'policy unitDir', fsOps, { requireExisting: true });
      const svcCredDir = ensureSafeServiceCredDir(policy, name, fsOps, false);
      const timerDest = path.join(policy.unitDir, `${policy.prefix}${name}.timer`);
      const unitDest = path.join(policy.unitDir, `${policy.prefix}${name}.service`);
      unlinkRegularSafe(fsOps, timerDest);
      unlinkRegularSafe(fsOps, unitDest);
      if (svcCredDir !== null) {
        for (const entry of fsOps.readdirSync(svcCredDir)) {
          unlinkRegularSafe(fsOps, path.join(svcCredDir, entry));
        }
        fsOps.rmdirSync(svcCredDir);
      }
      runSystemctl(['daemon-reload']);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'write-cred') {
      const name = validateServiceName(argv[1]);
      const varName = validateCredVarName(argv[2]);
      if (argv.length !== 3) throw new Error('usage: write-cred <name> <var>');
      const svcCredDir = ensureSafeServiceCredDir(policy, name, fsOps, true);
      const credFile = path.join(svcCredDir, varName);
      writeFileSafe(fsOps, credFile, stdinBuffer, 0o600);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'remove-cred') {
      const name = validateServiceName(argv[1]);
      const varName = validateCredVarName(argv[2]);
      if (argv.length !== 3) throw new Error('usage: remove-cred <name> <var>');
      const svcCredDir = ensureSafeServiceCredDir(policy, name, fsOps, false);
      if (svcCredDir !== null) {
        unlinkRegularSafe(fsOps, path.join(svcCredDir, varName));
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'prune-creds') {
      const name = validateServiceName(argv[1]);
      const keep = new Set(argv.slice(2).map(validateCredVarName));
      const svcCredDir = ensureSafeServiceCredDir(policy, name, fsOps, false);
      if (svcCredDir === null) return { code: 0, stdout: '', stderr: '' };
      for (const entry of fsOps.readdirSync(svcCredDir)) {
        if (!keep.has(entry)) {
          unlinkRegularSafe(fsOps, path.join(svcCredDir, entry));
        }
      }
      if (keep.size === 0 && fsOps.readdirSync(svcCredDir).length === 0) {
        fsOps.rmdirSync(svcCredDir);
      }
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'systemctl') {
      const verb = argv[1];
      if (!ALLOWED_SYSTEMCTL_VERBS.has(verb)) {
        throw new Error(`unsupported systemctl verb ${JSON.stringify(verb)}`);
      }
      if (verb === 'daemon-reload') {
        if (argv.length !== 2) throw new Error('usage: systemctl daemon-reload');
        runSystemctl(['daemon-reload']);
        return { code: 0, stdout: '', stderr: '' };
      }
      const name = validateServiceName(argv[2]);
      if (argv.length !== 3) throw new Error(`usage: systemctl ${verb} <name>`);
      runSystemctl([verb, `${policy.prefix}${name}.service`]);
      return { code: 0, stdout: '', stderr: '' };
    }

    throw new Error(`unknown helper subcommand ${JSON.stringify(subcommand)}`);
  } catch (err) {
    return { code: 1, stdout: '', stderr: `${err && err.message ? err.message : String(err)}\n` };
  }
}

module.exports = {
  DEFAULT_POLICY_PATH,
  MIN_SYSTEMD_VERSION,
  FIXED_CHILD_PATH,
  ALLOWED_UNIT_TARGETS,
  ALLOWED_UNIT_KEYS_SERVICE,
  ALLOWED_UNIT_KEYS_TIMER,
  ALLOWED_SERVICE_KEYS,
  ALLOWED_TIMER_KEYS,
  ALLOWED_INSTALL_KEYS,
  checkEnv,
  cleanChildEnv,
  verifyRootOnlyChain,
  verifyRootOnlyDir,
  loadPolicy,
  validateSystemUnitText,
  validateTimerText,
  runHelper,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const needsStdin = argv[0] === 'write-unit' || argv[0] === 'write-timer' || argv[0] === 'write-cred';
  const stdinBuffer = needsStdin ? fs.readFileSync(0) : Buffer.alloc(0);
  const res = runHelper(argv, { stdinBuffer });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exit(res.code);
}
