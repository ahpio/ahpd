/**
 * Generic JSON Schema `readOnly: true` and `rootOnly: true` helpers.
 *
 * Works against any JSON Schema object (top-level or nested through
 * `properties`, `patternProperties`, `additionalProperties`, `items`, `allOf`,
 * `anyOf`, `oneOf` and local JSON Pointer `$ref`). An unresolvable `$ref`
 * fails closed (treated as both `readOnly: true` and `rootOnly: true`) so an
 * unfollowable schema never silently permits writes. Returns plain offending
 * paths rather than formatted error sentences, so each caller decides how to
 * present a refusal.
 */

import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@ahpd/sdk';

type SchemaFlag = 'readOnly' | 'rootOnly';

/** Sentinel schema used to fail closed when a `$ref` cannot be resolved locally. */
const UNRESOLVABLE_REF: Record<string, unknown> = Object.freeze({ readOnly: true, rootOnly: true });

/** One path below another, with a dot only when there is a parent. */
const under = (base: string, tail: string): string => (base === '' ? tail : `${base}.${tail}`);

/** Follow a local JSON Pointer `$ref` (such as `#/$defs/Remote`) inside `root`. */
const resolveRef = (root: Record<string, unknown>, ref: string): Record<string, unknown> | undefined => {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let current: unknown = root;
  for (const segment of ref.slice(2).split('/')) {
    if (!isRecord(current)) return undefined;
    const key = segment.replace(/~1/gu, '/').replace(/~0/gu, '~');
    if (!Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return isRecord(current) ? current : undefined;
};

/**
 * Expand a schema node through `$ref`, `allOf`, `anyOf` and `oneOf`, returning
 * every concrete schema node that applies to the same value.
 *
 * Unresolvable `$ref` entries include `UNRESOLVABLE_REF` so callers fail closed
 * instead of silently allowing writes. Cycles are broken via `seen`.
 */
const expandNodes = (
  schema: Record<string, unknown> | undefined,
  root: Record<string, unknown>,
  seen = new Set<object>(),
  out: Record<string, unknown>[] = [],
): Record<string, unknown>[] => {
  if (schema === undefined || seen.has(schema)) return out;
  seen.add(schema);
  out.push(schema);

  const ref = schema['$ref'];
  if (typeof ref === 'string') {
    const target = resolveRef(root, ref);
    if (target === undefined) out.push(UNRESOLVABLE_REF);
    else expandNodes(target, root, seen, out);
  }

  for (const combinator of ['allOf', 'anyOf', 'oneOf'] as const) {
    const branches = schema[combinator];
    if (!Array.isArray(branches)) continue;
    for (const branch of branches) {
      if (isRecord(branch)) expandNodes(branch, root, seen, out);
    }
  }
  return out;
};

/**
 * Every schema node that governs property `key` on an object schema, expanding
 * through `$ref`, `allOf`, `anyOf` and `oneOf`.
 */
const propertySchemasOf = (
  schema: Record<string, unknown>,
  key: string,
  root: Record<string, unknown>,
): Record<string, unknown>[] => {
  const found: Record<string, unknown>[] = [];
  for (const node of expandNodes(schema, root)) {
    let matched = false;
    const properties = isRecord(node['properties']) ? node['properties'] : undefined;
    if (properties !== undefined && Object.hasOwn(properties, key) && isRecord(properties[key])) {
      found.push(properties[key] as Record<string, unknown>);
      matched = true;
    }
    const patterns = isRecord(node['patternProperties']) ? node['patternProperties'] : undefined;
    if (patterns !== undefined) {
      for (const [pattern, sub] of Object.entries(patterns)) {
        if (isRecord(sub) && new RegExp(pattern, 'u').test(key)) {
          found.push(sub);
          matched = true;
        }
      }
    }
    if (!matched && isRecord(node['additionalProperties'])) {
      found.push(node['additionalProperties'] as Record<string, unknown>);
    }
  }
  return found;
};

/** Every schema node that governs element `index` of an array schema. */
const itemSchemasOf = (
  schema: Record<string, unknown>,
  index: number,
  root: Record<string, unknown>,
): Record<string, unknown>[] => {
  const found: Record<string, unknown>[] = [];
  for (const node of expandNodes(schema, root)) {
    const items = node['items'];
    if (isRecord(items)) found.push(items);
    else if (Array.isArray(items) && isRecord(items[index])) found.push(items[index] as Record<string, unknown>);
  }
  return found;
};

/** Whether a schema node itself carries `<flag>: true` (including via `$ref`, `allOf`, `anyOf` or `oneOf`). */
const hasFlag = (
  flag: SchemaFlag,
  schema: Record<string, unknown> | undefined,
  root: Record<string, unknown> | undefined = schema,
): boolean => {
  if (schema === undefined || root === undefined) return false;
  return expandNodes(schema, root).some((node) => node[flag] === true);
};

/** Whether a schema node itself is marked `readOnly: true` (including via `$ref`, `allOf`, `anyOf` or `oneOf`). */
export const isReadOnlySchema = (
  schema: Record<string, unknown> | undefined,
  root: Record<string, unknown> | undefined = schema,
): boolean => hasFlag('readOnly', schema, root);

/** Whether a schema node itself is marked `rootOnly: true` (including via `$ref`, `allOf`, `anyOf` or `oneOf`). */
export const isRootOnlySchema = (
  schema: Record<string, unknown> | undefined,
  root: Record<string, unknown> | undefined = schema,
): boolean => hasFlag('rootOnly', schema, root);

/**
 * The first path whose schema marks `<flag>: true` and whose value changed
 * between `held` and `next`, or `undefined` when every marked field is
 * untouched.
 */
const flaggedChangeIn = (
  flag: SchemaFlag,
  schema: Record<string, unknown> | undefined,
  held: unknown,
  next: unknown,
  path = '',
  root: Record<string, unknown> | undefined = schema,
): string | undefined => {
  if (schema === undefined || root === undefined) return undefined;
  const walking = new Set<string>();
  const walk = (node: Record<string, unknown>, before: unknown, after: unknown, at: string): string | undefined => {
    if (isDeepStrictEqual(before, after)) return undefined;
    if (hasFlag(flag, node, root)) return at;
    // Guard against cyclic schemas paired with cyclic/deep paths at the same node.
    const mark = at;
    if (walking.has(mark)) return undefined;
    walking.add(mark);
    try {
      if (Array.isArray(before) || Array.isArray(after)) {
        const prev = Array.isArray(before) ? before : [];
        const curr = Array.isArray(after) ? after : [];
        const len = Math.max(prev.length, curr.length);
        for (let i = 0; i < len; i++) {
          for (const sub of itemSchemasOf(node, i, root)) {
            const hit = walk(sub, prev[i], curr[i], `${at}[${String(i)}]`);
            if (hit !== undefined) return hit;
          }
        }
      }
      if (isRecord(before) || isRecord(after)) {
        const prev = isRecord(before) ? before : {};
        const curr = isRecord(after) ? after : {};
        const keys = new Set([...Object.keys(prev), ...Object.keys(curr)]);
        for (const key of keys) {
          for (const sub of propertySchemasOf(node, key, root)) {
            const hit = walk(sub, prev[key], curr[key], under(at, key));
            if (hit !== undefined) return hit;
          }
        }
      }
      return undefined;
    }
    finally {
      walking.delete(mark);
    }
  };
  return walk(schema, held, next, path);
};

/**
 * The first path whose schema marks `readOnly: true` and whose value changed
 * between `held` and `next`, or `undefined` when every read-only field is
 * untouched.
 *
 * Returns `""` when the root schema itself is `readOnly: true` and the value
 * changed.
 */
export const readOnlyChangeIn = (
  schema: Record<string, unknown> | undefined,
  held: unknown,
  next: unknown,
  path = '',
  root: Record<string, unknown> | undefined = schema,
): string | undefined => flaggedChangeIn('readOnly', schema, held, next, path, root);

/**
 * The first path whose schema marks `rootOnly: true` and whose value changed
 * between `held` and `next`, or `undefined` when every root-only field is
 * untouched.
 *
 * Returns `""` when the root schema itself is `rootOnly: true` and the value
 * changed.
 */
export const rootOnlyChangeIn = (
  schema: Record<string, unknown> | undefined,
  held: unknown,
  next: unknown,
  path = '',
  root: Record<string, unknown> | undefined = schema,
): string | undefined => flaggedChangeIn('rootOnly', schema, held, next, path, root);

/**
 * The offending marked path for a single-key write on an object schema, or
 * `undefined` when the write touches no `<flag>: true` field.
 */
const flaggedPathForKey = (
  flag: SchemaFlag,
  schema: Record<string, unknown> | undefined,
  key: string,
  held: unknown,
  next: unknown,
): string | undefined => {
  if (schema === undefined) return undefined;
  if (hasFlag(flag, schema, schema)) return key;
  const subs = propertySchemasOf(schema, key, schema);
  if (subs.some((sub) => hasFlag(flag, sub, schema))) return key;
  for (const sub of subs) {
    const hit = flaggedChangeIn(flag, sub, held, next, key, schema);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

/**
 * The offending read-only path for a single-key write on an object schema, or
 * `undefined` when the write touches no `readOnly: true` field.
 *
 * A key whose own schema (or the enclosing root schema) is `readOnly: true`
 * always returns `key`, even when setting the same value or unsetting an absent
 * key. A parent object or array key containing a nested `readOnly: true` field
 * returns that nested path whenever the write would add, change or remove it.
 */
export const readOnlyPathForKey = (
  schema: Record<string, unknown> | undefined,
  key: string,
  held: unknown,
  next: unknown,
): string | undefined => flaggedPathForKey('readOnly', schema, key, held, next);

/**
 * The offending root-only path for a single-key write on an object schema, or
 * `undefined` when the write touches no `rootOnly: true` field.
 */
export const rootOnlyPathForKey = (
  schema: Record<string, unknown> | undefined,
  key: string,
  held: unknown,
  next: unknown,
): string | undefined => flaggedPathForKey('rootOnly', schema, key, held, next);

/** Deeply merge preserved values from `addition` into `target`. */
const mergePreserved = (target: unknown, addition: unknown): unknown => {
  if (addition === undefined) return target;
  if (target === undefined) return addition;
  if (isRecord(target) && isRecord(addition)) {
    const out: Record<string, unknown> = { ...target };
    for (const [key, value] of Object.entries(addition)) {
      out[key] = mergePreserved(out[key], value);
    }
    return out;
  }
  return target;
};

/** The subset of `held` that lives under `<flag>: true` nodes of `schema`, or `undefined` when none does. */
const flaggedOnly = (
  flag: SchemaFlag,
  schema: Record<string, unknown> | undefined,
  held: unknown,
  root: Record<string, unknown>,
  walking = new Set<object>(),
): unknown => {
  if (schema === undefined || held === undefined) return undefined;
  if (hasFlag(flag, schema, root)) return held;
  if (walking.has(schema)) return undefined;
  walking.add(schema);
  try {
    if (Array.isArray(held)) {
      let any = false;
      const kept = held.map((one, index) => {
        let part: unknown;
        for (const sub of itemSchemasOf(schema, index, root)) {
          part = mergePreserved(part, flaggedOnly(flag, sub, one, root, walking));
        }
        if (part !== undefined) any = true;
        return part;
      });
      return any ? kept : undefined;
    }
    if (isRecord(held)) {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(held)) {
        let kept: unknown;
        for (const sub of propertySchemasOf(schema, key, root)) {
          kept = mergePreserved(kept, flaggedOnly(flag, sub, value, root, walking));
        }
        if (kept !== undefined) out[key] = kept;
      }
      return Object.keys(out).length === 0 ? undefined : out;
    }
    return undefined;
  }
  finally {
    walking.delete(schema);
  }
};

/** Carry forward stored `<flag>: true` values that a replacement payload omitted, leaving explicit `null` removals untouched. */
const preserveFlagged = (
  flag: SchemaFlag,
  schema: Record<string, unknown> | undefined,
  held: unknown,
  asked: unknown,
  next: unknown,
  root: Record<string, unknown> | undefined = schema,
): unknown => {
  if (schema === undefined || root === undefined || held === undefined) return next;
  if (asked === null) return next;
  if (asked === undefined) {
    const kept = flaggedOnly(flag, schema, held, root);
    return mergePreserved(next, kept);
  }
  if (isRecord(held) && isRecord(asked)) {
    const base: Record<string, unknown> = isRecord(next) ? { ...next } : {};
    for (const [key, heldValue] of Object.entries(held)) {
      const childAsked = Object.hasOwn(asked, key) ? asked[key] : undefined;
      for (const sub of propertySchemasOf(schema, key, root)) {
        const preserved = preserveFlagged(flag, sub, heldValue, childAsked, base[key], root);
        if (preserved !== undefined) base[key] = preserved;
      }
    }
    return Object.keys(base).length === 0 && next === undefined ? undefined : base;
  }
  return next;
};

/**
 * Carry forward stored `readOnly: true` values that a replacement payload
 * omitted, while leaving explicit `null` removals untouched so
 * `readOnlyChangeIn` refuses them.
 */
export const preserveReadOnly = (
  schema: Record<string, unknown> | undefined,
  held: unknown,
  asked: unknown,
  next: unknown,
  root: Record<string, unknown> | undefined = schema,
): unknown => preserveFlagged('readOnly', schema, held, asked, next, root);

/**
 * Carry forward stored `rootOnly: true` values that a replacement payload
 * omitted, while leaving explicit `null` removals untouched so
 * `rootOnlyChangeIn` refuses them.
 */
export const preserveRootOnly = (
  schema: Record<string, unknown> | undefined,
  held: unknown,
  asked: unknown,
  next: unknown,
  root: Record<string, unknown> | undefined = schema,
): unknown => preserveFlagged('rootOnly', schema, held, asked, next, root);
