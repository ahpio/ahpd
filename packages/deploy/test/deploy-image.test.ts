import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  foldHostOptions,
  holds,
  invokeOperation,
  loggerOf,
  pluginHost,
  pluginOperationChannels,
  sdkVersion,
} from '@ahpd/sdk';
import type { Grant, LoaderContext, Principal, ServedChannel } from '@ahpd/sdk';
import {
  apply,
  createDeployStore,
  executeDeploy,
  executeRollback,
  imageRepoAllowed,
  normalizeDeployOptions,
  parseDeployDeclaration,
  readImageReleaseMetadata,
  validateImageRepo,
  validateImageVersion,
} from '../src/index.js';
import type { PipelineDeps, TargetServiceInfo } from '../src/index.js';
import { clearFolder } from '../../../tools/holders.ts';

let dir: string;
let closers: (() => Promise<void>)[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ahpd-deploy-image-'));
  closers = [];
});

afterEach(async () => {
  for (const fn of closers) await fn();
  closers = [];
  clearFolder(dir);
});

const SHA_V1 = '1111111111111111111111111111111111111111111111111111111111111111';
const SHA_V2 = '2222222222222222222222222222222222222222222222222222222222222222';
const SHA_V3 = '3333333333333333333333333333333333333333333333333333333333333333';
const SHA_V4 = '4444444444444444444444444444444444444444444444444444444444444444';

const fakeHost = () => {
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'imgbox',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
  };
  return pluginHost('deploy', ctx).host;
};

const user = (id: string, grants: string[]): Principal => {
  const held = new Set(grants);
  return { id, roles: [], can: (grant: Grant) => holds(held, grant) };
};

interface FakeRuntimeState {
  runtime: 'docker' | 'podman';
  rootless: boolean;
  /** Optional map of context name -> daemon endpoint URI for `docker context inspect`. */
  contextEndpoints?: Record<string, string>;
  /** Default daemon endpoint returned by `docker context inspect` when no currentContext is configured. */
  defaultEndpoint?: string;
  /** Optional map of endpoint URI -> rootless boolean (to test context vs default daemon divergence). */
  rootlessByEndpoint?: Record<string, boolean>;
  /** Map from pullRef (e.g. `ghcr.io/acme/web:v1` or `ghcr.io/acme/web@sha256:...`) to 64-hex digest. */
  remote: Record<string, string>;
  /** Require login for registry -> { username, password }. */
  requireAuth?: Record<string, { username: string; password: string }>;
  /** Local image refs/tags -> digest. */
  local: Record<string, string>;
  /** Logged invocations. */
  calls: {
    args: string[];
    dockerHost?: string;
    containerHost?: string;
    dockerConfig?: string;
    registryAuthFile?: string;
    home?: string;
    stdin?: string;
  }[];
  /** Fail pull for specific ref. */
  failPull?: string[];
}

/**
 * Create a cross-platform Node script that behaves like `docker` or `podman`
 * for `context inspect`, `info`, `login`, `pull`, `image inspect`, `tag`, and `image rm`.
 */
