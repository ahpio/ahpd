/*
 * An adapter's `actions(connector)` says which actions one connector runs, so
 * a tool is offered only where a bound connector runs it. An adapter without
 * it offers every action on every connector, as before.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionTools, sessionlessActionTools } from '../src/connectors/actions.js';
import { connectorsChannel } from '../src/connectors/channel.js';
import { pluginHost } from '../src/plugins/plugins.js';
import { memoryRecords } from '../src/resources/records.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { Capability, ServedAdapter } from '../src/types/connectors.js';
import type { ToolSession } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ahpd-own-actions-')); });
afterEach(() => { clearFolder(dir); });

const action = (name: string): Capability => ({ type: 'action', name, title: name, description: `${name}.`, input: { type: 'object', properties: {} } });

/** An adapter whose `login: page` connectors delete media and whose other connectors do not. */
const adapter = (actions?: ServedAdapter['actions']): ServedAdapter => ({
  name: 'social',
  title: 'Social',
  description: 'A test adapter.',
  by: 'test',
  schema: { type: 'object' },
  capabilities: [action('list_media'), action('delete_media')],
  open: () => undefined,
  run: async (_connector, name) => `ran ${name}`,
  ...(actions === undefined ? {} : { actions }),
});

const byLogin: ServedAdapter['actions'] = (connector) =>
  (connector.config['login'] === 'page' ? ['list_media', 'delete_media'] : ['list_media']);

/** A channel with two open connectors: `paged` runs both actions and `plain` lists only. */
const channel = async (served: ServedAdapter, problems: string[] = []) => {
  const collection = await memoryRecords().collection('connectors', { format: 'json' });
  const connectors = connectorsChannel({
    collection,
    adapters: () => ({ social: served }),
    vault: () => undefined,
    check: () => undefined,
    onProblem: (message) => { problems.push(message); },
  });
  const put = connectors.methods['x-ahpd/connectors/put']!;
  await put.handle({ id: 'paged', adapter: 'social', owner: 'host', config: { login: 'page' } }, undefined, 'daemon');
  await put.handle({ id: 'plain', adapter: 'social', owner: 'host', config: { login: 'app' } }, undefined, 'daemon');
  return connectors;
};

describe('the channel', () => {
  it('says which connector runs which action, and refuses a call of one it does not', async () => {
    const connectors = await channel(adapter(byLogin));
    expect(connectors.supports('paged', 'delete_media')).toBe(true);
    expect(connectors.supports('plain', 'delete_media')).toBe(false);
    expect(connectors.supports('plain', 'list_media')).toBe(true);
    // A connector that is not open is the run's to refuse.
    expect(connectors.supports('gone', 'delete_media')).toBe(true);
    expect(await connectors.run('paged', undefined, 'delete_media', {})).toBe('ran delete_media');
    await expect(connectors.run('plain', undefined, 'delete_media', {})).rejects.toThrow('plain does not offer delete_media');
  });

  it('offers every action where the adapter has no actions, or its actions throw', async () => {
    const plain = await channel(adapter());
    expect(plain.supports('plain', 'delete_media')).toBe(true);
    const problems: string[] = [];
    const broken = await channel(adapter(() => { throw new Error('no token'); }), problems);
    expect(broken.supports('plain', 'delete_media')).toBe(true);
    expect(problems.some((one) => one.includes('could not be read') && one.includes('no token'))).toBe(true);
  });
});

describe('a session\'s tool', () => {
  const session = (bindings: Record<string, string>): ToolSession => ({ titleStrategy: 'deferred', bindings });

  it('is offered only where a bound connector runs it, with the choices narrowed to those', async () => {
    const connectors = await channel(adapter(byLogin));
    const tools = Object.fromEntries(actionTools({ social: adapter(byLogin) }, connectors.run, {
      bindings: () => ({ a: 'connectors://social/paged', b: 'connectors://social/plain' }),
      attachmentsDir: () => undefined,
      principalOf: () => undefined,
      onProblem: () => {},
      supports: connectors.supports,
    }).map((one) => [one.definition.name, one]));
    const remove = tools['social_delete_media']!;
    const list = tools['social_list_media']!;

    expect(remove.isEnabledForSession?.(session({ b: 'connectors://social/plain' }))).toBe(false);
    expect(remove.isEnabledForSession?.(session({ a: 'connectors://social/paged' }))).toBe(true);
    expect(list.isEnabledForSession?.(session({ b: 'connectors://social/plain' }))).toBe(true);

    // Two bindings, one of which runs it: the session has one choice, so no `connector` at all.
    const both = session({ a: 'connectors://social/paged', b: 'connectors://social/plain' });
    expect(remove.forSession?.(both)?.definition?.inputSchema?.properties).not.toHaveProperty('connector');
    expect((list.forSession?.(both)?.definition?.inputSchema?.properties as Record<string, { enum?: string[] }>)['connector']?.enum).toEqual(['a', 'b']);

    const at = { session: 'ahp-session:/one', chat: 'ahp-chat:/one/main', person: () => 'ana' } as never;
    expect(await remove.run({}, at)).toBe('ran delete_media');
    await expect(remove.run({ connector: 'b' }, at)).rejects.toThrow('b does not offer social_delete_media');
  });
});

describe('a tool with no session', () => {
  it('names only the connectors that run it, and is not offered where none does', async () => {
    const connectors = await channel(adapter(byLogin));
    const listed = (refs: string[]) => Object.fromEntries(sessionlessActionTools(
      { social: adapter(byLogin) },
      { refs: () => refs.map((id) => ({ id, adapter: 'social', owner: 'host' as const })), run: connectors.run, supports: connectors.supports },
      { root: true },
      () => {},
    ).map((one) => [one.definition.name, one]));

    expect(Object.keys(listed(['plain']))).toEqual(['social_list_media']);
    const both = listed(['paged', 'plain']);
    expect(both['social_delete_media']?.definition.inputSchema?.properties).not.toHaveProperty('connector');
    expect(await both['social_delete_media']?.run?.({})).toBe('ran delete_media');
    await expect(both['social_delete_media']?.run?.({ connector: 'plain' })).rejects.toThrow('plain is not an accessible social connector');
  });
});

describe('registering actions', () => {
  it('refuses actions that is not a function', () => {
    const context: LoaderContext = {
      path: dir, paths: [dir], version: '0.0.0', hostName: 'box', configDir: dir,
      log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as LoaderContext['log'],
      say: () => {},
    };
    expect(() => { pluginHost('alpha', context).host.registerAdapter({ ...adapter(), actions: ['list_media'] as never }); })
      .toThrow(/actions/);
  });
});
