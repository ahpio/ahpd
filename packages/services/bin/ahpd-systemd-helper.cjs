#!/usr/bin/node
'use strict';

/**
 * Self-contained root helper for `@ahpd/services` `systemd-system` units.
 *
 * Security invariants:
 * - Imports ONLY Node.js built-ins (`node:child_process`, `node:fs`, `node:path`)
 *   and nothing from `@ahpd/*` or `node_modules`.
 * - Uses a fixed root-owned interpreter shebang (`#!/usr/bin/node`), never `env node`.
 * - Refuses to run if `NODE_OPTIONS` or `NODE_PATH` is set, or if this script,
 *   `process.execPath`, `/etc/ahpd/systemd-helper.conf`, or any ancestor folder
 *   above them is owned by non-root or writable by group/others.
 * - CLI execution ALWAYS reads hardcoded `/etc/ahpd/systemd-helper.conf`
 *   (no `--config` flag or environment override).
 * - Enforces unit prefix, safe names, `User=` in root-owned `allowedUsers` with
 *   UID !== 0 (no group-membership check), blocks systemd root-escalation
 *   directives, confines `LoadCredential=` paths to `<credentialsDir>/<name>/<VAR>`,
 *   and accepts secret bytes strictly on `stdin` (never argv or logs).
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_POLICY_PATH = '/etc/ahpd/systemd-helper.conf';
const MIN_SYSTEMD_VERSION = 247;

const SERVICE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;
const ENV_VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const POSIX_USERNAME_RE = /^[a-z_][a-z0-9_-]{0,31}$/u;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;
const UNSAFE_PREFIX_RE = /[/\\\s\u0000-\u001f\u007f]/u;

const ALLOWED_SYSTEMCTL_VERBS = new Set([
  'daemon-reload',
  'start',
  'stop',
  'restart',
  'reload',
  'enable',
  'disable',
]);

const FORBIDDEN_SERVICE_KEYS = new Set([
  'PermissionsStartOnly',
  'AmbientCapabilities',
  'CapabilityBoundingSet',
  'SupplementaryGroups',
  'LoadCredentialEncrypted',
  'SetCredential',
  'SetCredentialEncrypted',
  'ImportCredential',
]);

const EXEC_DIRECTIVE_KEYS = new Set([
  'ExecCondition',
  'ExecStartPre',
  'ExecStart',
  'ExecStartPost',
  'ExecReload',
  'ExecStop',
  'ExecStopPost',
]);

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
    const isSymlink = typeof st.isSymbolicLink === 'function' ? st.isSymbolicLink() : ((st.mode & 0o170000) === 0o120000);
    if (!isSymlink && (st.mode & 0o022) !== 0) {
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
      if (section === '') throw new Error(`empty section header at line ${String(lineNo)}`);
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

    if (section !== 'Service') continue;

    if (FORBIDDEN_SERVICE_KEYS.has(key)) {
      throw new Error(`unit directive ${key}= is forbidden in managed system units`);
    }
    if (key === 'Group') {
      if (value === 'root' || value === '0') {
        throw new Error('unit directive Group=root/0 is forbidden');
      }
    }
    if (EXEC_DIRECTIVE_KEYS.has(key)) {
      if (key === 'ExecStart' && value !== '') hasExecStart = true;
      if (hasPrivilegedExecPrefix(value)) {
        throw new Error(`unit directive ${key}= must not use privileged "+" or "!" execution prefixes`);
      }
    }
    if (key === 'User') {
      userCount += 1;
      userValue = value;
    }
    if (key === 'LoadCredential') {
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
  const lines = timerText.split(/\r?\n/u);
  let section;
  let foundUnit;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      section = trimmed.slice(1, -1).trim();
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) throw new Error('malformed timer line');
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (section === 'Timer' && key === 'Unit') foundUnit = val;
  }
  if (foundUnit !== expectedUnit) {
    throw new Error(`timer Unit= (${JSON.stringify(foundUnit)}) must equal ${JSON.stringify(expectedUnit)}`);
  }
}

function cleanChildEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k === 'NODE_OPTIONS' || k === 'NODE_PATH' || v === undefined) continue;
    out[k] = v;
  }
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

function defaultResolveUid(username, execFn, env) {
  const res = execFn('id', ['-u', '--', username], env);
  if (res.code !== 0) return undefined;
  const trimmed = res.stdout.trim();
  if (!/^\d+$/u.test(trimmed)) return undefined;
  return Number(trimmed);
}

function writeFileAtomic(fsOps, filePath, content, mode) {
  fsOps.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o755 });
  const tmp = `${filePath}.tmp.${String(process.pid)}.${String(Date.now())}`;
  fsOps.writeFileSync(tmp, content, { mode });
  try { fsOps.chmodSync(tmp, mode); } catch { /* ignore on non-POSIX */ }
  fsOps.renameSync(tmp, filePath);
}