function createFakeRuntime(initial: Omit<FakeRuntimeState, 'calls' | 'local'> & { local?: Record<string, string> }) {
  const stateFile = join(dir, `fake-${initial.runtime}-state.json`);
  const scriptFile = join(dir, `fake-${initial.runtime}.cjs`);
  const state: FakeRuntimeState = {
    runtime: initial.runtime,
    rootless: initial.rootless,
    ...(initial.contextEndpoints === undefined ? {} : { contextEndpoints: initial.contextEndpoints }),
    defaultEndpoint: initial.defaultEndpoint ?? 'unix:///run/user/1000/docker.sock',
    ...(initial.rootlessByEndpoint === undefined ? {} : { rootlessByEndpoint: initial.rootlessByEndpoint }),
    remote: initial.remote,
    ...(initial.requireAuth === undefined ? {} : { requireAuth: initial.requireAuth }),
    local: initial.local ?? {},
    calls: [],
    ...(initial.failPull === undefined ? {} : { failPull: initial.failPull }),
  };
  writeFileSync(stateFile, JSON.stringify(state, null, 2));

  writeFileSync(
    scriptFile,
    `const fs = require('node:fs');
const path = require('node:path');
const stateFile = ${JSON.stringify(stateFile)};
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const args = process.argv.slice(2);
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
const dockerHost = process.env.DOCKER_HOST;
const containerHost = process.env.CONTAINER_HOST;
const dockerConfig = process.env.DOCKER_CONFIG;
const registryAuthFile = process.env.REGISTRY_AUTH_FILE;
const home = process.env.HOME;

let stdinText = '';
if (args[0] === 'login') {
  stdinText = fs.readFileSync(0, 'utf8');
}
state.calls.push({
  args,
  ...(dockerHost !== undefined ? { dockerHost } : {}),
  ...(containerHost !== undefined ? { containerHost } : {}),
  ...(dockerConfig !== undefined ? { dockerConfig } : {}),
  ...(registryAuthFile !== undefined ? { registryAuthFile } : {}),
  ...(home !== undefined ? { home } : {}),
  ...(stdinText ? { stdin: stdinText } : {}),
});
save();

const authStorePath = () => {
  if (state.runtime === 'podman' && registryAuthFile) return registryAuthFile;
  if (dockerConfig) return path.join(dockerConfig, 'config.json');
  if (home) return path.join(home, '.docker', 'config.json');
  return undefined;
};

const activeContextEndpoint = () => {
  const cfgPath = dockerConfig
    ? path.join(dockerConfig, 'config.json')
    : home
      ? path.join(home, '.docker', 'config.json')
      : undefined;
  if (cfgPath && fs.existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg && typeof cfg.currentContext === 'string' && state.contextEndpoints && state.contextEndpoints[cfg.currentContext]) {
        return state.contextEndpoints[cfg.currentContext];
      }
    } catch {}
  }
  return state.defaultEndpoint || 'unix:///var/run/docker.sock';
};

if (args[0] === 'context' && args[1] === 'inspect') {
  process.stdout.write(activeContextEndpoint() + '\\n');
  process.exit(0);
}

if (args[0] === 'info') {
  const effectiveEndpoint = dockerHost || activeContextEndpoint();
  const isRootless = state.rootlessByEndpoint && (effectiveEndpoint in state.rootlessByEndpoint)
    ? state.rootlessByEndpoint[effectiveEndpoint]
    : state.rootless;
  if (state.runtime === 'podman') {
    process.stdout.write(JSON.stringify(isRootless) + '\\n');
  } else {
    const opts = isRootless
      ? ['name=seccomp,profile=builtin', 'name=rootless']
      : ['name=seccomp,profile=builtin'];
    process.stdout.write(JSON.stringify(opts) + '\\n');
  }
  process.exit(0);
}

if (args[0] === 'login') {
  const userIdx = args.indexOf('--username');
  const username = userIdx >= 0 ? args[userIdx + 1] : '';
  const registry = args[args.length - 1];
  const password = stdinText.replace(/\\r?\\n$/, '');
  const expected = state.requireAuth && state.requireAuth[registry];
  if (expected && (expected.username !== username || expected.password !== password)) {
    process.stderr.write('unauthorized: bad credentials\\n');
    process.exit(1);
  }
  const fp = authStorePath();
  if (fp) {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const held = fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8')) : { auths: {} };
    held.auths = held.auths || {};
    held.auths[registry] = { username, password };
    fs.writeFileSync(fp, JSON.stringify(held));
  }
  process.stdout.write('Login Succeeded\\n');
  process.exit(0);
}

if (args[0] === 'pull') {
  const ref = args[1];
  if (state.failPull && state.failPull.includes(ref)) {
    process.stderr.write('pull failed for ' + ref + '\\n');
    process.exit(1);
  }
  const registry = ref.slice(0, ref.indexOf('/'));
  const expected = state.requireAuth && state.requireAuth[registry];
  if (expected) {
    const fp = authStorePath();
    const held = fp && fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8')) : { auths: {} };
    const cred = held.auths && held.auths[registry];
    if (!cred || cred.username !== expected.username || cred.password !== expected.password) {
      process.stderr.write('pull access denied for ' + ref + '\\n');
      process.exit(1);
    }
  }
  const sha = state.remote[ref];
  if (!sha) {
    process.stderr.write('manifest unknown: ' + ref + '\\n');
    process.exit(1);
  }
  const repo = ref.includes('@') ? ref.slice(0, ref.indexOf('@')) : ref.slice(0, ref.lastIndexOf(':'));
  state.local[ref] = sha;
  state.local[repo + '@sha256:' + sha] = sha;
  save();
  process.stdout.write('Pulled ' + ref + '\\n');
  process.exit(0);
}

if (args[0] === 'image' && args[1] === 'inspect') {
  const fmtIdx = args.indexOf('--format');
  const fmt = fmtIdx >= 0 ? args[fmtIdx + 1] : '';
  const ref = args[args.length - 1];
  const sha = state.local[ref];
  if (!sha) {
    process.stderr.write('No such image: ' + ref + '\\n');
    process.exit(1);
  }
  if (fmt.includes('RepoDigests')) {
    const repo = ref.includes('@') ? ref.slice(0, ref.indexOf('@')) : ref.slice(0, ref.lastIndexOf(':'));
    process.stdout.write(JSON.stringify([repo + '@sha256:' + sha]) + '\\n');
  } else {
    process.stdout.write('sha256:' + sha + '\\n');
  }
  process.exit(0);
}

if (args[0] === 'tag') {
  const src = args[1];
  const dst = args[2];
  const sha = state.local[src];
  if (!sha) {
    process.stderr.write('No such image: ' + src + '\\n');
    process.exit(1);
  }
  state.local[dst] = sha;
  save();
  process.exit(0);
}

if (args[0] === 'image' && args[1] === 'rm') {
  const target = args[2];
  if (!(target in state.local)) {
    process.stderr.write('No such image: ' + target + '\\n');
    process.exit(1);
  }
  delete state.local[target];
  save();
  process.stdout.write('Untagged: ' + target + '\\n');
  process.exit(0);
}

process.stderr.write('unsupported fake runtime command: ' + args.join(' ') + '\\n');
process.exit(1);
`,
  );

  return {
    bin: [process.execPath, scriptFile] as readonly string[],
    readState: (): FakeRuntimeState => JSON.parse(readFileSync(stateFile, 'utf8')) as FakeRuntimeState,
    mutateState: (fn: (s: FakeRuntimeState) => void): void => {
      const current = JSON.parse(readFileSync(stateFile, 'utf8')) as FakeRuntimeState;
      fn(current);
      writeFileSync(stateFile, JSON.stringify(current, null, 2));
    },
  };
}

