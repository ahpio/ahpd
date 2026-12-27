import { mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_GRANT, AUDIT_SELF_GRANT, actionAuditRecord, auditMethods, fileAudit } from '../src/audit/audit.js';
import { sessionlessActionTools } from '../src/connectors/actions.js';
import { connectorsChannel } from '../src/connectors/channel.js';
import { fileUsers, groupOf, SUBJECTS } from '../src/access/users.js';
import { pluginHost } from '../src/plugins/plugins.js';
import { memoryRecords } from '../src/resources/records.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { Audit, AuditRecord } from '../src/types/audit.js';
import type { ActionCall, ServedAdapter } from '../src/types/connectors.js';
import type { Grant, Principal } from '../src/types/users.js';
import type { ToolCaller } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';

let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'ahpd-audit-')); });
afterEach(() => { clearFolder(root); });

/** A record at one time, on one connector and action, by one person. */
const record = (at: string, over: Partial<AuditRecord> = {}): AuditRecord => ({
  at, kind: 'action', actor: { owner: 'user:ana', person: 'ana' }, via: 'session',
  connector: 'ig-a', adapter: 'insta', action: 'list_comments', ok: true, ms: 3, ...over,
});

/** A store that keeps records in an array. */
const memoryAudit = (): Audit & { held: AuditRecord[] } => {
  const held: AuditRecord[] = [];
  return { held, append: async (one) => { held.push(one); }, list: async () => ({ records: [...held].reverse() }) };
};

