import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loggerOf, pluginHost, sdkVersion } from '@ahpd/sdk';
import type { LoaderContext } from '@ahpd/sdk';
import {
  createDeployStore,
  executeDeploy,
  gitRepoAllowed,
  normalizeDeployOptions,
  parseDeployDeclaration,
  runStepProcess,
  safeUntar,
} from '../src/index.js';
import type { PipelineDeps, TargetServiceInfo } from '../src/index.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-deploy-strat-'));
});

afterEach(() => {
  clearFolder(dir);
});

const makeTarEntry = (name: string, content: string, typeFlag = '0', linkName = ''): Buffer => {
  const data = typeFlag === '0' ? Buffer.from(content, 'utf8') : Buffer.alloc(0);
  const hdr = Buffer.alloc(512, 0);
  hdr.write(name, 0, Math.min(name.length, 100), 'utf8');
  hdr.write('0000644\0', 100, 8, 'ascii');
  hdr.write('0000000\0', 108, 8, 'ascii');
  hdr.write('0000000\0', 116, 8, 'ascii');
  hdr.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
  hdr.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136, 12, 'ascii');
  hdr.fill(0x20, 148, 156);
  hdr.write(typeFlag, 156, 1, 'ascii');
  if (linkName !== '') hdr.write(linkName, 157, Math.min(linkName.length, 100), 'utf8');
  hdr.write('ustar\0', 257, 6, 'ascii');
  hdr.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += hdr[i]!;
  hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  const pad = (512 - (data.length % 512)) % 512;
  return Buffer.concat([hdr, data, ...(pad > 0 ? [Buffer.alloc(pad, 0)] : [])]);
};

const wrapTar = (entries: Buffer[], gzip = true): Buffer => {
  const raw = Buffer.concat([...entries, Buffer.alloc(1024, 0)]);
  return gzip ? gzipSync(raw) : raw;
};

const fakeHost = () => {
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'stratbox',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
  };
  return pluginHost('deploy', ctx).host;
};

it('safeUntar unpacks valid tar/tar.gz and refuses traversal, absolute paths, symlinks, hardlinks, and special files', () => {
  const okDest = join(dir, 'ok');
  const okArchive = wrapTar([
    makeTarEntry('bin/app.js', 'console.log("hi");\n'),
    makeTarEntry('README.md', 'hello\n'),
  ]);
  const files = safeUntar(okArchive, okDest);
  expect(files.sort()).toEqual(['README.md', 'bin/app.js']);
  expect(readFileSync(join(okDest, 'bin/app.js'), 'utf8')).toBe('console.log("hi");\n');

  const badCases: [string, Buffer][] = [
    ['dot-dot traversal', wrapTar([makeTarEntry('../escape.txt', 'pwn')])],
    ['nested dot-dot', wrapTar([makeTarEntry('sub/../../escape.txt', 'pwn')])],
    ['absolute path', wrapTar([makeTarEntry('/etc/evil', 'pwn')])],
    ['backslash path', wrapTar([makeTarEntry('a\\..\\b', 'pwn')])],
    ['symlink', wrapTar([makeTarEntry('link', '', '2', '/etc/passwd')])],
    ['hardlink', wrapTar([makeTarEntry('hard', '', '1', '/etc/passwd')])],
    ['fifo special file', wrapTar([makeTarEntry('pipe', '', '6')])],
  ];
  for (const [label, archive] of badCases) {
    const dest = join(dir, `bad-${label.replace(/\s+/gu, '-')}`);
    expect(() => safeUntar(archive, dest), label).toThrow();
    expect(existsSync(dest), `${label} must not write files before failing`).toBe(false);
  }
});

