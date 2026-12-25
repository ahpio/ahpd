import { describe, expect, it } from 'vitest';
import {
  isReadOnlySchema,
  isRootOnlySchema,
  preserveReadOnly,
  preserveRootOnly,
  readOnlyChangeIn,
  readOnlyPathForKey,
  rootOnlyChangeIn,
  rootOnlyPathForKey,
} from '../src/readonly.js';

describe('generic JSON Schema readOnly helpers', () => {
  it('detects readOnly options declared inside allOf across all helpers', () => {
    const schema = {
      type: 'object',
      properties: { region: { type: 'string' } },
      allOf: [
        {
          properties: {
            remoteCommands: { type: 'boolean', readOnly: true },
            remote: {
              type: 'object',
              properties: {
                enabled: { type: 'boolean', readOnly: true },
                label: { type: 'string' },
              },
            },
          },
        },
      ],
    };

    expect(readOnlyPathForKey(schema, 'remoteCommands', undefined, true)).toBe('remoteCommands');
    expect(readOnlyPathForKey(schema, 'remoteCommands', true, true)).toBe('remoteCommands');
    expect(readOnlyPathForKey(schema, 'remoteCommands', undefined, undefined)).toBe('remoteCommands');
    expect(readOnlyPathForKey(schema, 'region', 'eu', 'us')).toBeUndefined();

    expect(readOnlyPathForKey(schema, 'remote', { enabled: true, label: 'a' }, { enabled: false, label: 'a' }))
      .toBe('remote.enabled');
    expect(readOnlyPathForKey(schema, 'remote', { enabled: true, label: 'a' }, { enabled: true, label: 'b' }))
      .toBeUndefined();

    expect(readOnlyChangeIn(schema, {}, { remoteCommands: true })).toBe('remoteCommands');
    expect(readOnlyChangeIn(schema, { remoteCommands: true }, { remoteCommands: true, region: 'us' })).toBeUndefined();

    expect(preserveReadOnly(
      schema,
      { remoteCommands: true, region: 'eu', remote: { enabled: true, label: 'old' } },
      { region: 'us', remote: { label: 'new' } },
      { region: 'us', remote: { label: 'new' } },
    )).toEqual({
      region: 'us',
      remoteCommands: true,
      remote: { enabled: true, label: 'new' },
    });
  });

  it('follows local JSON Pointer $ref, handles cycles, and fails closed on unresolvable $ref', () => {
    const schema = {
      $defs: {
        Switch: { type: 'boolean', readOnly: true },
        Remote: {
          type: 'object',
          properties: {
            enabled: { $ref: '#/$defs/Switch' },
            label: { type: 'string' },
          },
        },
        Node: {
          type: 'object',
          properties: {
            locked: { type: 'boolean', readOnly: true },
            next: { $ref: '#/$defs/Node' },
          },
        },
      },
      type: 'object',
      properties: {
        remoteCommands: { $ref: '#/$defs/Switch' },
        remote: { $ref: '#/$defs/Remote' },
        chain: { $ref: '#/$defs/Node' },
        broken: { $ref: '#/$defs/DoesNotExist' },
        external: { $ref: 'https://example.com/schema.json' },
      },
    };

    expect(readOnlyPathForKey(schema, 'remoteCommands', undefined, true)).toBe('remoteCommands');
    expect(readOnlyChangeIn(schema, {}, { remoteCommands: true })).toBe('remoteCommands');

    expect(readOnlyPathForKey(schema, 'remote', { enabled: true }, { enabled: false })).toBe('remote.enabled');
    expect(readOnlyPathForKey(schema, 'remote', { enabled: true, label: 'a' }, { enabled: true, label: 'b' })).toBeUndefined();

    // Circular $ref terminates cleanly and still catches nested readOnly fields.
    expect(readOnlyPathForKey(schema, 'chain', { next: { locked: true } }, { next: { locked: false } }))
      .toBe('chain.next.locked');
    expect(readOnlyPathForKey(schema, 'chain', { next: { locked: true } }, { next: { locked: true } }))
      .toBeUndefined();

    // Unresolvable local or external $ref fails closed.
    expect(readOnlyPathForKey(schema, 'broken', undefined, 'x')).toBe('broken');
    expect(readOnlyChangeIn(schema, {}, { broken: 'x' })).toBe('broken');
    expect(readOnlyPathForKey(schema, 'external', undefined, 'x')).toBe('external');
    expect(readOnlyChangeIn(schema, {}, { external: 'x' })).toBe('external');

    expect(preserveReadOnly(
      schema,
      { remoteCommands: true, remote: { enabled: true, label: 'old' } },
      { remote: { label: 'new' } },
      { remote: { label: 'new' } },
    )).toEqual({
      remoteCommands: true,
      remote: { enabled: true, label: 'new' },
    });
  });

  it('checks anyOf and oneOf branches without blocking ordinary nullable fields', () => {
    const schema = {
      type: 'object',
      properties: {
        nullableEditable: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        nullableReadOnly: { anyOf: [{ type: 'boolean', readOnly: true }, { type: 'null' }] },
      },
      oneOf: [
        { properties: { modeSwitch: { type: 'boolean', readOnly: true } } },
        { properties: { modeLabel: { type: 'string' } } },
      ],
    };

    expect(isReadOnlySchema(schema.properties.nullableEditable, schema)).toBe(false);
    expect(readOnlyPathForKey(schema, 'nullableEditable', null, 'hello')).toBeUndefined();
    expect(readOnlyChangeIn(schema, { nullableEditable: null }, { nullableEditable: 'hello' })).toBeUndefined();

    expect(isReadOnlySchema(schema.properties.nullableReadOnly, schema)).toBe(true);
    expect(readOnlyPathForKey(schema, 'nullableReadOnly', null, true)).toBe('nullableReadOnly');
    expect(readOnlyChangeIn(schema, { nullableReadOnly: null }, { nullableReadOnly: true })).toBe('nullableReadOnly');

    expect(readOnlyPathForKey(schema, 'modeSwitch', undefined, true)).toBe('modeSwitch');
    expect(readOnlyChangeIn(schema, {}, { modeSwitch: true })).toBe('modeSwitch');
    expect(readOnlyPathForKey(schema, 'modeLabel', 'a', 'b')).toBeUndefined();
  });
});

