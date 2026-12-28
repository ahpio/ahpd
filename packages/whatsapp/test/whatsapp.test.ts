import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import {
  connectorsChannel, createHost, foldHostOptions, memoryConversations,
  memoryRecords, memorySessions, pluginHost, loggerOf, sdkVersion,
} from '@ahpd/sdk';
import type { Connector, LoaderContext, PluginContracts } from '@ahpd/sdk';
import {
  apply as applyWhatsApp, buildMetaMessagePayload, createGraphClient,
  createWhatsAppAdapter, handleVerifyChallenge, parseMetaWebhook, verifyMetaSignature,
} from '../src/index.js';
import type { InboundEvent, WhatsAppConnectorConfig } from '../src/index.js';

/** The vault a connectors channel writes a secret to. */
type Vault = NonNullable<ReturnType<Parameters<typeof connectorsChannel>[0]['vault']>>;

/** A vault that is a map, as the daemon's own file vault answers. */
const mapVault = (): Vault & { held: Map<string, string> } => {
  const held = new Map<string, string>();
  return {
    held,
    get: async (name) => held.get(name),
    set: async (name, value) => { held.set(name, value); },
    delete: async (name) => held.delete(name),
    list: async () => [...held.keys()].sort(),
  };
};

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
  files: 'any',
  folders: [],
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

  const { options, problems } = foldHostOptions({
    path: dir,
    agents: [],
    sessions: memorySessions(),
    conversations: memoryConversations(),
    records,
  }, [waPlugin.contribution]);
  expect(problems).toEqual([]);

  const vault = mapVault();
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => vault,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({
    ...options,
    connectors,
    // A channel the host serves itself names its server as the one that registered it.
    channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } },
  });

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
  expect(names).toContain('whatsapp_send_template');
  expect(names).toContain('whatsapp_send_interactive_buttons');
  expect(names).toContain('whatsapp_send_interactive_list');
  expect(names).toContain('whatsapp_send_interactive_cta_url');
  expect(names).toContain('whatsapp_send_location');
  expect(names).toContain('whatsapp_send_contact');
  expect(names).toContain('whatsapp_send_reaction');
  expect(names).toContain('whatsapp_mark_message_as_read');
  expect(names).toContain('whatsapp_read_messages');
  expect(names).toContain('whatsapp_upload_media');
  expect(names).toContain('whatsapp_get_media_url');
  expect(names).toContain('whatsapp_download_media');
  expect(names).toContain('whatsapp_list_message_templates');
  expect(names).toContain('whatsapp_create_message_template');
  expect(names).toContain('whatsapp_edit_message_template');
  expect(names).toContain('whatsapp_delete_message_template');
  expect(names).toContain('whatsapp_list_phone_numbers');
  expect(names).toContain('whatsapp_get_phone_number');
  expect(names).toContain('whatsapp_get_business_profile');
  expect(names).toContain('whatsapp_update_business_profile');
  expect(names).toContain('whatsapp_set_profile_picture');
  expect(names).toContain('whatsapp_create_group');
  expect(names).toContain('whatsapp_get_group_invite_link');
  expect(names).toContain('whatsapp_simulate_inbound');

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

it('offers and runs simulate_inbound only on a connector in simulate mode', async () => {
  const emitted: InboundEvent[] = [];
  const adapter = createWhatsAppAdapter({
    defaultGraphVersion: 'v25.0',
    graph: createGraphClient(async () => new Response('{}', { status: 200 })),
    connectors: new Map(),
    storeMessage: async () => {},
    readMessages: async () => [],
    emitInbound: async (event) => { emitted.push(event); },
  });
  const live: Connector = { id: 'live-1', adapter: 'whatsapp', owner: 'host', config: { phoneNumberId: '777', token: 'tok', simulate: false } };
  const sim: Connector = { id: 'sim-1', adapter: 'whatsapp', owner: 'host', config: { phoneNumberId: '778', simulate: true } };
  expect(adapter.actions!(live)).not.toContain('simulate_inbound');
  expect(adapter.actions!(live)).toContain('send_message');
  expect(adapter.actions!(sim)).toContain('simulate_inbound');
  await expect(adapter.run!(live, 'simulate_inbound', { from: 'BR.1', text: 'approve', choiceKey: 'approve:x' })).rejects.toThrow('simulate_inbound runs only on a connector in simulate mode');
  expect(emitted).toEqual([]);
  expect(await adapter.run!(sim, 'simulate_inbound', { from: 'BR.1', text: 'hi' })).toMatchObject({ ok: true, connectorId: 'sim-1' });
  expect(emitted).toMatchObject([{ kind: 'message', connectorId: 'sim-1', senderId: 'BR.1', text: 'hi' }]);
});