it('runs full git strategy (bare object store + worktree + build + beforeSwitch + vault exec + check) and blocks option injection', async () => {
  const repoDir = join(dir, 'origin-repo');
  mkdirSync(repoDir, { recursive: true });
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Softov',
    GIT_AUTHOR_EMAIL: 'lfs@softov.dev',
    GIT_COMMITTER_NAME: 'Softov',
    GIT_COMMITTER_EMAIL: 'lfs@softov.dev',
  };
  gitSync(['init', '-b', 'main'], { cwd: repoDir, env: gitEnv });
  writeFileSync(join(repoDir, 'app.txt'), 'release-one\n');
  gitSync(['add', 'app.txt'], { cwd: repoDir, env: gitEnv });
  gitSync(['commit', '-m', 'v1'], { cwd: repoDir, env: gitEnv });
  gitSync(['tag', 'v1.0.0'], { cwd: repoDir, env: gitEnv });
  const sha1 = gitSync(['rev-parse', 'HEAD'], { cwd: repoDir }).trim();

  // Create a mock `vaultExecBin` script that verifies argv format and injects a test secret into child env.
  const vaultSpyLog = join(dir, 'vault-spy.json');
  const mockVaultBin = join(dir, 'mock-ahpd.mjs');
  writeFileSync(
    mockVaultBin,
    `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync(${JSON.stringify(vaultSpyLog)}, JSON.stringify(args));
const sep = args.indexOf('--');
const prog = args[sep + 1];
const progArgs = args.slice(sep + 2);
const res = spawnSync(prog, progArgs, {
  stdio: 'inherit',
  env: { ...process.env, DB_SECRET: 'super-secret-value-xyz' },
});
process.exit(res.status ?? 1);
`,
    { mode: 0o755 },
  );
  chmodSync(mockVaultBin, 0o755);

  const options = normalizeDeployOptions(fakeHost(), {
    stateDir: dir,
    allowedUsers: ['ahpduser'],
    passEnv: ['PATH', 'HOME', 'ALLOWED_VAR'],
    git: { allowedRepos: [repoDir] },
  });
  const store = createDeployStore(dir);
  const restarts: string[] = [];

  const serviceInfo: TargetServiceInfo = {
    name: 'webapp',
    kind: 'systemd',
    record: {
      name: 'webapp',
      deploy: {
        strategy: 'git',
        repo: repoDir,
        build: {
          argv: [
            process.execPath,
            '-e',
            'import("node:fs").then(fs => fs.writeFileSync("built.json", JSON.stringify({ allowed: process.env.ALLOWED_VAR ?? null, leaked: process.env.HOST_SECRET_LEAK ?? null, svc: process.env.AHPD_SERVICE })))',
          ],
        },
        beforeSwitch: {
          argv: [
            process.execPath,
            '-e',
            'import("node:fs").then(fs => { console.log("saw=" + process.env.ALLOWED_VAR); fs.writeFileSync("migrated.txt", process.env.DB_SECRET ?? "missing"); })',
          ],
          env: { DB_SECRET: { $secret: 'host:db_url' } },
        },
        check: {
          kind: 'exec',
          argv: [process.execPath, '-e', 'import("node:fs").then(fs => process.exit(fs.existsSync("built.json") ? 0 : 1))'],
          retries: 1,
        },
      },
    },
  };

  const deps: PipelineDeps = {
    options,
    store,
    currentOsUser: 'ahpduser',
    gitBin: 'git',
    vaultExecBin: [process.execPath, mockVaultBin],
    baseEnv: { ...process.env, ALLOWED_VAR: 'secret-pass-value-99', HOST_SECRET_LEAK: 'must-not-reach-step' },
    fetchImpl: fetch,
    readService: async () => serviceInfo,
    restartService: async (s, verb) => { restarts.push(`${verb}:${s.name}`); },
    ensureInstance: () => {},
    onDeploymentChanged: () => {},
    onReleaseChanged: () => {},
    emitTrigger: () => {},
  };

  // Option injection in version (`--upload-pack=...`) is refused.
  await expect(executeDeploy(deps, 'webapp', '--upload-pack=evil', undefined)).rejects.toThrow(/must not start with "-"/);

  // Full deploy succeeds!
  const dep = await executeDeploy(deps, 'webapp', 'v1.0.0', undefined);
  expect(dep.outcome).toBe('switched, checked');
  expect(dep.versionResolved).toBe(sha1);
  expect(restarts).toEqual(['restart:webapp']);

  const currentTarget = readlinkSync(join(dir, 'deploy', 'webapp', 'current'));
  const releaseDir = resolve(join(dir, 'deploy', 'webapp'), currentTarget);
  expect(readFileSync(join(releaseDir, 'app.txt'), 'utf8').trim()).toBe('release-one');

  // Verify env isolation: ALLOWED_VAR passed, HOST_SECRET_LEAK stripped!
  const built = JSON.parse(readFileSync(join(releaseDir, 'built.json'), 'utf8')) as Record<string, string | null>;
  expect(built).toEqual({ allowed: 'secret-pass-value-99', leaked: null, svc: 'webapp' });

  // Verify `beforeSwitch` invoked `vault exec service:webapp --env DB_SECRET=host:db_url -- ...`!
  const vaultArgs = JSON.parse(readFileSync(vaultSpyLog, 'utf8')) as string[];
  expect(vaultArgs.slice(0, 6)).toEqual(['vault', 'exec', 'service:webapp', '--env', 'DB_SECRET=host:db_url', '--']);
  expect(readFileSync(join(releaseDir, 'migrated.txt'), 'utf8')).toBe('super-secret-value-xyz');

  // Verify custom passEnv value was scrubbed from `deploy.log`!
  const logText = readFileSync(join(dir, 'deploy', 'webapp', 'deploy.log'), 'utf8');
  expect(logText).not.toContain('secret-pass-value-99');
  expect(logText).toContain('[REDACTED]');
});

