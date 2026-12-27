import { describe, expect, it } from 'vitest';
import { loggerOf } from '../src/log.js';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import type { ListFieldRow, ListFieldsHandle, ListRow } from '../src/types/lists.js';
import type { Contribution, LoaderContext, PluginHost, ServedChannel } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

const root = '/nonexistent-list-fields';
const context = (): LoaderContext => ({
  path: root,
  paths: [root],
  version: sdkVersion(),
  hostName: 'test',
  configDir: root,
  log: loggerOf(() => {}),
  say: () => {},
});

const holding = (grants: string[]): Principal => ({
  id: 'ana',
  roles: [],
  can: (grant: string) => grants.includes(grant),
});

const plugin = (
  by: string,
  register: (host: PluginHost) => void,
  opts?: { contracts?: Record<string, string[]>; alert?: (a: { level: string; text: string }) => void },
): Contribution => {
  const { host, contribution } = pluginHost(by, context(), opts ?? {});
  register(host);
  return contribution;
};

const serviceList = (
  opts: {
    acceptsFields?: boolean;
    rows?: ListRow[];
    kindName?: string;
    extraProps?: Record<string, Record<string, unknown>>;
    instances?: boolean;
  } = {},
) => {
  const kindName = opts.kindName ?? 'systemd';
  const rows: ListRow[] = opts.rows ?? [
    { id: 'web', record: { name: 'web', secretEnv: 'TOP_SECRET', exec: ['/usr/bin/node'] } },
    { id: 'worker', record: { name: 'worker', secretEnv: 'OTHER_SECRET', exec: ['/usr/bin/node'] } },
  ];
  return plugin('@acme/services', (host) => {
    host.registerList({
      name: 'service',
      channel: 'x-ahpd-services',
      title: 'Services',
      ...(opts.acceptsFields === undefined ? {} : { acceptsFields: opts.acceptsFields }),
      ...(opts.instances === true ? { instances: true } : {}),
    });
    const handle = host.registerKind({
      channel: 'x-ahpd-services',
      name: kindName,
      title: kindName,
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          exec: { type: 'array', items: { type: 'string' } },
          ...(opts.extraProps ?? {}),
        },
      },
      rows: {
        list: (_query, instance) => rows.filter((r) => instance === undefined || r.instance === instance),
        read: (id, instance) => rows.find((r) => r.id === id && (instance === undefined || r.instance === instance)),
      },
      invoke: () => undefined,
    });
    if (opts.instances === true) {
      handle.addInstance({ id: 'prod', title: 'Prod' });
    }
  });
};