it('runs adapter actions cleanly with injectable Graph API fetch', async () => {
  const calls: { url: string; method?: string; body?: string }[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, ...(init?.method ? { method: init.method } : {}), ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    if (u.endsWith('/media')) {
      return new Response(JSON.stringify({ id: 'media-up-1' }), { status: 200 });
    }
    if (u.endsWith('/media-123')) {
      return new Response(JSON.stringify({ id: 'media-123', url: 'https://cdn.example/m123', mime_type: 'image/png', file_size: 4 }), { status: 200 });
    }
    if (u === 'https://cdn.example/m123') {
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (u.includes('/message_templates') && init?.method === 'GET') {
      return new Response(JSON.stringify({ data: [{ id: 't1', name: 'welcome', status: 'APPROVED' }] }), { status: 200 });
    }
    if (u.includes('/phone_numbers')) {
      return new Response(JSON.stringify({ data: [{ id: '777', display_phone_number: '+55 11 99999-0000' }] }), { status: 200 });
    }
    if (u.includes('/whatsapp_business_profile') && init?.method === 'GET') {
      return new Response(JSON.stringify({ data: [{ about: 'Hi', vertical: 'PROF_SERVICES' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.live.1' }], success: true, id: 'tpl-1' }), { status: 200 });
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
    config: { phoneNumberId: '777', wabaId: '888', token: 'tok', simulate: false },
  };
  adapter.open(connector);

  const res = await adapter.run!(connector, 'send_message', { to: 'BR.42', text: 'Live test' });
  expect(res).toMatchObject({ ok: true, externalId: 'wamid.live.1', simulated: false });
  expect(calls[0]?.url).toBe('https://graph.facebook.com/v25.0/777/messages');

  await adapter.run!(connector, 'send_interactive_buttons', {
    to: 'BR.42',
    body: 'Pick one',
    buttons: [{ id: 'a', title: 'Yes' }, { id: 'b', title: 'No' }],
  });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'interactive', interactive: { type: 'button' } });

  await adapter.run!(connector, 'send_interactive_list', {
    to: 'BR.42',
    body: 'Choose',
    button: 'Menu',
    sections: [{ title: 'Main', rows: [{ id: 'r1', title: 'Support' }] }],
  });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'interactive', interactive: { type: 'list' } });

  await adapter.run!(connector, 'send_interactive_cta_url', {
    to: 'BR.42',
    body: 'Visit us',
    display_text: 'Open site',
    url: 'https://example.com',
  });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'interactive', interactive: { type: 'cta_url' } });

  await adapter.run!(connector, 'send_location', { to: 'BR.42', latitude: -23.55, longitude: -46.63, name: 'SP' });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'location', location: { latitude: -23.55, longitude: -46.63, name: 'SP' } });

  await adapter.run!(connector, 'send_contact', { to: 'BR.42', formatted_name: 'Alice', phone: '+5511999990000' });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'contacts' });

  await adapter.run!(connector, 'send_reaction', { to: 'BR.42', messageId: 'wamid.1', emoji: '👍' });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'reaction', reaction: { message_id: 'wamid.1', emoji: '👍' } });

  await adapter.run!(connector, 'mark_message_as_read', { messageId: 'wamid.1', typing: true });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ status: 'read', message_id: 'wamid.1', typing_indicator: { type: 'text' } });

  const uploaded = await adapter.run!(connector, 'upload_media', { data: Buffer.from('hi').toString('base64'), mime: 'text/plain', filename: 'hi.txt' });
  expect(uploaded).toMatchObject({ id: 'media-up-1', mime: 'text/plain', size: 2 });

  const mediaUrl = await adapter.run!(connector, 'get_media_url', { mediaId: 'media-123' });
  expect(mediaUrl).toMatchObject({ url: 'https://cdn.example/m123' });

  const downloaded = await adapter.run!(connector, 'download_media', { mediaId: 'media-123' });
  expect(downloaded).toMatchObject({ mediaId: 'media-123', mime: 'image/png', size: 4, base64: Buffer.from([1, 2, 3, 4]).toString('base64') });

  const tpls = await adapter.run!(connector, 'list_message_templates', { status: 'APPROVED' });
  expect(tpls).toMatchObject({ count: 1 });
  expect(calls.at(-1)?.url).toContain('888/message_templates');
  expect(calls.at(-1)?.url).toContain('status=APPROVED');

  await adapter.run!(connector, 'create_message_template', {
    name: 'order_ready',
    language: 'pt_BR',
    category: 'UTILITY',
    components: [{ type: 'BODY', text: 'Pedido pronto!' }],
  });
  expect(calls.at(-1)?.url).toBe('https://graph.facebook.com/v25.0/888/message_templates');

  await adapter.run!(connector, 'edit_message_template', { templateId: 'tpl-1', category: 'UTILITY' });
  expect(calls.at(-1)?.url).toBe('https://graph.facebook.com/v25.0/tpl-1');

  await adapter.run!(connector, 'delete_message_template', { name: 'order_ready', hsm_id: 'tpl-1' });
  expect(calls.at(-1)?.method).toBe('DELETE');
  expect(calls.at(-1)?.url).toContain('name=order_ready');
  expect(calls.at(-1)?.url).toContain('hsm_id=tpl-1');

  const nums = await adapter.run!(connector, 'list_phone_numbers', {});
  expect(nums).toMatchObject({ count: 1 });

  await adapter.run!(connector, 'get_phone_number', {});
  expect(calls.at(-1)?.url).toContain('https://graph.facebook.com/v25.0/777?fields=');

  const prof = await adapter.run!(connector, 'get_business_profile', {});
  expect(prof).toMatchObject({ about: 'Hi', vertical: 'PROF_SERVICES' });

  await adapter.run!(connector, 'update_business_profile', { about: 'New', vertical: 'RETAIL', websites: ['https://example.com'] });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ messaging_product: 'whatsapp', about: 'New', vertical: 'RETAIL', websites: ['https://example.com'] });

  expect(stored).toHaveLength(6);
});

