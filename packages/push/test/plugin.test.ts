import { createECDH } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { apply } from '../src/plugin.js';
import { ENDPOINT } from '../src/send.js';
import pt from '../i18n/pt.json' with { type: 'json' };
import type { EventHandler, EventName, HostEventOf } from '../../sdk/src/types/events.js';
import type { PluginHost, PluginMethod } from '../../sdk/src/types/plugin.js';
import type { Owner } from '../../sdk/src/types/usage.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * Which devices the plugin tells about a session.
 *
 * A device is a row in a file written before `apply` runs, and `host.sessionOwner`
 * is a map the host answers from, because that is the whole of what the plugin
 * asks the host to know a session's person. The plugin's connection is answered
 * here too, so a case adds a session on the root channel and moves it into
 * needing input; the service is a stub, so what a case reads is the token of
 * every device that was sent to.
 */

/** A temporary directory removed after the test that made it. */
let loose: string | undefined;
afterEach(() => {
  vi.unstubAllGlobals();
  if (loose !== undefined) clearFolder(loose);
  loose = undefined;
});

/** One host, as a plugin sees it: the handlers it registers, the owners it answers, and its connection's far end. */
interface Node {
  host: PluginHost;
  fire<K extends EventName>(event: HostEventOf<K>): Promise<void>;
  /** One notification the host sends the plugin's connection. */
  say(method: string, params: Record<string, unknown>): void;
  /** The commands the plugin registered, by name. */
  methods: Map<string, PluginMethod>;
}

const node = (configDir: string, owners: Map<string, Owner>, hasUsers: boolean, actsFor = new Map<string, Owner>()): Node => {
  const handlers = new Map<EventName, EventHandler[]>();
  const methods = new Map<string, PluginMethod>();
  let heard: ((message: Record<string, unknown>) => void) | undefined;
  const host = {
    path: configDir,
    paths: [configDir],
    version: '0.10.0',
    hostName: 'Echo',
    configDir,
    hasUsers,
    log: () => {},
    say: () => {},
    problem: () => {},
    secret: async () => { throw new Error('the vault holds nothing'); },
    on: (event: EventName, handler: EventHandler) => {
      const held = handlers.get(event);
      if (held === undefined) handlers.set(event, [handler]);
      else held.push(handler);
    },
    registerResourceProvider: () => {},
    registerChannel: () => ({ publish: () => {}, subscribers: () => [] }),
    registerMethod: (name: string, method: PluginMethod) => { methods.set(name, method); },
    registerClose: () => {},
    sessionOwner: async (uri: string) => owners.get(uri),
    sessionActsFor: async (uri: string) => actsFor.get(uri),
    connect: () => ({
      send: () => {},
      notify: () => {},
      request: async (method: string) => (method === 'listSessions' ? { items: [] } : {}),
      onMessage: (handle: (message: Record<string, unknown>) => void) => { heard = handle; },
      close: () => {},
    }),
  } as unknown as PluginHost;
  return {
    host,
    fire: async (event) => {
      for (const handler of handlers.get(event.type) ?? []) await handler(event, host);
    },
    say: (method, params) => { heard?.({ jsonrpc: '2.0', method, params }); },
    methods,
  };
};

/** A service that takes every message: the Expo tokens it was sent, and the Web Push endpoints it was posted to. */
const service = () => {
  const sent: { to: string }[] = [];
  const pushed: string[] = [];
  const request = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://exp.host/')) {
      pushed.push(url);
      return new Response(null, { status: 201 });
    }
    const body: unknown = JSON.parse(String(init?.body ?? 'null'));
    const answer = url === ENDPOINT
      ? { data: (body as unknown[]).map((_one, index) => ({ status: 'ok', id: `ticket-${index}` })) }
      : { data: {} };
    if (url === ENDPOINT) sent.push(...(body as { to: string }[]));
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { sent, pushed, request };
};

/** Let what the plugin started on a notification run its course. */
const settle = async (): Promise<void> => {
  for (let round = 0; round < 10; round += 1) await new Promise<void>((done) => { setImmediate(done); });
};

