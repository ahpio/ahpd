import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Reserve the npm name of each package `release.yml` publishes that npm does
 * not have yet, and let the release workflow publish it.
 *
 * npm stages a package only through a trusted publisher, and a package gets
 * one only once its name is on npm. So a package's first release needs, by
 * hand and before the tag:
 *
 * 1. A placeholder: `0.0.1`, a `package.json` alone, published from your own
 *    npm login.
 * 2. Its deprecation, so an install before the real release says what it is.
 * 3. The trusted publisher: `release.yml` of `ahpio/ahpd`, allowed to stage.
 *
 * The names are those in `PUBLISHED` of `.github/workflows/release.yml` whose
 * `npm view` answers 404, or the ones given. A step already done is skipped,
 * so a run that stopped half way can be run again.
 *
 * Run as `node scripts/npm-placeholders.mjs [--dry-run] [<package folder> ...]`,
 * signed in with `npm login`. npm asks for its one-time password itself. Steps
 * 1 to 3 run through `npx npm@12`, the npm `release.yml` installs, since
 * `npm trust` is not in older ones.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = 'ahpio/ahpd';
const WORKFLOW = 'release.yml';
const NPM = ['-y', 'npm@12'];

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const asked = args.filter((arg) => !arg.startsWith('--'));

/** The package folders `release.yml` names in `PUBLISHED`. */
const published = () => {
  const text = readFileSync(join(ROOT, '.github', 'workflows', WORKFLOW), 'utf8');
  const found = /^\s*PUBLISHED:\s*(.+)$/m.exec(text);
  if (!found) throw new Error(`${WORKFLOW} has no PUBLISHED line`);
  return found[1].trim().split(/\s+/);
};

/** One package folder's manifest. */
const manifestOf = (folder) => JSON.parse(readFileSync(join(ROOT, 'packages', folder, 'package.json'), 'utf8'));

/** `npx npm@12 <args>`, quiet or with npm's own prompts on the terminal. */
const npm = (npmArgs, { quiet = false, cwd } = {}) => spawnSync('npx', [...NPM, ...npmArgs], {
  cwd,
  encoding: 'utf8',
  stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  shell: process.platform === 'win32',
});

/** The versions npm has of `name`, none for a name it does not know. */
const versionsOf = (name) => {
  const said = npm(['view', name, 'versions', '--json'], { quiet: true });
  if (said.status === 0) {
    const parsed = JSON.parse(said.stdout || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  }
  if (/E404|404 Not Found/.test(`${said.stdout}${said.stderr}`)) return [];
  throw new Error(`npm view ${name} failed: ${said.stderr.trim() || said.stdout.trim()}`);
};

/** A version this script or the 0.18 placeholders published, and not a release. */
const PLACEHOLDER = new Set(['0.0.0-stage', '0.0.1']);

/** Whether the placeholder of `name` already carries a deprecation. */
const deprecated = (name) => {
  const said = npm(['view', `${name}@0.0.1`, 'deprecated'], { quiet: true });
  return said.status === 0 && said.stdout.trim() !== '';
};

/**
 * Run one step, or print it under `--dry-run`. A step whose npm answer says it
 * is already so counts as done, so a second run goes past it.
 */
const step = (title, npmArgs, cwd, { prompts = true } = {}) => {
  console.log(`  ${title}: npx ${[...NPM, ...npmArgs].join(' ')}`);
  if (dryRun) return;
  const said = npm(npmArgs, { cwd, quiet: !prompts });
  if (!prompts) process.stdout.write(`${said.stdout ?? ''}${said.stderr ?? ''}`);
  if (said.status === 0) return;
  if (!prompts && /already/i.test(`${said.stdout}${said.stderr}`)) {
    console.log(`  ${title}: already there`);
    return;
  }
  throw new Error(`${title} failed with exit code ${String(said.status)}`);
};

const folders = asked.length > 0 ? asked : published();
let failed = false;
for (const folder of folders) {
  const manifest = manifestOf(folder);
  const name = manifest.name;
  if (manifest.private === true) {
    console.log(`${name}: private, skipped`);
    continue;
  }
  const versions = versionsOf(name);
  const exists = versions.length > 0;
  // A name npm already has a real release of needs nothing here; one with
  // only a placeholder is taken through the rest again.
  if (versions.some((version) => !PLACEHOLDER.has(version))) {
    if (asked.length > 0) console.log(`${name}: released on npm, skipped`);
    continue;
  }
  console.log(`${name}:`);
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-placeholder-'));
  try {
    if (exists) {
      console.log('  placeholder: already on npm');
    } else {
      writeFileSync(join(dir, 'package.json'), `${JSON.stringify({
        name,
        version: '0.0.1',
        description: 'Placeholder to reserve the name. Use 0.19 or later.',
        license: manifest.license ?? 'MIT',
        repository: manifest.repository,
      }, null, 2)}\n`);
      // `latest`, because a first publish of a name cannot leave it out; the
      // real release's stable version moves it.
      step('placeholder', ['publish', '--access', 'public'], dir);
    }
    if (!dryRun && exists && deprecated(name)) {
      console.log('  deprecation: already set');
    } else {
      step('deprecation', ['deprecate', `${name}@<=0.0.1`, 'Placeholder, not a working package. Use 0.19 or later.']);
    }
    // Quiet, so an answer saying the publisher is already there is read; a
    // web sign-in npm asks for still prints its link.
    step('trusted publisher', ['trust', 'github', name, '--file', WORKFLOW, '--repo', REPO, '--allow-stage-publish', '-y'], undefined, { prompts: false });
  } catch (error) {
    failed = true;
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (dryRun) console.log('Dry run: nothing was published.');
process.exit(failed ? 1 : 0);
