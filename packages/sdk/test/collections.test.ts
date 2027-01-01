import { expect, it } from 'vitest';
import { checkDefinition, createCollections, listNameOf } from '../src/collections/index.js';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions } from '../src/plugins/plugins.js';
import { memoryRecords } from '../src/resources/records.js';
import type { ServedChannel } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

/*
 * A definition is data. The manager serves it as lists over a managed store,
 * the fold carries it like any list, and a client reads its channel and runs
 * its operations with no code of the definition's own.
 */

const root = '/nonexistent-collections';
const holding = (grants: string[]): Principal => ({ id: 'ana', roles: [], can: (grant: string) => grants.includes(grant) });

const TODOS = {
  version: 1,
  name: 'todos',
  title: 'Todos',
  lists: [
    {
      name: 'groups',
      title: 'Groups',
      kinds: [{ name: 'group', title: 'Group', schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }],
    },
    {
      name: 'tasks',
      title: 'Tasks',
      filters: [{ field: 'done', type: 'boolean' }],
      search: ['title'],
      sorts: ['title', 'createdAt'],
      defaultSort: '-createdAt',
      display: { placement: 'hidden', title: 'title', badge: 'priority' },
      kinds: [
        {
          name: 'task',
          title: 'Task',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              priority: { enum: ['low', 'normal', 'high'], default: 'normal' },
              done: { type: 'boolean', default: false },
              doneAt: { type: 'string' },
              note: { type: 'string' },
            },
            required: ['title'],
          },
          storage: { type: 'managed', timestamps: true },
          operations: [
            { id: 'finish', label: 'Mark as done', when: { field: 'done', equals: false }, effect: { type: 'update', values: { done: true, doneAt: { $now: true } } } },
            { id: 'reopen', label: 'Reopen', when: { field: 'done', equals: true }, effect: { type: 'update', values: { done: false } } },
            { id: 'note', input: { type: 'object', properties: { text: { type: 'string' } } }, effect: { type: 'update', values: { note: { $input: 'text' } } } },
            { id: 'drop', confirmation: 'Drop it?', effect: { type: 'remove' } },
          ],
        },
      ],
    },
  ],
};

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function served(taken: (name: string, channel: string) => string | undefined = () => undefined) {
  let folds = 0;
  const problems: string[] = [];
  let ids = 0;
  const collections = createCollections({
    store: memoryRecords(),
    taken,
    changed: () => { folds += 1; },
    problem: (line) => { problems.push(line); },
    now: () => new Date('2027-01-02T03:04:05.000Z'),
    id: () => { ids += 1; return `r${String(ids)}`; },
  });
  const fold = () => foldHostOptions({ path: root, agents: [], lists: collections.lists, grants: collections.grants }, []);
  const channelOf = (scheme: string): ServedChannel => {
    const folded = fold();
    expect(folded.problems).toEqual([]);
    return folded.options.channels![scheme] as ServedChannel;
  };
  const open = (scheme: string, grants: string[]) => {
    const channel = channelOf(scheme);
    channel.publish = () => {};
    channel.subscribers = () => [];
    const method = invokeOperation({ channels: () => pluginOperationChannels(fold().options.channels), check: () => {} });
    return {
      snapshot: async (uri: string) => await channel.channel.snapshot(uri, undefined, 'c1') as Record<string, unknown>,
      invoke: (operationId: string, extra: Record<string, unknown> = {}) =>
        method.handle({ channel: `${scheme}://`, operationId, ...extra }, holding(grants), 'c1') as Promise<Record<string, unknown>>,
    };
  };
  return { collections, fold, open, problems, folds: () => folds };
}

it('derives the name of a list from the definition, so the author never picks it', () => {
  expect(listNameOf('todos', 'tasks')).toBe('col-todos-tasks');
  expect(listNameOf('videos', 'videos')).toBe('col-videos');
});