/** Create a mock `ahpd vault exec` helper that verifies args and injects secret env values. */
function createMockVaultExec(secrets: Record<string, string>) {
  const spyFile = join(dir, 'vault-exec-spy.json');
  const scriptFile = join(dir, 'mock-vault-exec.cjs');
  writeFileSync(
    scriptFile,
    `const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const spyFile = ${JSON.stringify(spyFile)};
const secrets = ${JSON.stringify(secrets)};
const args = process.argv.slice(2);
const held = fs.existsSync(spyFile) ? JSON.parse(fs.readFileSync(spyFile, 'utf8')) : [];
held.push(args);
fs.writeFileSync(spyFile, JSON.stringify(held, null, 2));
const sep = args.indexOf('--');
const injected = {};
for (let i = 0; i < sep; i += 1) {
  if (args[i] === '--env' && i + 1 < sep) {
    const pair = args[++i];
    const eq = pair.indexOf('=');
    const key = pair.slice(0, eq);
    const ref = pair.slice(eq + 1);
    if (!(ref in secrets)) {
      process.stderr.write('unbound secret ' + ref + '\\n');
      process.exit(1);
    }
    injected[key] = secrets[ref];
  }
}
const prog = args[sep + 1];
const progArgs = args.slice(sep + 2);
const res = spawnSync(prog, progArgs, {
  stdio: 'inherit',
  env: { ...process.env, ...injected },
  shell: false,
});
process.exit(res.status ?? 1);
`,
  );
  return {
    bin: [process.execPath, scriptFile] as readonly string[],
    readCalls: (): string[][] => (existsSync(spyFile) ? JSON.parse(readFileSync(spyFile, 'utf8')) as string[][] : []),
  };
}

describe('OCI image validation, allowlist, and options', () => {
  it('validates fully-qualified OCI repositories and refuses short names, tags, digests, and traversal', () => {
    expect(validateImageRepo('ghcr.io/acme/web', 'deploy.image')).toBe('ghcr.io/acme/web');
    expect(validateImageRepo('docker.io/library/nginx', 'deploy.image')).toBe('docker.io/library/nginx');
    expect(validateImageRepo('localhost:5000/team/api', 'deploy.image')).toBe('localhost:5000/team/api');
    expect(validateImageRepo('ghcr.io/acme/', 'image.allowedImages', true)).toBe('ghcr.io/acme');

    const bad = [
      'nginx',
      'library/nginx',
      'acme/web',
      'ghcr.io/acme/web:v1',
      `ghcr.io/acme/web@sha256:${SHA_V1}`,
      'https://ghcr.io/acme/web',
      'ghcr.io/Acme/web',
      'ghcr.io/acme/../other',
      'ghcr.io/acme/./web',
      'ghcr.io/acme//web',
      'ghcr.io/',
      '-ghcr.io/acme/web',
      'ghcr.io/acme/*',
      'ghcr.io/acme/web\nExecStart=/bin/sh',
    ];
    for (const sample of bad) {
      expect(() => validateImageRepo(sample, 'deploy.image'), sample).toThrow();
    }
  });

  it('matches image.allowedImages strictly by path segment and fails closed when empty', () => {
    expect(imageRepoAllowed('ghcr.io/acme/web', [])).toBe(false);
    expect(imageRepoAllowed('ghcr.io/acme/web', ['ghcr.io/acme/'])).toBe(true);
    expect(imageRepoAllowed('ghcr.io/acme/sub/web', ['ghcr.io/acme'])).toBe(true);
    expect(imageRepoAllowed('ghcr.io/acme-evil/web', ['ghcr.io/acme'])).toBe(false);
    expect(imageRepoAllowed('ghcr.io/acme/web2', ['ghcr.io/acme/web'])).toBe(false);
    expect(imageRepoAllowed('acme/web', ['docker.io/acme'])).toBe(false);
  });

  it('validates OCI tags and sha256 digests without allowing repository switches', () => {
    expect(validateImageVersion('v1.2.3-rc1')).toEqual({ kind: 'tag', value: 'v1.2.3-rc1' });
    expect(validateImageVersion(`sha256:${SHA_V1}`)).toEqual({ kind: 'digest', value: `sha256:${SHA_V1}` });

    for (const bad of ['ghcr.io/other/app:v1', 'acme/web', '-v1', 'v1:v2', 'v1@sha256:abc', 'sha256:short', '../v1']) {
      expect(() => validateImageVersion(bad), bad).toThrow();
    }
  });

  it('enforces default strategies, image.binary absolute path, allowRootfulDaemon default, and refuses deploy.build on image', () => {
    const defOpts = normalizeDeployOptions(fakeHost(), { stateDir: dir });
    expect(defOpts.strategies).toEqual(['git', 'artifact']);
    expect(defOpts.image).toEqual({
      runtime: 'docker',
      allowedImages: [],
      allowRootfulDaemon: false,
    });

    // `image` strategy disabled by default even if `deploy.image` is valid.
    expect(() => parseDeployDeclaration(
      { strategy: 'image', image: 'ghcr.io/acme/web' },
      defOpts,
    )).toThrow(/disabled in plugin options/i);

    // Invalid runtime / non-absolute binary / non-boolean allowRootfulDaemon refused.
    expect(() => normalizeDeployOptions(fakeHost(), {
      strategies: ['image'],
      image: { runtime: 'nerdctl' },
    })).toThrow(/docker.*podman/i);
    expect(() => normalizeDeployOptions(fakeHost(), {
      strategies: ['image'],
      image: { binary: 'relative/docker' },
    })).toThrow(/absolute path/i);
    expect(() => normalizeDeployOptions(fakeHost(), {
      strategies: ['image'],
      image: { binary: '/usr/bin/docker\n' },
    })).toThrow(/control character/i);
    expect(() => normalizeDeployOptions(fakeHost(), {
      strategies: ['image'],
      image: { allowRootfulDaemon: 'yes' },
    })).toThrow(/boolean/i);

    const fakePodmanBin = join(dir, 'fake-podman');
    const enabledOpts = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      strategies: ['git', 'artifact', 'image'],
      image: { runtime: 'podman', binary: fakePodmanBin, allowedImages: ['ghcr.io/acme/'] },
    });
    expect(enabledOpts.image.binary).toBe(fakePodmanBin);

    // `deploy.build` refused on `image`.
    expect(() => parseDeployDeclaration(
      { strategy: 'image', image: 'ghcr.io/acme/web', build: { argv: ['echo', 'nope'] } },
      enabledOpts,
    )).toThrow(/build is not supported/i);

    // Plain password and `fromEnv` refused in `deploy.auth`.
    expect(() => parseDeployDeclaration(
      { strategy: 'image', image: 'ghcr.io/acme/web', auth: { username: 'bot', password: 'plaintext' } },
      enabledOpts,
    )).toThrow(/\$secret/i);
    expect(() => parseDeployDeclaration(
      { strategy: 'image', image: 'ghcr.io/acme/web', auth: { username: '-bot', password: { $secret: 'host:tok' } } },
      enabledOpts,
    )).toThrow(/start with "-"/i);
  });
});