describe('the file audit store', () => {
  it('keeps one line per record at mode 0600, and reads them back newest first', async () => {
    const folder = join(root, 'audit');
    const audit = fileAudit({ folder, now: () => new Date('2026-12-26T10:00:00Z') });
    await audit.append(record('2026-12-26T09:00:00.000Z', { action: 'one' }));
    await audit.append(record('2026-12-26T09:01:00.000Z', { action: 'two' }));
    expect(readdirSync(folder)).toEqual(['2026-12.jsonl']);
    if (process.platform !== 'win32') expect(statSync(join(folder, '2026-12.jsonl')).mode & 0o777).toBe(0o600);
    const page = await audit.list({});
    expect(page.records.map((one) => one.action)).toEqual(['two', 'one']);
    expect(page.next).toBeUndefined();
  });

  it('filters by connector, adapter, action, actor and time', async () => {
    const audit = fileAudit({ folder: join(root, 'audit'), now: () => new Date('2026-12-26T10:00:00Z') });
    await audit.append(record('2026-11-30T23:00:00.000Z', { connector: 'ig-b' }));
    await audit.append(record('2026-12-01T01:00:00.000Z', { action: 'delete_comment', actor: { owner: 'team:eng' } }));
    await audit.append(record('2026-12-02T01:00:00.000Z', { adapter: 'whatsapp', connector: 'wa' }));
    const actions = async (filter: Parameters<Audit['list']>[0]) => (await audit.list(filter)).records.map((one) => `${one.connector}/${one.action}`);
    expect(await actions({ connector: 'ig-b' })).toEqual(['ig-b/list_comments']);
    expect(await actions({ adapter: 'whatsapp' })).toEqual(['wa/list_comments']);
    expect(await actions({ action: 'delete_comment' })).toEqual(['ig-a/delete_comment']);
    expect(await actions({ actor: 'team:eng' })).toEqual(['ig-a/delete_comment']);
    expect(await actions({ actor: 'ana' })).toEqual(['wa/list_comments', 'ig-b/list_comments']);
    expect(await actions({ from: '2026-12-01', until: '2026-12-01' })).toEqual(['ig-a/delete_comment']);
    expect(await actions({ until: '2026-12-01T00:00:00Z' })).toEqual(['ig-b/list_comments']);
  });

  it('reads page by page across months with the cursor it gave', async () => {
    const audit = fileAudit({ folder: join(root, 'audit'), now: () => new Date('2026-12-26T10:00:00Z') });
    for (const at of ['2026-11-01', '2026-11-02', '2026-12-01', '2026-12-02', '2026-12-03']) {
      await audit.append(record(`${at}T00:00:00.000Z`, { action: at }));
    }
    const first = await audit.list({ limit: 2 });
    expect(first.records.map((one) => one.action)).toEqual(['2026-12-03', '2026-12-02']);
    const second = await audit.list({ limit: 2, cursor: first.next! });
    expect(second.records.map((one) => one.action)).toEqual(['2026-12-01', '2026-11-02']);
    // A record written since does not move the pages already given.
    await audit.append(record('2026-12-04T00:00:00.000Z', { action: 'late' }));
    const third = await audit.list({ limit: 2, cursor: second.next! });
    expect(third.records.map((one) => one.action)).toEqual(['2026-11-01']);
    expect(third.next).toBeUndefined();
  });

  it('removes month files older than keepMonths at start and when a month turns', async () => {
    const folder = join(root, 'audit');
    const audit = fileAudit({ folder, keepMonths: 0, now: () => new Date('2026-06-10T00:00:00Z') });
    for (const month of ['2025-12', '2026-01', '2026-04', '2026-05', '2026-06']) await audit.append(record(`${month}-05T00:00:00.000Z`));
    // 0 keeps every file.
    expect(readdirSync(folder).length).toBe(5);

    fileAudit({ folder, keepMonths: 3, now: () => new Date('2026-06-10T00:00:00Z') });
    expect(readdirSync(folder).sort()).toEqual(['2026-04.jsonl', '2026-05.jsonl', '2026-06.jsonl']);

    const kept = fileAudit({ folder, keepMonths: 3, now: () => new Date('2026-06-10T00:00:00Z') });
    await kept.append(record('2026-07-01T00:00:00.000Z'));
    expect(readdirSync(folder).sort()).toEqual(['2026-05.jsonl', '2026-06.jsonl', '2026-07.jsonl']);
  });

  it('keeps 6 months when nothing says otherwise', () => {
    const folder = join(root, 'audit');
    fileAudit({ folder });
    for (const month of ['2026-06', '2026-07', '2026-12']) writeFileSync(join(folder, `${month}.jsonl`), '');
    fileAudit({ folder, now: () => new Date('2026-12-26T00:00:00Z') });
    expect(readdirSync(folder).sort()).toEqual(['2026-07.jsonl', '2026-12.jsonl']);
  });

  it('skips and reports a line that is not a record', async () => {
    const folder = join(root, 'audit');
    const problems: string[] = [];
    const audit = fileAudit({ folder, now: () => new Date('2026-12-26T00:00:00Z'), onProblem: (message) => { problems.push(message); } });
    await audit.append(record('2026-12-01T00:00:00.000Z'));
    writeFileSync(join(folder, '2026-12.jsonl'), `not json\n${JSON.stringify(record('2026-12-02T00:00:00.000Z'))}\n`, { flag: 'a' });
    expect((await audit.list({})).records).toHaveLength(2);
    expect(problems.some((one) => one.includes('not JSON'))).toBe(true);
  });
});

/** A principal holding exactly `grants`. */
const principal = (id: string, grants: Grant[]): Principal => ({ id, roles: [], can: (grant) => grants.includes(grant) });

/** Records of ana's own, of what is hers, of another person's, of the host's and of a team's, oldest first. */
const MIXED: AuditRecord[] = [
  record('2026-12-01T00:00:00.000Z', { action: 'own', actor: { owner: 'user:ana', person: 'ana' } }),
  record('2026-12-02T00:00:00.000Z', { action: 'bot', via: 'session', actor: { owner: 'user:ana' } }),
  record('2026-12-03T00:00:00.000Z', { action: 'scheduled', via: 'automation', actor: { owner: 'user:ana', person: 'ana' } }),
  record('2026-12-04T00:00:00.000Z', { action: 'other', actor: { owner: 'user:bo', person: 'bo' } }),
  record('2026-12-05T00:00:00.000Z', { action: 'host', actor: { owner: 'host' } }),
  record('2026-12-06T00:00:00.000Z', { action: 'team', actor: { owner: 'team:eng' } }),
];