/** The plugin over a devices file and a map of the host's owners, listening and holding no session yet. */
const up = async (
  said: Record<string, Record<string, unknown>>,
  owners: Map<string, Owner>,
  hasUsers: boolean,
  options: Record<string, unknown> = {},
  actsFor = new Map<string, Owner>(),
): Promise<Node & { sent: { to: string }[]; pushed: string[] }> => {
  const dir = (loose ??= mkdtempSync(join(tmpdir(), 'ahpd-push-audience-')));
  writeFileSync(join(dir, 'push-devices.json'), JSON.stringify(said, null, 2));
  const { sent, pushed, request } = service();
  vi.stubGlobal('fetch', request);
  const made = node(dir, owners, hasUsers, actsFor);
  apply(made.host, options);
  await made.fire({ type: 'listening', runtime: 'node', host: '127.0.0.1', port: 9187, guarded: false });
  await settle();
  return { ...made, sent, pushed };
};

/** A session the root channel adds, then moves into needing input. */
const waiting = async (world: Node, session: string): Promise<void> => {
  world.say('root/sessionAdded', {
    channel: 'ahp-root://',
    summary: { resource: session, provider: 'echo', title: 'Fix the login', status: 1, createdAt: '2026-11-05T10:00:00.000Z', modifiedAt: '2026-11-05T10:00:00.000Z' },
  });
  world.say('root/sessionSummaryChanged', { channel: 'ahp-root://', session, changes: { status: 24 } });
  await settle();
};

/** Three phones: Ana's, Bo's, and one nobody signed in for. */
const PHONES = {
  'phone-ana': { token: 'ExponentPushToken[ana]', platform: 'ios', owner: 'user:ana' },
  'phone-bo': { token: 'ExponentPushToken[bo]', platform: 'ios', owner: 'user:bo' },
  'phone-none': { token: 'ExponentPushToken[none]', platform: 'ios' },
};

it('on a host with people, tells the devices of the session\'s owner and nobody else\'s', async () => {
  const world = await up(PHONES, new Map([['echo:/one', 'user:ana'], ['echo:/two', 'user:bo']]), true);
  await waiting(world, 'echo:/one');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]']);
  await waiting(world, 'echo:/two');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]', 'ExponentPushToken[bo]']);
});

it('on a host with people, tells the devices of the owner a plugin\'s session acts for, such as a bot\'s private session', async () => {
  // The bot plugin's session, which acts for Bo, the bot's owner: Bo is asked.
  const world = await up(PHONES, new Map([['bot-chat:/private', 'plugin:bot']]), true, {}, new Map([['bot-chat:/private', 'user:bo']]));
  await waiting(world, 'bot-chat:/private');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[bo]']);
});

it('on a host with people, tells nobody of a session the host names no owner for', async () => {
  const world = await up(PHONES, new Map([['echo:/one', 'user:ana']]), true);
  await waiting(world, 'echo:/one');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]']);
  await waiting(world, 'echo:/two');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]']);
});

// Softov 2026-10-31, "A setting per device (Recommended)": every session of the
// device's person, or only those this device's client created or opened.
it('tells a device set to device only the sessions its own client created or opened, and a person device those too', async () => {
  const world = await up({
    'phone-ana': { token: 'ExponentPushToken[ana]', platform: 'ios', owner: 'user:ana', client: 'app-ana', audience: 'device' },
    'phone-bo': { token: 'ExponentPushToken[bo]', platform: 'ios', owner: 'user:bo', client: 'app-bo' },
  }, new Map([['echo:/one', 'user:ana'], ['echo:/two', 'user:ana'], ['echo:/three', 'user:carol']]), true);
  await world.fire({ type: 'session_start', session: 'echo:/one', provider: 'echo', client: 'app-ana' });
  await world.fire({ type: 'session_opened', session: 'echo:/three', client: 'app-bo', owner: 'user:bo' });
  await waiting(world, 'echo:/one');
  await waiting(world, 'echo:/two');
  await waiting(world, 'echo:/three');
  // Ana's device hears the session its client made and not her other one; Bo's
  // hears the one his client opened though it is Carol's.
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]', 'ExponentPushToken[bo]']);
});

