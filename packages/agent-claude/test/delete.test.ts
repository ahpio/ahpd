import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { posix } from '../../../tools/posix.ts';
import { claude } from '../src/claude.js';
import { clearFor, forgetSession, transcriptOf } from '../src/catalog.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * Deleting a Claude session.
 *
 * The SDK removes `<id>.jsonl` and the `<id>/` folder its subagents wrote, and
 * throws when neither is there. What matters here is that a throw means one of
 * two things - the session is already gone, or the store would not let go of
 * it - and this backend tells them apart by looking at the store, because
 * which of the SDK's throws it is has never been a stable thing to read off
 * the message.
 */

let root: string;
let config: string;
/** Where a session ran, and the folder the CLI spells that directory as. */
const ran = '/home/softov';
const elsewhere = '/home/elsewhere';
const project = (dir: string): string => join(config, 'projects', dir.replace(/[^A-Za-z0-9]/g, '-'));

const was = process.env.CLAUDE_CONFIG_DIR;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-claude-delete-'));
  config = join(root, '.claude');
  mkdirSync(project(ran), { recursive: true });
  mkdirSync(project(elsewhere), { recursive: true });
  process.env.CLAUDE_CONFIG_DIR = config;
});
afterEach(() => {
  if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = was;
  // The mode is put back before the tree goes, so a directory this file made
  // unreadable does not stop the next test's cleanup.
  for (const dir of [ran, elsewhere]) if (existsSync(project(dir))) chmodSync(project(dir), 0o755);
  clearFolder(root);
});

/** A session on disk, transcript and subagent folder, as the CLI leaves it. */
const written = (id: string, dir = ran): string => {
  const file = join(project(dir), `${id}.jsonl`);
  writeFileSync(file, `${JSON.stringify({ type: 'summary', summary: 'probe', sessionId: id, cwd: dir })}\n`);
  mkdirSync(join(project(dir), id), { recursive: true });
  writeFileSync(join(project(dir), id, 'agent-1.jsonl'), '{"type":"summary"}\n');
  return file;
};

const ONE = '11111111-1111-4111-8111-111111111111';
const TWO = '22222222-2222-4222-8222-222222222222';
const THREE = '33333333-3333-4333-8333-333333333333';
const FOUR = '44444444-4444-4444-8444-444444444444';

it('removes the transcript and the subagent folder it wrote under', async () => {
  const file = written(ONE);

  const log = vi.fn();
  await forgetSession(ONE, ran, log);

  expect(existsSync(file)).toBe(false);
  expect(existsSync(join(project(ran), ONE))).toBe(false);
  expect(transcriptOf(ONE, ran)).toBeUndefined();
  // Said, with the file: a transcript that goes without a line is a session
  // nobody can later say what happened to.
  expect(log).toHaveBeenCalledWith(expect.stringContaining(`deleted the transcript ${file}`), 'info');
});

it('deletes a session it has no directory for, by looking through every project', async () => {
  const file = written(TWO);

  await forgetSession(TWO, undefined);

  expect(existsSync(file)).toBe(false);
});

it('deletes a session whose transcript is in another project than it ran in', async () => {
  // Written under the directory it started in, which is what resuming a
  // session from somewhere else leaves behind.
  const file = written(THREE, elsewhere);

  await forgetSession(THREE, ran);

  expect(existsSync(file)).toBe(false);
});

it('counts a session the store does not have as deleted', async () => {
  await expect(forgetSession(FOUR, ran)).resolves.toBeUndefined();
  // And again, which is what a second `rm` of the same row does.
  await expect(forgetSession(FOUR, ran)).resolves.toBeUndefined();
});

it('counts a session whose subagent folder is already gone as deleted', async () => {
  const file = written(ONE);
  rmSync(join(project(ran), ONE), { recursive: true, force: true });

  await expect(forgetSession(ONE, ran)).resolves.toBeUndefined();
  expect(existsSync(file)).toBe(false);
});