describe('x-ahpd/audit/list', () => {
  it('needs audit:self, lets audit:all in, and passes the filter to the store', async () => {
    const asked: unknown[] = [];
    const method = auditMethods(() => ({ append: async () => {}, list: async (filter) => { asked.push(filter); return { records: [] }; } }))['x-ahpd/audit/list']!;
    expect(method.grant).toBe('audit:self');
    expect(await method.authorize?.({}, principal('ana', ['audit:all']))).toBe(true);
    expect(await method.authorize?.({}, principal('ana', []))).toBe(false);
    await method.handle({ connector: 'ig-a', limit: 5 }, undefined, 'client');
    expect(asked).toEqual([{ connector: 'ig-a', limit: 5 }]);
    await expect(method.handle({ limit: 0 }, undefined, 'client')).rejects.toThrow('limit');
    await expect(method.handle({ actor: 3 }, undefined, 'client')).rejects.toThrow('actor');
  });

  it('reads every record with audit:all', async () => {
    const store = fileAudit({ folder: join(root, 'audit'), now: () => new Date('2026-12-26T10:00:00Z') });
    for (const one of MIXED) await store.append(one);
    const method = auditMethods(() => store)['x-ahpd/audit/list']!;
    const page = await method.handle({}, principal('root', ['audit:all']), 'client') as { records: AuditRecord[] };
    expect(page.records.map((one) => one.action)).toEqual(['team', 'host', 'other', 'scheduled', 'bot', 'own']);
  });

  it('reads only the caller\'s own acts and what is theirs with audit:self, and no team\'s', async () => {
    const store = fileAudit({ folder: join(root, 'audit'), now: () => new Date('2026-12-26T10:00:00Z') });
    for (const one of MIXED) await store.append(one);
    const method = auditMethods(() => store)['x-ahpd/audit/list']!;
    const ana = principal('ana', [AUDIT_SELF_GRANT]);
    const page = await method.handle({}, ana, 'client') as { records: AuditRecord[] };
    expect(page.records.map((one) => one.action)).toEqual(['scheduled', 'bot', 'own']);
    // A filter of the caller's narrows within their own records, and another person's actor answers none.
    expect((await method.handle({ action: 'bot' }, ana, 'client') as { records: AuditRecord[] }).records).toHaveLength(1);
    expect((await method.handle({ actor: 'user:bo' }, ana, 'client') as { records: AuditRecord[] }).records).toEqual([]);
    // Pages walk the caller's own records alone.
    const first = await method.handle({ limit: 2 }, ana, 'client') as { records: AuditRecord[]; next?: string };
    expect(first.records.map((one) => one.action)).toEqual(['scheduled', 'bot']);
    const second = await method.handle({ limit: 2, cursor: first.next! }, ana, 'client') as { records: AuditRecord[]; next?: string };
    expect(second.records.map((one) => one.action)).toEqual(['own']);
  });

  it('checks each record again over a store that does not know the self filter', async () => {
    const method = auditMethods(() => ({ append: async () => {}, list: async () => ({ records: [...MIXED].reverse() }) }))['x-ahpd/audit/list']!;
    const page = await method.handle({}, principal('ana', [AUDIT_SELF_GRANT]), 'client') as { records: AuditRecord[] };
    expect(page.records.map((one) => one.action)).toEqual(['scheduled', 'bot', 'own']);
  });

  it('answers no records where the host keeps no store', async () => {
    const method = auditMethods(() => undefined)['x-ahpd/audit/list']!;
    expect(await method.handle({}, undefined, 'client')).toEqual({ records: [] });
  });
});

