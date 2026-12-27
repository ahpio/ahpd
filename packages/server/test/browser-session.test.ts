/*
 * Whose host session a browser carries back to the redirect sign-in's callback.
 *
 * The host keeps no cookie, so the one session a request can carry is the
 * bearer the HTTP API reads. A person the directory verifies is `user:<id>`;
 * anything else is no session, and the callback falls back to the state.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { fileUsers } from '@ahpd/sdk';
import { browserSessionOver } from '../src/commands/authorize.js';
import { clearFolder } from '../../../tools/holders.ts';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-browser-session-'));
  writeFileSync(join(home, 'users.json'), JSON.stringify({ users: [{ id: 'cy', roles: ['member'] }] }));
});
afterEach(() => { clearFolder(home); });

const at = (headers: Record<string, string> = {}): Request =>
  new Request('http://localhost:4100/plugins/connectors/callback?state=s&code=c', { headers });

it('names the person whose bearer the directory verifies', async () => {
  const users = fileUsers({ path: join(home, 'users.json') });
  const token = await users.mint('cy');
  const session = browserSessionOver(users);
  expect(await session(at({ authorization: `Bearer ${token}` }))).toBe('user:cy');
});

it('answers no session for no bearer, an unknown bearer, or a host with no directory', async () => {
  const users = fileUsers({ path: join(home, 'users.json') });
  const session = browserSessionOver(users);
  expect(await session(at())).toBeUndefined();
  expect(await session(at({ authorization: 'Bearer not-a-token' }))).toBeUndefined();
  expect(await browserSessionOver(undefined)(at({ authorization: 'Bearer anything' }))).toBeUndefined();
});