it('refuses a definition that breaks a rule, and names the rule', () => {
  const bad = (change: (one: Record<string, any>) => void): string => {
    const one = clone(TODOS) as Record<string, any>;
    change(one);
    try { checkDefinition(one); } catch (error) { return (error as Error).message; }
    return '';
  };
  expect(bad((one) => { one.version = 2; })).toMatch(/version/);
  expect(bad((one) => { one.name = 'Todos'; })).toMatch(/slug/);
  expect(bad((one) => { one.lists[0].kinds[0].schema.properties.token = { type: 'string', format: 'secret' }; })).toMatch(/secret/);
  expect(bad((one) => { one.lists[1].kinds[0].name = 'group'; })).toMatch(/unique in a definition/);
  expect(bad((one) => { one.lists[1].sorts = ['nothing']; })).toMatch(/sorts must name fields/);
  expect(bad((one) => { one.lists[1].kinds[0].operations[0].id = 'remove'; })).toMatch(/every kind/);
  expect(bad((one) => { one.lists[1].kinds[0].operations[0].effect.values = { nothing: 1 }; })).toMatch(/not a field/);
  expect(bad((one) => { one.lists[1].kinds[0].operations[0].effect.values = { doneAt: { $input: 'x' } }; })).toMatch(/\$input/);
  expect(bad((one) => { one.lists[1].kinds[0].operations[0].effect.values = { createdAt: 'x' }; })).toMatch(/not a field/);
  expect(bad((one) => { one.lists[1].filters = [{ field: 'done', type: 'range' }]; })).toMatch(/enum" \| "boolean/);
  expect(bad(() => {})).toBe('');
});

it('serves a definition as lists, reads its rows through the channel and makes one with create', async () => {
  const { collections, open, folds } = served();
  expect(await collections.put(TODOS, { owner: 'user:ana' })).toBe('todos');
  expect(folds()).toBe(1);
  expect(Object.keys(collections.lists).sort()).toEqual(['col-todos-groups', 'col-todos-tasks', 'collection']);
  expect(collections.grants['col-todos-tasks']?.operations).toEqual(['get', 'put', 'delete']);

  const tasks = open('x-ahpd-col-todos-tasks', ['col-todos-tasks:put', 'col-todos-tasks:delete', 'col-todos-tasks:get']);
  const made = await tasks.invoke('task/create', { input: { title: 'Water plants' } });
  expect(made).toMatchObject({ id: 'r1', kind: 'task', owner: 'user:ana' });
  const state = await tasks.snapshot('x-ahpd-col-todos-tasks://');
  expect(state['records']).toEqual([
    {
      id: 'r1',
      kind: 'task',
      owner: 'user:ana',
      record: { title: 'Water plants', priority: 'normal', done: false, createdAt: '2027-01-02T03:04:05.000Z', updatedAt: '2027-01-02T03:04:05.000Z' },
      operations: ['task/update', 'task/remove', 'task/finish', 'task/note', 'task/drop'],
    },
  ]);
});

it('runs a declarative operation, offers it only on a row where its condition holds, and filters by a field', async () => {
  const { collections, open } = served();
  await collections.put(TODOS);
  const tasks = open('x-ahpd-col-todos-tasks', ['col-todos-tasks:put', 'col-todos-tasks:delete']);
  await tasks.invoke('task/create', { input: { title: 'One' } });
  await tasks.invoke('task/create', { input: { title: 'Two' } });
  await tasks.invoke('task/finish', { target: { id: 'r1' } });
  const done = await tasks.snapshot('x-ahpd-col-todos-tasks://?done=true');
  expect((done['records'] as { id: string; record: Record<string, unknown>; operations: string[] }[]).map((one) => [one.id, one.record['doneAt'], one.operations.includes('task/reopen')]))
    .toEqual([['r1', '2027-01-02T03:04:05.000Z', true]]);
  await tasks.invoke('task/note', { target: { id: 'r2' }, input: { text: 'later' } });
  const two = await tasks.snapshot('x-ahpd-col-todos-tasks://?done=false');
  expect((two['records'] as { record: Record<string, unknown> }[])[0]?.record['note']).toBe('later');
  await tasks.invoke('task/drop', { target: { id: 'r2' } });
  expect(((await tasks.snapshot('x-ahpd-col-todos-tasks://'))['records'] as unknown[]).length).toBe(1);
});

it('refuses a name that something else holds, and a change that would strand kept rows', async () => {
  const { collections } = served((name) => (name === 'col-todos-tasks' ? 'a list of a plugin has it' : undefined));
  await expect(collections.put(TODOS)).rejects.toThrow(/col-todos-tasks cannot be used: a list of a plugin has it/);

  const { collections: free, open } = served();
  await free.put(TODOS);
  const tasks = open('x-ahpd-col-todos-tasks', ['col-todos-tasks:put']);
  await tasks.invoke('task/create', { input: { title: 'Keep' } });
  const lost = clone(TODOS) as Record<string, any>;
  delete lost.lists[1].kinds[0].schema.properties.note;
  lost.lists[1].kinds[0].operations = [];
  await expect(free.put(lost)).rejects.toThrow(/loses the field note/);
  const retyped = clone(TODOS) as Record<string, any>;
  retyped.lists[1].kinds[0].schema.properties.done = { type: 'string' };
  retyped.lists[1].kinds[0].operations = [];
  await expect(free.put(retyped)).rejects.toThrow(/changes the type of done/);
  const grown = clone(TODOS) as Record<string, any>;
  grown.lists[1].kinds[0].schema.properties.due = { type: 'string' };
  await expect(free.put(grown)).resolves.toBe('todos');
  await expect(free.put({ ...clone(TODOS), lists: [clone(TODOS).lists[0]] })).rejects.toThrow(/cannot go while its rows are kept/);
});

