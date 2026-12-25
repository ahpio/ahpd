/**
 * `ahpd vault exec`: start a program with vault secrets in its environment,
 * without a running daemon and without ever invoking a shell or exposing
 * secret values on argv.
 *
 * Syntax:
 *   ahpd vault exec <name> [--env KEY=<ref> ...] [--clear-env] -- <program> [args...]
 *
 * Always reads `vaultPath()` and checks every `<ref>` fail-closed against
 * `vaultBindingsPath()` (`vault.bindings.json`).
 */

import { spawn } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { dirname } from 'node:path';
import { scopeOf } from '@ahpd/sdk';
import type { Vault } from '@ahpd/sdk';
import { configDir as defaultConfigDir, loadConfig, vaultBindingsPath, vaultPath } from '../config.js';
import { loadOfflineVault } from '../plugins.js';
import { fileVault, fileVaultBindings, impliedOwnSecret, isBindingName } from '../vault.js';

/** Valid POSIX/Windows environment variable name. */
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** One parsed `--env KEY=<ref>` mapping. */
export interface VaultEnvSpec {
  key: string;
  ref: string;
}

/** Parsed arguments for `ahpd vault exec`. */
export interface ParsedVaultExec {
  name: string;
  envs: VaultEnvSpec[];
  clearEnv: boolean;
  program: string;
  args: string[];
}

/** Result of running a child process under `ahpd vault exec`. */
export interface VaultExecResult {
  code: number;
  signal?: NodeJS.Signals;
}

/** Options to override paths or stdio in tests. */
export interface VaultExecOptions {
  vaultFile?: string;
  bindingsFile?: string;
  configFile?: string;
  configDir?: string;
  cwd?: string;
  baseEnv?: NodeJS.ProcessEnv;
  stderr?: (line: string) => void;
  stdio?: 'inherit' | 'pipe';
}

/**
 * Whether `argv` (the arguments after `vault exec`) asks for `--help` / `-h`
 * before the `--` separator. Flags after `--` belong to the child program.
 */
export const wantsVaultExecHelp = (argv: readonly string[]): boolean => {
  for (const word of argv) {
    if (word === '--') return false;
    if (word === '--help' || word === '-h') return true;
  }
  return false;
};

/** Parse the arguments after `vault exec` into a validated execution spec. */
export const parseVaultExec = (argv: readonly string[]): ParsedVaultExec => {
  const sep = argv.indexOf('--');
  if (sep === -1) {
    throw new Error('vault exec requires -- <program> [args...].');
  }
  const before = argv.slice(0, sep);
  const after = argv.slice(sep + 1);
  const program = after[0];
  if (program === undefined || program === '') {
    throw new Error('vault exec requires a program after --.');
  }
  const args = after.slice(1);

  let name: string | undefined;
  let clearEnv = false;
  const envs: VaultEnvSpec[] = [];
  const seenKeys = new Set<string>();

  const addEnv = (raw: string): void => {
    const eq = raw.indexOf('=');
    if (eq <= 0 || eq === raw.length - 1) {
      throw new Error(`--env expects KEY=<secret-ref>, not ${JSON.stringify(raw)}.`);
    }
    const key = raw.slice(0, eq);
    const ref = raw.slice(eq + 1);
    if (!ENV_KEY.test(key)) {
      throw new Error(`--env variable name ${JSON.stringify(key)} is not a valid environment variable name.`);
    }
    if (seenKeys.has(key)) {
      throw new Error(`duplicate --env variable ${key}.`);
    }
    scopeOf(ref);
    seenKeys.add(key);
    envs.push({ key, ref });
  };

  for (let i = 0; i < before.length; i += 1) {
    const word = before[i]!;
    if (word === '--clear-env') {
      clearEnv = true;
      continue;
    }
    if (word === '--env') {
      const next = before[i + 1];
      if (next === undefined) throw new Error('--env requires a KEY=<secret-ref> value.');
      addEnv(next);
      i += 1;
      continue;
    }
    if (word.startsWith('--env=')) {
      addEnv(word.slice('--env='.length));
      continue;
    }
    if (word.startsWith('-')) {
      throw new Error(`unknown option ${word} for vault exec (put child options after --).`);
    }
    if (name !== undefined) {
      throw new Error(`unexpected argument ${JSON.stringify(word)} before --.`);
    }
    name = word;
  }

  if (name === undefined) {
    throw new Error('vault exec requires a binding <name> before --.');
  }
  if (!isBindingName(name)) {
    throw new Error(`${JSON.stringify(name)} is not a valid binding name.`);
  }

  return {
    name,
    envs,
    clearEnv,
    program,
    args,
  };
};

/**
 * Resolve every requested secret into an env map after checking bindings
 * fail-closed against `vault.bindings.json` (plus implied own row secrets
 * `host:<list>/<row>/<VAR>` for `<list>:<row>` labels). Never returns or logs
 * raw values on error.
 *
 * When `config.json` enables a plugin declaring the `vault` port, loads ONLY
 * that plugin (requiring `offlineVault: true` in its manifest) and never falls
 * back silently to `vault.json`. Closes the plugin's handles before returning
 * so the child runs with no extra plugin resources held open.
 */
