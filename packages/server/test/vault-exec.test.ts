import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseVaultExec, runVaultExec, wantsVaultExecHelp } from '../src/commands/vaultexec.js';
import { fileVault, fileVaultBindings } from '../src/vault.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let vaultFile: string;
let bindingsFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-vault-exec-'));
  vaultFile = join(dir, 'vault.json');
  bindingsFile = join(dir, 'vault.bindings.json');
});

afterEach(() => {
  clearFolder(dir);
});

describe('parseVaultExec and wantsVaultExecHelp', () => {
  it('parses binding name, repeatable --env, --clear-env, and child argv after --', () => {
    const parsed = parseVaultExec([
      'web',
      '--env', 'DB_PASS=host:web-db',
      '--env=API_KEY=team:core/api',
      '--clear-env',
      '--',
      '/usr/bin/node', 'server.js', '--json', '--help', '--remote', 'http://example',
    ]);
    expect(parsed).toEqual({
      name: 'web',
      envs: [
        { key: 'DB_PASS', ref: 'host:web-db' },
        { key: 'API_KEY', ref: 'team:core/api' },
      ],
      clearEnv: true,
      program: '/usr/bin/node',
      args: ['server.js', '--json', '--help', '--remote', 'http://example'],
    });
  });

  it('detects --help only before -- so child --help flags pass through', () => {
    expect(wantsVaultExecHelp(['--help'])).toBe(true);
    expect(wantsVaultExecHelp(['web', '-h', '--', 'node'])).toBe(true);
    expect(wantsVaultExecHelp(['web', '--', 'node', '--help'])).toBe(false);
    expect(wantsVaultExecHelp(['web', '--', 'node', '-h'])).toBe(false);
  });

  it('rejects malformed flags, missing --, bad env keys, bad refs and duplicate keys', () => {
    expect(() => parseVaultExec(['web'])).toThrow(/requires --/);
    expect(() => parseVaultExec(['web', '--'])).toThrow(/requires a program/);
    expect(() => parseVaultExec(['--', 'node'])).toThrow(/requires a binding <name>/);
    expect(() => parseVaultExec(['bad/name', '--', 'node'])).toThrow(/valid binding name/);
    expect(() => parseVaultExec(['web', '--env', 'BAD', '--', 'node'])).toThrow(/KEY=<secret-ref>/);
    expect(() => parseVaultExec(['web', '--env', '1BAD=host:x', '--', 'node'])).toThrow(/valid environment variable/);
    expect(() => parseVaultExec(['web', '--env', 'K=plain', '--', 'node'])).toThrow(/host:<name>/);
    expect(() => parseVaultExec(['web', '--env', 'K=host:a', '--env', 'K=host:b', '--', 'node'])).toThrow(/duplicate --env/);
    expect(() => parseVaultExec(['web', '--set', 'A=1', '--', 'node'])).toThrow(/unknown option --set/);
    expect(() => parseVaultExec(['web', '--vault', '/tmp/other.json', '--', 'node'])).toThrow(/unknown option --vault/);
  });
});