it('archives a definition to stop serving it, restores it with its rows, and purges it with them', async () => {
  const { collections, open, fold } = served();
  await collections.put(TODOS);
  const tasks = open('x-ahpd-col-todos-tasks', ['col-todos-tasks:put']);
  await tasks.invoke('task/create', { input: { title: 'Kept' } });

  await collections.archive('todos');
  expect(Object.keys(fold().options.channels ?? {})).not.toContain('x-ahpd-col-todos-tasks');
  await expect(collections.put(TODOS)).rejects.toThrow(/archived/);

  await collections.restore('todos');
  const again = open('x-ahpd-col-todos-tasks', ['col-todos-tasks:get']);
  expect(((await again.snapshot('x-ahpd-col-todos-tasks://'))['records'] as { id: string }[]).map((one) => one.id)).toEqual(['r1']);

  await collections.purge('todos');
  expect(collections.definitions()).toEqual([]);
  expect(Object.keys(collections.lists)).toEqual(['collection']);
});

it('keeps its definitions as rows of the list of collections, with create, archive, restore and purge as its operations', async () => {
  const { collections, open } = served();
  const list = open('x-ahpd-collections', ['collection:put', 'collection:delete', 'collection:purge']);
  const made = await list.invoke('definition/create', { input: { name: TODOS.name, title: TODOS.title, lists: TODOS.lists } });
  expect(made).toMatchObject({ id: 'todos', kind: 'definition' });
  expect(collections.definitions()).toEqual([{ name: 'todos', title: 'Todos', archived: false }]);
  const state = await list.snapshot('x-ahpd-collections://');
  expect((state['records'] as { record: Record<string, unknown> }[])[0]?.record).toMatchObject({ name: 'todos', title: 'Todos', listCount: 2, archived: false });
  await list.invoke('definition/update', { target: { id: 'todos' }, input: { title: 'My todos', description: 'Mine', lists: TODOS.lists } });
  expect(collections.definitions()).toEqual([{ name: 'todos', title: 'My todos', archived: false }]);
  await expect(list.invoke('definition/update', { target: { id: 'todos' }, input: { name: 'other', title: 'x', lists: TODOS.lists } })).rejects.toThrow(/keeps the name/);

  await list.invoke('definition/remove', { target: { id: 'todos' } });
  expect(collections.definitions()).toEqual([{ name: 'todos', title: 'My todos', archived: true }]);
  await list.invoke('definition/restore', { target: { id: 'todos' } });
  await list.invoke('definition/purge', { target: { id: 'todos' } });
  expect(collections.definitions()).toEqual([]);
});

it('reads the kept definitions again at a start, and reports one it can no longer serve', async () => {
  const store = memoryRecords();
  const first = createCollections({ store, taken: () => undefined, changed: () => {}, problem: () => {} });
  await first.put(TODOS);
  const lines: string[] = [];
  const second = createCollections({ store, taken: () => undefined, changed: () => {}, problem: (line) => { lines.push(line); } });
  await second.load();
  expect(Object.keys(second.lists).sort()).toEqual(['col-todos-groups', 'col-todos-tasks', 'collection']);
  await (await store.collection('collections', { format: 'json' })).put({ id: 'broken', document: { version: 9 }, createdAt: 'x' });
  await second.load();
  expect(lines.join('\n')).toMatch(/collection broken is not served: version must be 1/);
});

it('keeps the col- prefix for collections: a plugin that declares a list with it is refused', async () => {
  const { pluginHost } = await import('../src/plugins/plugins.js');
  const { loggerOf } = await import('../src/log.js');
  const { sdkVersion } = await import('../src/version.js');
  const { host } = pluginHost('thief', { path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: root, log: loggerOf(() => {}), say: () => {} });
  expect(() => host.registerList({ name: 'col-users', channel: 'x-ahpd-col-users', title: 'Users' })).toThrow(/col- names the lists a collection makes/);
});