function runHelper(argv, opts = {}) {
  const env = opts.env || process.env;
  const fsOps = opts.fsOps || fs;
  const execFn = opts.execFn || defaultExec;
  const resolveUid = opts.resolveUid || ((u) => defaultResolveUid(u, execFn, env));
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
    let systemdVersion;
    let systemdOk = false;
    const ver = execFn('systemctl', ['--version'], env);
    if (ver.code !== 0) {
      errors.push(`systemctl --version failed: ${ver.stderr.trim() || String(ver.code)}`);
    } else {
      const m = /systemd\s+(\d+)/u.exec(ver.stdout);
      systemdVersion = m ? Number(m[1]) : undefined;
      if (systemdVersion !== undefined && systemdVersion < MIN_SYSTEMD_VERSION) {
        errors.push(`systemd ${String(systemdVersion)} is below minimum ${String(MIN_SYSTEMD_VERSION)} required for LoadCredential=`);
      } else {
        const ping = execFn('systemctl', ['is-system-running'], env);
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
    const res = execFn('systemctl', sArgs, env);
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
      const dest = path.join(policy.unitDir, `${policy.prefix}${name}.service`);
      writeFileAtomic(fsOps, dest, unitText, 0o644);
      runSystemctl(['daemon-reload']);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'write-timer') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: write-timer <name>');
      const timerText = stdinBuffer.toString('utf8');
      validateTimerText(name, timerText, policy);
      const dest = path.join(policy.unitDir, `${policy.prefix}${name}.timer`);
      writeFileAtomic(fsOps, dest, timerText, 0o644);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'remove-timer') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: remove-timer <name>');
      const dest = path.join(policy.unitDir, `${policy.prefix}${name}.timer`);
      if (fsOps.existsSync(dest)) fsOps.unlinkSync(dest);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'remove-unit') {
      const name = validateServiceName(argv[1]);
      if (argv.length !== 2) throw new Error('usage: remove-unit <name>');
      const timerDest = path.join(policy.unitDir, `${policy.prefix}${name}.timer`);
      const unitDest = path.join(policy.unitDir, `${policy.prefix}${name}.service`);
      if (fsOps.existsSync(timerDest)) fsOps.unlinkSync(timerDest);
      if (fsOps.existsSync(unitDest)) fsOps.unlinkSync(unitDest);
      const svcCredDir = path.join(policy.credentialsDir, name);
      if (fsOps.existsSync(svcCredDir)) fsOps.rmSync(svcCredDir, { recursive: true, force: true });
      runSystemctl(['daemon-reload']);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'write-cred') {
      const name = validateServiceName(argv[1]);
      const varName = validateCredVarName(argv[2]);
      if (argv.length !== 3) throw new Error('usage: write-cred <name> <var>');
      fsOps.mkdirSync(policy.credentialsDir, { recursive: true, mode: 0o700 });
      try { fsOps.chmodSync(policy.credentialsDir, 0o700); } catch { /* ignore */ }
      const svcCredDir = path.join(policy.credentialsDir, name);
      fsOps.mkdirSync(svcCredDir, { recursive: true, mode: 0o700 });
      try { fsOps.chmodSync(svcCredDir, 0o700); } catch { /* ignore */ }
      const credFile = path.join(svcCredDir, varName);
      const tmp = `${credFile}.tmp.${String(process.pid)}.${String(Date.now())}`;
      fsOps.writeFileSync(tmp, stdinBuffer, { mode: 0o600 });
      try { fsOps.chmodSync(tmp, 0o600); } catch { /* ignore */ }
      fsOps.renameSync(tmp, credFile);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'remove-cred') {
      const name = validateServiceName(argv[1]);
      const varName = validateCredVarName(argv[2]);
      if (argv.length !== 3) throw new Error('usage: remove-cred <name> <var>');
      const credFile = path.join(policy.credentialsDir, name, varName);
      if (fsOps.existsSync(credFile)) fsOps.unlinkSync(credFile);
      return { code: 0, stdout: '', stderr: '' };
    }

    if (subcommand === 'prune-creds') {
      const name = validateServiceName(argv[1]);
      const keep = new Set(argv.slice(2).map(validateCredVarName));
      const svcCredDir = path.join(policy.credentialsDir, name);
      if (!fsOps.existsSync(svcCredDir)) return { code: 0, stdout: '', stderr: '' };
      for (const entry of fsOps.readdirSync(svcCredDir)) {
        if (!keep.has(entry)) {
          fsOps.unlinkSync(path.join(svcCredDir, entry));
        }
      }
      if (keep.size === 0 && fsOps.readdirSync(svcCredDir).length === 0) {
        fsOps.rmSync(svcCredDir, { recursive: true, force: true });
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
  checkEnv,
  verifyRootOnlyChain,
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