/*
 * A client id is the client's own word, so on a host with people a device
 * hears a session its client opened only when its own person opened it there.
 */
it('tells a device that gave another person\'s client id nothing of that person\'s session', async () => {
  const world = await up({
    'phone-bo': { token: 'ExponentPushToken[bo]', platform: 'ios', owner: 'user:bo', client: 'app-ana', audience: 'device' },
  }, new Map([['echo:/one', 'user:ana']]), true);
  await world.fire({ type: 'session_start', session: 'echo:/one', provider: 'echo', client: 'app-ana' });
  await world.fire({ type: 'session_opened', session: 'echo:/one', client: 'app-ana', owner: 'user:ana' });
  await waiting(world, 'echo:/one');
  expect(world.sent).toEqual([]);
});

it('tells an admin\'s device of another person\'s session the admin opened on it', async () => {
  const world = await up({
    'phone-ana': { token: 'ExponentPushToken[ana]', platform: 'ios', owner: 'user:ana', client: 'app-ana', audience: 'device' },
  }, new Map([['echo:/one', 'user:carol']]), true);
  await world.fire({ type: 'session_opened', session: 'echo:/one', client: 'app-ana', owner: 'user:ana' });
  await waiting(world, 'echo:/one');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]']);
});

it('on a host with no people, tells every device of every session', async () => {
  const world = await up(PHONES, new Map(), false);
  await waiting(world, 'echo:/one');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]', 'ExponentPushToken[bo]', 'ExponentPushToken[none]']);
});

/** A Web Push subscription's keys, which the sender seals a message with. */
const KEYS = { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: Buffer.alloc(16, 3).toString('base64url') };

// Softov 2026-11-28, "transport": a device goes by how it is reached, not by what it is.
it('sends a phone whose app has a relay by Web Push, and a phone with a token by Expo', async () => {
  const world = await up({
    'phone-relay': { transport: 'webpush', platform: 'android', endpoint: 'https://fcm.googleapis.com/wp/relay', keys: KEYS },
    'phone-expo': { token: 'ExponentPushToken[expo]', platform: 'android' },
  }, new Map(), false);
  await waiting(world, 'echo:/one');
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[expo]']);
  expect(world.pushed).toEqual(['https://fcm.googleapis.com/wp/relay']);
});

/** Register one device through the plugin's own command, as a client does, on a host with no people. */
const put = async (world: Node, id: string, record: Record<string, unknown>): Promise<unknown> => {
  const method = world.methods.get('x-ahpd/push/put');
  if (method === undefined) throw new Error('the plugin registered no x-ahpd/push/put');
  return await method.handle({ id, record }, undefined, 'app', undefined);
};

// Softov 2026-11-28, "New relayHosts option": a relay is allowed beside the browsers.
it('allows a relay host from relayHosts and keeps the browser push services', async () => {
  const world = await up({}, new Map(), false, { relayHosts: ['push.relay.example'] });
  await put(world, 'phone-relay', { transport: 'webpush', platform: 'android', endpoint: 'https://push.relay.example/d/1', keys: KEYS });
  await put(world, 'browser', { platform: 'web', endpoint: 'https://fcm.googleapis.com/wp/one', keys: KEYS });
  await expect(put(world, 'elsewhere', { platform: 'web', endpoint: 'https://push.other.example/d/1', keys: KEYS }))
    .rejects.toMatchObject({ code: -32602 });
});

it('allows only the hosts webPushHosts names when relayHosts is not set, as before', async () => {
  const world = await up({}, new Map(), false, { webPushHosts: ['a.example'] });
  await put(world, 'one', { platform: 'web', endpoint: 'https://a.example/d/1', keys: KEYS });
  await expect(put(world, 'two', { platform: 'web', endpoint: 'https://fcm.googleapis.com/wp/one', keys: KEYS }))
    .rejects.toMatchObject({ code: -32602 });
});

