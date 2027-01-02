/**
 * The condition that offers a declarative operation on a row: one test of a
 * field, or tests combined by `all`, `any` and `not`. It only decides what a
 * client is shown; the host still checks the grant and runs it again at
 * invoke.
 */

type Scalar = string | number | boolean | null;

/** One test of a field; exactly one of the operators is set. */
export interface FieldTest {
  field: string;
  equals?: Scalar;
  notEquals?: Scalar;
  in?: Scalar[];
  notIn?: Scalar[];
  /** True when the field holds a value, false when it is absent or null. */
  exists?: boolean;
  gt?: number;
  gte?: number;
  lt?: number;
  lte?: number;
}

export type Condition = FieldTest | { all: Condition[] } | { any: Condition[] } | { not: Condition };

const OPERATORS = ['equals', 'notEquals', 'in', 'notIn', 'exists', 'gt', 'gte', 'lt', 'lte'] as const;
const MAX_DEPTH = 4;
const MAX_TESTS = 16;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isScalar = (value: unknown): value is Scalar => value === null || ['string', 'number', 'boolean'].includes(typeof value);

/** Check a condition; `types` gives each schema property's JSON Schema type, for the number tests. */
export function checkCondition(held: unknown, fields: readonly string[], types: Readonly<Record<string, unknown>>, where: string): void {
  let tests = 0;
  const walk = (one: unknown, depth: number): void => {
    if (depth > MAX_DEPTH) throw new Error(`${where}: when nests deeper than ${String(MAX_DEPTH)}`);
    if (!isObject(one)) throw new Error(`${where}: when must be an object`);
    const combinators = ['all', 'any', 'not'].filter((key) => one[key] !== undefined);
    if (combinators.length > 0) {
      if (combinators.length !== 1 || Object.keys(one).length !== 1) throw new Error(`${where}: a combined when has only one of all, any or not`);
      const key = combinators[0]!;
      if (key === 'not') return walk(one.not, depth + 1);
      const inner = one[key];
      if (!Array.isArray(inner) || inner.length === 0 || inner.length > MAX_TESTS) throw new Error(`${where}: ${key} must be a list of 1 to ${String(MAX_TESTS)} conditions`);
      for (const each of inner) walk(each, depth + 1);
      return;
    }
    tests += 1;
    if (tests > MAX_TESTS) throw new Error(`${where}: when holds more than ${String(MAX_TESTS)} tests`);
    const field = one.field;
    if (typeof field !== 'string' || !fields.includes(field)) throw new Error(`${where}: when must name a field of the kind`);
    const used = OPERATORS.filter((key) => one[key] !== undefined);
    if (used.length !== 1 || Object.keys(one).length !== 2) throw new Error(`${where}: a test on ${field} has exactly one of ${OPERATORS.join(', ')}`);
    const operator = used[0]!;
    const value = one[operator];
    if (operator === 'equals' || operator === 'notEquals') {
      if (!isScalar(value)) throw new Error(`${where}: ${operator} must be a string, a number, a boolean or null`);
    }
    else if (operator === 'in' || operator === 'notIn') {
      if (!Array.isArray(value) || value.length === 0 || value.length > 32 || !value.every(isScalar)) throw new Error(`${where}: ${operator} must be a list of 1 to 32 values`);
    }
    else if (operator === 'exists') {
      if (typeof value !== 'boolean') throw new Error(`${where}: exists must be true or false`);
    }
    else {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${where}: ${operator} must be a number`);
      const type = (types[field] as { type?: unknown } | undefined)?.type;
      if (types[field] !== undefined && type !== 'number' && type !== 'integer') throw new Error(`${where}: ${operator} needs a number field, and ${field} is not one`);
    }
  };
  walk(held, 0);
}

/** Whether a row meets a checked condition. */
export function meets(condition: Condition, record: Readonly<Record<string, unknown>>): boolean {
  if ('all' in condition) return condition.all.every((one) => meets(one, record));
  if ('any' in condition) return condition.any.some((one) => meets(one, record));
  if ('not' in condition) return !meets(condition.not, record);
  const held = record[condition.field];
  if (condition.equals !== undefined) return held === condition.equals;
  if (condition.notEquals !== undefined) return held !== condition.notEquals;
  if (condition.in !== undefined) return condition.in.includes(held as Scalar);
  if (condition.notIn !== undefined) return !condition.notIn.includes(held as Scalar);
  if (condition.exists !== undefined) return (held !== undefined && held !== null) === condition.exists;
  if (typeof held !== 'number') return false;
  if (condition.gt !== undefined) return held > condition.gt;
  if (condition.gte !== undefined) return held >= condition.gte;
  if (condition.lt !== undefined) return held < condition.lt;
  return condition.lte !== undefined && held <= condition.lte;
}
