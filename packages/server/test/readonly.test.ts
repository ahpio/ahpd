import { describe, expect, it } from 'vitest';
import { isReadOnlySchema, preserveReadOnly, readOnlyChangeIn, readOnlyPathForKey } from '../src/readonly.js';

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
