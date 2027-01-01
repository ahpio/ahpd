import { describe, expect, it } from 'vitest';
import { checkCondition, meets, type Condition } from '../src/collections/condition.js';

const fields = ['status', 'priority', 'dueAt', 'done'];
const types = { status: { type: 'string' }, priority: { type: 'integer' }, done: { type: 'boolean' } };
const ok = (one: unknown): void => { checkCondition(one, fields, types, 'test'); };

describe('when', () => {
  const a: Condition = { field: 'status', equals: 'seed' };
  const b: Condition = { field: 'priority', gt: 3 };
  const rows = {
    both: { status: 'seed', priority: 5 },
    onlyA: { status: 'seed', priority: 1 },
    onlyB: { status: 'done', priority: 5 },
    neither: { status: 'done', priority: 1 },
  };
  const table = (when: Condition): boolean[] => Object.values(rows).map((row) => meets(when, row));

  it('combines tests as A or B, not A and not B, not A or B, A or not B', () => {
    expect(table({ any: [a, b] })).toEqual([true, true, true, false]);
    expect(table({ all: [{ not: a }, { not: b }] })).toEqual([false, false, false, true]);
    expect(table({ any: [{ not: a }, b] })).toEqual([true, false, true, true]);
    expect(table({ any: [a, { not: b }] })).toEqual([true, true, false, true]);
  });

  it('tests equality, sets, presence and numbers', () => {
    expect(meets({ field: 'status', notEquals: 'parked' }, { status: 'seed' })).toBe(true);
    expect(meets({ field: 'status', in: ['seed', 'done'] }, { status: 'done' })).toBe(true);
    expect(meets({ field: 'status', notIn: ['seed', 'done'] }, { status: 'done' })).toBe(false);
    expect(meets({ field: 'dueAt', exists: false }, { dueAt: null })).toBe(true);
    expect(meets({ field: 'dueAt', exists: true }, { dueAt: 'x' })).toBe(true);
    expect(meets({ field: 'priority', gte: 3 }, { priority: 3 })).toBe(true);
    expect(meets({ field: 'priority', lt: 3 }, { priority: 3 })).toBe(false);
    expect(meets({ field: 'priority', lte: 3 }, { priority: 'x' })).toBe(false);
    expect(meets({ field: 'done', equals: false }, { done: false })).toBe(true);
  });

  it('accepts the tests above and refuses the wrong ones', () => {
    ok({ field: 'status', equals: 'seed' });
    ok({ any: [{ field: 'status', in: ['a'] }, { not: { field: 'priority', lte: 2 } }] });
    expect(() => ok({ field: 'nope', equals: 1 })).toThrow(/field of the kind/);
    expect(() => ok({ field: 'status', equals: 'a', notEquals: 'b' })).toThrow(/exactly one/);
    expect(() => ok({ field: 'status' })).toThrow(/exactly one/);
    expect(() => ok({ field: 'status', gt: 1 })).toThrow(/needs a number field/);
    expect(() => ok({ field: 'priority', gt: '1' })).toThrow(/must be a number/);
    expect(() => ok({ any: [] })).toThrow(/list of 1/);
    expect(() => ok({ any: [a], not: a })).toThrow(/only one/);
    expect(() => ok({ field: 'status', in: [{}] })).toThrow(/list of 1 to 32/);
    expect(() => ok({ not: { not: { not: { not: { not: { not: a } } } } } })).toThrow(/deeper/);
  });
});