export const resolveVaultExecEnv = async (
  parsed: ParsedVaultExec,
  options: VaultExecOptions = {},
): Promise<NodeJS.ProcessEnv> => {
  const base = parsed.clearEnv ? {} : { ...(options.baseEnv ?? process.env) };
  if (parsed.envs.length === 0) return base;

  const bindings = fileVaultBindings({ file: options.bindingsFile ?? vaultBindingsPath() });
  for (const { ref } of parsed.envs) {
    if (!impliedOwnSecret(parsed.name, ref) && !(await bindings.allows(parsed.name, ref))) {
      throw new Error(`vault exec: ${parsed.name} is not bound to ${ref}.`);
    }
  }

  let vault: Vault;
  let closePlugin: (() => Promise<void>) | undefined;
  if (options.vaultFile !== undefined && options.configFile === undefined) {
    vault = fileVault({ file: options.vaultFile });
  }
  else {
    const loaded = loadConfig(options.configFile);
    const cfgDir = options.configDir
      ?? (options.configFile === undefined ? defaultConfigDir() : dirname(options.configFile));
    const offline = await loadOfflineVault(loaded.values.plugins ?? [], {
      configDir: cfgDir,
      cwd: options.cwd ?? process.cwd(),
      ...(loaded.values.pluginEntryOutside === undefined ? {} : { entryOutside: loaded.values.pluginEntryOutside }),
    });
    if (offline.kind === 'plugin') {
      vault = offline.vault;
      closePlugin = offline.close;
    }
    else {
      vault = fileVault({ file: options.vaultFile ?? vaultPath() });
    }
  }

  const injected: Record<string, string> = {};
  try {
    for (const { key, ref } of parsed.envs) {
      const value = await vault.get(ref);
      if (value === undefined) {
        throw new Error(`vault exec: the vault holds no ${ref}.`);
      }
      injected[key] = value;
    }
  }
  finally {
    if (closePlugin !== undefined) await closePlugin();
  }

  return { ...base, ...injected };
};

/**
 * Execute `ahpd vault exec <argv...>`.
 *
 * Errors before spawn write one message to stderr and answer exit code 1
 * without launching the child. Otherwise spawns directly with `shell: false`,
 * forwards termination signals, and resolves with the child's exit code or
 * terminating signal.
 */
export const runVaultExec = async (
  argv: readonly string[],
  options: VaultExecOptions = {},
): Promise<VaultExecResult> => {
  const err = options.stderr ?? ((line: string) => { process.stderr.write(`${line}\n`); });
  let parsed: ParsedVaultExec;
  let env: NodeJS.ProcessEnv;
  try {
    parsed = parseVaultExec(argv);
    env = await resolveVaultExecEnv(parsed, options);
  }
  catch (error: unknown) {
    err(error instanceof Error ? error.message : String(error));
    return { code: 1 };
  }

  return await new Promise<VaultExecResult>((resolve) => {
    const child = spawn(parsed.program, parsed.args, {
      env,
      stdio: options.stdio ?? 'inherit',
      shell: false,
    });

    // In an interactive terminal the TTY driver already delivers SIGINT to the
    // child's process group, so hold a no-op SIGINT listener on the wrapper
    // (avoiding both duplicate delivery and early wrapper termination) while
    // forwarding SIGTERM and SIGHUP.
    const onTty = process.stdin.isTTY === true;
    const forwarded: NodeJS.Signals[] = onTty ? ['SIGTERM', 'SIGHUP'] : ['SIGTERM', 'SIGINT', 'SIGHUP'];
    const forward = (signal: NodeJS.Signals): void => {
      if (child.pid !== undefined) {
        try { child.kill(signal); }
        catch { /* child may have already exited */ }
      }
    };
    const handlers: (readonly [NodeJS.Signals, () => void])[] = forwarded.map((sig) => {
      const fn = () => { forward(sig); };
      process.on(sig, fn);
      return [sig, fn] as const;
    });
    if (onTty) {
      const ignore = (): void => {};
      process.on('SIGINT', ignore);
      handlers.push(['SIGINT', ignore]);
    }
    const cleanup = (): void => {
      for (const [sig, fn] of handlers) process.off(sig, fn);
    };

    child.once('error', (error: NodeJS.ErrnoException) => {
      cleanup();
      err(`vault exec: could not start ${parsed.program}: ${error.message}`);
      resolve({ code: error.code === 'ENOENT' ? 127 : 1 });
    });

    child.once('exit', (code, signal) => {
      cleanup();
      if (signal !== null) {
        const num = (osConstants.signals as Record<string, number | undefined>)[signal];
        resolve({ code: num === undefined ? 128 : 128 + num, signal });
      }
      else {
        resolve({ code: code ?? 0 });
      }
    });
  });
};