it('adds relayHosts to the hosts webPushHosts names', async () => {
  const world = await up({}, new Map(), false, { webPushHosts: ['a.example'], relayHosts: ['*.relay.example'] });
  await put(world, 'one', { platform: 'web', endpoint: 'https://a.example/d/1', keys: KEYS });
  await put(world, 'two', { transport: 'webpush', platform: 'ios', endpoint: 'https://eu.relay.example/d/2', keys: KEYS });
});

/*
 * A scheduled tool call that asks its owner, or that ended, is told to that
 * person's devices, by the tool's name alone.
 */
it('tells the owner\'s devices once of a scheduled call that waits on the list, and of its outcome', async () => {
  const world = await up(PHONES, new Map(), true);
  // The ask is the item's: the scheduled call's own asking state tells nothing more.
  await world.fire({ type: 'scheduled_call', automation: 'ahp-automation:/call-1', run: 'ahp-automation-run:/r1', tool: 'mail_send', owner: 'user:ana', state: 'asking', until: '2026-12-26T10:30:00.000Z' });
  await world.fire({ type: 'approval', id: 'approval:1', state: 'waiting', source: 'scheduled', kind: 'tool', owner: 'user:ana', automation: 'ahp-automation:/call-1', run: 'ahp-automation-run:/r1', tool: 'mail_send' });
  await world.fire({ type: 'approval', id: 'approval:1', state: 'answered', source: 'scheduled', kind: 'tool', owner: 'user:ana', tool: 'mail_send' });
  await world.fire({ type: 'scheduled_call', automation: 'ahp-automation:/call-1', run: 'ahp-automation-run:/r1', tool: 'mail_send', owner: 'user:ana', state: 'failed', error: 'secret words' });
  await settle();
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]', 'ExponentPushToken[ana]']);
  const told = world.sent as unknown as { title: string; body: string; data: Record<string, string> }[];
  expect(told.map((one) => [one.title, one.body])).toEqual([
    ['Approval: mail_send', 'Waiting for your answer.'],
    ['Scheduled call: mail_send', 'Call failed.'],
  ]);
  expect(told[0]?.data).toEqual({ approval: 'approval:1', uri: 'ahp-automation-run:/r1', automation: 'ahp-automation:/call-1', kind: 'needsInput' });
});

it('tells the owner once of a plugin\'s call that waits, and nothing of a session\'s item, which its session tells', async () => {
  const world = await up(PHONES, new Map(), true);
  await world.fire({ type: 'approval', id: 'approval:2', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'user:ana', plugin: 'flow', tool: 'social_delete_comment', connector: 'acct' });
  await world.fire({ type: 'approval', id: 'toolConfirmation:ahp-chat:/s/c:t1:call-1', state: 'waiting', source: 'session', kind: 'tool', owner: 'user:ana', session: 'ahp-session:/s', tool: 'do_it' });
  await world.fire({ type: 'approval', id: 'approval:3', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'social_delete_comment' });
  await settle();
  const told = world.sent as unknown as { to: string; title: string; data: Record<string, string> }[];
  // A connector the host names no account or title for is named by its id.
  expect(told.map((one) => [one.to, one.title])).toEqual([['ExponentPushToken[ana]', 'Approval: social_delete_comment · acct']]);
  expect(told[0]?.data).toEqual({ approval: 'approval:2', kind: 'needsInput' });
});

it('tells the session\'s owner once of a call over its mcp:// channel that waits, and opens the session', async () => {
  const world = await up(PHONES, new Map(), true);
  await world.fire({ type: 'approval', id: 'approval:4', state: 'waiting', source: 'channel', kind: 'tool', owner: 'user:ana', session: 'ahp-session:/s', tool: 'mail_send', connector: 'mine' });
  await settle();
  const told = world.sent as unknown as { to: string; title: string; body: string; data: Record<string, string> }[];
  expect(told.map((one) => [one.to, one.title, one.body])).toEqual([['ExponentPushToken[ana]', 'Approval: mail_send · mine', 'Waiting for your answer.']]);
  expect(told[0]?.data).toEqual({ approval: 'approval:4', uri: 'ahp-session:/s', kind: 'needsInput' });
});