it('logs 401 webhook auth failures with incoming phone_number_id and updates the connector webhook view (last 10 alerts)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-view-'));
  const records = memoryRecords();
  const warnings: string[] = [];
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'test-host',
    configDir: dir,
    log: loggerOf((line: string) => { warnings.push(line); }),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  };
  const waPlugin = pluginHost('whatsapp', ctx, { records: async () => records });
  applyWhatsApp(waPlugin.host, {});

  const { options, routes, problems } = foldHostOptions({
    path: dir,
    agents: [],
    sessions: memorySessions(),
    conversations: memoryConversations(),
    records,
  }, [waPlugin.contribution]);
  expect(problems).toEqual([]);

  const viewProblems: string[] = [];
  const vault = mapVault();
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => vault,
    check: () => {},
    onProblem: (msg) => { viewProblems.push(msg); },
  });
  const host = createHost({
    ...options,
    connectors,
    // A channel the host serves itself names its server as the one that registered it.
    channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } },
  });

  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'wa-main',
    adapter: 'whatsapp',
    owner: 'host',
    config: { phoneNumberId: '108515311876103', appSecret: 'real-secret', verifyToken: 'vt-ok', simulate: false },
  }, undefined, 'test');

  const route = routes['whatsapp']!;
  const badBody = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '108515311876103', display_phone_number: '+55 67 99999-0000' },
          messages: [{ id: 'wamid.bad', from: '5511999990000', timestamp: '1700000000', type: 'text', text: { body: 'hi' } }],
        },
      }],
    }],
  });
  const res = await route(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64), 'content-type': 'application/json' },
    body: badBody,
  }));
  expect(res.status).toBe(401);
  expect(warnings.some((w) => w.includes('401') && w.includes('108515311876103'))).toBe(true);
  expect(viewProblems).toEqual([]);

  const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
  await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
  const sub = await conn.handle({ method: 'subscribe', params: { channel: 'x-ahpd-connectors://' } }) as {
    snapshot?: { state?: { records?: { id: string; record?: { views?: { webhook?: { dataModel?: { lastStatus?: string; alerts?: { status: string; detail: string }[] } } } } }[] } };
  };
  const row = sub.snapshot?.state?.records?.find((r) => r.id === 'wa-main');
  expect(row?.record?.views?.webhook?.dataModel?.lastStatus).toBe('401 · Auth failed');
  expect(row?.record?.views?.webhook?.dataModel?.alerts?.[0]?.detail).toContain('108515311876103');
  conn.close();

  await host.close();
});

it('says which account a number is from its check, with one Graph call on the same token', async () => {
  const calls: { url: string; auth?: string }[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(url), ...(headers.get('authorization') === null ? {} : { auth: headers.get('authorization') as string }) });
    return new Response(JSON.stringify({ id: '777', display_phone_number: '+55 67 99999-6777', verified_name: 'Shop' }), { status: 200 });
  };
  const adapter = createWhatsAppAdapter({
    defaultGraphVersion: 'v25.0',
    graph: createGraphClient(fakeFetch),
    connectors: new Map<string, WhatsAppConnectorConfig>(),
    storeMessage: async () => {},
    readMessages: async () => [],
    emitInbound: async () => {},
  });
  const connector: Connector = { id: 'wpb', adapter: 'whatsapp', owner: 'host', config: { phoneNumberId: '777', token: 'tok', simulate: false } };
  const checked = await adapter.check!(connector);
  expect(checked).toMatchObject({ result: 'ok', account: '+55 67 99999-6777 · Shop' });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.url).toContain('/777?fields=');
  expect(calls[0]?.auth).toBe('Bearer tok');
});

