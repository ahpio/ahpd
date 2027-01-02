import { expect, it } from 'vitest';
import { checkApp, createApps } from '../src/apps/index.js';
import { invokeOperation, pluginOperationChannels } from '../src/kinds/operations.js';
import { foldHostOptions } from '../src/plugins/plugins.js';
import { memoryRecords } from '../src/resources/records.js';
import type { ServedChannel } from '../src/types/plugin.js';
import type { ServedList } from '../src/types/lists.js';
import type { Principal } from '../src/types/users.js';

/*
 * An application is data that names resources and operations. It needs none of
 * them to exist, and registering one opens nothing.
 */

const root = '/nonexistent-apps';
const holding = (grants: string[]): Principal => ({ id: 'ana', roles: [], can: (grant: string) => grants.includes(grant) });

const TODOS = {
  version: 1,
  id: 'todos',
  title: 'Todos',
  placement: 'primary',
  views: [
    { id: 'tasks', title: 'Tasks', type: 'list', source: { channel: 'x-ahpd-col-todos-tasks://', query: '?done=false' }, options: { groupBy: 'group' } },
    { id: 'groups', title: 'Groups', type: 'list', source: { channel: 'x-ahpd-col-todos-groups://' } },
    { id: 'home', title: 'Home', type: 'page', source: { page: 'ui://plugin-desk/home' } },
  ],
  nav: ['tasks', 'groups'],
  entry: 'tasks',
  actions: [{ id: 'finish', label: 'Done', operation: { channel: 'x-ahpd-col-todos-tasks://', id: 'task/finish' }, on: ['tasks'] }],
};
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function served() {
  const lists: Record<string, ServedList> = {};
  const apps = createApps({ store: memoryRecords(), lists, problem: () => {}, now: () => new Date('2027-01-02T00:00:00.000Z') });
  const folded = foldHostOptions({ path: root, agents: [], lists, grants: { operation: { operations: ['invoke'] } } }, []);
  const channel = folded.options.channels!['x-ahpd-apps'] as ServedChannel;
  channel.publish = () => {};
  channel.subscribers = () => [];
  const method = invokeOperation({ channels: () => pluginOperationChannels(folded.options.channels), check: () => {} });
  return {
    apps,
    snapshot: async () => await channel.channel.snapshot('x-ahpd-apps://', undefined, 'c1') as Record<string, unknown>,
    invoke: (operationId: string, extra: Record<string, unknown> = {}) =>
      method.handle({ channel: 'x-ahpd-apps://', operationId, ...extra }, holding(['app:put', 'app:delete', 'app:get']), 'c1') as Promise<Record<string, unknown>>,
  };
}

it('accepts an application that references resources which do not exist, and one with no views at all', () => {
  expect(checkApp(TODOS).id).toBe('todos');
  expect(checkApp({ version: 1, id: 'launcher', title: 'Launcher', views: [] }).views).toEqual([]);
});

it('refuses a descriptor that breaks a rule, and names the rule', () => {
  const bad = (change: (one: Record<string, any>) => void): string => {
    const one = clone(TODOS) as Record<string, any>;
    change(one);
    try { checkApp(one); } catch (error) { return (error as Error).message; }
    return '';
  };
  expect(bad((one) => { one.id = 'host-sessions'; })).toMatch(/kept for the host/);
  expect(bad((one) => { one.views[0].type = 'board'; })).toMatch(/type must be/);
  expect(bad((one) => { one.views[0].source = { channel: 'javascript:alert(1)' }; })).toMatch(/resource URI/);
  expect(bad((one) => { one.views[2].source = { page: 'x-ahpd-tasks://' }; })).toMatch(/ui:\/\//);
  expect(bad((one) => { one.views[0].source = { channel: 'x-ahpd-tasks://', row: 'a://b' }; })).toMatch(/exactly one/);
  expect(bad((one) => { one.entry = 'nothing'; })).toMatch(/entry must name views/);
  expect(bad((one) => { one.actions[0].on = ['nothing']; })).toMatch(/on must name views/);
  expect(bad((one) => { one.views[1].id = 'tasks'; })).toMatch(/two views/);
  expect(bad(() => {})).toBe('');
});

it('keeps an application as a row of the list of applications, and removes it', async () => {
  const { apps, invoke, snapshot } = served();
  const made = await invoke('application/create', { input: { descriptor: TODOS } });
  expect(made).toMatchObject({ id: 'todos', kind: 'application', record: { title: 'Todos', viewCount: 3, placement: 'primary' } });
  expect(apps.descriptors().map((one) => one.id)).toEqual(['todos']);
  expect(((await snapshot())['records'] as { id: string }[]).map((one) => one.id)).toEqual(['todos']);
  await expect(invoke('application/update', { target: { id: 'todos' }, input: { descriptor: { ...clone(TODOS), id: 'other' } } })).rejects.toThrow(/keeps the id/);
  await invoke('application/remove', { target: { id: 'todos' } });
  expect(apps.descriptors()).toEqual([]);
});

it('takes one emoji for an application and refuses what is not one', () => {
  expect(checkApp({ ...clone(TODOS), emoji: '✅' }).id).toBe('todos');
  expect(() => checkApp({ ...clone(TODOS), emoji: 'todo' })).toThrow(/emoji must be one emoji/);
});