describe('runVaultExec', () => {
  it('injects bound secrets into child env only, never argv, never invokes a shell, and propagates exit codes', async () => {
    const secret = 's3cr3t-value-xyz';
    await fileVault({ file: vaultFile }).set('host:web-db', secret);
    await fileVaultBindings({ file: bindingsFile }).bind('web', 'host:web-db');

    const outFile = join(dir, 'captured.json');
    const script = [
      'const fs = require("node:fs");',
      'fs.writeFileSync(process.argv[1], JSON.stringify({',
      '  db: process.env.DB_PASS,',
      '  inherited: process.env.INHERITED_VAR,',
      '  argv: process.argv.slice(2),',
      '}));',
      'process.exit(Number(process.argv[2]));',
    ].join('\n');

    const errors: string[] = [];
    const result = await runVaultExec(
      ['web', '--env', 'DB_PASS=host:web-db', '--', process.execPath, '-e', script, outFile, '0', '$(echo not-a-shell); echo nope'],
      { vaultFile, bindingsFile, baseEnv: { INHERITED_VAR: 'kept', DB_PASS: 'parent-overridden' }, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );

    expect(errors).toEqual([]);
    expect(result).toEqual({ code: 0 });
    const captured = JSON.parse(readFileSync(outFile, 'utf8')) as { db: string; inherited: string; argv: string[] };
    expect(captured.db).toBe(secret);
    expect(captured.inherited).toBe('kept');
    // Literal shell metacharacters were passed directly in argv with no shell expansion, and no secret appeared in argv.
    expect(captured.argv).toEqual(['0', '$(echo not-a-shell); echo nope']);
    expect(JSON.stringify(captured.argv)).not.toContain(secret);

    // Non-zero exit code propagates verbatim.
    const failed = await runVaultExec(
      ['web', '--env', 'DB_PASS=host:web-db', '--', process.execPath, '-e', script, outFile, '42'],
      { vaultFile, bindingsFile, baseEnv: {}, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );
    expect(failed).toEqual({ code: 42 });
  });

  it('refuses unbound secrets and missing secrets fail-closed without spawning the child', async () => {
    const secret = 'billing-stripe-secret-999';
    await fileVault({ file: vaultFile }).set('host:billing', secret);
    await fileVaultBindings({ file: bindingsFile }).bind('web', 'host:web-db');

    const marker = join(dir, 'ran.txt');
    const touchScript = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");`;

    // Unbound secret refused.
    const unboundErrors: string[] = [];
    const unbound = await runVaultExec(
      ['web', '--env', 'STRIPE=host:billing', '--', process.execPath, '-e', touchScript],
      { vaultFile, bindingsFile, stderr: (line) => { unboundErrors.push(line); }, stdio: 'pipe' },
    );
    expect(unbound).toEqual({ code: 1 });
    expect(unboundErrors.join('\n')).toMatch(/web is not bound to host:billing/);
    expect(unboundErrors.join('\n')).not.toContain(secret);
    expect(() => readFileSync(marker)).toThrow();

    // Bound secret that is not yet set in vault.json is refused.
    const missingErrors: string[] = [];
    const missing = await runVaultExec(
      ['web', '--env', 'DB=host:web-db', '--', process.execPath, '-e', touchScript],
      { vaultFile, bindingsFile, stderr: (line) => { missingErrors.push(line); }, stdio: 'pipe' },
    );
    expect(missing).toEqual({ code: 1 });
    expect(missingErrors.join('\n')).toMatch(/vault holds no host:web-db/);
    expect(() => readFileSync(marker)).toThrow();
  });

  it('supports --clear-env and fails closed on corrupt vault.bindings.json', async () => {
    await fileVault({ file: vaultFile }).set('host:web-db', 'bound-secret');
    await fileVaultBindings({ file: bindingsFile }).bind('web', 'host:web-db');
    const outFile = join(dir, 'cleared-out.json');
    const script = 'require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ db: process.env.DB_PASS, leaked: process.env.PARENT_ONLY ?? null }));';

    const errors: string[] = [];
    const result = await runVaultExec(
      ['web', '--clear-env', '--env', 'DB_PASS=host:web-db', '--', process.execPath, '-e', script, outFile],
      { vaultFile, bindingsFile, baseEnv: { PARENT_ONLY: 'should-be-cleared' }, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );
    expect(errors).toEqual([]);
    expect(result).toEqual({ code: 0 });
    expect(JSON.parse(readFileSync(outFile, 'utf8'))).toEqual({ db: 'bound-secret', leaked: null });

    // Corrupt vault.bindings.json fails closed without leaking content.
    writeFileSync(bindingsFile, 'corrupt-bindings-json');
    const corruptErrors: string[] = [];
    const corrupt = await runVaultExec(
      ['web', '--env', 'DB=host:web-db', '--', process.execPath, '-e', 'process.exit(0)'],
      { vaultFile, bindingsFile, stderr: (line) => { corruptErrors.push(line); }, stdio: 'pipe' },
    );
    expect(corrupt).toEqual({ code: 1 });
    expect(corruptErrors.join('\n')).toMatch(/not vault bindings/);
  });

  it('returns exit code 127 when the target binary does not exist', async () => {
    const errors: string[] = [];
    const result = await runVaultExec(
      ['web', '--', join(dir, 'no-such-binary-xyz')],
      { vaultFile, bindingsFile, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );
    expect(result).toEqual({ code: 127 });
    expect(errors.join('\n')).toMatch(/could not start/);
  });
});