it('tells nobody of a scheduled call with no owner on a host with people', async () => {
  const world = await up(PHONES, new Map(), true);
  await world.fire({ type: 'scheduled_call', automation: 'ahp-automation:/call-1', run: 'ahp-automation-run:/r1', tool: 'mail_send', state: 'completed' });
  await settle();
  expect(world.sent).toEqual([]);
});

/*
 * Watching (Softov 2026-12-28): a holder of `*:*` turns on their own switch,
 * and then hears the items the host or a plugin owns. The grant is read again
 * at each send, a person-owned item is not watched, and a device hears one
 * notice per item, which never carries the call's input.
 */

/** What the host answers each person may do: `*:*` for the names in `admins`, nothing else. */
const grantsOf = (admins: Set<string>) => async (owner: Owner) => (owner.startsWith('root:')
  ? 'host' as const
  : { id: owner.slice('user:'.length), roles: [], memberships: [], can: (grant: string) => grant === '*:*' && admins.has(owner) });

/** The plugin's own settings command, as the person `owner` sends it. */
const settings = async (world: Node, owner: Owner | undefined, params: Record<string, unknown>): Promise<unknown> => {
  const method = world.methods.get('x-ahpd/push/settings');
  if (method === undefined) throw new Error('the plugin registered no x-ahpd/push/settings');
  return await method.handle(params, undefined, 'app', owner);
};

/** A host-owned item, a plugin-owned item and a person-owned item, each waiting. */
const items = async (world: Node): Promise<void> => {
  await world.fire({ type: 'approval', id: 'approval:h', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'social_delete_comment', connector: 'acct' });
  await world.fire({ type: 'approval', id: 'approval:p', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'plugin:flow', plugin: 'flow', tool: 'mail_send' });
  await world.fire({ type: 'approval', id: 'approval:b', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'user:bo', plugin: 'flow', tool: 'mail_send' });
  await settle();
};

const told = (world: { sent: { to: string }[] }) =>
  (world.sent as unknown as { to: string; title: string; body: string; data: Record<string, string> }[]);

it('tells a watcher nothing until they turn the switch on, and nothing once they turn it off', async () => {
  const world = await up(PHONES, new Map(), true);
  world.host.ownerGrants = grantsOf(new Set(['user:ana']));
  expect(await settings(world, 'user:ana', {})).toEqual({ watch: false, mayWatch: true });
  await items(world);
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[bo]']);

  expect(await settings(world, 'user:ana', { watch: true })).toEqual({ watch: true, mayWatch: true });
  world.sent.length = 0;
  await items(world);
  // The host's item and the plugin's reach Ana; Bo's own item reaches Bo alone.
  expect(told(world).map((one) => [one.to, one.data['approval']])).toEqual([
    ['ExponentPushToken[ana]', 'approval:h'],
    ['ExponentPushToken[ana]', 'approval:p'],
    ['ExponentPushToken[bo]', 'approval:b'],
  ]);

  expect(await settings(world, 'user:ana', { watch: false })).toEqual({ watch: false, mayWatch: true });
  world.sent.length = 0;
  await items(world);
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[bo]']);
});

it('keeps the switch in the configuration folder, so a restart keeps it', async () => {
  const world = await up(PHONES, new Map(), true);
  world.host.ownerGrants = grantsOf(new Set(['user:ana']));
  await settings(world, 'user:ana', { watch: true });
  const again = node(world.host.configDir, new Map(), true);
  again.host.ownerGrants = grantsOf(new Set(['user:ana']));
  apply(again.host, {});
  expect(await settings(again, 'user:ana', {})).toEqual({ watch: true, mayWatch: true });
});

