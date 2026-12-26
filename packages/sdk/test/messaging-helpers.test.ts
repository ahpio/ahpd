/*
 * The four helpers a messaging plugin shares: a path inside a folder, a
 * signature check, ids seen within a time, and a limiter per key.
 *
 * None of them names a vendor. The clock is a value the test moves, because a
 * test that waits an hour is a test nobody runs.
 */

import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLimiter, hmacOf, isInside, memoryRecords, resolveInside, resolveInsideAny, safeEqual, seenIds, verifyHmac } from '../src/index.js';

describe('a path inside a folder', () => {
  it('tells a path under the folder from one that leaves it', () => {
    expect(isInside('/a/b', '/a/b')).toBe(true);
    expect(isInside('/a/b', '/a/b/c.txt')).toBe(true);
    expect(isInside('/a/b', 'c/d.txt')).toBe(true);
    expect(isInside('/a/b', '../c')).toBe(false);
    expect(isInside('/a/b', '/a/bc')).toBe(false);
    expect(isInside('/a/b', '/etc/passwd')).toBe(false);
    expect(isInside('/a/b', '/a/b/..foo')).toBe(true);
  });

  it('resolves a relative path in the folder and refuses one outside it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ahpd-inside-'));
    writeFileSync(join(root, 'a.txt'), 'a');
    expect(await resolveInside(root, 'a.txt')).toBe(join(root, 'a.txt'));
    expect(await resolveInside(root, 'new/b.txt')).toBe(join(root, 'new', 'b.txt'));
    await expect(resolveInside(root, '../x.txt')).rejects.toThrow('../x.txt is outside the allowed folders');
    await expect(resolveInside(root, '/etc/passwd')).rejects.toThrow('outside');
    await expect(resolveInside('', 'a.txt')).rejects.toThrow('outside');
  });

  it('refuses a link inside the folder that leads out of it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ahpd-inside-'));
    const outside = mkdtempSync(join(tmpdir(), 'ahpd-outside-'));
    writeFileSync(join(outside, 'secret.txt'), 's');
    symlinkSync(outside, join(root, 'out'));
    await expect(resolveInside(root, 'out/secret.txt')).rejects.toThrow('outside');
    await expect(resolveInside(root, 'out/new.txt')).rejects.toThrow('outside');
  });

  it('takes a path inside any of several folders', async () => {
    const one = mkdtempSync(join(tmpdir(), 'ahpd-inside-'));
    const two = mkdtempSync(join(tmpdir(), 'ahpd-inside-'));
    mkdirSync(join(two, 'sub'));
    writeFileSync(join(two, 'sub', 'f.txt'), 'f');
    expect(await resolveInsideAny([one, two], join(two, 'sub', 'f.txt'))).toBe(join(two, 'sub', 'f.txt'));
    expect(await resolveInsideAny([one, two], 'rel.txt')).toBe(join(one, 'rel.txt'));
    await expect(resolveInsideAny([], 'rel.txt')).rejects.toThrow('outside');
    await expect(resolveInsideAny([one, two], '/etc/hosts')).rejects.toThrow('outside');
  });
});

describe('a signature check', () => {
  const body = Buffer.from('{"entry":[]}', 'utf8');
  const hex = createHmac('sha256', 'secret').update(body).digest('hex');

  it('takes the right signature in hex, base64 and with a prefix', () => {
    expect(verifyHmac({ secret: 'secret', data: body, signature: hex })).toBe(true);
    expect(verifyHmac({ secret: 'secret', data: body, signature: hex.toUpperCase() })).toBe(true);
    expect(verifyHmac({ secret: 'secret', data: body, signature: `sha256=${hex}`, prefix: 'sha256=' })).toBe(true);
    const b64 = createHmac('sha256', 'secret').update(body).digest('base64');
    expect(verifyHmac({ secret: 'secret', data: body, signature: b64, encoding: 'base64' })).toBe(true);
    expect(hmacOf('secret', body)).toBe(hex);
  });

  it('fails closed', () => {
    expect(verifyHmac({ secret: 'other', data: body, signature: hex })).toBe(false);
    expect(verifyHmac({ secret: '', data: body, signature: hex })).toBe(false);
    expect(verifyHmac({ secret: '  ', data: body, signature: hex })).toBe(false);
    expect(verifyHmac({ secret: 'secret', data: body, signature: null })).toBe(false);
    expect(verifyHmac({ secret: 'secret', data: body, signature: hex, prefix: 'sha256=' })).toBe(false);
    expect(verifyHmac({ secret: 'secret', data: body, signature: 'sha256=', prefix: 'sha256=' })).toBe(false);
    expect(verifyHmac({ secret: 'secret', data: Buffer.from('{"entry":[1]}'), signature: hex })).toBe(false);
  });

  it('compares values of any length', () => {
    expect(safeEqual('a', 'a')).toBe(true);
    expect(safeEqual('a', 'ab')).toBe(false);
    expect(safeEqual(Buffer.from([1, 2]), Buffer.from([1, 2]))).toBe(true);
  });
});