it('refuses http: and file: artifact URLs and SHA-256 mismatches', async () => {
  expect(() => normalizeDeployOptions(fakeHost(), {
    artifact: { allowedSources: ['http://insecure.example.com/'] },
  })).toThrow(/must use https:/);

  expect(() => normalizeDeployOptions(fakeHost(), {
    artifact: { allowedSources: ['file:///tmp/'] },
  })).toThrow(/must use https:/);

  const tar = wrapTar([makeTarEntry('ok.txt', 'data')]);
  const wrongSha = createHash('sha256').update('other').digest('hex');

  const options = normalizeDeployOptions(fakeHost(), {
    stateDir: dir,
    allowedUsers: ['ahpduser'],
    artifact: { allowedSources: ['https://cdn.example.com/releases/'] },
  });
  const store = createDeployStore(dir);
  const makeDeps = (source: string, checksum: string): PipelineDeps => ({
    options,
    store,
    currentOsUser: 'ahpduser',
    gitBin: 'git',
    vaultExecBin: 'ahpd',
    fetchImpl: async () => new Response(tar, { status: 200 }),
    readService: async () => ({
      name: 'svc',
      kind: 'systemd',
      record: { name: 'svc', deploy: { strategy: 'artifact', source, checksum } },
    }),
    restartService: async () => {},
    ensureInstance: () => {},
    onDeploymentChanged: () => {},
    onReleaseChanged: () => {},
    emitTrigger: () => {},
  });

  await expect(executeDeploy(makeDeps('http://cdn.example.com/releases/{version}.tar.gz', wrongSha), 'svc', '1.0', undefined))
    .rejects.toThrow(/must use https:/);
  await expect(executeDeploy(makeDeps('https://evil.example.com/releases/{version}.tar.gz', wrongSha), 'svc', '1.0', undefined))
    .rejects.toThrow(/not allowed by artifact\.allowedSources/);
  await expect(executeDeploy(makeDeps('https://cdn.example.com/releases/{version}.tar.gz', wrongSha), 'svc', '1.0', undefined))
    .rejects.toThrow(/SHA-256 mismatch/);
});

it('kills the entire detached process group on timeout (including spawned grandchildren)', async () => {
  if (process.platform === 'win32') return;
  const pidFile = join(dir, 'grandchild.pid');
  const logFile = join(dir, 'deploy.log');
  const scriptFile = join(dir, 'spawn-grandchild.mjs');
  writeFileSync(
    scriptFile,
    `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const gc = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(gc.pid));
setTimeout(() => {}, 60000);
`,
  );
  const res = await runStepProcess({
    service: 'svc',
    stepName: 'build',
    argv: [process.execPath, scriptFile],
    cwd: dir,
    logFile,
    passEnv: ['PATH'],
    timeoutMs: 800,
  });
  expect(res.timedOut).toBe(true);
  await new Promise((r) => setTimeout(r, 250));

  const gcPid = Number(readFileSync(pidFile, 'utf8').trim());
  expect(Number.isInteger(gcPid) && gcPid > 0).toBe(true);
  // Confirm grandchild was killed along with the process group (either gone/ESRCH or zombie Z in a PID namespace).
  let stillRunning = true;
  try {
    process.kill(gcPid, 0);
    if (existsSync(`/proc/${String(gcPid)}/stat`)) {
      const stat = readFileSync(`/proc/${String(gcPid)}/stat`, 'utf8');
      const afterParen = stat.slice(stat.lastIndexOf(')') + 2);
      if (afterParen.startsWith('Z')) stillRunning = false;
    }
  } catch {
    stillRunning = false;
  }
  expect(stillRunning).toBe(false);
});

it('refuses empty, dot, dot-dot, and percent-encoded repo path segments in git.allowedRepos and deploy.repo', () => {
  const allowed = ['https://github.com/acme'];

  // Valid nested repos stay allowed.
  expect(gitRepoAllowed('https://github.com/acme/web', allowed)).toBe(true);
  expect(gitRepoAllowed('https://github.com/acme/team/nested-service.git', allowed)).toBe(true);
  expect(gitRepoAllowed('https://github.com/acme', allowed)).toBe(true);
  expect(gitRepoAllowed('https://github.com/acme/web', ['https://github.com/acme/'])).toBe(true);

  // Path traversal, empty segments, trailing dot, and percent-encoded forms are refused.
  const badRepos = [
    'https://github.com/acme/../other/repo',
    'https://github.com/acme/%2e%2e/other/repo',
    'https://github.com/acme/%2E%2E/other/repo',
    'https://github.com/acme/.%2e/other/repo',
    'https://github.com/acme/%2e/repo',
    'https://github.com/acme/repo%2f..%2fother',
    'https://github.com/acme/repo%2Fother',
    'https://github.com/acme/.',
    'https://github.com/acme/web/.',
    'https://github.com/acme/web/./app',
    'https://github.com/acme//web',
    'https://github.com/acme/web//',
    'https://github.com/acme/web/%ZZ',
    'https://github.com/acme\\..\\other',
  ];
  const opts = normalizeDeployOptions(fakeHost(), { git: { allowedRepos: allowed } });
  for (const bad of badRepos) {
    expect(gitRepoAllowed(bad, allowed), `gitRepoAllowed must refuse ${bad}`).toBe(false);
    expect(
      () => parseDeployDeclaration({ strategy: 'git', repo: bad }, opts),
      `parseDeployDeclaration must refuse ${bad}`,
    ).toThrow();
  }

  // The same segment rules apply to `git.allowedRepos` entries at plugin load.
  for (const bad of badRepos) {
    expect(
      () => normalizeDeployOptions(fakeHost(), { git: { allowedRepos: [bad] } }),
      `normalizeDeployOptions must refuse allowedRepos entry ${bad}`,
    ).toThrow();
  }
});
