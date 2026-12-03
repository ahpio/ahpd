/*
 * `ahpd audit`: the access decisions the daemon wrote, read back by actor,
 * decision, resource and time.
 *
 * The log is a temporary `daemon.log` and its moved-aside `daemon.log.1` under
 * this case's own `XDG_CONFIG_HOME`, so no case reads the log of whoever runs
 * the suite and no daemon is needed.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Program } from '@cofold/terminal';
import { programGlobals } from '../src/commands/options.js';
import { cliRegistry } from '../src/commands/registry.js';
import { timeOf } from '../src/logline.js';
import { clearFolder } from '../../../tools/holders.ts';

let home: string;
let log: string;
let rotated: string;
let had: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-audit-'));
  had = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = home;
  mkdirSync(join(home, 'ahpd'), { recursive: true });
  log = join(home, 'ahpd', 'daemon.log');
  rotated = `${log}.1`;
});

afterEach(() => {
  if (had === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = had;
  clearFolder(home);
});

/** One stamped line, as the daemon's own writer puts it in the log. */
const stamped = (message: string, level: string, at: Date = new Date()): string => `${timeOf(at, 'utc')} [${level}] ${message}`;

const ALLOW = 'access allow actor=ana principal=ana principal-proof=proven:ahpd-auth member=absent member-proof=absent action=file:put method=resourceWrite resource=/srv/project/a.txt rule=folders';
const DENY = 'access deny actor=bo principal=bo principal-proof=proven:ahpd-auth member=absent member-proof=absent action=file:get method=resourceRead resource=/srv/secret.txt rule=folders reason=outside-folders';
const TURN = 'turn turn=t1 session=ahp-session:/a actor=ana principal=ana';
const OTHER = 'plugin x: started';

/** What one run said, split as a person and a pipe see it. */
const run = async (words: string[]): Promise<{ code: number; stdout: string; stderr: string }> => {
  let stdout = '';
  let stderr = '';
  const program = new Program({
    name: 'ahpd',
    version: '0.0.0',
    registry: cliRegistry(),
    globals: programGlobals,
    io: { out: (text) => { stdout += text; }, err: (text) => { stderr += text; } },
  });
  return { code: await program.run(words), stdout, stderr };
};

describe('ahpd audit reads the daemon log', () => {
  it('prints the three access lines of a log of five, and not the others', async () => {
    const at = (second: number) => new Date(`2026-12-01T00:00:0${String(second)}.000Z`);
    writeFileSync(log, [
      stamped(OTHER, 'info', at(0)),
      stamped(ALLOW, 'info', at(1)),
      stamped(TURN, 'info', at(2)),
      stamped(DENY, 'warning', at(3)),
      stamped(`${DENY.replace('actor=bo', 'actor=cy').replace('principal=bo', 'principal=cy')}`, 'warning', at(4)),
    ].join('\n') + '\n');
    const said = await run(['audit']);
    expect(said.code).toBe(0);
    const rows = said.stdout.trimEnd().split('\n');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('actor=ana');
    expect(rows[1]).toContain('actor=bo');
    expect(rows[2]).toContain('actor=cy');
    expect(said.stdout).not.toContain('turn=t1');
    expect(said.stderr).toBe('');
  });

  it('answers one actor\'s rows only', async () => {
    writeFileSync(log, `${stamped(ALLOW, 'info')}\n${stamped(DENY, 'warning')}\n`);
    const said = await run(['audit', '--actor', 'bo']);
    expect(said.stdout).toContain('actor=bo');
    expect(said.stdout).not.toContain('actor=ana');
  });

  it('answers one decision, and a path with what is under it by segment', async () => {
    writeFileSync(log, `${stamped(ALLOW, 'info')}\n${stamped(DENY, 'warning')}\n${stamped(ALLOW.replace('/srv/project/a.txt', '/srv/project-other/b.txt'), 'info')}\n`);
    const denies = await run(['audit', '--decision', 'deny']);
    expect(denies.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(denies.stdout).toContain('actor=bo');
    const under = await run(['audit', '--resource', '/srv/project']);
    expect(under.stdout).toContain('/srv/project/a.txt');
    expect(under.stdout).not.toContain('project-other');
    expect(await run(['audit', '--decision', 'maybe']).catch((error: Error) => error.message)).toContain('allow or deny');
  });

  it('reads the moved-aside log too, oldest first', async () => {
    writeFileSync(rotated, `${stamped(ALLOW, 'info')}\n`);
    writeFileSync(log, `${stamped(DENY, 'warning')}\n`);
    const lines = (await run(['audit'])).stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('actor=ana');
    expect(lines[1]).toContain('actor=bo');
  });

  it('leaves out what is older than --since, and takes the newest --limit', async () => {
    const now = Date.now();
    writeFileSync(log, [
      stamped(ALLOW.replace('a.txt', 'old.txt'), 'info', new Date(now - 3_600_000)),
      stamped(ALLOW.replace('a.txt', 'mid.txt'), 'info', new Date(now - 120_000)),
      stamped(ALLOW.replace('a.txt', 'new.txt'), 'info', new Date(now - 60_000)),
    ].join('\n'));
    const recent = await run(['audit', '--since', '10m']);
    expect(recent.stdout).toContain('mid.txt');
    expect(recent.stdout).not.toContain('old.txt');
    const newest = await run(['audit', '--since', '10m', '--limit', '1']);
    expect(newest.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(newest.stdout).toContain('new.txt');
  });

  it('writes one JSON object per line on stdout and says what it did not match on stderr', async () => {
    writeFileSync(log, `${stamped(ALLOW, 'info')}\n${stamped(DENY, 'warning')}\n`);
    const said = await run(['audit', '--json']);
    const objects = said.stdout.trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(objects[0]).toMatchObject({ decision: 'allow', actor: 'ana', action: 'file:put', resource: '/srv/project/a.txt' });
    expect(objects[1]).toMatchObject({ decision: 'deny', actor: 'bo', reason: 'outside-folders' });
    const none = await run(['audit', '--actor', 'nobody']);
    expect(none.stdout).toBe('');
    expect(none.stderr).toContain('2 access line(s)');
    expect(none.stderr).toContain('actor=nobody');
  });

  it('prints a line with no actor as actor=unknown, and fails by name when there is no log', async () => {
    writeFileSync(log, 'access deny action=file:get reason=no-grant\n');
    const said = await run(['audit']);
    expect(said.stdout).toContain('actor=unknown');
    expect(said.stderr).toContain('carried no actor');
    clearFolder(join(home, 'ahpd'));
    mkdirSync(join(home, 'ahpd'), { recursive: true });
    await expect(run(['audit'])).rejects.toThrow(/No daemon log at/);
  });
});