/** A daemon with the WhatsApp plugin and one connector per entry, and its webhook route. */
const routeWith = async (configs: Record<string, Record<string, unknown>>) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-two-'));
  const records = memoryRecords();
  const ctx: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const waPlugin = pluginHost('whatsapp', ctx, { records: async () => records });
  applyWhatsApp(waPlugin.host, {});
  const { options, routes } = foldHostOptions({
    path: dir, agents: [], sessions: memorySessions(), conversations: memoryConversations(), records,
  }, [waPlugin.contribution]);
  const vault = mapVault();
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => vault,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors, channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } } });
  for (const [id, config] of Object.entries(configs)) {
    await connectors.methods['x-ahpd/connectors/put']!.handle({ id, adapter: 'whatsapp', owner: 'host', config }, undefined, 'test');
  }
  return { host, route: routes['whatsapp']! };
};

const deliveryFor = (...phoneIds: string[]): string => JSON.stringify({
  entry: phoneIds.map((phone, i) => ({
    changes: [{
      field: 'messages',
      value: {
        metadata: { phone_number_id: phone },
        messages: [{ id: `wamid.${phone}.${i}`, from: '5511999990000', timestamp: '1700000000', type: 'text', text: { body: 'hi' } }],
      },
    }],
  })),
});

it('checks a webhook body with the secret of each connector it names, not any connector', async () => {
  const { host, route } = await routeWith({
    'team-a': { phoneNumberId: '111', appSecret: 'secret-a', verifyToken: 'vt', simulate: true },
    'team-b': { phoneNumberId: '222', appSecret: 'secret-b', verifyToken: 'vt', simulate: true },
  });
  const post = async (body: string, secret: string) => await route(new Request('https://host/plugins/whatsapp', {
    method: 'POST', headers: { 'x-hub-signature-256': sign(body, secret) }, body,
  }));

  const forB = deliveryFor('222');
  const signedByA = await post(forB, 'secret-a');
  expect(signedByA.status).toBe(401);

  const both = deliveryFor('111', '222');
  const mixed = await post(both, 'secret-a');
  expect(mixed.status).toBe(200);
  expect(await mixed.json()).toMatchObject({ received: 1 });

  const own = await post(forB, 'secret-b');
  expect(own.status).toBe(200);
  expect(await own.json()).toMatchObject({ received: 1 });
  await host.close();
});

it('keeps local files to the session attachments or listed folders when the connector says so', async () => {
  const files = mkdtempSync(join(tmpdir(), 'ahpd-wa-files-'));
  const workspace = mkdtempSync(join(tmpdir(), 'ahpd-wa-ws-'));
  const outside = mkdtempSync(join(tmpdir(), 'ahpd-wa-out-'));
  writeFileSync(join(files, 'photo.jpg'), 'jpg');
  writeFileSync(join(workspace, 'report.pdf'), 'pdf');
  writeFileSync(join(outside, 'vault.json'), '{}');
  const fakeFetch: typeof fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/media')) return new Response(JSON.stringify({ id: 'media-up-1' }), { status: 200 });
    if (u.endsWith('/media-9')) return new Response(JSON.stringify({ url: 'https://cdn.example/m9', mime_type: 'image/png' }), { status: 200 });
    if (u === 'https://cdn.example/m9') return new Response(new Uint8Array([1, 2]), { status: 200 });
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.live.1' }] }), { status: 200 });
  };
  const adapter = createWhatsAppAdapter({
    defaultGraphVersion: 'v25.0',
    graph: createGraphClient(fakeFetch),
    connectors: new Map(),
    storeMessage: async () => {},
    readMessages: async () => [],
    emitInbound: async () => {},
  });
  const connectorWith = (config: Record<string, unknown>): Connector => ({
    id: 'wa-files', adapter: 'whatsapp', owner: 'host', config: { phoneNumberId: '777', token: 'tok', ...config },
  });
  const call = { files };

  const session = connectorWith({ files: 'session' });
  await expect(adapter.run!(session, 'send_file', { to: 'BR.1', media: 'image', uri: join(files, 'photo.jpg') }, call)).resolves.toMatchObject({ ok: true });
  await expect(adapter.run!(session, 'send_file', { to: 'BR.1', media: 'document', uri: join(outside, 'vault.json') }, call)).rejects.toThrow(/^files_refused: .* is outside the session's attachments/);
  await expect(adapter.run!(session, 'upload_media', { path: join(outside, 'vault.json'), mime: 'application/json' }, call)).rejects.toThrow('files_refused');
  await expect(adapter.run!(session, 'upload_media', { path: './photo.jpg', mime: 'image/jpeg' }, call)).resolves.toMatchObject({ id: 'media-up-1' });
  await expect(adapter.run!(session, 'download_media', { mediaId: 'media-9', saveTo: join(outside, 'x.png') }, call)).rejects.toThrow('files_refused');
  await expect(adapter.run!(session, 'download_media', { mediaId: 'media-9', saveTo: 'saved.png' }, call)).resolves.toMatchObject({ savedTo: join(files, 'saved.png') });
  await expect(adapter.run!(session, 'upload_media', { path: join(files, 'photo.jpg'), mime: 'image/jpeg' })).rejects.toThrow(/has none/);

  const listed = connectorWith({ files: 'folders', folders: [workspace] });
  await expect(adapter.run!(listed, 'upload_media', { path: join(workspace, 'report.pdf'), mime: 'application/pdf' }, call)).resolves.toMatchObject({ id: 'media-up-1' });
  await expect(adapter.run!(listed, 'upload_media', { path: join(files, 'photo.jpg'), mime: 'image/jpeg' }, call)).resolves.toMatchObject({ id: 'media-up-1' });
  await expect(adapter.run!(listed, 'upload_media', { path: join(outside, 'vault.json'), mime: 'application/json' }, call)).rejects.toThrow("outside the session's attachments or the connector's folders");

  // A connector that names no `files` keeps to the session's attachments.
  const unset = connectorWith({});
  await expect(adapter.run!(unset, 'upload_media', { path: join(outside, 'vault.json'), mime: 'application/json' }, call)).rejects.toThrow('files_refused');
  await expect(adapter.run!(unset, 'upload_media', { path: './photo.jpg', mime: 'image/jpeg' }, call)).resolves.toMatchObject({ id: 'media-up-1' });

  const any = connectorWith({ files: 'any' });
  await expect(adapter.run!(any, 'upload_media', { path: join(outside, 'vault.json'), mime: 'application/json' }, call)).resolves.toMatchObject({ id: 'media-up-1' });
});