it('refuses an id that is not a filename', () => {
  // A client may name anything at all, and one id would be a path out of the
  // store - so this is answered as "no such file", not used.
  expect(transcriptOf('../../etc/passwd', ran)).toBeUndefined();
  expect(transcriptOf('a/b', ran)).toBeUndefined();
});

// A folder made unwritable with `0555` is a POSIX file mode. Windows keeps
// only a read-only flag and lets the delete through, so the refusal this reads
// never comes.
it.skipIf(!posix)('raises a delete that failed, rather than reporting a session as gone', async () => {
  written(ONE);
  // Findable and not removable: the file is still there after the SDK gives
  // up, which is what says this was not a not-found.
  chmodSync(project(ran), 0o555);

  await expect(forgetSession(ONE, ran)).rejects.toThrow();
  expect(existsSync(join(project(ran), `${ONE}.jsonl`))).toBe(true);
});

it('is on the agent, for every variant of it', async () => {
  // One factory serves the built-in provider and every preset a plugin
  // resolves, so the hook is here rather than spelled per variant - a preset
  // that could not delete would be the bug this plan fixes, in a variant
  // nobody would think to check.
  const file = written(TWO);
  const agent = claude({ paths: [ran] });

  expect(agent.delete).toBeTypeOf('function');
  await agent.delete?.(TWO, ran);

  expect(existsSync(file)).toBe(false);
});

/*
 * Clearing a transcript before a new conversation starts under its id.
 *
 * Only the SDK's answer that it holds no session there deletes. A read that
 * failed has said nothing about the file, and taking it for "none" deleted a
 * conversation that was there.
 */

/** A transcript the SDK holds a session in: one prompt, as the CLI writes it. */
const conversation = (id: string, dir = ran): string => {
  const file = join(project(dir), `${id}.jsonl`);
  writeFileSync(file, `${JSON.stringify({
    type: 'user', uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', parentUuid: null, sessionId: id, cwd: dir,
    timestamp: '2026-12-31T20:00:00.000Z', message: { role: 'user', content: 'hello' },
  })}\n`);
  return file;
};

it('keeps a transcript the SDK holds a session in', async () => {
  const file = conversation(ONE);
  const log = vi.fn();

  await clearFor(ONE, ran, log);

  expect(existsSync(file)).toBe(true);
  expect(log).not.toHaveBeenCalled();
});

it('moves a transcript the SDK holds no session in out of the way, and says where', async () => {
  // Nothing the SDK counts as a session: a CLI that started and was never sent a message.
  const file = join(project(ran), `${TWO}.jsonl`);
  writeFileSync(file, '');
  mkdirSync(join(project(ran), TWO), { recursive: true });
  const log = vi.fn();

  await clearFor(TWO, ran, log);

  expect(existsSync(file)).toBe(false);
  const left = readdirSync(project(ran));
  const aside = left.find((name) => name.startsWith(`${TWO}.jsonl.cleared-`));
  expect(aside).toBeDefined();
  expect(left.some((name) => name.startsWith(`${TWO}.cleared-`))).toBe(true);
  expect(log).toHaveBeenCalledWith(expect.stringContaining(`moved the transcript ${file}`), 'warn');
  // Out of every listing: the store does not hold it any more.
  expect(transcriptOf(TWO, ran)).toBeUndefined();
});

// An unreadable file is a POSIX file mode; Windows lets the read through.
it.skipIf(!posix || process.getuid?.() === 0)('keeps a transcript it could not read, and raises the read', async () => {
  const file = conversation(THREE);
  chmodSync(file, 0o000);
  const log = vi.fn();
  try {
    // The SDK answers "no session" for a file it cannot read, the same answer
    // as for an empty one, so that answer must not be what moves it.
    await expect(clearFor(THREE, ran, log)).rejects.toThrow('so it was kept');
    chmodSync(file, 0o644);
    expect(readFileSync(file, 'utf8')).toContain('hello');
    expect(log).not.toHaveBeenCalled();
  }
  finally {
    if (existsSync(file)) chmodSync(file, 0o644);
  }
});