describe('rootless daemon guard (Docker and Podman)', () => {
  it('refuses rootful Docker and Podman daemons unless allowRootfulDaemon: true, while allowing rootless without opt-in', async () => {
    const dockerRootful = createFakeRuntime({
      runtime: 'docker',
      rootless: false,
      remote: { 'ghcr.io/acme/web:v1': SHA_V1 },
    });
    const optsRootful = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'], allowRootfulDaemon: false },
    });
    const makeDeps = (
      options: ReturnType<typeof normalizeDeployOptions>,
      imageBin: readonly string[],
    ): PipelineDeps => ({
      options,
      store: createDeployStore(dir),
      currentOsUser: 'ahpduser',
      gitBin: 'git',
      imageBin,
      vaultExecBin: 'ahpd',
      fetchImpl: fetch,
      readService: async () => ({
        name: 'web',
        kind: 'systemd',
        record: { name: 'web', deploy: { strategy: 'image', image: 'ghcr.io/acme/web' } },
      }),
      restartService: async () => undefined,
      ensureInstance: () => undefined,
      onDeploymentChanged: () => undefined,
      onReleaseChanged: () => undefined,
      emitTrigger: () => undefined,
    });

    await expect(
      executeDeploy(makeDeps(optsRootful, dockerRootful.bin), 'web', 'v1', undefined),
    ).rejects.toThrow(/rootful docker daemon.*allowRootfulDaemon/i);
    // Must never invoke `pull` when rootful check fails.
    expect(dockerRootful.readState().calls.some((c) => c.args[0] === 'pull')).toBe(false);

    // Rootful Podman also refused.
    const podmanRootful = createFakeRuntime({
      runtime: 'podman',
      rootless: false,
      remote: { 'ghcr.io/acme/web:v1': SHA_V1 },
    });
    const optsPodmanRootful = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      image: { runtime: 'podman', allowedImages: ['ghcr.io/acme/'], allowRootfulDaemon: false },
    });
    await expect(
      executeDeploy(makeDeps(optsPodmanRootful, podmanRootful.bin), 'web', 'v1', undefined),
    ).rejects.toThrow(/rootful podman daemon.*allowRootfulDaemon/i);
    expect(podmanRootful.readState().calls.some((c) => c.args[0] === 'pull')).toBe(false);

    // Rootless Podman succeeds with `allowRootfulDaemon: false`.
    const podmanRootless = createFakeRuntime({
      runtime: 'podman',
      rootless: true,
      remote: { 'ghcr.io/acme/web:v1': SHA_V1 },
    });
    const depPodman = await executeDeploy(makeDeps(optsPodmanRootful, podmanRootless.bin), 'web', 'v1', undefined);
    expect(depPodman.outcome).toBe('switched, unchecked');
    expect(depPodman.strategy).toBe('image');

    // Rootful Docker succeeds when file-only `allowRootfulDaemon: true` is set.
    const optsRootfulAllowed = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'], allowRootfulDaemon: true },
    });
    const depOptIn = await executeDeploy(makeDeps(optsRootfulAllowed, dockerRootful.bin), 'web', 'v1', undefined);
    expect(depOptIn.outcome).toBe('switched, unchecked');
  });
});