/*
 * The connector's secrets: the token, the app secret and the verify token are
 * kept in the vault, a put moves them there, and a record written before they
 * were marked moves them when the daemon opens it.
 */

/** A daemon with the WhatsApp plugin over a fake Graph API and the vault given, and nothing opened yet. */
const secretHost = async (vault: Vault) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-vault-'));
  const records = memoryRecords();
  const graph: { url: string; authorization: string | null }[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    graph.push({ url: String(url), authorization: new Headers(init?.headers).get('authorization') });
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.live.9' }], data: [] }), { status: 200 });
  };
  const ctx: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const waPlugin = pluginHost('whatsapp', ctx, { records: async () => records });
  applyWhatsApp(waPlugin.host, { fetch: fakeFetch });
  const { options, routes } = foldHostOptions({
    path: dir, agents: [], sessions: memorySessions(), conversations: memoryConversations(), records,
  }, [waPlugin.contribution]);
  const collection = await records.collection('connectors');
  const problems: string[] = [];
  const connectors = connectorsChannel({
    collection,
    adapters: () => options.adapters ?? {},
    vault: () => vault,
    check: () => {},
    onProblem: (line) => { problems.push(line); },
  });
  const host = createHost({ ...options, connectors, channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } } });
  /** The rows a client reads. */
  const rows = async (): Promise<Record<string, Record<string, unknown>>> => {
    const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
    await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
    const sub = await conn.handle({ method: 'subscribe', params: { channel: 'x-ahpd-connectors://' } }) as {
      snapshot: { state: { records: { id: string; record: Record<string, unknown> }[] } };
    };
    conn.close();
    return Object.fromEntries(sub.snapshot.state.records.map((one) => [one.id, one.record]));
  };
  return { host, collection, connectors, route: routes['whatsapp']!, graph, problems, rows };
};

const PLAIN = { phoneNumberId: '555', token: 'tok-plain-1', appSecret: 'sec-plain-1', verifyToken: 'vt-plain-1', simulate: false };

it('marks the token, the app secret and the verify token secret, so the host keeps them in the vault', () => {
  const adapter = createWhatsAppAdapter({
    defaultGraphVersion: 'v25.0', graph: createGraphClient(fetch), connectors: new Map(),
    storeMessage: async () => {}, readMessages: async () => [], emitInbound: async () => {},
  });
  const properties = adapter.schema['properties'] as Record<string, Record<string, unknown>>;
  for (const field of ['token', 'appSecret', 'verifyToken']) {
    expect(properties[field]).toMatchObject({ type: 'string', secret: true });
  }
  expect(properties['phoneNumberId']?.['secret']).toBeUndefined();
});

it('keeps the secrets a put sends in the vault, and only references in the record', async () => {
  const vault = mapVault();
  const { host, collection, connectors, rows } = await secretHost(vault);
  await connectors.methods['x-ahpd/connectors/put']!.handle({ id: 'wa-new', adapter: 'whatsapp', owner: 'host', config: PLAIN }, undefined, 'test');

  expect((await collection.get('wa-new'))?.['config']).toEqual({
    phoneNumberId: '555',
    simulate: false,
    token: { $secret: 'host:connector/wa-new/token' },
    appSecret: { $secret: 'host:connector/wa-new/appSecret' },
    verifyToken: { $secret: 'host:connector/wa-new/verifyToken' },
  });
  expect(vault.held.get('host:connector/wa-new/token')).toBe('tok-plain-1');
  const shown = JSON.stringify(await rows());
  for (const value of ['tok-plain-1', 'sec-plain-1', 'vt-plain-1']) expect(shown).not.toContain(value);
  await host.close();
});