describe('ids seen within a time', () => {
  it('says an id is new once, and new again after it is dropped', async () => {
    let clock = 1_000_000;
    const collection = await memoryRecords().collection('seen');
    const seen = seenIds(collection, { keepMs: 48 * 3_600_000, now: () => clock });
    expect(await seen.first('mid.1')).toBe(true);
    expect(await seen.first('mid.1')).toBe(false);
    expect(await seen.has('mid.1')).toBe(true);
    clock += 47 * 3_600_000;
    expect(await seen.first('mid.1')).toBe(false);
    clock += 2 * 3_600_000;
    expect(await seen.has('mid.1')).toBe(false);
    expect(await seen.first('mid.1')).toBe(true);
  });

  it('drops old ids from the collection', async () => {
    let clock = 0;
    const collection = await memoryRecords().collection('seen');
    const seen = seenIds(collection, { keepMs: 1000, sweepMs: 10_000, now: () => clock });
    await seen.first('a');
    await seen.first('b with spaces and / slashes');
    expect(await collection.list()).toHaveLength(2);
    clock = 2000;
    expect(await seen.sweep()).toBe(2);
    expect(await collection.list()).toHaveLength(0);
  });

  it('keeps one of two deliveries that arrive together', async () => {
    const collection = await memoryRecords().collection('seen');
    const seen = seenIds(collection, { keepMs: 1000 });
    const answers = await Promise.all([seen.first('x'), seen.first('x')]);
    expect(answers.filter(Boolean)).toHaveLength(1);
  });
});

describe('a limiter per key', () => {
  it('refuses a call past the limit and says when one fits', () => {
    const limiter = createLimiter(() => 0);
    const rule = { limit: 2, windowMs: 1000 };
    expect(limiter.take('a', rule, 0).ok).toBe(true);
    expect(limiter.take('a', rule, 100).ok).toBe(true);
    const refused = limiter.take('a', rule, 200);
    expect(refused).toEqual({ ok: false, used: 2, retryAfterMs: 800 });
    expect(limiter.take('b', rule, 200).ok).toBe(true);
    expect(limiter.take('a', rule, 1000).ok).toBe(true);
  });

  it('counts a call against every rule, or none', () => {
    const limiter = createLimiter();
    const rules = [{ limit: 3, windowMs: 1000 }, { limit: 4, windowMs: 3_600_000 }];
    for (let i = 0; i < 3; i += 1) expect(limiter.take('k', rules, i).ok).toBe(true);
    expect(limiter.take('k', rules, 10).ok).toBe(false);
    expect(limiter.take('k', rules, 2000).ok).toBe(true);
    const hour = limiter.take('k', rules, 3000);
    expect(hour.ok).toBe(false);
    expect(hour.retryAfterMs).toBe(3_600_000 - 3000);
    expect(limiter.peek('k', rules, 3_600_001).ok).toBe(true);
  });

  it('forgets a key', () => {
    const limiter = createLimiter();
    const rule = { limit: 1, windowMs: 60_000 };
    limiter.take('k', rule, 0);
    expect(limiter.take('k', rule, 1).ok).toBe(false);
    limiter.reset('k');
    expect(limiter.take('k', rule, 2).ok).toBe(true);
  });
});
