import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseVaultExec, runVaultExec, wantsVaultExecHelp } from '../src/commands/vaultexec.js';
import { fileVault, fileVaultBindings, impliedOwnSecret, isBindingName, ownBindingOfSecret } from '../src/vault.js';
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
    expect(() => parseVaultExec(['deploy:/web', '--', 'node'])).toThrow(/valid binding name/);
    expect(() => parseVaultExec(['deploy:staging/', '--', 'node'])).toThrow(/valid binding name/);
    expect(() => parseVaultExec(['deploy:staging//web', '--', 'node'])).toThrow(/valid binding name/);
    expect(() => parseVaultExec(['deploy:staging/..', '--', 'node'])).toThrow(/valid binding name/);
    expect(() => parseVaultExec(['deploy:a/b/c', '--', 'node'])).toThrow(/valid binding name/);
    expect(parseVaultExec(['deploy:staging/web', '--', 'node']).name).toBe('deploy:staging/web');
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

  it('implies own row secrets host:<list>/<row>/<VAR> for plain and instance labels without bind lines', async () => {
    expect(isBindingName('service:web')).toBe(true);
    expect(isBindingName('deploy:staging/web')).toBe(true);
    expect(isBindingName('bad/name')).toBe(false);

    expect(impliedOwnSecret('service:web', 'host:service/web/API_KEY')).toBe(true);
    expect(impliedOwnSecret('service:web', 'host:service/other/API_KEY')).toBe(false);
    expect(impliedOwnSecret('service:web', 'host:service/web/nested/API_KEY')).toBe(false);
    expect(impliedOwnSecret('service:web', 'host:db_url')).toBe(false);
    expect(impliedOwnSecret('web', 'host:web/API_KEY')).toBe(false);
    expect(impliedOwnSecret('deploy:staging/web', 'host:deploy/staging/web/TOKEN')).toBe(true);
    expect(impliedOwnSecret('deploy:staging/web', 'host:deploy/production/web/TOKEN')).toBe(false);
    // Single-segment `<VAR>` prevents `deploy:staging` from matching instance row `deploy/staging/web`.
    expect(impliedOwnSecret('deploy:staging', 'host:deploy/staging/web/TOKEN')).toBe(false);
    expect(impliedOwnSecret('custom:eu/api', 'host:custom/eu/api/SECRET')).toBe(true);

    expect(ownBindingOfSecret('host:service/web/API_KEY')).toBe('service:web');
    expect(ownBindingOfSecret('host:deploy/staging/web/TOKEN')).toBe('deploy:staging/web');
    expect(ownBindingOfSecret('host:db_url')).toBeUndefined();
    expect(ownBindingOfSecret('team:core/service/web/API_KEY')).toBeUndefined();

    const store = fileVault({ file: vaultFile });
    await store.set('host:service/web/API_KEY', 'own-web-secret');
    await store.set('host:service/other/API_KEY', 'other-web-secret');
    await store.set('host:db_url', 'shared-db-secret');
    await store.set('host:deploy/staging/web/TOKEN', 'staging-deploy-token');
    await fileVaultBindings({ file: bindingsFile }).bind('service:web', 'host:db_url');

    const outFile = join(dir, 'own-captured.json');
    const captureScript = 'require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ own: process.env.OWN, shared: process.env.SHARED ?? null }));';

    // `service:web` reads its own secret with no bind line AND its explicitly bound shared secret.
    const errors: string[] = [];
    const ok = await runVaultExec(
      ['service:web', '--env', 'OWN=host:service/web/API_KEY', '--env', 'SHARED=host:db_url', '--', process.execPath, '-e', captureScript, outFile],
      { vaultFile, bindingsFile, baseEnv: {}, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );
    expect(errors).toEqual([]);
    expect(ok).toEqual({ code: 0 });
    expect(JSON.parse(readFileSync(outFile, 'utf8'))).toEqual({ own: 'own-web-secret', shared: 'shared-db-secret' });

    // `deploy:staging/web` reads its own secret with no vault.bindings.json entry at all.
    const outInstance = join(dir, 'inst-captured.json');
    const instOk = await runVaultExec(
      ['deploy:staging/web', '--env', 'OWN=host:deploy/staging/web/TOKEN', '--', process.execPath, '-e', captureScript, outInstance],
      { vaultFile, bindingsFile, baseEnv: {}, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );
    expect(errors).toEqual([]);
    expect(instOk).toEqual({ code: 0 });
    expect(JSON.parse(readFileSync(outInstance, 'utf8'))).toEqual({ own: 'staging-deploy-token', shared: null });

    // Cross-row own secret and prefix-overlap (`deploy:staging` -> `deploy/staging/web/TOKEN`) are refused.
    const crossErr: string[] = [];
    expect(await runVaultExec(
      ['service:web', '--env', 'OWN=host:service/other/API_KEY', '--', process.execPath, '-e', 'process.exit(0)'],
      { vaultFile, bindingsFile, stderr: (line) => { crossErr.push(line); }, stdio: 'pipe' },
    )).toEqual({ code: 1 });
    expect(crossErr.join('\n')).toMatch(/service:web is not bound to host:service\/other\/API_KEY/);

    const prefixErr: string[] = [];
    expect(await runVaultExec(
      ['deploy:staging', '--env', 'OWN=host:deploy/staging/web/TOKEN', '--', process.execPath, '-e', 'process.exit(0)'],
      { vaultFile, bindingsFile, stderr: (line) => { prefixErr.push(line); }, stdio: 'pipe' },
    )).toEqual({ code: 1 });
    expect(prefixErr.join('\n')).toMatch(/deploy:staging is not bound to host:deploy\/staging\/web\/TOKEN/);
  });

  it('excludes host record subjects (connector, agent, tunnel) from implied own secrets until explicitly bound', async () => {
    const cases = [
      { label: 'connector:github', secret: 'host:connector/github/token', value: 'ghp_secret_1' },
      { label: 'agent:claude', secret: 'host:agent/claude/env.API_KEY', value: 'sk_agent_2' },
      { label: 'tunnel:dev', secret: 'host:tunnel/dev/token', value: 'tun_secret_3' },
    ];

    const store = fileVault({ file: vaultFile });
    const bindings = fileVaultBindings({ file: bindingsFile });
    const captureScript = 'require("node:fs").writeFileSync(process.argv[1], process.env.VAL ?? "");';

    for (const { label, secret, value } of cases) {
      expect(impliedOwnSecret(label, secret)).toBe(false);
      expect(ownBindingOfSecret(secret)).toBeUndefined();
      await store.set(secret, value);

      // Refused unbound even though the label matches `<subject>:<id>`.
      const errs: string[] = [];
      expect(await runVaultExec(
        [label, '--env', `VAL=${secret}`, '--', process.execPath, '-e', 'process.exit(0)'],
        { vaultFile, bindingsFile, baseEnv: {}, stderr: (line) => { errs.push(line); }, stdio: 'pipe' },
      )).toEqual({ code: 1 });
      expect(errs.join('\n')).toContain(`${label} is not bound to ${secret}`);
      expect(errs.join('\n')).not.toContain(value);

      // Allowed once explicitly bound with `vault bind`.
      await bindings.bind(label, secret);
      const outFile = join(dir, `${label.replace(':', '-')}.txt`);
      const okErrs: string[] = [];
      expect(await runVaultExec(
        [label, '--env', `VAL=${secret}`, '--', process.execPath, '-e', captureScript, outFile],
        { vaultFile, bindingsFile, baseEnv: {}, stderr: (line) => { okErrs.push(line); }, stdio: 'pipe' },
      )).toEqual({ code: 0 });
      expect(okErrs).toEqual([]);
      expect(readFileSync(outFile, 'utf8')).toBe(value);
    }
  });

  it('loads only an offlineVault: true vault plugin from config.json, closes it before spawn, and never falls back to vault.json when undeclared', async () => {
    const configFile = join(dir, 'config.json');
    const unrelatedMarker = join(dir, 'unrelated-loaded.txt');
    const closedMarker = join(dir, 'vault-closed.txt');
    const outFile = join(dir, 'plugin-vault-out.json');

    // Also put a decoy secret in local vault.json to prove we never fall back silently to it.
    await fileVault({ file: vaultFile }).set('host:service/web/API_KEY', 'decoy-file-secret');

    // Unrelated enabled plugin that must NOT be imported by `vault exec`.
    const otherPlugin = join(dir, 'other-plugin.mjs');
    writeFileSync(otherPlugin, [
      'import { writeFileSync } from "node:fs";',
      `writeFileSync(${JSON.stringify(unrelatedMarker)}, "imported");`,
      'export const name = "other-plug";',
      'export function apply() {}',
    ].join('\n'));

    // Offline-capable vault plugin.
    const offlinePlugin = join(dir, 'offline-vault.mjs');
    writeFileSync(offlinePlugin, [
      'import { writeFileSync } from "node:fs";',
      'export const name = "offline-vault";',
      'export function apply(host) {',
      '  host.registerVault({',
      '    get: async (name) => (name === "host:service/web/API_KEY" ? "from-offline-plugin" : undefined),',
      '    set: async () => {},',
      '    delete: async () => false,',
      '    list: async () => ["host:service/web/API_KEY"],',
      '  }, "replace");',
      `  host.registerClose(() => { writeFileSync(${JSON.stringify(closedMarker)}, "closed"); });`,
      '}',
    ].join('\n'));

    writeFileSync(configFile, JSON.stringify({
      plugins: [
        { source: otherPlugin, id: 'other-plug', name: 'Other', version: '1.0.0', contracts: {} },
        { source: offlinePlugin, id: 'offline-vault', name: 'Offline Vault', version: '1.0.0', offlineVault: true, contracts: { ports: ['vault'], closers: ['offline vault closer'] } },
      ],
    }));

    const checkScript = [
      'const fs = require("node:fs");',
      `const closedBeforeSpawn = fs.existsSync(${JSON.stringify(closedMarker)});`,
      'fs.writeFileSync(process.argv[1], JSON.stringify({ val: process.env.API_KEY, closedBeforeSpawn }));',
    ].join('\n');

    const errors: string[] = [];
    const ok = await runVaultExec(
      ['service:web', '--env', 'API_KEY=host:service/web/API_KEY', '--', process.execPath, '-e', checkScript, outFile],
      { vaultFile, bindingsFile, configFile, configDir: dir, cwd: dir, baseEnv: {}, stderr: (line) => { errors.push(line); }, stdio: 'pipe' },
    );
    expect(errors).toEqual([]);
    expect(ok).toEqual({ code: 0 });
    expect(JSON.parse(readFileSync(outFile, 'utf8'))).toEqual({ val: 'from-offline-plugin', closedBeforeSpawn: true });
    expect(() => readFileSync(unrelatedMarker)).toThrow();

    // Without `offlineVault: true`, `vault exec` MUST refuse and NEVER fall back to local vault.json.
    writeFileSync(configFile, JSON.stringify({
      plugins: [
        { source: offlinePlugin, id: 'offline-vault', name: 'Online-Only Vault', version: '1.0.0', contracts: { ports: ['vault'] } },
      ],
    }));
    const refusedErrors: string[] = [];
    const refused = await runVaultExec(
      ['service:web', '--env', 'API_KEY=host:service/web/API_KEY', '--', process.execPath, '-e', 'process.exit(0)'],
      { vaultFile, bindingsFile, configFile, configDir: dir, cwd: dir, baseEnv: {}, stderr: (line) => { refusedErrors.push(line); }, stdio: 'pipe' },
    );
    expect(refused).toEqual({ code: 1 });
    expect(refusedErrors.join('\n')).toMatch(/does not declare offlineVault: true/);

    // Disabled vault plugin falls back cleanly to local vault.json.
    writeFileSync(configFile, JSON.stringify({
      plugins: [
        { source: offlinePlugin, enabled: false, id: 'offline-vault', name: 'Disabled Vault', version: '1.0.0', contracts: { ports: ['vault'] } },
      ],
    }));
    const fallbackOut = join(dir, 'fallback-out.json');
    const fallbackErr: string[] = [];
    const fallbackOk = await runVaultExec(
      ['service:web', '--env', 'API_KEY=host:service/web/API_KEY', '--', process.execPath, '-e', checkScript, fallbackOut],
      { vaultFile, bindingsFile, configFile, configDir: dir, cwd: dir, baseEnv: {}, stderr: (line) => { fallbackErr.push(line); }, stdio: 'pipe' },
    );
    expect(fallbackErr).toEqual([]);
    expect(fallbackOk).toEqual({ code: 0 });
    expect(JSON.parse(readFileSync(fallbackOut, 'utf8')).val).toBe('decoy-file-secret');
  });
});
