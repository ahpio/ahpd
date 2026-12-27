/*
 * The token `--connection-token-file` names, when the folder it goes in is new.
 *
 * A start that is given a file with no token in it writes one, which is how a
 * supervisor points several processes at one secret. The folder that file goes
 * in is part of the same first run: on a machine that has never held this
 * daemon's data there is none, and a write that makes no folder ends the start.
 *
 * Each case works under its own temporary root and reads a configuration of its
 * own, so none of them touches the configuration of whoever runs the suite.
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { optionsFrom, secret } from '../src/commands/options.js';
import type { Options } from '../src/commands/options.js';
import { clearFolder } from '../../../tools/holders.ts';

let root: string;
let configFile: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-secret-'));
  configFile = join(root, 'config.json');
  writeFileSync(configFile, '{}\n');
});
afterEach(() => { clearFolder(root); });

/** The options of a start given this token file, over a configuration of this case's own. */
const options = (connectionTokenFile: string): Options => optionsFrom({ configFile, connectionTokenFile });

describe('the token in a file', () => {
  it('writes a token into a folder that is not there yet', () => {
    // Two levels, and neither is there: `ahp-desk` keeps this file in its app
    // data folder, which a first run has not made.
    const tokenFile = join(root, 'app-data', 'ahpd', 'token');
    const { token, from } = secret(options(tokenFile));

    expect(token).toBeDefined();
    expect(token).not.toBe('');
    expect(from).toBe(`token: written to ${tokenFile}`);
    expect(existsSync(tokenFile)).toBe(true);
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(token);
  });

  it('keeps the token it wrote, so a second start reads the same one', () => {
    const tokenFile = join(root, 'app-data', 'ahpd', 'token');
    const first = secret(options(tokenFile));

    const second = secret(options(tokenFile));
    expect(second.token).toBe(first.token);
    expect(second.from).toBe(`token: read from ${tokenFile}`);
    expect(readFileSync(tokenFile, 'utf8').trim()).toBe(first.token);
  });
});

/*
 * A token is held to the characters VS Code's agent host server holds one to,
 * and refused in its words, which name where the token came from and never
 * the token.
 */
describe('a token outside 0-9, a-z, A-Z, _ and -', () => {
  it('is refused from the flag, without the token in the sentence', () => {
    const flagged = (): unknown => secret(optionsFrom({ configFile, connectionToken: 'open sesame!' }));
    expect(flagged).toThrow('The connection token from --connection-token does not adhere to the characters 0-9, a-z, A-Z, _, or -.');
    expect(secret(optionsFrom({ configFile, connectionToken: 'Open_Sesame-1' })).token).toBe('Open_Sesame-1');
  });

  it('is refused from a file, which the sentence names', () => {
    const tokenFile = join(root, 'token');
    writeFileSync(tokenFile, 'open sesame!\n');
    expect(() => secret(options(tokenFile))).toThrow(`The connection token in '${tokenFile}' does not adhere to the characters 0-9, a-z, A-Z, _, or -.`);
  });
});

/*
 * A start that listens needs a credential on every bind, loopback included: a
 * web page on the same machine reaches a loopback port too. A users file that
 * names somebody is one, and `--without-connection-token` is the explicit open
 * host. A `--stdio` start binds no port and is not held to the rule.
 */
describe('a start that listens has a credential', () => {
  const words = 'Network startup requires --connection-token, --connection-token-file, or a nonempty --users file. For local development, explicitly pass --without-connection-token.';

  it('stops on loopback with no token key, naming the flags', () => {
    expect(() => secret(optionsFrom({ configFile, host: '127.0.0.1' }))).toThrow(words);
    expect(() => secret(optionsFrom({ configFile, host: '0.0.0.0' }))).toThrow(words);
  });

  it('counts a users file that names a person on any bind', () => {
    const users = join(root, 'users.json');
    writeFileSync(users, JSON.stringify({ users: [{ id: 'someone' }] }));
    expect(secret(optionsFrom({ configFile, users, host: '127.0.0.1' })).from).toBe(`users: from ${users}`);
    expect(secret(optionsFrom({ configFile, users, host: '0.0.0.0' })).from).toBe(`users: from ${users}`);
  });

  it('stops on a users file that names nobody, or one that is not there', () => {
    const empty = join(root, 'empty.json');
    writeFileSync(empty, JSON.stringify({ users: [] }));
    expect(() => secret(optionsFrom({ configFile, users: empty }))).toThrow(words);
    expect(() => secret(optionsFrom({ configFile, users: join(root, 'missing.json') }))).toThrow(words);
  });

  it('runs with --without-connection-token', () => {
    expect(secret(optionsFrom({ configFile, withoutConnectionToken: true })).from).toBe('no token: any connection is accepted');
  });

  it('refuses withoutConnectionToken together with people enabled or --users', () => {
    const msg = /withoutConnectionToken cannot be used with people enabled.*connectionTokenFile.*add a person first/u;
    writeFileSync(configFile, JSON.stringify({ withoutConnectionToken: true, people: { enabled: true } }));
    expect(() => optionsFrom({ configFile })).toThrow(msg);

    writeFileSync(configFile, '{}\n');
    expect(() => optionsFrom({ configFile, withoutConnectionToken: true, users: join(root, 'users.json') })).toThrow(msg);

    // Guard in secret() itself also refuses even if Options are constructed directly.
    const opts = optionsFrom({ configFile, withoutConnectionToken: true });
    expect(() => secret({ ...opts, users: join(root, 'users.json') })).toThrow(msg);
  });

  it('counts a nonempty people.file from config without a connection token', () => {
    const users = join(root, 'users.json');
    writeFileSync(users, JSON.stringify({ users: [{ id: 'alice' }] }));
    writeFileSync(configFile, JSON.stringify({ people: { enabled: true } }));
    expect(secret(optionsFrom({ configFile })).from).toBe(`users: from ${users}`);
  });

  it('does not hold a --stdio start to the rule, even on a network bind', () => {
    expect(secret(optionsFrom({ configFile, stdio: true, host: '0.0.0.0' })).token).toBeUndefined();
  });
});