describe('image deploy lifecycle: isolated auth, {image} steps, local tags, prune, offline rollback, and live fields', () => {
  it('isolates DOCKER_CONFIG from ~/.docker, logs in via vault exec + --password-stdin, expands {image}, tags locally, and surfaces deployed.strategy=image on service://', async () => {
    const fakeHome = join(dir, 'fake-home');
    mkdirSync(join(fakeHome, '.docker'), { recursive: true });
    writeFileSync(
      join(fakeHome, '.docker', 'config.json'),
      JSON.stringify({ auths: { 'ghcr.io': { username: 'host-user', password: 'host-password-should-never-be-used' } } }),
    );

    const rt = createFakeRuntime({
      runtime: 'docker',
      rootless: true,
      remote: {
        'ghcr.io/acme/web:v1.0.0': SHA_V1,
        [`ghcr.io/acme/web@sha256:${SHA_V2}`]: SHA_V2,
      },
      requireAuth: {
        'ghcr.io': { username: 'ci-bot', password: 'vault-registry-secret-token' },
      },
    });
    const vaultExec = createMockVaultExec({ 'host:ghcr_token': 'vault-registry-secret-token' });

    const beforeSwitchSpy = join(dir, 'before-switch-spy.json');
    const checkSpy = join(dir, 'check-spy.json');
    const spyScript = (outFile: string) =>
      `const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(outFile)},JSON.stringify({argv:process.argv.slice(1),img:process.env.AHPD_IMAGE,digest:process.env.AHPD_IMAGE_DIGEST}));`;

    const services = new Map<string, TargetServiceInfo>([
      ['web', {
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          exec: { argv: ['docker', 'run', '--rm', '--pull=never', 'ahpd-deploy/web:current'] },
          deploy: {
            strategy: 'image',
            image: 'ghcr.io/acme/web',
            auth: { username: 'ci-bot', password: { $secret: 'host:ghcr_token' } },
            beforeSwitch: {
              argv: [process.execPath, '-e', spyScript(beforeSwitchSpy), 'migrate', '{image}', 'keep-{image}-literal'],
            },
            check: {
              kind: 'exec',
              argv: [process.execPath, '-e', spyScript(checkSpy), 'probe', '{image}'],
            },
          },
        },
      }],
    ]);

    const restarts: string[] = [];
    const ctx: LoaderContext = {
      path: dir,
      paths: [dir],
      version: sdkVersion(),
      hostName: 'imgbox',
      configDir: dir,
      hasUsers: true,
      log: loggerOf(() => {}),
      say: () => {},
    };
    const svcPlugin = pluginHost('services', ctx, { grants: ['operation:invoke'] });
    svcPlugin.host.registerGrants('service', { title: 'Services', operations: ['get', 'put', 'control'] });
    svcPlugin.host.registerList({ name: 'service', channel: 'x-ahpd-services', title: 'Services', instances: false, acceptsFields: true });
    svcPlugin.host.registerKind({
      channel: 'x-ahpd-services',
      name: 'systemd',
      title: 'systemd',
      schema: { type: 'object', properties: { name: { type: 'string' }, exec: { type: 'object' }, deploy: { type: 'object' } } },
      operations: [{ id: 'restart', label: 'Restart', grant: 'service:control' as Grant }],
      rows: {
        list: () => [...services.values()].map((s) => ({ id: s.name, record: s.record })),
        read: (id) => {
          const s = services.get(id);
          return s === undefined ? undefined : { id: s.name, record: s.record };
        },
      },
      invoke: () => undefined,
    });

    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      ahpd: { contracts: Record<string, string[]> };
    };
    const deployPlugin = pluginHost('deploy', ctx, {
      grants: ['operation:invoke', 'service:get', 'service:control'],
      contracts: manifest.ahpd.contracts,
    });
    apply(
      deployPlugin.host,
      {
        stateDir: dir,
        allowedUsers: ['ahpduser'],
        strategies: ['git', 'artifact', 'image'],
        kinds: ['systemd'],
        image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'] },
      },
      {
        currentOsUser: 'ahpduser',
        imageBin: rt.bin,
        vaultExecBin: vaultExec.bin,
        baseEnv: { ...process.env, HOME: fakeHome },
        readService: async (name) => services.get(name),
        restartService: async (s, verb) => { restarts.push(`${verb}:${s.name}`); },
        disableServiceWatcher: true,
      },
    );

    const folded = foldHostOptions(
      { path: dir, agents: [], grants: { operation: { operations: ['invoke'] } } },
      [svcPlugin.contribution, deployPlugin.contribution],
    );
    expect(folded.problems).toEqual([]);
    closers.push(async () => {
      for (const c of folded.options.closers ?? []) await c.close();
    });

    const opMethod = invokeOperation({
      channels: () => pluginOperationChannels(folded.options.channels),
      check: () => {},
    });
    const deployer = user('alice', ['service:get', 'service:deploy', 'deployment:get', 'release:get']);
    const viewer = user('viewer', ['service:get']);
    const procChan = folded.options.channels!['x-ahpd-processes'] as ServedChannel;
    // By the clock rather than a count of polls: a Windows timer ticks about
    // every 15 ms and a busy runner adds more, so a fixed count ran out there.
    const waitProcess = async (uri: string) => {
      for (const until = Date.now() + 15_000; Date.now() < until;) {
        const snap = await procChan.channel.snapshot(uri, undefined, 'w') as { process?: { lifecycle?: string } };
        if (snap.process?.lifecycle && snap.process.lifecycle !== 'running') return;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`timeout waiting for ${uri}`);
    };

    // Deploy by tag v1.0.0.
    const started = await opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: 'v1.0.0' } },
      deployer,
      'c1',
    ) as { process: string };
    await waitProcess(started.process);

    const rtState = rt.readState();
    const loginCall = rtState.calls.find((c) => c.args[0] === 'login')!;
    const pullCall = rtState.calls.find((c) => c.args[0] === 'pull')!;
    expect(loginCall).toBeDefined();
    expect(pullCall).toBeDefined();
    // Isolated temp auth dir was used for login & pull (NOT fakeHome/.docker) and cleaned up in finally.
    expect(loginCall.dockerConfig).toBeTruthy();
    expect(loginCall.dockerConfig).toBe(pullCall.dockerConfig);
    expect(loginCall.dockerConfig).not.toContain(fakeHome);
    expect(existsSync(loginCall.dockerConfig!)).toBe(false);
    // Secret was delivered via vault exec + --password-stdin, never in argv or deploy.log.
    expect(loginCall.args).toEqual(['login', '--username', 'ci-bot', '--password-stdin', 'ghcr.io']);
    expect(vaultExec.readCalls()[0]).toEqual(expect.arrayContaining(['vault', 'exec', 'service:web', '--env', 'AHPD_REGISTRY_PASSWORD=host:ghcr_token']));
    const deployLog = readFileSync(join(dir, 'deploy', 'web', 'deploy.log'), 'utf8');
    expect(deployLog).not.toContain('vault-registry-secret-token');

    // Exact `{image}` token replaced in beforeSwitch and check, plus AHPD_IMAGE / AHPD_IMAGE_DIGEST env vars.
    const expectedRefV1 = `ghcr.io/acme/web@sha256:${SHA_V1}`;
    const beforeData = JSON.parse(readFileSync(beforeSwitchSpy, 'utf8')) as { argv: string[]; img: string; digest: string };
    expect(beforeData).toEqual({
      argv: ['migrate', expectedRefV1, 'keep-{image}-literal'],
      img: expectedRefV1,
      digest: `sha256:${SHA_V1}`,
    });
    const checkData = JSON.parse(readFileSync(checkSpy, 'utf8')) as { argv: string[]; img: string; digest: string };
    expect(checkData).toEqual({
      argv: ['probe', expectedRefV1],
      img: expectedRefV1,
      digest: `sha256:${SHA_V1}`,
    });

    // Local tags set; unit exec untouched; restart called via service:control.
    expect(rtState.local['ahpd-deploy/web:current']).toBe(SHA_V1);
    const store = createDeployStore(dir);
    const rel1 = store.currentRelease('web')!;
    expect(rel1.strategy).toBe('image');
    expect(rel1.sha).toBe(SHA_V1);
    expect(rtState.local[`ahpd-deploy/web:${rel1.id}`]).toBe(SHA_V1);
    expect(restarts).toEqual(['restart:web']);
    expect(services.get('web')!.record['exec']).toEqual({
      argv: ['docker', 'run', '--rm', '--pull=never', 'ahpd-deploy/web:current'],
    });
    const meta1 = readImageReleaseMetadata(join(dir, 'deploy', 'web', 'releases', rel1.folder), 'web', rel1.id);
    expect(meta1).toMatchObject({
      image: expectedRefV1,
      digest: `sha256:${SHA_V1}`,
      localTag: `ahpd-deploy/web:${rel1.id}`,
      currentTag: 'ahpd-deploy/web:current',
    });

    // `service://web` exposes `deployed.strategy === 'image'` to `service:get`-only viewers without `whoAsked`.
    const serviceProvider = folded.options.resourceProviders!['service']!;
    const svcRow = JSON.parse((await serviceProvider.read('service://web', undefined, viewer)).data!) as {
      record: Record<string, unknown>;
    };
    expect(svcRow.record['deployed']).toMatchObject({
      releaseId: rel1.id,
      version: 'v1.0.0',
      sha: SHA_V1,
      strategy: 'image',
    });
    expect('whoAsked' in (svcRow.record['deployed'] as Record<string, unknown>)).toBe(false);

    // Verify pulling without `deploy.auth` NEVER inherits `fakeHome/.docker/config.json` (fails on auth-required registry).
    const noAuthServices = new Map<string, TargetServiceInfo>([
      ['anon', {
        name: 'anon',
        kind: 'systemd',
        record: {
          name: 'anon',
          deploy: { strategy: 'image', image: 'ghcr.io/acme/web' },
        },
      }],
    ]);
    const anonOpts = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'] },
    });
    await expect(executeDeploy({
      options: anonOpts,
      store: createDeployStore(dir),
      currentOsUser: 'ahpduser',
      gitBin: 'git',
      imageBin: rt.bin,
      vaultExecBin: vaultExec.bin,
      baseEnv: { ...process.env, HOME: fakeHome },
      fetchImpl: fetch,
      readService: async (n) => noAuthServices.get(n),
      restartService: async () => undefined,
      ensureInstance: () => undefined,
      onDeploymentChanged: () => undefined,
      onReleaseChanged: () => undefined,
      emitTrigger: () => undefined,
    }, 'anon', 'v1.0.0', undefined)).rejects.toThrow(/exited with code 1/i);

    // Also deploy directly by immutable digest (`sha256:<64-hex>`).
    const started2 = await opMethod.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/deploy', target: { id: 'web' }, input: { version: `sha256:${SHA_V2}` } },
      deployer,
      'c1',
    ) as { process: string };
    await waitProcess(started2.process);
    expect(rt.readState().local['ahpd-deploy/web:current']).toBe(SHA_V2);
    expect(readlinkSync(join(dir, 'deploy', 'web', 'current'))).toContain(createDeployStore(dir).currentRelease('web')!.folder);
  }, 60_000);

  it('untags stale per-release tags on prune (preserving pinned/previous/current), rolls back offline, refuses missing local images, and switches back on expand-only check failure', async () => {
    const rt = createFakeRuntime({
      runtime: 'docker',
      rootless: true,
      remote: {
        'ghcr.io/acme/web:v1': SHA_V1,
        'ghcr.io/acme/web:v2': SHA_V2,
        'ghcr.io/acme/web:v3': SHA_V3,
        'ghcr.io/acme/web:v4': SHA_V4,
      },
    });
    const options = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      passEnv: ['PATH', 'HOME', 'SHOULD_PASS'],
      keep: 1,
      image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'] },
    });
    const store = createDeployStore(dir);
    let checkPass = true;
    const restarts: string[] = [];
    const checkSpy = join(dir, 'rb-check-spy.json');
    const checkScript = `const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(checkSpy)},JSON.stringify({argv:process.argv.slice(1),img:process.env.AHPD_IMAGE}));process.exit(Number(process.env.SHOULD_PASS)==1?0:1);`;

    const deps: PipelineDeps = {
      options,
      store,
      currentOsUser: 'ahpduser',
      gitBin: 'git',
      imageBin: rt.bin,
      vaultExecBin: 'ahpd',
      baseEnv: { ...process.env, SHOULD_PASS: '1' },
      fetchImpl: fetch,
      readService: async () => ({
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          deploy: {
            strategy: 'image',
            image: 'ghcr.io/acme/web',
            migrations: 'expand-only',
            check: {
              kind: 'exec',
              argv: [process.execPath, '-e', checkScript, '{image}'],
              retries: 1,
            },
          },
        },
      }),
      restartService: async (s, verb) => { restarts.push(`${verb}:${s.name}`); },
      ensureInstance: () => undefined,
      onDeploymentChanged: () => undefined,
      onReleaseChanged: () => undefined,
      emitTrigger: () => undefined,
    };

    // Deploy v1, v2, v3 with keep=1:
    // After v3: current=r3, previous=r2 -> r1 should be pruned and untagged!
    // Pin r1? First test unpinned r1 gets pruned & untagged, while pinning r2 protects r2 when v4 deploys.
    await executeDeploy(deps, 'web', 'v1', undefined);
    const r1 = store.currentRelease('web')!;
    await executeDeploy(deps, 'web', 'v2', undefined);
    const r2 = store.currentRelease('web')!;
    store.setReleasePinned('web', r2.id, true);
    await executeDeploy(deps, 'web', 'v3', undefined);
    const r3 = store.currentRelease('web')!;

    // r1 was pruned and untagged; r2 (previous & pinned) and r3 (current) remain tagged.
    expect(store.readRelease('web', r1.id)!.pruned).toBe(true);
    expect(rt.readState().local[`ahpd-deploy/web:${r1.id}`]).toBeUndefined();
    expect(rt.readState().local[`ahpd-deploy/web:${r2.id}`]).toBe(SHA_V2);
    expect(rt.readState().local[`ahpd-deploy/web:${r3.id}`]).toBe(SHA_V3);
    expect(rt.readState().local['ahpd-deploy/web:current']).toBe(SHA_V3);

    // Roll back offline to r2 (pinned): must NOT call pull or login.
    const pullsBeforeRb = rt.readState().calls.filter((c) => c.args[0] === 'pull').length;
    const rbDep = await executeRollback(deps, 'web', r2.id, undefined);
    expect(rbDep.outcome).toBe('switched, checked');
    expect(rt.readState().calls.filter((c) => c.args[0] === 'pull').length).toBe(pullsBeforeRb);
    expect(rt.readState().local['ahpd-deploy/web:current']).toBe(SHA_V2);
    expect(JSON.parse(readFileSync(checkSpy, 'utf8'))).toEqual({
      argv: [`ghcr.io/acme/web@sha256:${SHA_V2}`],
      img: `ghcr.io/acme/web@sha256:${SHA_V2}`,
    });

    // If an operator manually deletes r3 locally, rollback refuses and NEVER pulls from registry.
    rt.mutateState((s) => {
      delete s.local[`ahpd-deploy/web:${r3.id}`];
      delete s.local[`ghcr.io/acme/web@sha256:${SHA_V3}`];
    });
    await expect(executeRollback(deps, 'web', r3.id, undefined)).rejects.toThrow(/no longer present locally.*never contacts a registry/i);
    expect(rt.readState().calls.filter((c) => c.args[0] === 'pull').length).toBe(pullsBeforeRb);

    // If daemon becomes rootful, rollback is also refused unless allowRootfulDaemon: true.
    rt.mutateState((s) => {
      s.rootless = false;
      s.local[`ahpd-deploy/web:${r3.id}`] = SHA_V3;
    });
    await expect(executeRollback(deps, 'web', r3.id, undefined)).rejects.toThrow(/rootful docker daemon/i);
    rt.mutateState((s) => { s.rootless = true; });

    // Failed health check with migrations=expand-only switches `ahpd-deploy/web:current` back to r2.
    checkPass = false;
    void checkPass;
    deps.baseEnv = { ...process.env, SHOULD_PASS: '0' };
    deps.options.passEnv = [...deps.options.passEnv, 'SHOULD_PASS'];
    const failedV4 = await executeDeploy(deps, 'web', 'v4', undefined);
    expect(failedV4.outcome).toBe('switched back');
    expect(store.currentRelease('web')!.id).toBe(r2.id);
    expect(rt.readState().local['ahpd-deploy/web:current']).toBe(SHA_V2);
  }, 60_000);

  it('pins the resolved Docker context endpoint via DOCKER_HOST across every runtime call in deploy, prune, and rollback', async () => {
    const fakeHome = join(dir, 'ctx-home');
    mkdirSync(join(fakeHome, '.docker'), { recursive: true });
    const rootlessSock = 'unix:///run/user/1000/rootless-custom.sock';
    const rootfulSock = 'unix:///var/run/docker.sock';
    writeFileSync(
      join(fakeHome, '.docker', 'config.json'),
      JSON.stringify({ currentContext: 'rootless' }),
    );

    const rt = createFakeRuntime({
      runtime: 'docker',
      rootless: false,
      defaultEndpoint: rootfulSock,
      contextEndpoints: { rootless: rootlessSock },
      rootlessByEndpoint: {
        [rootlessSock]: true,
        [rootfulSock]: false,
      },
      remote: {
        'ghcr.io/acme/web:v1': SHA_V1,
        'ghcr.io/acme/web:v2': SHA_V2,
        'ghcr.io/acme/web:v3': SHA_V3,
      },
      requireAuth: {
        'ghcr.io': { username: 'ci-bot', password: 'ctx-secret-password' },
      },
    });
    const vaultExec = createMockVaultExec({ 'host:ctx_tok': 'ctx-secret-password' });
    const options = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      keep: 1,
      image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'], allowRootfulDaemon: false },
    });
    const store = createDeployStore(dir);
    const baseEnv: NodeJS.ProcessEnv = { ...process.env, HOME: fakeHome };
    delete baseEnv['DOCKER_HOST'];

    const deps: PipelineDeps = {
      options,
      store,
      currentOsUser: 'ahpduser',
      gitBin: 'git',
      imageBin: rt.bin,
      vaultExecBin: vaultExec.bin,
      baseEnv,
      fetchImpl: fetch,
      readService: async () => ({
        name: 'web',
        kind: 'systemd',
        record: {
          name: 'web',
          deploy: {
            strategy: 'image',
            image: 'ghcr.io/acme/web',
            auth: { username: 'ci-bot', password: { $secret: 'host:ctx_tok' } },
          },
        },
      }),
      restartService: async () => undefined,
      ensureInstance: () => undefined,
      onDeploymentChanged: () => undefined,
      onReleaseChanged: () => undefined,
      emitTrigger: () => undefined,
    };

    // Deploy v1, v2, v3 (v3 triggers prune of v1 via `image rm`).
    await executeDeploy(deps, 'web', 'v1', undefined);
    const r2 = (await executeDeploy(deps, 'web', 'v2', undefined)).to!;
    await executeDeploy(deps, 'web', 'v3', undefined);

    const afterDeployCalls = rt.readState().calls;
    const contextCalls = afterDeployCalls.filter((c) => c.args[0] === 'context' && c.args[1] === 'inspect');
    expect(contextCalls).toHaveLength(3); // once per deploy
    for (const c of contextCalls) {
      expect(c.dockerConfig).toBeUndefined();
      expect(c.dockerHost).toBeUndefined();
    }
    const nonContextCalls = afterDeployCalls.filter((c) => c.args[0] !== 'context');
    const verbs = new Set(nonContextCalls.map((c) => `${c.args[0]}${c.args[1] === 'inspect' || c.args[1] === 'rm' ? ` ${c.args[1]}` : ''}`));
    expect(verbs).toEqual(new Set(['info', 'login', 'pull', 'image inspect', 'tag', 'image rm']));
    for (const c of nonContextCalls) {
      expect(c.dockerHost, `call ${c.args.join(' ')} must receive pinned DOCKER_HOST`).toBe(rootlessSock);
      if (c.args[0] === 'login' || c.args[0] === 'pull') {
        expect(c.dockerConfig).toBeTruthy();
        expect(c.dockerConfig).not.toContain(fakeHome);
      }
    }

    // Now run a rollback and verify every call inside rollback gets the exact same pinned DOCKER_HOST.
    const countBeforeRb = afterDeployCalls.length;
    await executeRollback(deps, 'web', r2, undefined);
    const rbCalls = rt.readState().calls.slice(countBeforeRb);
    expect(rbCalls[0]!.args.slice(0, 2)).toEqual(['context', 'inspect']);
    const rbRuntimeCalls = rbCalls.slice(1);
    expect(rbRuntimeCalls.map((c) => c.args[0])).toEqual(['info', 'image', 'tag']);
    for (const c of rbRuntimeCalls) {
      expect(c.dockerHost, `rollback call ${c.args.join(' ')} must receive pinned DOCKER_HOST`).toBe(rootlessSock);
    }
  }, 60_000);

  it('validates image.json strictly before rollback and prune and refuses tampered metadata', async () => {
    const rt = createFakeRuntime({
      runtime: 'docker',
      rootless: true,
      remote: {
        'ghcr.io/acme/web:v1': SHA_V1,
        'ghcr.io/acme/web:v2': SHA_V2,
        'ghcr.io/acme/web:v3': SHA_V3,
      },
    });
    const options = normalizeDeployOptions(fakeHost(), {
      stateDir: dir,
      allowedUsers: ['ahpduser'],
      strategies: ['image'],
      keep: 1,
      image: { runtime: 'docker', allowedImages: ['ghcr.io/acme/'] },
    });
    const store = createDeployStore(dir);
    const deps: PipelineDeps = {
      options,
      store,
      currentOsUser: 'ahpduser',
      gitBin: 'git',
      imageBin: rt.bin,
      vaultExecBin: 'ahpd',
      fetchImpl: fetch,
      readService: async () => ({
        name: 'web',
        kind: 'systemd',
        record: { name: 'web', deploy: { strategy: 'image', image: 'ghcr.io/acme/web' } },
      }),
      restartService: async () => undefined,
      ensureInstance: () => undefined,
      onDeploymentChanged: () => undefined,
      onReleaseChanged: () => undefined,
      emitTrigger: () => undefined,
    };

    await executeDeploy(deps, 'web', 'v1', undefined);
    const r1 = store.currentRelease('web')!;
    await executeDeploy(deps, 'web', 'v2', undefined);

    const r1Dir = join(dir, 'deploy', 'web', 'releases', r1.folder);
    const r1MetaFile = join(r1Dir, 'image.json');
    const validMeta = readImageReleaseMetadata(r1Dir, 'web', r1.id);

    // 1. Mismatched digest in image.json -> refused on rollback.
    writeFileSync(r1MetaFile, JSON.stringify({ ...validMeta, digest: `sha256:${SHA_V2}` }));
    await expect(executeRollback(deps, 'web', r1.id, undefined)).rejects.toThrow(/digest.*does not match/i);

    // 2. Unqualified/invalid image ref in image.json -> refused on rollback.
    writeFileSync(r1MetaFile, JSON.stringify({ ...validMeta, image: `nginx@sha256:${SHA_V1}` }));
    await expect(executeRollback(deps, 'web', r1.id, undefined)).rejects.toThrow(/short image name|fully-qualified/i);

    // 3. Tampered localTag pointing at another service -> refused on rollback AND refused on prune without calling `image rm`!
    writeFileSync(r1MetaFile, JSON.stringify({ ...validMeta, localTag: 'ahpd-deploy/other:current' }));
    await expect(executeRollback(deps, 'web', r1.id, undefined)).rejects.toThrow(/localTag.*does not match/i);

    const rmCallsBefore = rt.readState().calls.filter((c) => c.args[0] === 'image' && c.args[1] === 'rm').length;
    await expect(executeDeploy(deps, 'web', 'v3', undefined)).rejects.toThrow(/localTag.*does not match/i);
    const rmCallsAfter = rt.readState().calls.filter((c) => c.args[0] === 'image' && c.args[1] === 'rm').length;
    expect(rmCallsAfter).toBe(rmCallsBefore);
  }, 60_000);
});
