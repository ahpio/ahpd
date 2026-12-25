import { expect, it } from 'vitest';
import { loggerOf } from '../src/log.js';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { ServedRow } from '../src/lists/channel.js';
import type { ListKind, ListKindHandle, ListRow } from '../src/types/lists.js';
import type { LoaderContext, ServedChannel } from '../src/types/plugin.js';
import type { Grant, Principal } from '../src/types/users.js';
import type { Vault } from '../src/types/vault.js';

/*
 * Generic list-row secret handling in `listChannel` (reusing `owners.ts`) and
 * read-only `host.vaultBindingAllows` scoped to the calling plugin's own lists.
 */

const root = '/nonexistent-list-secrets';
const context = (): LoaderContext => ({
  path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {},
});

const memoryVault = (): Vault & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return {
    held,
    get: async (name) => held.get(name),
    set: async (name, value) => { held.set(name, value); },
    delete: async (name) => held.delete(name),
    list: async () => [...held.keys()].sort(),
  };
};

/** Recursive JSON Schema validator matching `@cofold/commands`'s string/object/minLength/required checks. */
const checkSchema = (value: unknown, schema: Record<string, unknown>, label: string): void => {
  if (schema['type'] === 'string') {
    if (typeof value !== 'string') throw new Error(`${label} must be a string`);
    if (typeof schema['minLength'] === 'number' && value.length < schema['minLength']) {
      throw new Error(`${label} must be at least ${schema['minLength']} characters`);
    }
    return;
  }
  if (schema['type'] === 'array') {
    if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
    if (typeof schema['items'] === 'object' && schema['items'] !== null) {
      value.forEach((one, idx) => checkSchema(one, schema['items'] as Record<string, unknown>, `${label}[${idx}]`));
    }
    return;
  }
  if (schema['type'] === 'object' || schema['properties'] !== undefined || schema['additionalProperties'] !== undefined) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${label} must be an object`);
    }
    const bag = value as Record<string, unknown>;
    const required = Array.isArray(schema['required']) ? schema['required'] as string[] : [];
    for (const field of required) {
      if (bag[field] === undefined) throw new Error(`${label}.${field} is required`);
    }
    const properties = (typeof schema['properties'] === 'object' && schema['properties'] !== null
      ? schema['properties'] : {}) as Record<string, Record<string, unknown>>;
    const additional = typeof schema['additionalProperties'] === 'object' && schema['additionalProperties'] !== null
      ? schema['additionalProperties'] as Record<string, unknown>
      : undefined;
    for (const [key, one] of Object.entries(bag)) {
      if (one === undefined) continue;
      if (key in properties) checkSchema(one, properties[key]!, `${label}.${key}`);
      else if (additional !== undefined) checkSchema(one, additional, `${label}.${key}`);
    }
  }
};

const SERVICE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1 },
    token: { type: 'string', minLength: 1, secret: true },
    masked: { type: 'string', writeOnly: true, secret: false },
    restart: { type: 'string' },
    env: { type: 'object', additionalProperties: { type: 'string', secret: true } },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        required: ['url'],
        properties: {
          url: { type: 'string' },
          key: { type: 'string', secret: true },
        },
      },
    },
    settings: {
      type: 'object',
      properties: {
        schema: { type: 'object' },
        values: { type: 'object', additionalProperties: { type: 'string' } },
      },
    },
  },
};

const CONFIGURE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    restart: { type: 'string' },
    env: { type: 'object', additionalProperties: { type: 'string', secret: true } },
    settings: {
      type: 'object',
      properties: {
        values: { type: 'object', additionalProperties: { type: 'string' } },
      },
    },
  },
};

const settingsSecretPaths = (record: Record<string, unknown>): string[] => {
  const settings = record['settings'] as { schema?: { properties?: Record<string, Record<string, unknown>> } } | undefined;
  const props = settings?.schema?.properties;
  if (props === undefined) return [];
  return Object.entries(props)
    .filter(([, def]) => def?.['format'] === 'secret')
    .map(([key]) => `settings.values.${key}`);
};

interface FixtureOptions {
  instances?: boolean;
  hostOnlyInstances?: boolean;
  withRowKey?: boolean;
  rowKey?: ListKind['rowKey'];
  withSecretPaths?: boolean;
  mayReference?: ListKind['mayReference'];
  bindings?: Set<string>;
  failInvoke?: (op: string, input?: Record<string, unknown>) => string | undefined;
  returnWrongCreateKey?: string;
}

function setup(opts: FixtureOptions = {}) {
  const vault = memoryVault();
  const rows = new Map<string, ListRow>();
  const seenInputs: { op: string; input?: Record<string, unknown> }[] = [];
  const bindingCalls: { label: string; secret: string }[] = [];
  const warnings: string[] = [];
  let handle: ListKindHandle | undefined;

  const { host, contribution } = pluginHost('services', context(), {
    vault: () => vault,
    alert: (one) => { warnings.push(one.text); },
    vaultBindingAllows: async (label, secret) => {
      bindingCalls.push({ label, secret });
      return opts.bindings?.has(`${label} ${secret}`) === true;
    },
  });

  host.registerGrants('service', { operations: ['configure'] });
  host.registerList({
    name: 'service',
    channel: 'x-ahpd-services',
    title: 'Services',
    ...(opts.instances === true ? { instances: true } : {}),
  });

  const defaultMayReference: ListKind['mayReference'] = async (row, name) => {
    const label = row.instance === undefined ? `service:${row.id}` : `service:${row.instance}/${row.id}`;
    if (await host.vaultBindingAllows?.(label, name)) return true;
    return `secret ${name} is not bound; run: ahpd vault bind ${label} ${name}`;
  };

  handle = host.registerKind({
    channel: 'x-ahpd-services',
    name: 'unit',
    title: 'Unit',
    schema: SERVICE_SCHEMA,
    operations: [
      { id: 'configure', label: 'Configure', grant: 'service:configure', input: CONFIGURE_SCHEMA },
    ],
    ...(opts.withSecretPaths === false ? {} : { secretPaths: settingsSecretPaths }),
    ...(opts.withRowKey === false ? {} : {
      rowKey: opts.rowKey ?? ((input) => {
        const name = typeof input['name'] === 'string' ? input['name'] : undefined;
        if (name === undefined) return undefined;
        if (opts.instances === true) {
          const inst = typeof input['instance'] === 'string' ? input['instance'] : undefined;
          return inst === undefined ? undefined : `${inst}/${name}`;
        }
        return name;
      }),
    }),
    ...(opts.mayReference === undefined ? (opts.bindings === undefined ? {} : { mayReference: defaultMayReference }) : { mayReference: opts.mayReference }),
    rows: {
      list: (_query, instance) => [...rows.values()].filter((one) => one.instance === instance),
      read: (id, instance) => rows.get(instance === undefined ? id : `${instance}/${id}`),
    },
    invoke: (op, row, input) => {
      seenInputs.push({ op, ...(input === undefined ? {} : { input: structuredClone(input) }) });
      const err = opts.failInvoke?.(op, input);
      if (err !== undefined) throw new Error(err);

      if (op === 'create' && input !== undefined) {
        const id = opts.returnWrongCreateKey ?? String(input['name']);
        const instance = opts.instances === true ? String(input['instance']) : undefined;
        const key = instance === undefined ? id : `${instance}/${id}`;
        rows.set(key, { id, ...(instance === undefined ? {} : { instance }), record: structuredClone(input) });
        return key;
      }
      if (op === 'update' && row !== undefined && input !== undefined) {
        const key = row.instance === undefined ? row.id : `${row.instance}/${row.id}`;
        rows.set(key, { ...row, record: structuredClone(input) });
        return undefined;
      }
      if (op === 'configure' && row !== undefined && input !== undefined) {
        const key = row.instance === undefined ? row.id : `${row.instance}/${row.id}`;
        const prev = row.record;
        const next: Record<string, unknown> = { ...prev };
        if ('restart' in input) next['restart'] = input['restart'];
        if ('env' in input) next['env'] = input['env'];
        if ('settings' in input) {
          const prevSettings = (prev['settings'] as Record<string, unknown> | undefined) ?? {};
          const inSettings = input['settings'] as Record<string, unknown>;
          next['settings'] = { ...prevSettings, ...inSettings };
        }
        rows.set(key, { ...row, record: next });
        return undefined;
      }
      if (op === 'remove' && row !== undefined) {
        const key = row.instance === undefined ? row.id : `${row.instance}/${row.id}`;
        rows.delete(key);
        return undefined;
      }
      return undefined;
    },
  });

  if (opts.instances === true) {
    handle.addInstance({ id: 'prod', title: 'Prod', owner: 'host' });
    if (opts.hostOnlyInstances !== true) {
      handle.addInstance({ id: 'ana-box', title: 'Ana', owner: 'user:ana' });
      handle.addInstance({ id: 'qa-box', title: 'QA', owner: 'team:qa' });
    } else {
      handle.addInstance({ id: 'open', title: 'Open' });
    }
  }

  const folded = foldHostOptions({ path: root, agents: [], vault, grants: { operation: { operations: ['invoke'] } } }, [contribution]);
  expect(folded.problems).toEqual([]);
  const channel = folded.options.channels!['x-ahpd-services'] as ServedChannel;
  const method = invokeOperation({
    channels: () => pluginOperationChannels(folded.options.channels),
    check: checkSchema,
  });

  const invoke = (operationId: string, extra: Record<string, unknown>, reader?: Principal) =>
    method.handle({ channel: 'x-ahpd-services://', operationId, ...extra }, reader, 'c1');

  const snapshot = async (reader?: Principal) =>
    await channel.channel.snapshot('x-ahpd-services://', reader, 'c1') as { records: ServedRow[] };

  return { vault, rows, seenInputs, bindingCalls, warnings, host, invoke, snapshot };
}

const user = (id: string, grants: Grant[], memberships: string[] = [], plugin?: string): Principal => ({
  id,
  roles: [],
  memberships,
  ...(plugin === undefined ? {} : { plugin }),
  can: (grant: Grant) => grants.includes(grant),
});

it('moves static nested secrets (properties, additionalProperties, arrays) and dynamic secretPaths before invoke, and masks writeOnly fields on read', async () => {
  const { vault, seenInputs, invoke, snapshot } = setup();

  const created = await invoke('unit/create', {
    input: {
      name: 'web',
      token: 'top-secret-token',
      masked: 'plain-writeonly',
      env: { API_KEY: 'api-secret-1' },
      sources: [{ url: 'https://a', key: 'src-key-1' }],
      settings: {
        schema: { properties: { SMTP_PASS: { type: 'string', format: 'secret' }, LOG_LEVEL: { type: 'string' } } },
        values: { SMTP_PASS: 'smtp-secret-1', LOG_LEVEL: 'info' },
      },
    },
  }) as ServedRow;

  // Kind invoke NEVER received any raw secret value.
  const invokeJson = JSON.stringify(seenInputs[0]?.input);
  expect(invokeJson).not.toContain('top-secret-token');
  expect(invokeJson).not.toContain('api-secret-1');
  expect(invokeJson).not.toContain('src-key-1');
  expect(invokeJson).not.toContain('smtp-secret-1');

  expect(seenInputs[0]?.input).toEqual({
    name: 'web',
    token: { $secret: 'host:service/web/token' },
    masked: 'plain-writeonly',
    env: { API_KEY: { $secret: 'host:service/web/env.API_KEY' } },
    sources: [{ url: 'https://a', key: { $secret: 'host:service/web/sources.0.key' } }],
    settings: {
      schema: { properties: { SMTP_PASS: { type: 'string', format: 'secret' }, LOG_LEVEL: { type: 'string' } } },
      values: { SMTP_PASS: { $secret: 'host:service/web/settings.values.SMTP_PASS' }, LOG_LEVEL: 'info' },
    },
  });

  expect(vault.held.get('host:service/web/token')).toBe('top-secret-token');
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('api-secret-1');
  expect(vault.held.get('host:service/web/sources.0.key')).toBe('src-key-1');
  expect(vault.held.get('host:service/web/settings.values.SMTP_PASS')).toBe('smtp-secret-1');

  // writeOnly non-secret field is masked to `<set>` on read; secret refs remain refs.
  expect(created.record['masked']).toBe('<set>');
  expect(created.record['token']).toEqual({ $secret: 'host:service/web/token' });
  const snap = await snapshot();
  expect(snap.records[0]?.record['masked']).toBe('<set>');

  // Updating with empty strings keeps existing secrets (passing minLength: 1 via checkedInput),
  // and removing dynamic SMTP_PASS deletes it from the vault.
  await invoke('unit/update', {
    target: { id: 'web' },
    input: {
      name: 'web',
      token: '',
      env: { API_KEY: '' },
      sources: [{ url: 'https://a', key: '' }],
      settings: {
        schema: { properties: { LOG_LEVEL: { type: 'string' } } },
        values: { LOG_LEVEL: 'debug' },
      },
    },
  });
  expect(vault.held.get('host:service/web/token')).toBe('top-secret-token');
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('api-secret-1');
  expect(vault.held.get('host:service/web/sources.0.key')).toBe('src-key-1');
  expect(vault.held.has('host:service/web/settings.values.SMTP_PASS')).toBe(false);
});

it('refuses create with secrets when rowKey is absent or collides, and allows create without secrets without rowKey', async () => {
  const noKey = setup({ withRowKey: false });
  // Create without secrets works even without rowKey.
  await expect(noKey.invoke('unit/create', { input: { name: 'plain' } })).resolves.toMatchObject({ id: 'plain' });
  // Create carrying a secret is refused before invoke runs.
  await expect(noKey.invoke('unit/create', { input: { name: 'secretful', env: { K: 'v' } } })).rejects.toThrow(/rowKey/);
  expect(noKey.seenInputs.filter((one) => one.input?.['name'] === 'secretful')).toEqual([]);
  expect(noKey.vault.held.size).toBe(0);

  // Colliding create on an existing row key refuses before overwriting the existing secret.
  const fx = setup();
  await fx.invoke('unit/create', { input: { name: 'web', env: { K: 'original' } } });
  await expect(fx.invoke('unit/create', { input: { name: 'web', env: { K: 'overwrite' } } })).rejects.toThrow(/already exists/);
  expect(fx.vault.held.get('host:service/web/env.K')).toBe('original');

  // If invoke returns a different key than rowKey, keep the secrets under the planned key and emit a kind-bug warning.
  const mismatch = setup({ returnWrongCreateKey: 'other-id' });
  mismatch.warnings.length = 0;
  const made = await mismatch.invoke('unit/create', { input: { name: 'web', env: { K: 'val' } } }) as ServedRow;
  expect(made.id).toBe('other-id');
  expect(mismatch.vault.held.get('host:service/web/env.K')).toBe('val');
  expect(mismatch.warnings).toHaveLength(1);
  expect(mismatch.warnings[0]).toMatch(/kind unit created other-id.*differs from rowKey web.*kind bug/);
});

it('requires rowKey and enforces ownership on non-root create into owned instances, while leaving host/unowned/root unchanged', async () => {
  const ana = user('ana', ['service:get', 'service:put'], []);
  const bo = user('bo', ['service:get', 'service:put'], []);
  const carol = user('carol', ['service:get', 'service:put'], ['qa']);

  // Without rowKey on a kind with owned instances: non-root create (even with NO secrets) is refused; root is allowed.
  const noHook = setup({ instances: true, withRowKey: false });
  await expect(noHook.invoke('unit/create', { input: { instance: 'ana-box', name: 'plain' } }, bo))
    .rejects.toThrow(/without a rowKey hook/);
  expect(noHook.seenInputs).toEqual([]);
  await expect(noHook.invoke('unit/create', { input: { instance: 'ana-box', name: 'root-made' } }, undefined))
    .resolves.toMatchObject({ id: 'root-made', instance: 'ana-box' });

  // With rowKey returning an invalid key on an owned instance: refused (never skips the check).
  const badKey = setup({ instances: true, rowKey: () => 'invalid-no-slash' });
  await expect(badKey.invoke('unit/create', { input: { instance: 'ana-box', name: 'plain' } }, bo))
    .rejects.toThrow(/returned no valid rowKey/);
  expect(badKey.seenInputs).toEqual([]);

  // With rowKey on a kind with owned instances: bo refused on ana-box & qa-box, ana allowed on ana-box,
  // team member carol allowed on qa-box, bo allowed on host-owned prod, and root allowed anywhere.
  const withHook = setup({ instances: true });
  await expect(withHook.invoke('unit/create', { input: { instance: 'ana-box', name: 't1' } }, bo))
    .rejects.toThrow(/user:ana is not bo's/);
  await expect(withHook.invoke('unit/create', { input: { instance: 'qa-box', name: 't1' } }, bo))
    .rejects.toThrow(/team:qa is not bo's/);
  await expect(withHook.invoke('unit/create', { input: { instance: 'ana-box', name: 't1' } }, ana))
    .resolves.toMatchObject({ id: 't1', instance: 'ana-box' });
  await expect(withHook.invoke('unit/create', { input: { instance: 'qa-box', name: 't2' } }, carol))
    .resolves.toMatchObject({ id: 't2', instance: 'qa-box' });
  await expect(withHook.invoke('unit/create', { input: { instance: 'prod', name: 't3' } }, bo))
    .resolves.toMatchObject({ id: 't3', instance: 'prod' });
  await expect(withHook.invoke('unit/create', { input: { instance: 'ana-box', name: 't4' } }, undefined))
    .resolves.toMatchObject({ id: 't4', instance: 'ana-box' });

  // Host-owned and unowned instances without rowKey remain unchanged for non-root callers (no secrets).
  const hostOnly = setup({ instances: true, hostOnlyInstances: true, withRowKey: false });
  await expect(hostOnly.invoke('unit/create', { input: { instance: 'prod', name: 'p1' } }, bo))
    .resolves.toMatchObject({ id: 'p1', instance: 'prod' });
  await expect(hostOnly.invoke('unit/create', { input: { instance: 'open', name: 'o1' } }, bo))
    .resolves.toMatchObject({ id: 'o1', instance: 'open' });

  // Owned-instance create without secrets whose invoke returns a different key than rowKey emits the kind-bug warning.
  const ownedMismatch = setup({ instances: true, returnWrongCreateKey: 'renamed-id' });
  ownedMismatch.warnings.length = 0;
  const made = await ownedMismatch.invoke('unit/create', { input: { instance: 'ana-box', name: 't1' } }, ana) as ServedRow;
  expect(made).toMatchObject({ id: 'renamed-id', instance: 'ana-box' });
  expect(ownedMismatch.warnings).toHaveLength(1);
  expect(ownedMismatch.warnings[0]).toMatch(/kind unit created ana-box\/renamed-id.*differs from rowKey ana-box\/t1.*kind bug/);
});

it('enforces mayReference for shared $secret refs, refuses misplaced $secret on non-secret fields, and supports bound refs via vaultBindingAllows', async () => {
  // Without mayReference hook, any non-own $secret ref is refused.
  const noHook = setup();
  await expect(noHook.invoke('unit/create', {
    input: { name: 'web', env: { DB: { $secret: 'host:db_url' } } },
  })).rejects.toThrow(/send its value, not a reference/);

  // With mayReference backed by host.vaultBindingAllows:
  const fx = setup({ bindings: new Set(['service:web host:db_url']) });
  await fx.vault.set('host:db_url', 'postgres://shared');

  // Unbound shared secret gets the kind's custom refusal message.
  await expect(fx.invoke('unit/create', {
    input: { name: 'web', env: { OTHER: { $secret: 'host:other_secret' } } },
  })).rejects.toThrow(/ahpd vault bind service:web host:other_secret/);

  // Bound shared secret is accepted alongside an own secret.
  const created = await fx.invoke('unit/create', {
    input: { name: 'web', env: { DB: { $secret: 'host:db_url' }, OWN: 'my-own-secret' } },
  }) as ServedRow;
  expect(created.record['env']).toEqual({
    DB: { $secret: 'host:db_url' },
    OWN: { $secret: 'host:service/web/env.OWN' },
  });
  expect(fx.vault.held.get('host:service/web/env.OWN')).toBe('my-own-secret');

  // Resending the row's own secret ref keeps it without calling mayReference.
  const callsBefore = fx.bindingCalls.length;
  await fx.invoke('unit/update', {
    target: { id: 'web' },
    input: { name: 'web', env: { OWN: { $secret: 'host:service/web/env.OWN' } } },
  });
  expect(fx.bindingCalls.length).toBe(callsBefore);

  // Misplaced $secret on a non-secret string field (`name`) is rejected by JSON Schema validation.
  await expect(fx.invoke('unit/create', {
    input: { name: { $secret: 'host:db_url' } },
  })).rejects.toThrow(/must be a string/);
});

it('handles partial targeted operations (configure) without deleting untouched secrets and uses old row secretPaths', async () => {
  const { vault, invoke } = setup();
  await invoke('unit/create', {
    input: {
      name: 'web',
      restart: 'on_failure',
      env: { API_KEY: 'env-secret-1', OLD_KEY: 'old-env-secret' },
      settings: {
        schema: { properties: { SMTP_PASS: { type: 'string', format: 'secret' } } },
        values: { SMTP_PASS: 'smtp-1' },
      },
    },
  });

  // Changing only `restart` leaves both `env` and `settings.values` secrets untouched.
  await invoke('unit/configure', { target: { id: 'web' }, input: { restart: 'always' } });
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('env-secret-1');
  expect(vault.held.get('host:service/web/env.OLD_KEY')).toBe('old-env-secret');
  expect(vault.held.get('host:service/web/settings.values.SMTP_PASS')).toBe('smtp-1');

  // Updating `env` keeps API_KEY via "", adds NEW_KEY, deletes omitted OLD_KEY, and leaves SMTP_PASS untouched.
  await invoke('unit/configure', { target: { id: 'web' }, input: { env: { API_KEY: '', NEW_KEY: 'new-env-secret' } } });
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('env-secret-1');
  expect(vault.held.get('host:service/web/env.NEW_KEY')).toBe('new-env-secret');
  expect(vault.held.has('host:service/web/env.OLD_KEY')).toBe(false);
  expect(vault.held.get('host:service/web/settings.values.SMTP_PASS')).toBe('smtp-1');

  // Updating `settings.values` without resending `settings.schema` discovers SMTP_PASS from the old row's schema.
  await invoke('unit/configure', { target: { id: 'web' }, input: { settings: { values: { SMTP_PASS: 'smtp-2' } } } });
  expect(vault.held.get('host:service/web/settings.values.SMTP_PASS')).toBe('smtp-2');
});

it('restores previous vault values and keeps removed secrets when update invoke throws, and rolls back failed create', async () => {
  let failOp: string | undefined;
  const { vault, invoke } = setup({
    failInvoke: (op) => (op === failOp ? 'simulated disk failure' : undefined),
  });

  // Failed create rolls back newly written secret.
  failOp = 'create';
  await expect(invoke('unit/create', { input: { name: 'broken', env: { K: 'temp-val' } } })).rejects.toThrow(/simulated disk failure/);
  expect(vault.held.size).toBe(0);

  // Successful create seeds two secrets.
  failOp = undefined;
  await invoke('unit/create', { input: { name: 'web', env: { API_KEY: 'old-secret', OTHER_KEY: 'other-secret' } } });
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('old-secret');
  expect(vault.held.get('host:service/web/env.OTHER_KEY')).toBe('other-secret');

  // Failed update that overwrote API_KEY, added BRAND_NEW, and omitted OTHER_KEY must restore everything.
  failOp = 'update';
  await expect(invoke('unit/update', {
    target: { id: 'web' },
    input: { name: 'web', env: { API_KEY: 'new-secret', BRAND_NEW: 'ephemeral' } },
  })).rejects.toThrow(/simulated disk failure/);
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('old-secret');
  expect(vault.held.get('host:service/web/env.OTHER_KEY')).toBe('other-secret');
  expect(vault.held.has('host:service/web/env.BRAND_NEW')).toBe(false);

  // Mid-moveSecrets error (second field refused) also rolls back the first field written in the same call.
  failOp = undefined;
  await expect(invoke('unit/update', {
    target: { id: 'web' },
    input: { name: 'web', env: { API_KEY: 'changed-before-error', BAD: { $secret: 'host:unbound' } } },
  })).rejects.toThrow(/send its value, not a reference/);
  expect(vault.held.get('host:service/web/env.API_KEY')).toBe('old-secret');
});

it('forgets own secrets after remove succeeds, preserves shared secrets, and leaves secrets intact when remove throws', async () => {
  let failRemove = true;
  const { vault, invoke } = setup({
    bindings: new Set(['service:web host:db_url']),
    failInvoke: (op) => (op === 'remove' && failRemove ? 'refused to remove' : undefined),
  });
  await vault.set('host:db_url', 'shared-db');
  await invoke('unit/create', {
    input: { name: 'web', env: { OWN: 'own-val', DB: { $secret: 'host:db_url' } } },
  });

  // Failed remove leaves own secret intact.
  await expect(invoke('unit/remove', { target: { id: 'web' } })).rejects.toThrow(/refused to remove/);
  expect(vault.held.get('host:service/web/env.OWN')).toBe('own-val');

  // Successful remove deletes own secret and leaves shared secret alone.
  failRemove = false;
  await invoke('unit/remove', { target: { id: 'web' } });
  expect(vault.held.has('host:service/web/env.OWN')).toBe(false);
  expect(vault.held.get('host:db_url')).toBe('shared-db');
});

it('matches connector owner and fromEnv rules on owned instances (host, user, team)', async () => {
  const { vault, invoke } = setup({ instances: true });
  const ana = user('ana', ['service:get', 'service:put', 'service:delete'], []);
  const bo = user('bo', ['service:get', 'service:put', 'service:delete'], []);
  const qaMember = user('carol', ['service:get', 'service:put', 'service:delete'], ['qa']);
  const plugAsAna = user('ana', ['service:get', 'service:put', 'service:delete'], [], 'bot');

  // Host instance allows fromEnv and stores under host:<list>/<instance>/<id>/<path>.
  const hostRow = await invoke('unit/create', {
    input: { instance: 'prod', name: 'web', env: { OWN: 'h-sec', ENV_REF: { fromEnv: 'MY_HOST_VAR' } } },
  }, bo) as ServedRow;
  expect(hostRow.record['env']).toEqual({
    OWN: { $secret: 'host:service/prod/web/env.OWN' },
    ENV_REF: { fromEnv: 'MY_HOST_VAR' },
  });
  expect(vault.held.get('host:service/prod/web/env.OWN')).toBe('h-sec');

  // Person instance: only `ana` (not `bo` and not a plugin) may write; key uses `user:ana/...`; `fromEnv` refused.
  await expect(invoke('unit/create', {
    input: { instance: 'ana-box', name: 'web', env: { OWN: 'bad' } },
  }, bo)).rejects.toThrow(/user:ana is not bo's/);
  await expect(invoke('unit/create', {
    input: { instance: 'ana-box', name: 'web', env: { OWN: 'bad' } },
  }, plugAsAna)).rejects.toThrow(/user:ana is not ana's/);
  await expect(invoke('unit/create', {
    input: { instance: 'ana-box', name: 'web', env: { ENV_REF: { fromEnv: 'MY_HOST_VAR' } } },
  }, ana)).rejects.toThrow(/read the daemon's environment only for a host/);

  const anaRow = await invoke('unit/create', {
    input: { instance: 'ana-box', name: 'web', env: { OWN: 'ana-sec' } },
  }, ana) as ServedRow;
  expect(anaRow.record['env']).toEqual({ OWN: { $secret: 'user:ana/service/ana-box/web/env.OWN' } });
  expect(vault.held.get('user:ana/service/ana-box/web/env.OWN')).toBe('ana-sec');

  // Team instance: only a `qa` member may write; key uses `team:qa/...`; `fromEnv` refused.
  await expect(invoke('unit/create', {
    input: { instance: 'qa-box', name: 'web', env: { OWN: 'bad' } },
  }, bo)).rejects.toThrow(/team:qa is not bo's/);
  await expect(invoke('unit/create', {
    input: { instance: 'qa-box', name: 'web', env: { ENV_REF: { fromEnv: 'MY_HOST_VAR' } } },
  }, qaMember)).rejects.toThrow(/read the daemon's environment only for a host/);

  const qaRow = await invoke('unit/create', {
    input: { instance: 'qa-box', name: 'web', env: { OWN: 'qa-sec' } },
  }, qaMember) as ServedRow;
  expect(qaRow.record['env']).toEqual({ OWN: { $secret: 'team:qa/service/qa-box/web/env.OWN' } });
  expect(vault.held.get('team:qa/service/qa-box/web/env.OWN')).toBe('qa-sec');

  // Removing ana's row deletes her user-scoped own secret.
  await invoke('unit/remove', { target: { id: 'ana-box/web' } }, ana);
  expect(vault.held.has('user:ana/service/ana-box/web/env.OWN')).toBe(false);
});

it('scopes host.vaultBindingAllows strictly to lists registered by the calling plugin', async () => {
  const bindings = new Set([
    'service:web host:db_url',
    'other:web host:db_url',
    'web host:db_url',
  ]);
  const { host, bindingCalls } = setup({ bindings });

  // Own registered list (`service`): allowed when bound, false when unbound.
  expect(await host.vaultBindingAllows!('service:web', 'host:db_url')).toBe(true);
  expect(await host.vaultBindingAllows!('service:web', 'host:missing')).toBe(false);

  // Another plugin's list (`other:web`), plain label (`web`), and malformed labels always return false
  // without consulting the underlying binding store.
  const callsBefore = bindingCalls.length;
  expect(await host.vaultBindingAllows!('other:web', 'host:db_url')).toBe(false);
  expect(await host.vaultBindingAllows!('web', 'host:db_url')).toBe(false);
  expect(await host.vaultBindingAllows!('service:', 'host:db_url')).toBe(false);
  expect(await host.vaultBindingAllows!('service:web:extra', 'host:db_url')).toBe(false);
  expect(bindingCalls.length).toBe(callsBefore);
});

it('refuses non-function secretPaths, mayReference, and rowKey at registerKind', () => {
  const { host } = pluginHost('bad', context());
  const base = {
    channel: 'x-ahpd-services',
    name: 'unit',
    title: 'Unit',
    schema: { type: 'object' },
    rows: { list: () => [], read: () => undefined },
    invoke: () => undefined,
  };
  expect(() => host.registerKind({ ...base, secretPaths: 'nope' as never })).toThrow(/registerKind.*secretPaths/);
  expect(() => host.registerKind({ ...base, mayReference: 'nope' as never })).toThrow(/registerKind.*mayReference/);
  expect(() => host.registerKind({ ...base, rowKey: 'nope' as never })).toThrow(/registerKind.*rowKey/);
});