describe('the audit:all grant', () => {
  it('is held by a role that names it or *:*, and not by a read group', async () => {
    const path = join(root, 'users.json');
    writeFileSync(path, JSON.stringify({
      roles: { auditor: ['audit:all'], reader: ['*:read', 'audit:read'] },
      users: [{ id: 'ana', roles: ['auditor'] }, { id: 'bo', roles: ['reader'] }, { id: 'cy', roles: ['admin'] }, { id: 'di', roles: ['member'] }],
    }));
    const users = fileUsers({ path });
    const may = async (id: string) => (await users.verify(await users.mint(id)))?.can(AUDIT_GRANT);
    expect(SUBJECTS).toContain('audit');
    expect(groupOf('audit', 'all')).toBeUndefined();
    expect(await may('ana')).toBe(true);
    expect(await may('bo')).toBe(false);
    expect(await may('cy')).toBe(true);
    expect(await may('di')).toBe(false);
  });
});

describe('the audit:self grant', () => {
  it('is in the read group, and every built-in role holds it', async () => {
    const path = join(root, 'users.json');
    writeFileSync(path, JSON.stringify({
      roles: { reader: ['*:read'], narrow: ['file:read'] },
      users: [
        { id: 'ana', roles: ['member'] }, { id: 'bo', roles: ['guest'] }, { id: 'cy', roles: ['admin'] },
        { id: 'di', roles: ['reader'] }, { id: 'ed', roles: ['narrow'] },
      ],
    }));
    const users = fileUsers({ path });
    const may = async (id: string) => (await users.verify(await users.mint(id)))?.can(AUDIT_SELF_GRANT);
    expect(groupOf('audit', 'self')).toBe('read');
    expect(await may('ana')).toBe(true);
    expect(await may('bo')).toBe(true);
    expect(await may('cy')).toBe(true);
    expect(await may('di')).toBe(true);
    // A role of the file's own holds it only when it names it or the read group.
    expect(await may('ed')).toBe(false);
  });
});

/** An adapter with one action that names a target, and one that fails. */
const adapter: ServedAdapter = {
  name: 'insta',
  title: 'Insta',
  description: 'A test adapter.',
  by: 'test',
  schema: { type: 'object', properties: { token: { type: 'string', secret: true } } },
  capabilities: [
    { type: 'action', name: 'hide_comment', title: 'Hide', description: 'Hides one comment.', input: { type: 'object', properties: { id: { type: 'string' } } }, effect: 'write' },
    { type: 'action', name: 'broken', title: 'Broken', description: 'Fails.', input: { type: 'object' } },
  ],
  open: () => undefined,
  run: async (_connector, action, input, call?: ActionCall) => {
    if (action === 'broken') throw new Error(`refused: ${'x'.repeat(600)}`);
    call?.target?.(String(input.id));
    return { hidden: input.id };
  },
};

/** A connectors channel with one open connector, recording into a store in memory. */
const channel = async () => {
  const audit = memoryAudit();
  const collection = await memoryRecords().collection('connectors', { format: 'json' });
  const held = new Map<string, string>();
  const connectors = connectorsChannel({
    collection,
    adapters: () => ({ insta: adapter }),
    vault: () => ({
      get: async (name) => held.get(name), set: async (name, value) => { held.set(name, value); },
      delete: async (name) => held.delete(name), list: async () => [...held.keys()],
    }),
    check: () => undefined,
    audit: () => audit,
  });
  await connectors.methods['x-ahpd/connectors/put']!.handle({ id: 'ig-a', adapter: 'insta', owner: 'host', config: { token: 'secret-token' } }, undefined, 'daemon');
  return { connectors, audit };
};

/** Wait for a record appended without being awaited. */
const settled = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