it('refuses the switch to a person without *:*, and lets them read it and turn it off', async () => {
  const world = await up(PHONES, new Map(), true);
  world.host.ownerGrants = grantsOf(new Set());
  await expect(settings(world, 'user:bo', { watch: true })).rejects.toMatchObject({ code: -32009 });
  expect(await settings(world, 'user:bo', {})).toEqual({ watch: false, mayWatch: false });
  expect(await settings(world, 'user:bo', { watch: false })).toEqual({ watch: false, mayWatch: false });
  await expect(settings(world, 'user:bo', { watch: 'yes' })).rejects.toMatchObject({ code: -32602 });
  await expect(settings(world, 'plugin:flow', { watch: true })).rejects.toMatchObject({ code: -32009 });
});

it('reads *:* again at each send, so a watcher who loses it stops hearing and one who regains it hears again', async () => {
  const world = await up(PHONES, new Map(), true);
  const admins = new Set(['user:ana']);
  world.host.ownerGrants = grantsOf(admins);
  await settings(world, 'user:ana', { watch: true });
  admins.delete('user:ana');
  await items(world);
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[bo]']);
  expect(await settings(world, 'user:ana', {})).toEqual({ watch: true, mayWatch: false });

  // A host that cannot say what a person may do tells no watcher.
  admins.add('user:ana');
  delete (world.host as { ownerGrants?: unknown }).ownerGrants;
  world.sent.length = 0;
  await items(world);
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[bo]']);
});

it('sends a device one notice for an item it hears as its owner\'s and as a watcher\'s', async () => {
  const world = await up({
    'phone-root': { token: 'ExponentPushToken[root]', platform: 'ios', owner: 'root:host' },
    'phone-ana': { token: 'ExponentPushToken[ana]', platform: 'ios', owner: 'user:ana' },
    'phone-ana-app': { token: 'ExponentPushToken[ana-app]', platform: 'ios', owner: 'user:ana', audience: 'device' },
  }, new Map(), true);
  world.host.ownerGrants = grantsOf(new Set(['user:ana']));
  await settings(world, 'root:host', { watch: true });
  await settings(world, 'user:ana', { watch: true });
  await world.fire({ type: 'approval', id: 'approval:h', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'social_delete_comment' });
  await settle();
  // The root device once, though it owns the item and watches; a device-only device not at all.
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[root]', 'ExponentPushToken[ana]']);
});

it('names the tool in a watcher\'s notice and never the call\'s input, and adds no notice for a session\'s item', async () => {
  const world = await up(PHONES, new Map(), true);
  world.host.ownerGrants = grantsOf(new Set(['user:ana']));
  await settings(world, 'user:ana', { watch: true });
  await world.fire({
    type: 'approval', id: 'approval:h', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'mail_send', connector: 'acct',
    // An event never carries input; one that did must not reach a device.
    ...{ input: { to: 'secret@example.com' } },
  } as HostEventOf<'approval'>);
  await world.fire({ type: 'approval', id: 'toolConfirmation:x', state: 'waiting', source: 'session', kind: 'tool', owner: 'root:host', session: 'ahp-session:/s', tool: 'do_it' });
  await settle();
  expect(told(world).map((one) => [one.to, one.title, one.body])).toEqual([['ExponentPushToken[ana]', 'Approval: mail_send · acct', 'Waiting for an answer (host).']]);
  expect(told(world)[0]?.data).toEqual({ approval: 'approval:h', kind: 'needsInput' });
  expect(JSON.stringify(world.sent)).not.toContain('secret@example.com');
});