it('says how each operation is asked and drawn, and never lets its question move it into the danger zone', async () => {
  const { kindOperations } = await import('../src/kinds/operations.js');
  const made = clone(TODOS) as Record<string, any>;
  const ops = made.lists[1].kinds[0].operations as Record<string, unknown>[];
  ops[0] = { ...ops[0], ask: false };
  ops[1] = { ...ops[1], tone: 'danger', confirmation: 'Reopen this task?' };
  ops[3] = { ...ops[3], danger: true };
  const { collections } = served();
  await collections.put(made);
  const kind = collections.lists['col-todos-tasks']!.kinds['task']!;
  const listed = kindOperations(kind, { subject: 'col-todos-tasks', scope: 'task' as never, status: () => ({ status: 'idle' }), update: true, words: { confirmation: 'Remove it?' } });
  const by = (id: string) => listed.find((one) => one.id === `task/${id}`) as unknown as Record<string, unknown>;
  expect(by('finish')).toMatchObject({ ask: false, danger: false });
  expect(by('reopen')).toMatchObject({ tone: 'danger', confirmation: 'Reopen this task?', danger: false });
  expect(by('note')).toMatchObject({ danger: false });
  expect(by('drop')).toMatchObject({ danger: true });
  expect(by('remove')).toMatchObject({ danger: true, confirmation: 'Remove it?' });
  const bad = clone(TODOS) as Record<string, any>;
  bad.lists[1].kinds[0].operations[0].tone = 'loud';
  expect(() => checkDefinition(bad)).toThrow(/tone must be danger/);
  bad.lists[1].kinds[0].operations[0].tone = undefined;
  bad.lists[1].kinds[0].operations[0].ask = 'no';
  expect(() => checkDefinition(bad)).toThrow(/ask must be true or false/);
});

it('marks an operation that has its own input as not starting from the row, and words its own remove as an archive', async () => {
  const { kindOperations } = await import('../src/kinds/operations.js');
  const made = clone(TODOS) as Record<string, any>;
  const ops = made.lists[1].kinds[0].operations as Record<string, unknown>[];
  ops[0] = { ...ops[0], input: { type: 'object', properties: { note: { type: 'string' } } } };
  const { collections } = served();
  await collections.put(made);
  const task = collections.lists['col-todos-tasks']!.kinds['task']!;
  const listed = kindOperations(task, { subject: 'col-todos-tasks', scope: 'task' as never, status: () => ({ status: 'idle' }), update: true, words: { confirmation: 'Remove it?' } });
  const finish = listed.find((one) => one.id === 'task/finish') as unknown as { input: Record<string, unknown> };
  expect(finish.input['x-prefill']).toBe(false);
  const edit = listed.find((one) => one.id === 'task/update') as unknown as { input: Record<string, unknown> };
  expect(edit.input['x-prefill']).toBeUndefined();

  const own = collections.lists['collection']!.kinds['definition']!;
  expect(own.removeWords?.label).toBe('Archive');
  const mine = kindOperations(own, {
    subject: 'collection', scope: 'collection' as never, status: () => ({ status: 'idle' }), update: true,
    words: { confirmation: own.removeWords!.confirmation, removeLabel: own.removeWords!.label },
  });
  expect(mine.find((one) => one.id === 'definition/remove')).toMatchObject({ label: 'Archive', danger: true });
});

it('carries an emoji on a collection, its lists and its kinds, and refuses what is not one', async () => {
  const made = clone(TODOS) as Record<string, any>;
  made.emoji = '✅';
  made.lists[1].emoji = '📋';
  made.lists[1].kinds[0].emoji = '👩‍💻';
  expect(() => checkDefinition(made)).not.toThrow();
  const { collections } = served();
  await collections.put(made);
  const tasks = collections.lists['col-todos-tasks']!;
  expect(tasks.emoji).toBe('📋');
  expect(tasks.kinds['task']!.emoji).toBe('👩‍💻');
  for (const bad of ['done', '✅✅', '✓']) {
    const one = clone(made) as Record<string, any>;
    one.lists[1].emoji = bad;
    expect(() => checkDefinition(one), bad).toThrow(/emoji must be one emoji/);
  }
  // A list with no emoji of its own takes its collection's; one that names its own keeps it.
  expect(collections.lists['col-todos-groups']!.emoji).toBe('✅');
  const top = clone(made) as Record<string, any>;
  top.emoji = 'todo';
  expect(() => checkDefinition(top)).toThrow(/definition: emoji must be one emoji/);
});