it('moves the plain secrets of a stored record to the vault when it opens, and the webhook and a send still work', async () => {
  const vault = mapVault();
  const { host, collection, connectors, route, graph, problems, rows } = await secretHost(vault);
  await collection.put({ id: 'wa-old', adapter: 'whatsapp', owner: 'team:support', config: PLAIN });

  // A read before the open never answers a plain value.
  const before = (await rows())['wa-old'];
  expect(before?.['config']).toMatchObject({ phoneNumberId: '555', token: '<set>', appSecret: '<set>', verifyToken: '<set>' });

  await connectors.openAll();

  expect((await collection.get('wa-old'))?.['config']).toEqual({
    phoneNumberId: '555',
    simulate: false,
    token: { $secret: 'team:support/connector/wa-old/token' },
    appSecret: { $secret: 'team:support/connector/wa-old/appSecret' },
    verifyToken: { $secret: 'team:support/connector/wa-old/verifyToken' },
  });
  expect(vault.held.get('team:support/connector/wa-old/appSecret')).toBe('sec-plain-1');
  expect(problems).toContain("x-ahpd-connectors: wa-old's token, appSecret, verifyToken moved from the record to the vault");
  for (const value of ['tok-plain-1', 'sec-plain-1', 'vt-plain-1']) {
    expect(problems.join('\n')).not.toContain(value);
    expect(JSON.stringify(await rows())).not.toContain(value);
  }

  // The plugin was handed the values: the challenge, the signature and a send each use theirs.
  const challenge = await route(new Request('https://host/plugins/whatsapp?hub.mode=subscribe&hub.verify_token=vt-plain-1&hub.challenge=77'));
  expect(await challenge.text()).toBe('77');
  const body = deliveryFor('555');
  const signed = await route(new Request('https://host/plugins/whatsapp', { method: 'POST', headers: { 'x-hub-signature-256': sign(body, 'sec-plain-1') }, body }));
  expect(signed.status).toBe(200);
  const sent = await connectors.run('wa-old', undefined, 'send_message', { to: 'BR.1', text: 'hi' });
  expect(sent).toMatchObject({ ok: true, externalId: 'wamid.live.9' });
  expect(graph.at(-1)?.authorization).toBe('Bearer tok-plain-1');

  // A second open finds nothing to move.
  problems.length = 0;
  await connectors.openAll();
  expect(problems.filter((line) => line.includes('vault'))).toEqual([]);
  await host.close();
});

it('keeps a plain secret working and asks for a save when the vault refuses it', async () => {
  const vault: Vault = { ...mapVault(), set: async () => { throw new Error('the store is read-only'); } };
  const { host, collection, connectors, route, problems, rows } = await secretHost(vault);
  await collection.put({ id: 'wa-old', adapter: 'whatsapp', owner: 'host', config: PLAIN });

  await connectors.openAll();

  expect((await collection.get('wa-old'))?.['config']).toEqual(PLAIN);
  expect(problems).toContain("x-ahpd-connectors: wa-old's token, appSecret, verifyToken could not be moved to the vault, so the record still holds them");
  const row = (await rows())['wa-old'];
  expect(row?.['alerts']).toEqual([expect.objectContaining({ level: 'warning', ref: 'plain-secret' })]);
  for (const value of ['tok-plain-1', 'sec-plain-1', 'vt-plain-1']) expect(JSON.stringify(row)).not.toContain(value);

  const body = deliveryFor('555');
  const signed = await route(new Request('https://host/plugins/whatsapp', { method: 'POST', headers: { 'x-hub-signature-256': sign(body, 'sec-plain-1') }, body }));
  expect(signed.status).toBe(200);
  await host.close();
});