describe('host.registerListFields', () => {
  it('refuses attachment with a warning when the owning list has not opted in (acceptsFields !== true)', async () => {
    let readCalled = false;
    let handle!: ListFieldsHandle;
    const enricher = plugin('@acme/deploy', (host) => {
      handle = host.registerListFields({
        channel: 'x-ahpd-services',
        schema: {
          deployed: { type: 'object' },
        },
        read: () => {
          readCalled = true;
          return { web: { deployed: { version: '1.0' } } };
        },
      });
    });

    const folded = foldHostOptions({ path: root, agents: [] }, [serviceList({ acceptsFields: false }), enricher]);
    expect(folded.problems.some((p) => p.includes('@acme/deploy') && p.includes('does not opt into added fields'))).toBe(true);

    const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const snap = await list.channel.snapshot('x-ahpd-services://', undefined, 'c1') as { records: { id: string; record: Record<string, unknown> }[] };
    expect(readCalled).toBe(false);
    expect(snap.records.find((r) => r.id === 'web')?.record['deployed']).toBeUndefined();
    const kinds = list.channel.kinds!() as Record<string, { schema: { properties: Record<string, unknown> } }>;
    expect(kinds['systemd']!.schema.properties['deployed']).toBeUndefined();

    // Calling handle.changed on an unwired/refused registration is a safe no-op.
    expect(() => handle.changed(undefined, 'web')).not.toThrow();
  });

  it('does not let a second list declaration turn on acceptsFields when the owning declaration did not', () => {
    const secondDecl = plugin('@acme/other', (host) => {
      host.registerList({
        name: 'service',
        channel: 'x-ahpd-services',
        title: 'Services',
        acceptsFields: true,
      });
    });
    const enricher = plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { deployed: { type: 'object' } },
        read: () => ({}),
      });
    });

    const folded = foldHostOptions({ path: root, agents: [] }, [serviceList(), secondDecl, enricher]);
    expect(folded.problems.some((p) => p.includes('does not opt into added fields'))).toBe(true);
  });

  it('warns when targeting a channel that no plugin declared', () => {
    const enricher = plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-missing',
        schema: { deployed: { type: 'object' } },
        read: () => ({}),
      });
    });
    const folded = foldHostOptions({ path: root, agents: [] }, [enricher]);
    expect(folded.problems.some((p) => p.includes('x-ahpd-missing') && p.includes('no plugin declared'))).toBe(true);
  });

  it('attaches read-only live fields regardless of plugin load order and projects them onto the kind schema', async () => {
    const makeEnricher = () => plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: {
          deployed: { type: 'object', description: 'Current release' },
          deploying: { type: 'object', description: 'Active deploy' },
        },
        read: () => ({
          web: {
            deployed: { releaseId: 'r1', version: 'v1' },
            deploying: undefined,
            undeclared: 'should-be-ignored',
          },
        }),
      });
    });

    // Test both load orders: enricher before owner and owner before enricher.
    for (const order of [[makeEnricher(), serviceList({ acceptsFields: true })], [serviceList({ acceptsFields: true }), makeEnricher()]]) {
      const folded = foldHostOptions({ path: root, agents: [] }, order);
      expect(folded.problems).toEqual([]);

      const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
      const kinds = list.channel.kinds!() as Record<string, { schema: { properties: Record<string, Record<string, unknown>> } }>;
      expect(kinds['systemd']!.schema.properties['deployed']).toMatchObject({
        type: 'object',
        description: 'Current release',
        readOnly: true,
        'x-ahpd-live': true,
      });
      expect(kinds['systemd']!.schema.properties['deploying']).toMatchObject({
        type: 'object',
        readOnly: true,
        'x-ahpd-live': true,
      });

      const snap = await list.channel.snapshot('x-ahpd-services://', undefined, 'c1') as { records: { id: string; record: Record<string, unknown> }[] };
      const web = snap.records.find((r) => r.id === 'web')!;
      const worker = snap.records.find((r) => r.id === 'worker')!;
      expect(web.record['deployed']).toEqual({ releaseId: 'r1', version: 'v1' });
      expect('deploying' in web.record).toBe(false);
      expect('undeclared' in web.record).toBe(false);
      expect('deployed' in worker.record).toBe(false);

      // Direct resource read (`service://web`) also includes the added fields.
      const provider = folded.options.resourceProviders!['service']!;
      const read = await provider.read('service://web');
      const parsed = JSON.parse(read.data!) as { id: string; record: Record<string, unknown> };
      expect(parsed.record['deployed']).toEqual({ releaseId: 'r1', version: 'v1' });
      expect('deploying' in parsed.record).toBe(false);
    }
  });

  it('refuses create and update inputs that try to write an added live field', async () => {
    const enricher = plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { deployed: { type: 'object' } },
        read: () => ({}),
      });
    });
    const folded = foldHostOptions(
      { path: root, agents: [], grants: { operation: { operations: ['invoke'] } } },
      [serviceList({ acceptsFields: true }), enricher],
    );
    const method = invokeOperation({ channels: () => pluginOperationChannels(folded.options.channels), check: () => {} });
    const caller = holding(['service:put']);

    await expect(method.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/create', input: { name: 'api', deployed: { version: 'fake' } } },
      caller,
      'c1',
    )).rejects.toThrow(/deployed.*live/);

    await expect(method.handle(
      { channel: 'x-ahpd-services://', operationId: 'systemd/update', target: { id: 'web' }, input: { name: 'web', deployed: { version: 'fake' } } },
      caller,
      'c1',
    )).rejects.toThrow(/deployed.*live/);
  });

  it('calls batch read once per snapshot with only frozen { id, instance?, kind } references (never stored record or secrets)', async () => {
    let calls = 0;
    let seenRows: readonly ListFieldRow[] = [];
    const enricher = plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { deployed: { type: 'object' } },
        read: (rows) => {
          calls += 1;
          seenRows = rows;
          return { web: { deployed: { ok: true } } };
        },
      });
    });
    const folded = foldHostOptions({ path: root, agents: [] }, [serviceList({ acceptsFields: true }), enricher]);
    const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    await list.channel.snapshot('x-ahpd-services://', undefined, 'c1');

    expect(calls).toBe(1);
    expect(Object.isFrozen(seenRows)).toBe(true);
    expect(seenRows).toEqual([
      { id: 'web', kind: 'systemd' },
      { id: 'worker', kind: 'systemd' },
    ]);
    for (const row of seenRows) {
      expect(Object.isFrozen(row)).toBe(true);
      expect(Object.keys(row).sort()).toEqual(['id', 'kind']);
      expect('record' in row).toBe(false);
      expect('secretEnv' in row).toBe(false);
    }
  });

  it('drops colliding field names (against kind schema or an earlier plugin) with a warning', async () => {
    const first = plugin('@acme/first', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: {
          name: { type: 'string' }, // collides with kind's own `name`
          deployed: { type: 'object' },
        },
        read: () => ({ web: { name: 'clobbered', deployed: { from: 'first' } } }),
      });
    });
    const second = plugin('@acme/second', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: {
          deployed: { type: 'object' }, // collides with @acme/first's `deployed`
          badge: { type: 'string' },
        },
        read: () => ({ web: { deployed: { from: 'second' }, badge: 'ok' } }),
      });
    });

    const folded = foldHostOptions({ path: root, agents: [] }, [serviceList({ acceptsFields: true }), first, second]);
    expect(folded.problems.some((p) => p.includes('@acme/first') && p.includes('name') && p.includes('already declares'))).toBe(true);
    expect(folded.problems.some((p) => p.includes('@acme/second') && p.includes('deployed') && p.includes('another plugin already added'))).toBe(true);

    const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const snap = await list.channel.snapshot('x-ahpd-services://', undefined, 'c1') as { records: { id: string; record: Record<string, unknown> }[] };
    const web = snap.records.find((r) => r.id === 'web')!;
    expect(web.record['name']).toBe('web');
    expect(web.record['deployed']).toEqual({ from: 'first' });
    expect(web.record['badge']).toBe('ok');
  });

  it('catches errors thrown by read, reports a plugin warning, and returns rows without breaking the list', async () => {
    const warnings: string[] = [];
    const enricher = plugin('@acme/flaky', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { deployed: { type: 'object', properties: { version: { type: 'string' } } } },
        read: () => {
          throw new Error('store unavailable');
        },
      });
    }, { alert: (a) => warnings.push(a.text) });
    const folded = foldHostOptions(
      { path: root, agents: [] },
      [serviceList({ acceptsFields: true }), enricher],
    );
    const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const snap = await list.channel.snapshot('x-ahpd-services://', undefined, 'c1') as { records: { id: string; record: Record<string, unknown> }[] };
    expect(snap.records.map((r) => r.id)).toEqual(['web', 'worker']);
    expect(snap.records[0]!.record['deployed']).toBeUndefined();
    expect(warnings.some((w) => w.includes('store unavailable'))).toBe(true);
  });

  it('pushes live changed events to subscribers when handle.changed is called', async () => {
    let phase = 'idle';
    let handle!: ListFieldsHandle;
    const enricher = plugin('@acme/deploy', (host) => {
      handle = host.registerListFields({
        channel: 'x-ahpd-services',
        schema: {
          deploying: { type: 'object' },
          deployed: { type: 'object' },
        },
        read: () => {
          if (phase === 'running') return { web: { deploying: { step: 'build' } } };
          if (phase === 'done') return { web: { deployed: { version: 'v2' } } };
          return {};
        },
      });
    });

    const folded = foldHostOptions({ path: root, agents: [] }, [serviceList({ acceptsFields: true }), enricher]);
    const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const events: { uri: string; action: Record<string, unknown> }[] = [];
    list.subscribers = () => [{ client: 'c1', reader: undefined }];
    list.publish = (uri, action) => {
      events.push({ uri, action: action as Record<string, unknown> });
    };

    await list.channel.snapshot('x-ahpd-services://', undefined, 'c1');

    phase = 'running';
    handle.changed(undefined, 'web');
    await new Promise((resolve) => setTimeout(resolve, 10));

    phase = 'done';
    handle.changed(undefined, 'web');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(events).toHaveLength(2);
    expect(events[0]!.action).toMatchObject({
      type: 'x-ahpd-services/changed',
      id: 'web',
      record: { name: 'web', deploying: { step: 'build' } },
    });
    expect(events[1]!.action).toMatchObject({
      type: 'x-ahpd-services/changed',
      id: 'web',
      record: { name: 'web', deployed: { version: 'v2' } },
    });
    expect('deploying' in (events[1]!.action['record'] as Record<string, unknown>)).toBe(false);
  });

  it('passes instance on ListFieldRow for instance lists and resolves by <instance>/<id>', async () => {
    let seenRows: readonly ListFieldRow[] = [];
    let seenInstance: string | undefined;
    const enricher = plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { deployed: { type: 'object' } },
        read: (rows, instance) => {
          seenRows = rows;
          seenInstance = instance;
          return { 'prod/web': { deployed: { env: 'prod' } } };
        },
      });
    });
    const listPlugin = serviceList({
      acceptsFields: true,
      instances: true,
      rows: [{ id: 'web', instance: 'prod', record: { name: 'web' } }],
    });
    const folded = foldHostOptions({ path: root, agents: [] }, [listPlugin, enricher]);
    const list = folded.options.channels!['x-ahpd-services'] as ServedChannel;
    const snap = await list.channel.snapshot('x-ahpd-services://', undefined, 'c1') as { records: { id: string; instance?: string; record: Record<string, unknown> }[] };

    expect(seenInstance).toBe('prod');
    expect(seenRows).toEqual([{ id: 'web', instance: 'prod', kind: 'systemd' }]);
    expect(snap.records[0]!.record['deployed']).toEqual({ env: 'prod' });
  });

  it('enforces manifest contracts.listFields when contracts are declared', () => {
    expect(() => plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { undeclared: { type: 'object', properties: { v: { type: 'string' } } } },
        read: () => ({}),
      });
    }, { contracts: { listFields: ['deployed'] } })).toThrow(/contracts.*listFields|undeclared/i);

    expect(() => plugin('@acme/deploy', (host) => {
      host.registerListFields({
        channel: 'x-ahpd-services',
        schema: { deployed: { type: 'object', properties: { v: { type: 'string' } } } },
        read: () => ({}),
      });
    }, { contracts: { listFields: ['deployed'] } })).not.toThrow();
  });
});