it('names the connector by its account, else its title, in the owner\'s and the watcher\'s language', async () => {
  const world = await up({
    'phone-ana': { token: 'ExponentPushToken[ana]', platform: 'ios', owner: 'user:ana', lang: 'pt' },
    'phone-bo': { token: 'ExponentPushToken[bo]', platform: 'ios', owner: 'user:bo' },
  }, new Map(), true);
  (world.host as { i18n?: unknown }).i18n = { pt };
  world.host.ownerGrants = grantsOf(new Set(['user:ana']));
  await settings(world, 'user:ana', { watch: true });
  await world.fire({ type: 'approval', id: 'approval:b', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'user:bo', plugin: 'flow', tool: 'send_message', connector: 'wpb', connectorLabel: '+55 67 99999-6777 · Shop' });
  await world.fire({ type: 'approval', id: 'approval:p', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'plugin:flow', plugin: 'flow', tool: 'reply_comment', connector: 'insta', connectorLabel: '@shop' });
  await world.fire({ type: 'approval', id: 'approval:h', state: 'waiting', source: 'scheduled', kind: 'tool', owner: 'root:host', tool: 'mail_send' });
  await settle();
  expect(told(world).map((one) => [one.to, one.title, one.body])).toEqual([
    ['ExponentPushToken[bo]', 'Approval: send_message · +55 67 99999-6777 · Shop', 'Waiting for your answer.'],
    ['ExponentPushToken[ana]', 'Aprovação: reply_comment · @shop', 'Aguardando uma resposta (plugin flow).'],
    ['ExponentPushToken[ana]', 'Aprovação: mail_send', 'Aguardando uma resposta (host).'],
  ]);
});

it('says whose item it is to a watcher, and the owner\'s words once to a device that owns and watches', async () => {
  const world = await up({
    'phone-root': { token: 'ExponentPushToken[root]', platform: 'ios', owner: 'root:host' },
    'phone-ana': { token: 'ExponentPushToken[ana]', platform: 'ios', owner: 'user:ana' },
  }, new Map(), true);
  world.host.ownerGrants = grantsOf(new Set(['user:ana']));
  await settings(world, 'root:host', { watch: true });
  await settings(world, 'user:ana', { watch: true });
  await world.fire({ type: 'approval', id: 'approval:h', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'mail_send' });
  await world.fire({ type: 'approval', id: 'approval:p', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'plugin:flow', plugin: 'flow', tool: 'mail_send' });
  await settle();
  expect(told(world).map((one) => [one.to, one.data['approval'], one.body])).toEqual([
    ['ExponentPushToken[root]', 'approval:h', 'Waiting for your answer.'],
    ['ExponentPushToken[ana]', 'approval:h', 'Waiting for an answer (host).'],
    ['ExponentPushToken[root]', 'approval:p', 'Waiting for an answer (plugin flow).'],
    ['ExponentPushToken[ana]', 'approval:p', 'Waiting for an answer (plugin flow).'],
  ]);
});

it('on a host with no people, hears every item already, so the switch is refused', async () => {
  const world = await up(PHONES, new Map(), false);
  expect(await settings(world, undefined, {})).toEqual({ watch: false, mayWatch: false });
  await expect(settings(world, undefined, { watch: true })).rejects.toMatchObject({ code: -32602 });
  await world.fire({ type: 'approval', id: 'approval:h', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'mail_send' });
  await settle();
  expect(world.sent.map((one) => one.to)).toEqual(['ExponentPushToken[ana]', 'ExponentPushToken[bo]', 'ExponentPushToken[none]']);
});

it('stops retrying a watcher\'s notice once the item is answered', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const dir = (loose ??= mkdtempSync(join(tmpdir(), 'ahpd-push-audience-')));
    writeFileSync(join(dir, 'push-devices.json'), JSON.stringify(PHONES, null, 2));
    let calls = 0;
    vi.stubGlobal('fetch', (async () => { calls += 1; return new Response('busy', { status: 503 }); }) as unknown as typeof fetch);
    const world = node(dir, new Map(), true);
    world.host.ownerGrants = grantsOf(new Set(['user:ana']));
    apply(world.host, { retryWaits: [1] });
    await settings(world, 'user:ana', { watch: true });
    const sending = world.fire({ type: 'approval', id: 'approval:h', state: 'waiting', source: 'plugin', kind: 'tool', owner: 'root:host', plugin: 'flow', tool: 'mail_send' });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await world.fire({ type: 'approval', id: 'approval:h', state: 'answered', source: 'plugin', kind: 'tool', owner: 'root:host', tool: 'mail_send' });
    await vi.advanceTimersByTimeAsync(2_000);
    await sending;
    expect(calls).toBe(1);
  }
  finally {
    vi.useRealTimers();
  }
});