/** A daemon with the WhatsApp plugin on a fake Graph API, and a reader of each connector's views. */
const accountDaemon = async (answer: (url: URL, auth: string | null) => Response | Record<string, unknown> | undefined, options: Record<string, unknown> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-account-'));
  const records = memoryRecords();
  const calls: { url: string; auth: string | null }[] = [];
  const fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const auth = new Headers(init?.headers).get('authorization');
    calls.push({ url: String(input), auth });
    const out = answer(new URL(String(input)), auth) ?? {};
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
  };
  const ctx: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const plugin = pluginHost('whatsapp', ctx, { records: async () => records });
  applyWhatsApp(plugin.host, { fetch, ...options });
  const { options: folded } = foldHostOptions({ path: dir, agents: [], sessions: memorySessions(), conversations: memoryConversations(), records }, [plugin.contribution]);
  const vault = mapVault();
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => folded.adapters ?? {},
    vault: () => vault,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...folded, connectors, channels: { ...folded.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } } });
  const put = async (id: string, config: Record<string, unknown>) => {
    await connectors.methods['x-ahpd/connectors/put']!.handle({ id, adapter: 'whatsapp', owner: 'host', config }, undefined, 'test');
  };
  const viewsOf = async (id: string): Promise<Record<string, { components: Record<string, unknown>; dataModel?: Record<string, unknown> }>> => {
    const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
    await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
    const sub = await conn.handle({ method: 'subscribe', params: { channel: 'x-ahpd-connectors://' } }) as {
      snapshot?: { state?: { records?: { id: string; record?: { views?: Record<string, { components: Record<string, unknown>; dataModel?: Record<string, unknown> }> } }[] } };
    };
    conn.close();
    return sub.snapshot?.state?.records?.find((one) => one.id === id)?.record?.views ?? {};
  };
  const accountOf = async (id: string) => (await viewsOf(id))['main']?.dataModel ?? {};
  /** What a client reading `uri` through the host gets. */
  const readOf = async (uri: string): Promise<{ data: string; encoding: string; contentType?: string }> => {
    const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
    await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
    try {
      return await conn.handle({ method: 'resourceRead', params: { channel: 'ahp-root://', uri, encoding: 'base64' } }) as { data: string; encoding: string; contentType?: string };
    }
    finally {
      conn.close();
    }
  };
  const adapter = folded.adapters!['whatsapp']!;
  const check = async (id: string, config: Record<string, unknown>) => await adapter.check!({ id, adapter: 'whatsapp', owner: 'host', config } as Connector);
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  return { host, calls, put, viewsOf, accountOf, readOf, check, settle };
};

const PICTURE_URL = 'https://pps.whatsapp.net/v/t61/pic.jpg?oe=1';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const liveConfig = { phoneNumberId: '1001', wabaId: '9009', token: 'tok-live', appSecret: 's', verifyToken: 'vt' };

it('shows the number and the business profile on the account view, as Meta sent them, with the picture served by the host', async () => {
  const { host, calls, put, viewsOf, accountOf, readOf, settle } = await accountDaemon((url) => {
    if (url.pathname === '/v25.0/1001') return { verified_name: 'Shop', display_phone_number: '+55 67 99999-0000', quality_rating: 'GREEN', id: '1001' };
    if (url.pathname === '/v25.0/1001/whatsapp_business_profile') {
      return { data: [{ about: 'Open 9-5', description: '', email: 'hi@shop.test', websites: ['https://shop.test', 'https://shop.test/en'], vertical: 'RETAIL', profile_picture_url: PICTURE_URL, messaging_product: 'whatsapp' }] };
    }
    if (url.href === PICTURE_URL) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
    return undefined;
  });
  await put('wa-a', liveConfig);
  await settle();
  const views = await viewsOf('wa-a');
  expect(Object.keys(views).sort()).toEqual(['main', 'webhook']);
  expect(new URL(calls.find((one) => one.url.includes('/v25.0/1001?'))!.url).searchParams.get('fields')).toBe('verified_name,display_phone_number,quality_rating');
  expect(new URL(calls.find((one) => one.url.includes('whatsapp_business_profile'))!.url).searchParams.get('fields')).toBe('about,address,description,email,profile_picture_url,websites,vertical');
  expect(await accountOf('wa-a')).toEqual({
    phoneNumberId: '1001',
    wabaId: '9009',
    status: 'Read from Meta',
    phone: { verified_name: 'Shop', display_phone_number: '+55 67 99999-0000', quality_rating: 'GREEN', id: '1001' },
    // No address was sent, so none is shown; the empty description is Meta's own.
    profile: { about: 'Open 9-5', description: '', email: 'hi@shop.test', websites: ['https://shop.test', 'https://shop.test/en'], vertical: 'RETAIL', messaging_product: 'whatsapp' },
    websites: [{ url: 'https://shop.test' }, { url: 'https://shop.test/en' }],
    picture: expect.stringMatching(/^whatsapp-picture:\/\/wa-a\/[0-9a-f]{16}\.png$/),
    refreshedAt: expect.any(String),
  });
  const picture = (await accountOf('wa-a'))['picture'] as string;
  expect(await readOf(picture)).toEqual({ data: Buffer.from(PNG).toString('base64'), encoding: 'base64', contentType: 'image/png' });
  await expect(readOf('whatsapp-picture://wa-a/0000000000000000.png')).rejects.toThrow();
  expect(calls.find((one) => one.url === PICTURE_URL)!.auth).toBeNull();
  expect(JSON.stringify(views)).not.toContain('tok-live');
  await host.close();
});