describe('an action call is recorded', () => {
  it('keeps the caller, the targets and the outcome, and never the input or a secret', async () => {
    const { connectors, audit } = await channel();
    await connectors.run('ig-a', undefined, 'hide_comment', { id: 'c-17', text: 'private words' }, {
      caller: { via: 'session', owner: 'user:ana', person: 'ana', session: 'ahp-session:/s', chat: 'ahp-chat:/s/main', toolCall: 'call-9' },
    });
    await settled();
    expect(audit.held).toHaveLength(1);
    const [kept] = audit.held;
    expect(kept).toMatchObject({
      kind: 'action', via: 'session', actor: { owner: 'user:ana', person: 'ana' },
      session: 'ahp-session:/s', chat: 'ahp-chat:/s/main', toolCall: 'call-9',
      connector: 'ig-a', adapter: 'insta', action: 'hide_comment', effect: 'write', targets: ['c-17'], ok: true,
    });
    expect(typeof kept?.ms).toBe('number');
    expect(JSON.stringify(kept)).not.toContain('private words');
    expect(JSON.stringify(kept)).not.toContain('secret-token');
  });

  it('keeps a failure with its error cut to 500 characters', async () => {
    const { connectors, audit } = await channel();
    await expect(connectors.run('ig-a', undefined, 'broken', {}, { caller: { via: 'mcp', owner: 'host', person: 'host' } })).rejects.toThrow('refused');
    await settled();
    expect(audit.held[0]).toMatchObject({ via: 'mcp', action: 'broken', ok: false });
    // An action that declares no effect is recorded with none.
    expect(audit.held[0]).not.toHaveProperty('effect');
    expect(audit.held[0]?.error).toHaveLength(500);
  });

  it('keeps a call refused before it ran, and a call with no caller as the host\'s', async () => {
    const { connectors, audit } = await channel();
    await expect(connectors.run('ig-z', undefined, 'hide_comment', {})).rejects.toThrow('not an open connector');
    await settled();
    expect(audit.held[0]).toMatchObject({ via: 'host', actor: { owner: 'host' }, connector: 'ig-z', adapter: '', ok: false });
  });

  it('says mcp or the plugin for a call with no session', async () => {
    const calls: (ActionCall | undefined)[] = [];
    const connectors = {
      refs: () => [{ id: 'ig-a', adapter: 'insta', owner: 'host' as const }],
      run: async (_id: string, _reader: unknown, _action: string, _input: Record<string, unknown>, call?: ActionCall) => { calls.push(call); return 'ok'; },
    };
    const run = async (caller: ToolCaller) => {
      const tool = sessionlessActionTools({ insta: adapter }, connectors as never, caller, () => {}).find((one) => one.definition.name === 'insta_hide_comment');
      await tool!.run!({ id: 'c-1' });
    };
    await run({ root: true });
    await run({ root: true, via: 'plugin', plugin: '@ahpd/flow' });
    expect(calls.map((one) => one?.caller)).toEqual([
      { via: 'mcp', owner: 'host', person: 'host' },
      { via: 'plugin', owner: 'host', person: 'host', plugin: '@ahpd/flow' },
    ]);
  });

  it('builds a record with no caller from the reader the channel checked', () => {
    const made = actionAuditRecord({ id: 'ig-a', adapter: 'insta', action: 'x', ok: true, ms: 1, targets: [], reader: { id: 'ana' } });
    expect(made.actor).toEqual({ owner: 'user:ana', person: 'ana' });
    expect(made.via).toBe('host');
  });
});

describe('toolsFor names the plugin that asked', () => {
  it('hands the host the plugin as the path a call comes in through', async () => {
    const seen: ToolCaller[] = [];
    const context: LoaderContext = {
      path: root, paths: [root], version: '0.0.0', hostName: 'box', configDir: root,
      log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as LoaderContext['log'],
      say: () => {},
    };
    const plugin = pluginHost('@ahpd/flow', context, { tools: (caller) => { seen.push(caller); return []; } }).host;
    await plugin.toolsFor!('user:ana');
    expect(seen).toEqual([{ root: true, via: 'plugin', plugin: '@ahpd/flow' }]);
  });
});
