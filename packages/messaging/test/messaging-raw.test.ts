/*
 * The raw view of a message: what its platform exchanged for it, kept by the hub beside the
 * message, cut to a cap, dropped after an age, and read by whoever may read the conversation.
 *
 * The platform is a fake driver contributed to the slot, so nothing reaches a vendor.
 */

import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  connectorsChannel, createHost, foldHostOptions, holds, loggerOf, memoryConversations, memoryRecords, memorySessions, pluginHost, sdkVersion,
} from '@ahpd/sdk';
import type { LoaderContext, PluginHost, Principal } from '@ahpd/sdk';
import {
  apply as applyMessaging, createMessagingHub, createMessagingStore, MESSAGES_CHANNEL, MESSAGING_PLATFORM_SLOT, messagesChannel, messagingMethods, rawOptionsOf,
} from '../src/index.js';
import type { InboundEvent, MessagingPlatform, RawEntry, RawOptions } from '../src/index.js';
import { createMediaStore } from '../src/media.js';
import { apply as applyWhatsApp } from '../../whatsapp/src/index.js';
import { apply as applyFlow } from '../../flow/src/index.js';

const setup = async (raw?: RawOptions) => {
  const records = memoryRecords();
  const rawCollection = await records.collection('raw');
  const store = createMessagingStore({
    contacts: await records.collection('contacts'),
    conversations: await records.collection('conversations'),
    messages: await records.collection('messages'),
    dedupe: await records.collection('dedupe'),
    links: await records.collection('links'),
    raw: rawCollection,
  });
  let sends = 0;
  const driver: MessagingPlatform = {
    platform: 'gram',
    capabilities: { choices: { buttons: 3 }, edit: false, delete: false, reactions: true, typing: false },
    start: () => {},
    send: async () => {
      sends += 1;
      return { externalId: `out.${sends}`, raw: { recipient_id: 'chat-1', message_id: `out.${sends}` } };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-msg-raw-'));
  const host = {
    configDir: dir,
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, trace: () => {} },
    problem: () => {},
    fireTrigger: () => {},
    personKey: async () => undefined,
    contributions: (slot: string) => (slot === MESSAGING_PLATFORM_SLOT ? [driver] : []),
  } as unknown as PluginHost;
  const hub = createMessagingHub(host, store, raw === undefined ? {} : { raw }, {
    onConversationChanged: () => {},
    onMessageChanged: () => {},
    onContactChanged: () => {},
  }, createMediaStore(join(dir, 'media')));
  await hub.startPlatforms();
  return { hub, store, rawCollection };
};

const vendorEntry = (mid: string, extra: Record<string, unknown> = {}) => ({
  id: 'acct-9',
  time: 1_766_000_000,
  messaging: [{ sender: { id: 'chat-1' }, recipient: { id: 'acct-9' }, message: { mid, text: 'hi', ...extra } }],
});

const inbound = (id: string, raw: unknown, owner?: `user:${string}`): InboundEvent => ({
  kind: 'message',
  platform: 'gram',
  connectorId: 'acct',
  ...(owner === undefined ? {} : { owner }),
  externalId: id,
  timestamp: new Date().toISOString(),
  chatId: 'chat-1',
  senderId: 'chat-1',
  senderName: 'Maria',
  text: 'hi',
  messageType: 'text',
  raw,
});

const entriesOf = async (hub: Awaited<ReturnType<typeof setup>>['hub'], store: Awaited<ReturnType<typeof setup>>['store'], messageId: string): Promise<RawEntry[]> => {
  const conv = (await store.listConversations())[0]!;
  return (await hub.readRaw(conv, messageId))?.entries ?? [];
};

describe('the raw payloads of a message', () => {
  it('keeps the webhook entry, the answer to a send, and the status, reaction and echo of a message', async () => {
    const { hub, store } = await setup();
    await hub.ingest(inbound('mid.1', vendorEntry('mid.1')));
    const conv = (await store.listConversations())[0]!;
    const first = (await store.listMessages(conv.id))[0]!;
    expect(await entriesOf(hub, store, first.id)).toEqual([
      expect.objectContaining({ direction: 'incoming', event: 'message', payload: vendorEntry('mid.1') }),
    ]);

    await hub.ingest({ kind: 'reaction', platform: 'gram', connectorId: 'acct', chatId: 'chat-1', senderId: 'chat-1', targetExternalId: 'mid.1', emoji: '❤', timestamp: new Date().toISOString(), raw: { reaction: { mid: 'mid.1' } } });
    expect((await entriesOf(hub, store, first.id)).map((one) => one.event)).toEqual(['message', 'reaction']);

    const sent = await hub.sendReply(conv.id, 'user:ana', { kind: 'text', text: 'hello' });
    expect(await entriesOf(hub, store, sent.id)).toEqual([
      expect.objectContaining({ direction: 'outgoing', event: 'send', payload: { recipient_id: 'chat-1', message_id: 'out.1' } }),
    ]);
    await hub.ingest({ kind: 'status', platform: 'gram', connectorId: 'acct', externalId: sent.externalId, status: 'read', timestamp: new Date().toISOString(), raw: { read: { mid: sent.externalId } } });
    // The echo of a message ahpd sent joins that message's payloads.
    await hub.ingest({ kind: 'echo', platform: 'gram', connectorId: 'acct', externalId: sent.externalId, timestamp: new Date().toISOString(), chatId: 'chat-1', text: 'hello', messageType: 'text', raw: vendorEntry(sent.externalId, { is_echo: true }) });
    expect((await entriesOf(hub, store, sent.id)).map((one) => `${one.direction}:${one.event}`)).toEqual(['outgoing:send', 'incoming:status', 'incoming:echo']);

    await hub.ingest({ kind: 'echo', platform: 'gram', connectorId: 'acct', externalId: 'mid.app', timestamp: new Date().toISOString(), chatId: 'chat-1', text: 'from the app', messageType: 'text', raw: vendorEntry('mid.app', { is_echo: true }) });
    const echo = (await store.listMessages(conv.id)).find((one) => one.externalId === 'mid.app')!;
    expect(await entriesOf(hub, store, 'mid.app')).toEqual([expect.objectContaining({ event: 'echo' })]);
    expect((await hub.readRaw(conv, 'mid.app'))?.message.id).toBe(echo.id);
  });

  it('keeps nothing for a message with no payload, and says so with no entries', async () => {
    const { hub, store } = await setup();
    await hub.ingest(inbound('mid.1', undefined));
    const conv = (await store.listConversations())[0]!;
    const message = (await store.listMessages(conv.id))[0]!;
    expect(await hub.readRaw(conv, message.id)).toEqual({ message, entries: [] });
    expect(await hub.readRaw(conv, 'm-nobody')).toBeUndefined();
  });

  it('keeps a payload over the cap cut, as its JSON, and marked as cut', async () => {
    const { hub, store } = await setup(rawOptionsOf({ maxBytes: 300 }));
    const big = vendorEntry('mid.1', { text: 'é'.repeat(400) });
    await hub.ingest(inbound('mid.1', big));
    const [entry] = await entriesOf(hub, store, 'mid.1');
    const whole = JSON.stringify(big);
    expect(entry).toMatchObject({ cut: true, bytes: Buffer.byteLength(whole) });
    expect(entry!.payload).toBeUndefined();
    expect(Buffer.byteLength(entry!.text!)).toBeLessThanOrEqual(300);
    expect(whole.startsWith(entry!.text!)).toBe(true);
  });

  it('keeps by direction: none when off, and no answer to a send when incoming', async () => {
    const off = await setup(rawOptionsOf({ keep: 'off' }));
    await off.hub.ingest(inbound('mid.1', vendorEntry('mid.1')));
    expect(await entriesOf(off.hub, off.store, 'mid.1')).toEqual([]);

    const incoming = await setup(rawOptionsOf({ keep: 'incoming' }));
    await incoming.hub.ingest(inbound('mid.1', vendorEntry('mid.1')));
    const conv = (await incoming.store.listConversations())[0]!;
    const sent = await incoming.hub.sendReply(conv.id, 'user:ana', { kind: 'text', text: 'hello' });
    expect(await entriesOf(incoming.hub, incoming.store, 'mid.1')).toHaveLength(1);
    expect(await entriesOf(incoming.hub, incoming.store, sent.id)).toEqual([]);
    await incoming.hub.ingest({ kind: 'status', platform: 'gram', connectorId: 'acct', externalId: sent.externalId, status: 'delivered', timestamp: new Date().toISOString(), raw: { delivered: true } });
    expect((await entriesOf(incoming.hub, incoming.store, sent.id)).map((one) => one.event)).toEqual(['status']);
  });

  it('reads the defaults and refuses values of the wrong kind', () => {
    expect(rawOptionsOf(undefined)).toEqual({ keep: 'all', maxBytes: 16_384 });
    expect(rawOptionsOf({ keep: 'everything', maxBytes: '1', maxAgeDays: -1 })).toEqual({ keep: 'all', maxBytes: 16_384 });
    expect(rawOptionsOf({ keep: 'incoming', maxBytes: 10, maxAgeDays: 7 })).toEqual({ keep: 'incoming', maxBytes: 256, maxAgeDays: 7 });
  });

  it('drops payloads past the age limit and keeps the message', async () => {
    const { hub, store, rawCollection } = await setup(rawOptionsOf({ maxAgeDays: 2 }));
    await hub.ingest(inbound('mid.1', vendorEntry('mid.1')));
    const conv = (await store.listConversations())[0]!;
    const message = (await store.listMessages(conv.id))[0]!;
    // Age the kept payload three days.
    const held = (await store.getRaw(message.id))!;
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await rawCollection.put({ id: held.id, data: { ...held, entries: held.entries.map((one) => ({ ...one, at: old })) } });
    expect(await entriesOf(hub, store, message.id)).toEqual([]);
    expect(await hub.pruneRaw()).toBe(1);
    expect(await store.getRaw(message.id)).toBeUndefined();
    expect(await store.listMessages(conv.id)).toHaveLength(1);
  });

  it('drops the payloads with their conversation', async () => {
    const { hub, store } = await setup();
    await hub.ingest(inbound('mid.1', vendorEntry('mid.1')));
    const conv = (await store.listConversations())[0]!;
    const message = (await store.listMessages(conv.id))[0]!;
    expect(await store.getRaw(message.id)).toBeDefined();
    await hub.removeConversation(conv.id);
    expect(await store.getRaw(message.id)).toBeUndefined();
  });
});

describe('who reads the raw payloads', () => {
  const person = (id: string, memberships: string[] = []): Principal => ({
    id,
    roles: ['member'],
    memberships,
    can: (grant) => holds(new Set(['session:read', 'session:write']), grant),
  }) as Principal;

  it('is whoever reads the conversation, and a message nobody else may read is not found', async () => {
    const { hub, store } = await setup();
    await hub.ingest(inbound('mid.1', vendorEntry('mid.1'), 'user:ana'));
    const conv = (await store.listConversations())[0]!;
    expect(conv.owner).toBe('user:ana');
    const message = (await store.listMessages(conv.id))[0]!;
    const method = messagingMethods(hub, store)['x-ahpd/messaging/raw']!;
    const channel = messagesChannel(store, hub);
    const uri = `${MESSAGES_CHANNEL}://${conv.id}`;

    const ana = person('ana');
    expect(method.grant).toBe('messaging:view');
    expect(await method.authorize!({}, ana)).toBe(true);
    const answer = await method.handle({ conversation: conv.id, messageId: message.id }, ana, 'test') as { messageId: string; entries: RawEntry[] };
    expect(answer.messageId).toBe(message.id);
    expect(answer.entries[0]!.payload).toEqual(vendorEntry('mid.1'));
    expect(((await channel.snapshot(uri, ana, 'test')) as { messages: unknown[] }).messages).toHaveLength(1);

    // Pedro reads neither the thread nor its payloads, and is told the same as for a message that is not there.
    const pedro = person('pedro', ['sales:member']);
    expect(((await channel.snapshot(uri, pedro, 'test')) as { messages: unknown[] }).messages).toHaveLength(0);
    await expect(method.handle({ conversation: conv.id, messageId: message.id }, pedro, 'test')).rejects.toThrow(`Message ${message.id} not found`);
    await expect(method.handle({ conversation: conv.id, messageId: 'm-nobody' }, ana, 'test')).rejects.toThrow('Message m-nobody not found');

    // Once it is handed to him, he reads both.
    await hub.assign(conv.id, 'user:pedro');
    expect(((await channel.snapshot(uri, pedro, 'test')) as { messages: unknown[] }).messages).toHaveLength(1);
    await expect(method.handle({ conversation: conv.id, messageId: message.id }, pedro, 'test')).resolves.toMatchObject({ messageId: message.id });
  });

  it('does not answer a message of another conversation through this one', async () => {
    const { hub, store } = await setup();
    await hub.ingest(inbound('mid.1', vendorEntry('mid.1')));
    await hub.ingest({ ...inbound('mid.2', vendorEntry('mid.2')), chatId: 'chat-2', senderId: 'chat-2' } as InboundEvent);
    const [one, two] = await store.listConversations();
    const ofTwo = (await store.listMessages(two!.id))[0]!;
    expect(await hub.readRaw(one!, ofTwo.id)).toBeUndefined();
  });
});

describe('WhatsApp hands its payloads', () => {
  it('keeps the webhook entry narrowed to each message, the status, and the answer to a send, and never a credential', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-msg-raw-wa-'));
    const flows = join(dir, 'flows');
    mkdirSync(flows, { recursive: true });
    writeFileSync(join(flows, 'hello.json'), JSON.stringify({
      id: 'hello', title: 'Hello', entry: 'say',
      nodes: { say: { type: 'say', text: 'Oi!', next: 'done' }, done: { type: 'end' } },
    }), 'utf8');
    const records = memoryRecords();
    const fakeFetch: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/messages') && init?.method === 'POST') {
        // Each person gets their own id, so the two replies are two messages.
        const to = String((JSON.parse(String(init.body)) as { to: string }).to);
        const id = to === '5511999990000' ? 'wamid.out.1' : `wamid.out.${to}`;
        return new Response(JSON.stringify({ messaging_product: 'whatsapp', contacts: [{ input: to, wa_id: to }], messages: [{ id }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [{}] }), { status: 200 });
    };
    const ctx = (): LoaderContext => ({
      path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {},
      parseYaml: (s) => JSON.parse(s), stringifyYaml: (v) => JSON.stringify(v),
    });
    const msgPlugin = pluginHost('messaging', ctx(), { grants: ['session:create', 'session:read', 'session:write', 'session:state', 'chat:create', 'chat:turns', 'chat:send'], records: async () => records });
    const waPlugin = pluginHost('whatsapp', ctx(), { records: async () => records });
    const flowPlugin = pluginHost('flow', ctx(), { grants: ['session:create', 'session:read', 'session:write', 'chat:send'], records: async () => records });
    applyMessaging(msgPlugin.host, {});
    applyWhatsApp(waPlugin.host, { fetch: fakeFetch });
    applyFlow(flowPlugin.host, {});
    const { options, routes } = foldHostOptions({ path: dir, agents: [], sessions: memorySessions(), conversations: memoryConversations(), records }, [msgPlugin.contribution, waPlugin.contribution, flowPlugin.contribution]);
    const held = new Map<string, string>();
    const connectors = connectorsChannel({
      collection: await records.collection('connectors'),
      adapters: () => options.adapters ?? {},
      vault: () => ({ get: async (name) => held.get(name), set: async (name, value) => { held.set(name, value); }, delete: async (name) => held.delete(name), list: async () => [...held.keys()] }),
      check: () => {},
      onProblem: () => {},
    });
    const host = createHost({ ...options, connectors });
    for (const one of [msgPlugin, waPlugin, flowPlugin]) one.contribution.connects.host = host;
    await connectors.methods['x-ahpd/connectors/put']!.handle({
      id: 'wa', adapter: 'whatsapp', owner: 'host',
      config: { phoneNumberId: '1001001', token: 'tok-live-secret', appSecret: 'app-secret-value', verifyToken: 'verify-token-value', responder: 'flow://hello', simulate: false },
    }, undefined, 'test');
    await new Promise((r) => setTimeout(r, 30));

    // One change carries two people's messages; each message keeps only its own.
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        id: 'waba-9',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: '1001001', display_phone_number: '15550001' },
            contacts: [
              { user_id: 'BR.maria.01', wa_id: '5511999990000', profile: { name: 'Maria' } },
              { user_id: 'BR.joao.02', wa_id: '5511888880000', profile: { name: 'Joao' } },
            ],
            messages: [
              { id: 'wamid.in.1', from: '5511999990000', from_user_id: 'BR.maria.01', timestamp: '1700000000', type: 'text', text: { body: 'oi' } },
              { id: 'wamid.in.2', from: '5511888880000', from_user_id: 'BR.joao.02', timestamp: '1700000001', type: 'text', text: { body: 'secret of joao' } },
            ],
          },
        }],
      }],
    });
    const signature = `sha256=${createHmac('sha256', 'app-secret-value').update(body).digest('hex')}`;
    const answer = await routes['whatsapp']!(new Request('https://host/plugins/whatsapp', { method: 'POST', headers: { 'x-hub-signature-256': signature }, body }));
    expect(answer.status).toBe(200);

    const rawRows = await records.collection('messaging-raw');
    const messages = await records.collection('messaging-messages');
    const byExternal = async (externalId: string) => (await messages.list()).map((row) => row['data'] as { id: string; externalId: string }).find((one) => one?.externalId === externalId);
    const rawOf = async (externalId: string): Promise<RawEntry[]> => {
      const message = await byExternal(externalId);
      if (message === undefined) return [];
      const row = (await rawRows.list()).map((one) => one['data'] as { messageId: string; entries: RawEntry[] }).find((one) => one.messageId === message.id);
      return row?.entries ?? [];
    };
    const until = async (check: () => Promise<boolean>): Promise<void> => {
      const end = Date.now() + 5_000;
      while (!await check()) {
        if (Date.now() > end) throw new Error('Timed out');
        await new Promise((r) => setTimeout(r, 15));
      }
    };
    await until(async () => (await rawOf('wamid.out.1')).length > 0);

    const maria = (await rawOf('wamid.in.1'))[0]!;
    expect(maria).toMatchObject({ direction: 'incoming', event: 'message' });
    const mariaEntry = maria.payload as { id: string; changes: { value: { contacts: unknown[]; messages: { id: string }[]; metadata: unknown } }[] };
    expect(mariaEntry.id).toBe('waba-9');
    expect(mariaEntry.changes[0]!.value.messages.map((one) => one.id)).toEqual(['wamid.in.1']);
    expect(mariaEntry.changes[0]!.value.contacts).toEqual([{ user_id: 'BR.maria.01', wa_id: '5511999990000', profile: { name: 'Maria' } }]);
    expect(mariaEntry.changes[0]!.value.metadata).toEqual({ phone_number_id: '1001001', display_phone_number: '15550001' });
    expect(JSON.stringify(maria)).not.toContain('secret of joao');

    expect(await rawOf('wamid.out.1')).toEqual([expect.objectContaining({
      direction: 'outgoing', event: 'send',
      payload: { messaging_product: 'whatsapp', contacts: [{ input: '5511999990000', wa_id: '5511999990000' }], messages: [{ id: 'wamid.out.1' }] },
    })]);

    const status = JSON.stringify({
      entry: [{ id: 'waba-9', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1001001' }, statuses: [
        { id: 'wamid.out.1', status: 'delivered', timestamp: '1700000010', recipient_id: '5511999990000' },
        { id: 'wamid.other', status: 'read', timestamp: '1700000010', recipient_id: '5511888880000' },
      ] } }] }],
    });
    await routes['whatsapp']!(new Request('https://host/plugins/whatsapp', { method: 'POST', headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'app-secret-value').update(status).digest('hex')}` }, body: status }));
    const delivered = (await rawOf('wamid.out.1'))[1]!;
    expect(delivered).toMatchObject({ direction: 'incoming', event: 'status' });
    expect((delivered.payload as { changes: { value: { statuses: { id: string }[] } }[] }).changes[0]!.value.statuses.map((one) => one.id)).toEqual(['wamid.out.1']);

    const everything = JSON.stringify(await rawRows.list());
    for (const secret of ['tok-live-secret', 'app-secret-value', 'verify-token-value', 'Bearer', 'access_token', 'x-hub-signature']) {
      expect(everything).not.toContain(secret);
    }
    await host.close();
  });
});
