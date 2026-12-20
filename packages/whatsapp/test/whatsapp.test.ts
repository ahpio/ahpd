import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  connectorsChannel, createHost, foldHostOptions, memoryConversations,
  memoryRecords, memorySessions, pluginHost, loggerOf, sdkVersion,
} from '@ahpd/sdk';
import type { Connector, LoaderContext } from '@ahpd/sdk';
import {
  apply as applyWhatsApp, buildMetaMessagePayload, createGraphClient,
  createWhatsAppAdapter, handleVerifyChallenge, parseMetaWebhook, verifyMetaSignature,
} from '../src/index.js';
import type { InboundEvent, WhatsAppConnectorConfig } from '../src/index.js';

const sign = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`;

const sampleConfig = (over: Partial<WhatsAppConnectorConfig> = {}): WhatsAppConnectorConfig => ({
  id: 'support-br',
  owner: 'team:support',
  phoneNumberId: '1001001',
  wabaId: '9009009',
  graphVersion: 'v25.0',
  token: 'tok-test',
  appSecret: 'sec-test',
  verifyToken: 'verify-me',
  responder: 'flow://support-welcome',
  allowPersons: true,
  simulate: true,
  ...over,
});

it('verifies Meta webhook GET challenges timing-safely', async () => {
  const cfg = sampleConfig();
  const ok = handleVerifyChallenge(new URL('https://host/plugins/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345'), [cfg]);
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe('12345');

  const bad = handleVerifyChallenge(new URL('https://host/plugins/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345'), [cfg]);
  expect(bad.status).toBe(403);

  const missing = handleVerifyChallenge(new URL('https://host/plugins/whatsapp?hub.mode=subscribe'), [cfg]);
  expect(missing.status).toBe(400);
});

it('fails closed on X-Hub-Signature-256 HMAC verification', () => {
  const raw = Buffer.from('{"entry":[]}', 'utf8');
  const valid = sign('{"entry":[]}', 'sec-test');
  expect(verifyMetaSignature(raw, valid, 'sec-test')).toBe(true);
  expect(verifyMetaSignature(raw, valid, 'other-secret')).toBe(false);
  expect(verifyMetaSignature(raw, null, 'sec-test')).toBe(false);
  expect(verifyMetaSignature(raw, valid, '')).toBe(false);
  expect(verifyMetaSignature(Buffer.from('{"entry":[1]}', 'utf8'), valid, 'sec-test')).toBe(false);
});

it('parses Meta webhooks BSUID-first across multiple numbers, choices, media, reactions, statuses and groups', () => {
  const cfg = sampleConfig();
  const payload = {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '1001001' },
              contacts: [
                { user_id: 'BR.999000111', wa_id: '5511999990000', profile: { name: 'Maria Souza', username: 'mariasouza' } },
                { user_id: 'US.888777666', profile: { name: 'Alex HiddenPhone' } },
              ],
              messages: [
                { id: 'wamid.1', from: '5511999990000', from_user_id: 'BR.999000111', timestamp: '1700000000', type: 'text', text: { body: 'oi' } },
                { id: 'wamid.2', from_user_id: 'US.888777666', timestamp: '1700000005', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'billing', title: 'Segunda via' } } },
                { id: 'wamid.3', from_user_id: 'BR.999000111', timestamp: '1700000009', type: 'reaction', reaction: { message_id: 'wamid.1', emoji: '👍' } },
              ],
              statuses: [
                { id: 'wamid.out.1', status: 'read', timestamp: '1700000010' },
              ],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'unknown-number' },
              messages: [],
            },
          },
          {
            field: 'group_participants_update',
            value: {
              metadata: { phone_number_id: '1001001' },
              group_id: 'grp-42',
              subject: 'Project Room',
              added_participants: [{ user_id: 'BR.999000111', name: 'Maria' }],
              timestamp: '1700000020',
            },
          },
        ],
      },
    ],
  };

  const parsed = parseMetaWebhook(payload, (id) => (id === cfg.phoneNumberId ? cfg : undefined));
  expect(parsed.problems).toEqual([expect.stringContaining('unknown-number')]);
  expect(parsed.events).toHaveLength(5);

  const m1 = parsed.events.find((e) => e.kind === 'message' && e.externalId === 'wamid.1') as Extract<InboundEvent, { kind: 'message' }>;
  expect(m1.senderId).toBe('BR.999000111');
  expect(m1.senderPhone).toBe('5511999990000');
  expect(m1.senderName).toBe('Maria Souza');
  expect(m1.senderUsername).toBe('mariasouza');

  const m2 = parsed.events.find((e) => e.kind === 'message' && e.externalId === 'wamid.2') as Extract<InboundEvent, { kind: 'message' }>;
  expect(m2.senderId).toBe('US.888777666');
  expect(m2.senderPhone).toBeUndefined();
  expect(m2.messageType).toBe('choice');
  expect(m2.choiceKey).toBe('billing');

  const react = parsed.events.find((e) => e.kind === 'reaction') as Extract<InboundEvent, { kind: 'reaction' }>;
  expect(react.emoji).toBe('👍');
  expect(react.targetExternalId).toBe('wamid.1');

  const st = parsed.events.find((e) => e.kind === 'status') as Extract<InboundEvent, { kind: 'status' }>;
  expect(st.status).toBe('read');

  const grp = parsed.events.find((e) => e.kind === 'group_update') as Extract<InboundEvent, { kind: 'group_update' }>;
  expect(grp.chatId).toBe('grp-42');
  expect(grp.added).toEqual([{ id: 'BR.999000111', name: 'Maria' }]);
});

it('builds Meta outbound payloads honoring 3-button, 10-row list, and >10 text limits', () => {
  const buttons = buildMetaMessagePayload({ chatId: 'BR.1' }, {
    kind: 'choices',
    text: 'Pick one',
    options: [
      { key: 'a', label: 'A very long button label exceeding twenty characters' },
      { key: 'b', label: 'Support' },
      { key: 'c', label: 'Human' },
    ],
  });
  expect(buttons['type']).toBe('interactive');
  const bAction = (buttons['interactive'] as { type: string; action: { buttons: { reply: { title: string } }[] } });
  expect(bAction.type).toBe('button');
  expect(bAction.action.buttons[0]?.reply.title.length).toBeLessThanOrEqual(20);

  const list = buildMetaMessagePayload({ chatId: 'BR.1' }, {
    kind: 'choices',
    text: 'Pick from list',
    options: Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, label: `Item ${i + 1}` })),
  });
  expect((list['interactive'] as { type: string }).type).toBe('list');

  const fallback = buildMetaMessagePayload({ chatId: 'BR.1' }, {
    kind: 'choices',
    text: 'Many items',
    options: Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, label: `Option ${i + 1}` })),
  });
  expect(fallback['type']).toBe('text');
  expect((fallback['text'] as { body: string }).body).toContain('12. Option 12');

  const tpl = buildMetaMessagePayload({ chatId: 'BR.1', phone: '5511999990000' }, {
    kind: 'template',
    name: 'invoice_open',
    language: 'pt_BR',
    values: ['Maria', 'R$ 99,00'],
  });
  expect(tpl['type']).toBe('template');
  expect(tpl['to']).toBe('5511999990000');
});

it('exposes WhatsApp connector actions as sessionless /mcp tools and stores messages for read_messages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-mcp-'));
  const context: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const records = memoryRecords();
  const waPlugin = pluginHost('whatsapp', context, {
    records: async () => records,
  });
  applyWhatsApp(waPlugin.host, {});

  const { options } = foldHostOptions({
    path: dir,
    agents: [],
    sessions: memorySessions(),
    conversations: memoryConversations(),
    records,
  }, [waPlugin.contribution]);

  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors });

  // Create a simulated WhatsApp connector
  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'support-br',
    adapter: 'whatsapp',
    owner: 'host',
    config: { phoneNumberId: '1001001', simulate: true, appSecret: 'sec', verifyToken: 'vt' },
  }, undefined, 'test');

  // Verify `/mcp` sessionlessTools automatically includes WhatsApp actions!
  const mcpTools = host.sessionlessTools({ root: true });
  const names = mcpTools.map((t) => t.definition.name);
  expect(names).toContain('whatsapp_send_message');
  expect(names).toContain('whatsapp_send_file');
  expect(names).toContain('whatsapp_read_messages');
  expect(names).toContain('whatsapp_profile_get');
  expect(names).toContain('whatsapp_profile_picture_set');
  expect(names).toContain('whatsapp_group_create');

  // Call `whatsapp_send_message` then `whatsapp_read_messages` through `/mcp` tools!
  const sendTool = mcpTools.find((t) => t.definition.name === 'whatsapp_send_message')!;
  const readTool = mcpTools.find((t) => t.definition.name === 'whatsapp_read_messages')!;
  const sent = JSON.parse(await sendTool.run!({ to: 'BR.12345', text: 'Hello from MCP!' })) as { ok: boolean; externalId: string };
  expect(sent.ok).toBe(true);
  expect(sent.externalId).toMatch(/^wamid\.sim\./);

  const read = JSON.parse(await readTool.run!({ chatId: 'BR.12345' })) as { count: number; messages: { text: string }[] };
  expect(read.count).toBe(1);
  expect(read.messages[0]?.text).toBe('Hello from MCP!');

  await host.close();
});

it('runs adapter actions cleanly with injectable Graph API fetch', async () => {
  const calls: { url: string; body?: string }[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.live.1' }] }), { status: 200 });
  };
  const connectors = new Map<string, WhatsAppConnectorConfig>();
  const stored: unknown[] = [];
  const adapter = createWhatsAppAdapter({
    defaultGraphVersion: 'v25.0',
    graph: createGraphClient(fakeFetch),
    connectors,
    storeMessage: async (m) => { stored.push(m); },
    readMessages: async () => [],
    emitInbound: async () => {},
  });
  const connector: Connector = {
    id: 'live-1',
    adapter: 'whatsapp',
    owner: 'host',
    config: { phoneNumberId: '777', token: 'tok', simulate: false },
  };
  adapter.open(connector);
  const res = await adapter.run!(connector, 'send_message', { to: 'BR.42', text: 'Live test' });
  expect(res).toMatchObject({ ok: true, externalId: 'wamid.live.1', simulated: false });
  expect(calls[0]?.url).toBe('https://graph.facebook.com/v25.0/777/messages');
  expect(stored).toHaveLength(1);
});