describe('generic JSON Schema rootOnly helpers', () => {
  it('detects rootOnly through allOf, anyOf, oneOf, local $ref, cycles, and fails closed on unresolvable $ref', () => {
    const schema = {
      $defs: {
        Prefix: { type: 'string', rootOnly: true },
        Chain: {
          type: 'object',
          properties: {
            locked: { type: 'string', rootOnly: true },
            next: { $ref: '#/$defs/Chain' },
          },
        },
      },
      type: 'object',
      properties: {
        region: { type: 'string' },
        readOnlyFlag: { type: 'boolean', readOnly: true },
        plainEnv: { type: 'array', items: { type: 'string' }, rootOnly: true },
        nullableRoot: { anyOf: [{ type: 'string', rootOnly: true }, { type: 'null' }] },
        chain: { $ref: '#/$defs/Chain' },
        broken: { $ref: '#/$defs/Missing' },
        external: { $ref: 'https://example.com/schema.json' },
      },
      allOf: [
        {
          properties: {
            systemd: {
              type: 'object',
              properties: {
                prefix: { $ref: '#/$defs/Prefix' },
                label: { type: 'string' },
              },
            },
          },
        },
      ],
      oneOf: [
        { properties: { rootOneOf: { type: 'boolean', rootOnly: true } } },
        { properties: { openOneOf: { type: 'string' } } },
      ],
    };

    // rootOnly and readOnly stay distinct.
    expect(isRootOnlySchema(schema.properties.readOnlyFlag, schema)).toBe(false);
    expect(isReadOnlySchema(schema.properties.plainEnv, schema)).toBe(false);
    expect(isRootOnlySchema(schema.properties.plainEnv, schema)).toBe(true);

    // Top-level, allOf + $ref, anyOf, oneOf, and cyclic $ref.
    expect(rootOnlyPathForKey(schema, 'plainEnv', ['A'], ['A', 'NODE_OPTIONS'])).toBe('plainEnv');
    expect(rootOnlyPathForKey(schema, 'plainEnv', ['A'], undefined)).toBe('plainEnv');
    expect(rootOnlyPathForKey(schema, 'region', 'eu', 'us')).toBeUndefined();
    expect(rootOnlyPathForKey(schema, 'systemd', { prefix: 'ahpd-', label: 'a' }, { prefix: '', label: 'a' }))
      .toBe('systemd.prefix');
    expect(rootOnlyPathForKey(schema, 'systemd', { prefix: 'ahpd-', label: 'a' }, { prefix: 'ahpd-', label: 'b' }))
      .toBeUndefined();
    expect(rootOnlyPathForKey(schema, 'nullableRoot', null, 'x')).toBe('nullableRoot');
    expect(rootOnlyPathForKey(schema, 'rootOneOf', undefined, true)).toBe('rootOneOf');
    expect(rootOnlyPathForKey(schema, 'openOneOf', 'a', 'b')).toBeUndefined();
    expect(rootOnlyPathForKey(schema, 'chain', { next: { locked: 'a' } }, { next: { locked: 'b' } }))
      .toBe('chain.next.locked');
    expect(rootOnlyPathForKey(schema, 'chain', { next: { locked: 'a' } }, { next: { locked: 'a' } }))
      .toBeUndefined();

    // Unresolvable local or external $ref fails closed for rootOnly too.
    expect(rootOnlyPathForKey(schema, 'broken', undefined, 'x')).toBe('broken');
    expect(rootOnlyChangeIn(schema, {}, { broken: 'x' })).toBe('broken');
    expect(rootOnlyPathForKey(schema, 'external', undefined, 'x')).toBe('external');
    expect(rootOnlyChangeIn(schema, {}, { external: 'x' })).toBe('external');

    // preserveRootOnly keeps omitted rootOnly fields while leaving explicit null removals untouched.
    expect(preserveRootOnly(
      schema,
      { plainEnv: ['LOG_LEVEL'], region: 'eu', systemd: { prefix: 'ahpd-', label: 'old' } },
      { region: 'us', systemd: { label: 'new' } },
      { region: 'us', systemd: { label: 'new' } },
    )).toEqual({
      region: 'us',
      plainEnv: ['LOG_LEVEL'],
      systemd: { prefix: 'ahpd-', label: 'new' },
    });
    expect(preserveRootOnly(
      schema,
      { plainEnv: ['LOG_LEVEL'], region: 'eu' },
      { plainEnv: null, region: 'us' },
      { region: 'us' },
    )).toEqual({ region: 'us' });
  });
});