it('shows a failed read as a line on the account view, keeps the connector, and reads again on its check and its schedule', async () => {
  let state: 'ok' | 'down' | 'renamed' = 'down';
  const { host, put, accountOf, check, settle } = await accountDaemon((url) => {
    if (state === 'down') return new Response(JSON.stringify({ error: { message: 'Unsupported get request', code: 100 } }), { status: 400 });
    if (url.pathname === '/v25.0/1001') return { verified_name: state === 'ok' ? 'Shop' : 'Shop Two' };
    if (url.pathname === '/v25.0/1001/whatsapp_business_profile') return { data: [{ about: 'Open' }] };
    return undefined;
  }, { profileEveryMs: 20 });
  await put('wa-a', liveConfig);
  await settle();
  expect(await accountOf('wa-a')).toEqual({ phoneNumberId: '1001', wabaId: '9009', status: 'Not read from Meta', error: 'Unsupported get request' });
  state = 'ok';
  expect((await check('wa-a', liveConfig)).result).toBe('ok');
  await settle();
  expect(await accountOf('wa-a')).toMatchObject({ status: 'Read from Meta', phone: { verified_name: 'Shop' }, profile: { about: 'Open' } });
  state = 'down';
  await new Promise((resolve) => setTimeout(resolve, 30));
  await settle();
  // What Meta sent before stays, beside the line that says the last read failed.
  expect(await accountOf('wa-a')).toMatchObject({ status: 'Not read from Meta', phone: { verified_name: 'Shop' }, error: 'Unsupported get request' });
  state = 'renamed';
  await new Promise((resolve) => setTimeout(resolve, 30));
  await settle();
  const again = await accountOf('wa-a');
  expect(again).toMatchObject({ status: 'Read from Meta', phone: { verified_name: 'Shop Two' } });
  expect(again).not.toHaveProperty('error');
  await host.close();
});

it('names a picture too large to serve, and makes no call for a connector with no token', async () => {
  const { host, calls, put, accountOf, settle } = await accountDaemon((url) => {
    if (url.pathname === '/v25.0/1001') return { verified_name: 'Shop' };
    if (url.pathname === '/v25.0/1001/whatsapp_business_profile') return { data: [{ profile_picture_url: PICTURE_URL }] };
    if (url.href === PICTURE_URL) return new Response(new Uint8Array(257 * 1024), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    return undefined;
  });
  await put('wa-a', liveConfig);
  await settle();
  expect(await accountOf('wa-a')).toMatchObject({ status: 'Read from Meta', pictureError: 'The profile picture is 257 KiB, more than the 256 KiB the host serves' });
  expect(await accountOf('wa-a')).not.toHaveProperty('picture');
  const before = calls.length;
  await put('wa-b', { ...liveConfig, phoneNumberId: '2002', token: '' });
  await settle();
  expect(calls.slice(before).some((one) => one.url.includes('/2002'))).toBe(false);
  expect(await accountOf('wa-b')).toEqual({ phoneNumberId: '2002', wabaId: '9009', status: 'Not read from Meta', error: 'Access token is missing' });
  await host.close();
});

it('registers only what its manifest\'s contracts declare', () => {
  // The daemon holds a plugin to the contracts in its package.json; a timer's close it did not declare failed the load.
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { ahpd: { contracts: PluginContracts } };
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-contracts-'));
  const context: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const held = pluginHost('whatsapp', context, { records: async () => memoryRecords(), contracts: manifest.ahpd.contracts });
  expect(() => { applyWhatsApp(held.host, {}); }).not.toThrow();
});

it('hands each event the webhook entry narrowed to its own message, reaction or status, with its contact', () => {
  const connector = sampleConfig();
  const maria = { user_id: 'BR.maria', wa_id: '5511999990000', profile: { name: 'Maria' } };
  const joao = { user_id: 'BR.joao', wa_id: '5511888880000', profile: { name: 'Joao' } };
  const reaction = { id: 'wamid.r', from: '5511999990000', from_user_id: 'BR.maria', timestamp: '1700000001', type: 'reaction', reaction: { message_id: 'wamid.out', emoji: '👍' } };
  const text = { id: 'wamid.t', from: '5511888880000', from_user_id: 'BR.joao', timestamp: '1700000002', type: 'text', text: { body: 'oi' } };
  const status = { id: 'wamid.out', status: 'read', timestamp: '1700000003', recipient_id: '5511999990000' };
  const metadata = { phone_number_id: connector.phoneNumberId, display_phone_number: '15550001' };
  const parsed = parseMetaWebhook({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata, contacts: [maria, joao], messages: [reaction, text], statuses: [status] } }] }],
  }, () => connector);
  const raw = Object.fromEntries(parsed.events.map((one) => [one.kind, (one as { raw?: unknown }).raw]));
  const entryWith = (value: Record<string, unknown>) => ({ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata, ...value } }] });
  expect(raw).toEqual({
    status: entryWith({ contacts: [maria], statuses: [status] }),
    reaction: entryWith({ contacts: [maria], messages: [reaction] }),
    message: entryWith({ contacts: [joao], messages: [text] }),
  });
});
