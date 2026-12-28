/*
 * The Instagram plugin against a fake Graph API: the handshake, each entry's own
 * signature, the dedupe, the parser, the errors, the retries, the usage header,
 * the token refresh, a duplicate account, the driver and the echoes.
 *
 * Nothing reaches Meta: each test hands the plugin a fetch that answers here.
 */

import { createHmac } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import {
  connectorsChannel, createHost, foldHostOptions, loggerOf, memoryConversations,
  memoryRecords, memorySessions, pluginHost, schemaGaps, sdkVersion,
} from '@ahpd/sdk';
import type { Adapter, Connector, LoaderContext, PluginContracts, PluginHost, Vault } from '@ahpd/sdk';
import {
  ACCOUNT_VIEW, apply, buildMessageBody, createAccountViews, canonicalMid, PICTURE_MAX_BYTES, configOf, decodeMetaBase64, targetMid, webhookMid, createGraphClient, EXTRA_CAPABILITIES, INSTAGRAM_CAPABILITIES, INSTAGRAM_SCHEMA, PUBLISHING_CAPABILITIES, InstagramError, loginOf, mapGraphError, MESSAGING_PLATFORM_SLOT, parseEntry,
} from '../src/index.js';
import type { FetchLike, InboundEvent, InstagramConnectorConfig, Through } from '../src/index.js';

const sign = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`;

const cfgOf = (over: Partial<InstagramConnectorConfig> = {}): InstagramConnectorConfig => ({
  id: 'ig-main',
  login: 'instagram',
  accountId: '1784',
  token: 'tok-live',
  appSecret: 'sec',
  verifyToken: 'vt',
  allowPersons: true,
  echoTakeover: true,
  graphVersion: 'v27.0',
  simulate: false,
  ...over,
});

interface Call { url: string; method: string; auth: string | null; body?: string }

/** A fake Graph API: each route answers JSON, and each call is kept. */
const fakeGraph = (answer: (call: Call) => Response | Record<string, unknown> | undefined) => {
  const calls: Call[] = [];
  const fetch: FetchLike = async (input, init) => {
    const headers = new Headers(init?.headers);
    const call: Call = { url: String(input), method: init?.method ?? 'GET', auth: headers.get('authorization'), ...(typeof init?.body === 'string' ? { body: init.body } : {}) };
    calls.push(call);
    const out = answer(call) ?? { success: true };
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
  };
  return { fetch, calls };
};

/** A daemon with the plugin, its connectors, and what the plugin fired and wrote back. */
const daemon = async (configs: Record<string, Record<string, unknown>>, seams: Record<string, unknown> = {}, records = memoryRecords()) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-ig-'));
  const lines: string[] = [];
  const ctx: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf((line: string) => { lines.push(line); }), say: () => {} };
  const plugin = pluginHost('instagram', ctx, { records: async () => records });
  const fired: { event: string; data: Record<string, unknown> }[] = [];
  // The plugin host is frozen, so the plugin gets a copy whose triggers are kept here.
  const watched: PluginHost = {
    ...plugin.host,
    fireTrigger: (_type, event, data) => { fired.push({ event, data }); },
  };
  const written: { id: string; values: Record<string, string> }[] = [];
  const noted: { id: string; ok: boolean; error?: string }[] = [];
  const through: Through = {
    secret: async (id, values) => { written.push({ id, values }); },
    note: (id, outcome) => { noted.push({ id, ...outcome }); },
  };
  apply(watched, { through, sleep: async () => {}, ...seams });
  const { options, routes } = foldHostOptions({
    path: dir, agents: [], sessions: memorySessions(), conversations: memoryConversations(), records,
  }, [plugin.contribution]);
  const held = new Map<string, string>();
  const vault: Vault = {
    get: async (name) => held.get(name),
    set: async (name, value) => { held.set(name, value); },
    delete: async (name) => held.delete(name),
    list: async () => [...held.keys()].sort(),
  };
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => vault,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors, channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } } });
  for (const [id, config] of Object.entries(configs)) {
    await connectors.methods['x-ahpd/connectors/put']!.handle({ id, adapter: 'instagram', owner: 'host', config }, undefined, 'test');
  }
  const adapter = options.adapters!['instagram'] as Adapter;
  const connector = (id: string): Connector => ({ id, adapter: 'instagram', owner: 'host', config: configs[id]! });
  const drivers = plugin.host.contributions(MESSAGING_PLATFORM_SLOT) as {
    start(runtime: { ingest(event: InboundEvent): Promise<void> }): void;
    send(connectorId: string, to: { chatId: string }, message: Record<string, unknown>): Promise<{ externalId: string }>;
  }[];
  const ingested: InboundEvent[] = [];
  drivers[0]!.start({ ingest: async (event) => { ingested.push(event); } });
  const post = async (body: string, signature: string | null, headers: Record<string, string> = {}) =>
    await routes['instagram']!(new Request('https://host/plugins/instagram', {
      method: 'POST',
      headers: { ...(signature === null ? {} : { 'x-hub-signature-256': signature }), ...headers },
      body,
    }));
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  return { host, adapter, connector, route: routes['instagram']!, post, settle, fired, written, noted, lines, ingested, driver: drivers[0]!, records };
};

const messageEntry = (account: string, mid: string, text = 'hi', sender = 'igsid-1') => ({
  id: account,
  time: 1_766_000_000_000,
  messaging: [{ sender: { id: sender }, recipient: { id: account }, timestamp: 1_766_000_000_000, message: { mid, text } }],
});

describe('the webhook route', () => {
  it('answers the handshake with the verify token of an open connector', async () => {
    const { host, route } = await daemon({ 'ig-a': { accountId: '111', appSecret: 's-a', verifyToken: 'vt-a', token: 't', simulate: true } });
    const ok = await route(new Request('https://host/plugins/instagram?hub.mode=subscribe&hub.verify_token=vt-a&hub.challenge=42'));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('42');
    const bad = await route(new Request('https://host/plugins/instagram?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42'));
    expect(bad.status).toBe(403);
    await host.close();
  });

  it('checks each entry with the secret of its own account, and drops a repeated event', async () => {
    const { host, post, settle, ingested } = await daemon({
      'ig-a': { accountId: '111', appSecret: 's-a', verifyToken: 'vt', token: 't', simulate: true },
      'ig-b': { accountId: '222', appSecret: 's-b', verifyToken: 'vt', token: 't', simulate: true },
    });
    const forB = JSON.stringify({ object: 'instagram', entry: [messageEntry('222', 'mid.b1')] });
    expect((await post(forB, sign(forB, 's-a'))).status).toBe(401);

    const both = JSON.stringify({ object: 'instagram', entry: [messageEntry('111', 'mid.a1'), messageEntry('222', 'mid.b2')] });
    const mixed = await post(both, sign(both, 's-a'));
    expect(mixed.status).toBe(200);
    expect(await mixed.json()).toMatchObject({ received: 1 });

    const own = await post(forB, sign(forB, 's-b'));
    expect(await own.json()).toMatchObject({ received: 1 });
    const again = await post(forB, sign(forB, 's-b'));
    expect(await again.json()).toMatchObject({ received: 0 });

    await settle();
    expect(ingested.map((one) => (one.kind === 'message' ? `${one.connectorId}:${one.externalId}` : one.kind))).toEqual(['ig-a:mid.a1', 'ig-b:mid.b1']);
    await host.close();
  });

  it('takes an unsigned delivery only for a connector in simulate mode', async () => {
    const { host, post } = await daemon({
      'ig-sim': { accountId: '111', appSecret: 's-a', verifyToken: 'vt', token: 't', simulate: true },
      'ig-live': { accountId: '222', appSecret: 's-b', verifyToken: 'vt', token: 't', simulate: false },
    }, { fetch: fakeGraph(() => undefined).fetch });
    const forSim = JSON.stringify({ entry: [messageEntry('111', 'mid.s1')] });
    expect((await post(forSim, null)).status).toBe(200);
    const forLive = JSON.stringify({ entry: [messageEntry('222', 'mid.l1')] });
    expect((await post(forLive, null)).status).toBe(401);
    await host.close();
  });

  it('learns the media origin from the Host of an entry an App Secret signed, never from X-Forwarded-Host, a loopback Host or an unsigned simulate entry', async () => {
    const files = mkdtempSync(join(tmpdir(), 'ahpd-ig-files-'));
    writeFileSync(join(files, 'menu.pdf'), '%PDF-1.4');
    const graph = fakeGraph((call) => (call.url.includes('/messages') ? { message_id: 'mid.o1' } : undefined));
    const { host, adapter, connector, post } = await daemon({
      'ig-sim': { accountId: '111', appSecret: 's-a', verifyToken: 'vt', token: 't', simulate: true },
      'ig-live': { accountId: '222', appSecret: 's-b', verifyToken: 'vt', token: 't' },
    }, { fetch: graph.fetch });
    const served = async (): Promise<string> => {
      await adapter.run!(connector('ig-live'), 'send_media', { to: 'u1', media: 'document', paths: ['menu.pdf'] }, { files });
      return (JSON.parse(graph.calls.filter((one) => one.url.includes('/messages')).at(-1)!.body!) as { message: { attachment: { payload: { url: string } } } }).message.attachment.payload.url;
    };
    let n = 0;
    const live = (headers: Record<string, string>) => {
      const body = JSON.stringify({ entry: [messageEntry('222', `mid.o-live-${String(++n)}`)] });
      return post(body, sign(body, 's-b'), headers);
    };
    const simulated = (headers: Record<string, string>) => post(JSON.stringify({ entry: [messageEntry('111', `mid.o-sim-${String(++n)}`)] }), null, headers);

    // An unsigned simulate entry with a public Host, and a signed one to loopback or with a forged X-Forwarded-Host, set nothing.
    expect((await simulated({ host: 'evil.example' })).status).toBe(200);
    expect((await live({ host: '127.0.0.1:8080', 'x-forwarded-host': 'evil.example' })).status).toBe(200);
    expect((await live({ host: 'localhost' })).status).toBe(200);
    expect((await live({ host: '[::1]:8080' })).status).toBe(200);
    await expect(served()).rejects.toThrow(/^unsupported: .*public https: address/);

    expect((await live({ host: 'ahpd.example', 'x-forwarded-host': 'evil.example' })).status).toBe(200);
    expect(await served()).toMatch(/^https:\/\/ahpd\.example\/plugins\/instagram\/media\//);

    expect((await simulated({ host: 'evil.example' })).status).toBe(200);
    expect((await live({ host: 'localhost:8080' })).status).toBe(200);
    expect(await served()).toMatch(/^https:\/\/ahpd\.example\//);
    await host.close();
  });

  it('fires comment and mention events, and sends an echo of an app reply with takeover', async () => {
    const graph = fakeGraph((call) => {
      if (call.url.includes('/me?')) return { id: 'app-1', user_id: '111', username: 'shop', account_type: 'BUSINESS' };
      if (call.url.endsWith('/111/messages')) return { recipient_id: 'igsid-1', message_id: 'mid.own' };
      return undefined;
    });
    const { host, adapter, connector, post, settle, fired, ingested, driver } = await daemon({
      'ig-a': { accountId: '111', appSecret: 's-a', verifyToken: 'vt', token: 'tok-a' },
    }, { fetch: graph.fetch });
    expect(await adapter.check!(connector('ig-a'))).toMatchObject({ result: 'ok' });

    const sent = await driver.send('ig-a', { chatId: 'igsid-1' }, { kind: 'text', text: 'from ahpd' });
    expect(sent.externalId).toBe('mid.own');
    const ownMid = sent.externalId;
    const body = JSON.stringify({
      entry: [{
        id: '111',
        time: 1_766_000_000_000,
        messaging: [
          { sender: { id: '111' }, recipient: { id: 'igsid-1' }, timestamp: 1, message: { mid: 'mid.app', text: 'from the app', is_echo: true } },
          { sender: { id: '111' }, recipient: { id: 'igsid-1' }, timestamp: 1, message: { mid: ownMid, text: 'from ahpd', is_echo: true } },
        ],
        changes: [
          { field: 'comments', value: { id: 'c1', text: 'nice', from: { id: 'u1', username: 'ana' }, media: { id: 'm1' } } },
          { field: 'comments', value: { id: 'c2', text: 'hey @shop look', from: { id: 'u2', username: 'bia' }, media: { id: 'm1' } } },
        ],
      }],
    });
    expect((await post(body, sign(body, 's-a'))).status).toBe(200);
    await settle();
    expect(fired.map((one) => one.event)).toEqual(['comment', 'mention']);
    expect(fired[0]!.data).toMatchObject({ connector: 'ig-a', commentId: 'c1', mediaId: 'm1', username: 'ana', text: 'nice' });
    const echoes = ingested.filter((one) => one.kind === 'echo');
    expect(echoes).toHaveLength(1);
    expect(echoes[0]).toMatchObject({ externalId: 'mid.app', takeover: true, chatId: 'igsid-1' });
    await host.close();
  });

  it('holds a chat the inbox took, and refuses to send in it until it is passed back', async () => {
    const { host, post, settle, driver } = await daemon({ 'ig-a': { accountId: '111', appId: 'app-9', appSecret: 's-a', verifyToken: 'vt', token: 't', simulate: true } });
    const standby = JSON.stringify({ entry: [{ id: '111', time: 1, standby: [{ sender: { id: 'igsid-7' }, recipient: { id: '111' }, timestamp: 1, message: { mid: 'mid.sb', text: 'hello' } }] }] });
    await post(standby, null);
    await settle();
    await expect(driver.send('ig-a', { chatId: 'igsid-7' }, { kind: 'text', text: 'hi' })).rejects.toThrow(/inbox holds/);
    const back = JSON.stringify({ entry: [{ id: '111', time: 2, messaging: [{ sender: { id: 'igsid-7' }, recipient: { id: '111' }, timestamp: 2, pass_thread_control: { new_owner_app_id: 'app-9' } }] }] });
    await post(back, null);
    await settle();
    await expect(driver.send('ig-a', { chatId: 'igsid-7' }, { kind: 'text', text: 'hi' })).resolves.toMatchObject({ externalId: expect.stringMatching(/^mid\.sim\./) });
    await host.close();
  });
});

describe('the parser', () => {
  it('reads messages, story mentions, reactions, reads and live comments', () => {
    const cfg = cfgOf({ accountId: '111' });
    const items = parseEntry(cfg, {
      id: '111',
      time: 1_766_000_000_000,
      messaging: [
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 1, message: { mid: 'mid.1', attachments: [{ type: 'story_mention', payload: { url: 'https://cdn/s' } }] } },
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 1, message: { mid: 'mid.2', text: 'ok', quick_reply: { payload: 'yes' } } },
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 1, reaction: { mid: 'mid.0', action: 'react', emoji: '❤' } },
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 1, read: { mid: 'mid.0' } },
      ],
      changes: [{ field: 'live_comments', value: { id: 'lc1', text: 'wow', from: { id: 'u3' }, media: { id: 'live1' } } }],
    });
    expect(items.map((one) => one.type)).toEqual(['message', 'message', 'reaction', 'read', 'comment']);
    const first = items[0]!;
    expect(first.type === 'message' && first.story).toBe('mention');
    const second = items[1]!;
    expect(second.type === 'message' && second.event.choiceKey).toBe('yes');
    const last = items[4]!;
    expect(last.type === 'comment' && last.live).toBe(true);
  });
});

describe('the raw payloads it hands messaging', () => {
  it('hands each item the entry as Meta sent it, narrowed to that item', () => {
    const cfg = cfgOf({ accountId: '111' });
    const entry = {
      id: '111',
      time: 1_766_000_000_000,
      messaging: [
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 1, message: { mid: 'mid.1', text: 'hi', reply_to: { story: { id: 'st-1', url: 'https://cdn/st' } } } },
        { sender: { id: 'u2' }, recipient: { id: '111' }, timestamp: 2, message: { mid: 'mid.2', text: 'not yours' } },
        { sender: { id: '111' }, recipient: { id: 'u1' }, timestamp: 3, message: { mid: 'mid.3', text: 'from the app', is_echo: true } },
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 4, reaction: { mid: 'mid.3', action: 'react', emoji: '❤' } },
        { sender: { id: 'u1' }, recipient: { id: '111' }, timestamp: 5, read: { mid: 'mid.3' } },
      ],
      changes: [{ field: 'comments', value: { id: 'c1', text: 'nice' } }],
    };
    const items = parseEntry(cfg, entry);
    const rawOf = (one: (typeof items)[number]): unknown => (one.type === 'message' ? one.event.raw : 'raw' in one ? one.raw : undefined);
    expect(items.slice(0, 5).map((one) => rawOf(one))).toEqual(entry.messaging.map((item) => ({ id: '111', time: 1_766_000_000_000, messaging: [item] })));
    const first = items[0]!;
    expect(first.type === 'message' && first.storyId).toBe('st-1');
    expect(rawOf(items[5]!)).toBeUndefined();
  });

  it('hands the answer of a send, and the echo, reaction and read with theirs, and never the token', async () => {
    const graph = fakeGraph((call) => {
      if (call.url.includes('/me?')) return { id: 'app-1', user_id: '111', username: 'shop', account_type: 'BUSINESS' };
      if (call.url.endsWith('/111/messages')) return { recipient_id: 'igsid-1', message_id: 'mid.own' };
      return undefined;
    });
    const { host, adapter, connector, post, settle, ingested, driver } = await daemon({
      'ig-a': { accountId: '111', appSecret: 's-a', verifyToken: 'vt-a', token: 'tok-secret-a' },
    }, { fetch: graph.fetch });
    expect(await adapter.check!(connector('ig-a'))).toMatchObject({ result: 'ok' });
    const sent = await driver.send('ig-a', { chatId: 'igsid-1' }, { kind: 'text', text: 'from ahpd' }) as { externalId: string; raw?: unknown };
    expect(sent.raw).toEqual({ recipient_id: 'igsid-1', message_id: 'mid.own' });
    expect(graph.calls.at(-1)?.auth).toBe('Bearer tok-secret-a');

    const items = [
      { sender: { id: '111' }, recipient: { id: 'igsid-1' }, timestamp: 1, message: { mid: 'mid.app', text: 'from the app', is_echo: true } },
      { sender: { id: 'igsid-1' }, recipient: { id: '111' }, timestamp: 2, reaction: { mid: 'mid.app', action: 'react', emoji: '❤' } },
      { sender: { id: 'igsid-1' }, recipient: { id: '111' }, timestamp: 3, read: { mid: 'mid.app' } },
      { sender: { id: 'igsid-1' }, recipient: { id: '111' }, timestamp: 4, message: { mid: 'mid.in', text: 'hello' } },
    ];
    const body = JSON.stringify({ object: 'instagram', entry: [{ id: '111', time: 9, messaging: items }] });
    expect((await post(body, sign(body, 's-a'))).status).toBe(200);
    await settle();
    const byKind = Object.fromEntries(ingested.map((one) => [one.kind, one.raw]));
    expect(byKind).toEqual({
      echo: { id: '111', time: 9, messaging: [items[0]] },
      reaction: { id: '111', time: 9, messaging: [items[1]] },
      status: { id: '111', time: 9, messaging: [items[2]] },
      message: { id: '111', time: 9, messaging: [items[3]] },
    });
    const handed = JSON.stringify([sent.raw, ...ingested.map((one) => one.raw)]);
    for (const secret of ['tok-secret-a', 's-a"', 'vt-a', 'Bearer', 'access_token']) expect(handed).not.toContain(secret);
    await host.close();
  });
});

describe('the Graph client', () => {
  it('maps Meta errors to the brief codes', () => {
    expect(mapGraphError(400, { message: 'x', code: 10, subcode: 2534022 }).code).toBe('window_closed');
    expect(mapGraphError(400, { message: 'x', code: 9, subcode: 2207042 }).code).toBe('quota_exhausted');
    expect(mapGraphError(400, { message: 'x', code: 4 }).code).toBe('rate_limited');
    expect(mapGraphError(400, { message: 'x', code: 80002 }).code).toBe('rate_limited');
    expect(mapGraphError(401, { message: 'x', code: 190 }).code).toBe('token_invalid');
    expect(mapGraphError(403, { message: 'x', code: 200 }).code).toBe('permission_missing');
    expect(mapGraphError(400, { message: 'x', code: 36003, subcode: 2207026 }).code).toBe('media_rejected');
    expect(mapGraphError(404, { message: 'x' }).code).toBe('not_found');
    expect(mapGraphError(400, { message: 'x', code: 1 }).code).toBe('meta_error');
  });

  it('retries a failed GET twice and never a POST', async () => {
    const graph = fakeGraph(() => new Response(JSON.stringify({ error: { message: 'down', code: 2 } }), { status: 500 }));
    const slept: number[] = [];
    const client = createGraphClient({ fetch: graph.fetch, sleep: async (ms) => { slept.push(ms); } });
    await expect(client.request(cfgOf(), '1784')).rejects.toBeInstanceOf(InstagramError);
    expect(graph.calls).toHaveLength(3);
    expect(slept).toEqual([500, 1000]);
    await expect(client.request(cfgOf(), '1784/messages', { method: 'POST', json: {} })).rejects.toThrow('meta_error');
    expect(graph.calls).toHaveLength(4);
    expect(graph.calls[0]!.auth).toBe('Bearer tok-live');
    expect(graph.calls[0]!.url).not.toContain('tok-live');
  });

  it('slows down above 80 percent of the usage header, and refuses while access is cut', async () => {
    let usage = { call_count: 95, total_cputime: 10, total_time: 10, estimated_time_to_regain_access: 0 };
    const graph = fakeGraph(() => new Response(JSON.stringify({ id: '1' }), { status: 200, headers: { 'x-business-use-case-usage': JSON.stringify({ '1784': [usage] }) } }));
    const slept: number[] = [];
    const client = createGraphClient({ fetch: graph.fetch, sleep: async (ms) => { slept.push(ms); } });
    await client.request(cfgOf(), '1784');
    await client.request(cfgOf(), '1784');
    expect(slept).toEqual([1500]);
    usage = { ...usage, estimated_time_to_regain_access: 5 };
    await client.request(cfgOf(), '1784');
    await expect(client.request(cfgOf(), '1784')).rejects.toThrow(/rate_limited: .*5 minutes/);
  });

  it('answers a list as items and the next cursor', async () => {
    const graph = fakeGraph(() => ({ data: [{ id: 'a' }], paging: { cursors: { after: 'CUR' }, next: 'https://graph/next' } }));
    const client = createGraphClient({ fetch: graph.fetch });
    expect(await client.list(cfgOf(), '1784/media', {}, 'PREV')).toEqual({ items: [{ id: 'a' }], next: 'CUR' });
    expect(graph.calls[0]!.url).toContain('after=PREV');
  });
});

describe('the token', () => {
  it('refreshes an Instagram Login token a day old, writes it back first, and uses it', async () => {
    let clock = 1_000_000_000_000;
    const graph = fakeGraph((call) => {
      if (call.url.includes('refresh_access_token')) return { access_token: 'tok-new', token_type: 'bearer', expires_in: 5_184_000 };
      if (call.url.includes('/me?')) return { id: 'app-1', user_id: '111', username: 'shop', account_type: 'BUSINESS' };
      return undefined;
    });
    const { host, adapter, connector, settle, written, lines } = await daemon({
      'ig-a': { accountId: '111', appSecret: 's-a', verifyToken: 'vt', token: 'tok-old' },
    }, { fetch: graph.fetch, now: () => clock, refreshEveryMs: 5 });
    await settle();
    expect(written).toEqual([]);
    clock += 25 * 3_600_000;
    await new Promise((resolve) => setTimeout(resolve, 30));
    await settle();
    expect(written).toEqual([{ id: 'ig-a', values: { token: 'tok-new' } }]);
    await adapter.run!(connector('ig-a'), 'get_account', {});
    expect(graph.calls.at(-1)!.auth).toBe('Bearer tok-new');
    expect(lines.join('\n')).not.toContain('tok-new');
    await host.close();
  });

  it('raises an alert when a refresh fails, and fires token_expiring in the last week', async () => {
    let clock = 1_000_000_000_000;
    const graph = fakeGraph((call) => (call.url.includes('refresh_access_token')
      ? new Response(JSON.stringify({ error: { message: 'expired', code: 190 } }), { status: 400 })
      : undefined));
    const { host, settle, noted, fired, written, lines } = await daemon({
      'ig-a': { accountId: '111', appSecret: 's-a', verifyToken: 'vt', token: 'tok-old' },
    }, { fetch: graph.fetch, now: () => clock, refreshEveryMs: 5 });
    await settle();
    clock += 55 * 86_400_000;
    await new Promise((resolve) => setTimeout(resolve, 30));
    await settle();
    expect(written).toEqual([]);
    expect(noted[0]).toMatchObject({ id: 'ig-a', ok: false, error: expect.stringContaining('token_invalid') });
    expect(fired.filter((one) => one.event === 'token_expiring')).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('tok-old');
    await host.close();
  });
});

describe('the account', () => {
  it('refuses a second connector for an account another one serves', async () => {
    const graph = fakeGraph((call) => (call.url.includes('/me?') ? { id: 'app-1', user_id: '111', username: 'shop', account_type: 'BUSINESS' } : undefined));
    const { host, adapter, connector } = await daemon({
      'ig-a': { appSecret: 's', verifyToken: 'vt', token: 'tok-a' },
      'ig-b': { appSecret: 's', verifyToken: 'vt', token: 'tok-b' },
    }, { fetch: graph.fetch });
    expect(await adapter.check!(connector('ig-a'))).toMatchObject({ result: 'ok', message: expect.stringContaining('@shop') });
    expect(await adapter.check!(connector('ig-b'))).toMatchObject({ result: 'failed', message: expect.stringContaining('served by connector ig-a') });
    await host.close();
  });

  it('names the account as @username on each login, from what the check already reads', async () => {
    const graph = fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith('/me') && url.host === 'graph.instagram.com') return { id: 'app-1', user_id: '111', username: 'shop', account_type: 'BUSINESS' };
      if (url.pathname.endsWith('/me/assigned_instagram_accounts')) return { data: [{ id: '222', username: 'unified_shop' }] };
      // Once found, the account id is kept, and the next check reads the account itself.
      if (url.pathname.endsWith('/222')) return { id: '222', username: 'unified_shop' };
      if (url.pathname.endsWith('/page-1')) return { instagram_business_account: { id: '333', username: 'page_shop' } };
      return undefined;
    });
    const { host, adapter, connector } = await daemon({
      'ig-a': { appSecret: 's', verifyToken: 'vt', token: 'IGtok-a' },
      'ig-u': { login: 'unified', appSecret: 's', verifyToken: 'vt', token: 'EAAtok-u' },
      'ig-f': { login: 'facebook', pageId: 'page-1', appSecret: 's', verifyToken: 'vt', token: 'EAAtok-f' },
    }, { fetch: graph.fetch });
    expect(await adapter.check!(connector('ig-a'))).toMatchObject({ result: 'ok', account: '@shop' });
    expect(await adapter.check!(connector('ig-u'))).toMatchObject({ result: 'ok', account: '@unified_shop' });
    expect(await adapter.check!(connector('ig-f'))).toMatchObject({ result: 'ok', account: '@page_shop' });
    await host.close();
  });

  it('says a bad token is denied, without the token', async () => {
    const graph = fakeGraph(() => new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token', code: 190 } }), { status: 400 }));
    const { host, adapter, connector } = await daemon({ 'ig-a': { accountId: '111', appSecret: 's', verifyToken: 'vt', token: 'tok-secret' } }, { fetch: graph.fetch });
    const result = await adapter.check!(connector('ig-a'));
    expect(result.result).toBe('denied');
    expect(result.message).not.toContain('tok-secret');
    await host.close();
  });

  it('refuses a Facebook Login connector with no Page', async () => {
    const { host, adapter, connector } = await daemon({ 'ig-f': { login: 'facebook', appSecret: 's', verifyToken: 'vt', token: 't' } }, { fetch: fakeGraph(() => undefined).fetch });
    expect(await adapter.check!(connector('ig-f'))).toMatchObject({ result: 'failed', message: expect.stringContaining('pageId') });
    await host.close();
  });
});

describe('sending', () => {
  it('draws choices as buttons, quick replies or numbered text', () => {
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, label: `Option number ${i} with a long label` }));
    const three = buildMessageBody({ chatId: 'u' }, { kind: 'choices', text: 'Pick', options: options(3), menu: 'buttons' });
    expect(JSON.stringify(three)).toContain('"template_type":"button"');
    const ten = buildMessageBody({ chatId: 'u' }, { kind: 'choices', text: 'Pick', options: options(10) }) as { message: { quick_replies: { title: string }[] } };
    expect(ten.message.quick_replies).toHaveLength(10);
    expect(ten.message.quick_replies[0]!.title.length).toBeLessThanOrEqual(20);
    const many = buildMessageBody({ chatId: 'u' }, { kind: 'choices', text: 'Pick', options: options(14) }) as { message: { text: string } };
    expect(many.message.text).toContain('14. ');
    expect(() => buildMessageBody({ chatId: 'u' }, { kind: 'template', name: 'x', language: 'en' })).toThrow('unsupported');
  });

  it('sends through the account in simulate mode, and lists answer items', async () => {
    const { host, adapter, connector } = await daemon({ 'ig-a': { accountId: '111', appSecret: 's', verifyToken: 'vt', token: 't', simulate: true } });
    const sent = await adapter.run!(connector('ig-a'), 'send_message', { to: 'u1', text: 'hi', quickReplies: [{ key: 'y', label: 'Yes' }] }) as { messageId: string; simulated: boolean };
    expect(sent).toMatchObject({ simulated: true, messageId: expect.stringMatching(/^mid\.sim\./) });
    expect(await adapter.run!(connector('ig-a'), 'list_media', {})).toEqual({ items: [] });
    const read = await adapter.run!(connector('ig-a'), 'read_conversation', { to: 'u1' }) as { stored?: unknown[] } & Record<string, unknown>;
    expect(JSON.stringify(read)).toContain('hi');
    await host.close();
  });
});

describe('simulate_inbound', () => {
  it('is offered and runs only on a connector in simulate mode', async () => {
    const { host, adapter, connector, settle, ingested } = await daemon({
      'ig-sim': { accountId: '111', appSecret: 's', verifyToken: 'vt', token: 't', simulate: true },
      'ig-live': { accountId: '222', appSecret: 's', verifyToken: 'vt', token: 't' },
    }, { fetch: fakeGraph(() => undefined).fetch });
    expect(adapter.actions!(connector('ig-live'))).not.toContain('simulate_inbound');
    expect(adapter.actions!(connector('ig-live'))).toContain('send_message');
    expect(adapter.actions!(connector('ig-sim'))).toContain('simulate_inbound');
    await expect(adapter.run!(connector('ig-live'), 'simulate_inbound', { from: 'u1', text: 'yes', choiceKey: 'approve:x' })).rejects.toThrow(/^unsupported: simulate_inbound runs only on a connector in simulate mode/);
    expect(await adapter.run!(connector('ig-sim'), 'simulate_inbound', { from: 'u1', text: 'hi' })).toMatchObject({ ok: true, connectorId: 'ig-sim' });
    await settle();
    expect(ingested.map((one) => (one.kind === 'message' ? `${one.connectorId}:${one.senderId}:${one.text ?? ''}` : one.kind))).toEqual(['ig-sim:u1:hi']);
    await host.close();
  });
});

describe('publishing', () => {
  /** A fake Graph API for a publish: the limit, the container, its status and the post. */
  const publishGraph = (over: { used?: number; statuses?: string[]; latest?: Record<string, unknown>[] } = {}) => {
    const statuses = [...(over.statuses ?? ['IN_PROGRESS', 'FINISHED'])];
    let containers = 0;
    return fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith('/content_publishing_limit')) return { data: [{ quota_usage: over.used ?? 1, config: { quota_total: 100, quota_duration: 86400 } }] };
      if (url.pathname.endsWith('/111/media') && call.method === 'POST') {
        containers += 1;
        return { id: `c${String(containers)}` };
      }
      if (url.pathname.endsWith('/111/media') || url.pathname.endsWith('/111/stories')) return { data: over.latest ?? [] };
      if (url.pathname.endsWith('/media_publish')) return { id: 'm1' };
      if (/\/c\d+$/.test(url.pathname)) return { status_code: statuses.length > 1 ? statuses.shift()! : statuses[0]! };
      if (url.pathname.endsWith('/m1')) return { id: 'm1', permalink: 'https://www.instagram.com/p/abc/' };
      return undefined;
    });
  };
  const live = { 'ig-a': { accountId: '111', appSecret: 's', verifyToken: 'vt', token: 'tok-a', publicUrl: 'https://ahpd.example' } };

  it('publishes an image: the container, its status, media_publish and the event', async () => {
    const graph = publishGraph();
    const { host, adapter, connector, fired } = await daemon(live, { fetch: graph.fetch });
    const out = await adapter.run!(connector('ig-a'), 'publish_media', { kind: 'image', url: 'https://cdn.example/photo.jpg', caption: 'Hello' }) as Record<string, unknown>;
    expect(out).toMatchObject({ state: 'published', mediaId: 'm1', permalink: 'https://www.instagram.com/p/abc/', caption: 'Hello' });
    const container = graph.calls.find((one) => one.method === 'POST' && one.url.includes('/111/media?'))!;
    expect(new URL(container.url).searchParams.get('image_url')).toBe('https://cdn.example/photo.jpg');
    expect(graph.calls.filter((one) => one.url.includes('media_publish'))).toHaveLength(1);
    expect(fired.find((one) => one.event === 'publication_published')?.data).toMatchObject({ connector: 'ig-a', mediaId: 'm1', permalink: 'https://www.instagram.com/p/abc/' });
    expect(await adapter.run!(connector('ig-a'), 'list_publications', { state: 'published' })).toMatchObject({ items: [{ id: out['id'], state: 'published' }] });
    await host.close();
  });

  it('answers quota_exhausted when no post is left, and reads the limit', async () => {
    const graph = publishGraph({ used: 100 });
    const { host, adapter, connector } = await daemon(live, { fetch: graph.fetch });
    await expect(adapter.run!(connector('ig-a'), 'publish_media', { kind: 'image', url: 'https://cdn.example/photo.jpg' })).rejects.toThrow(/^quota_exhausted: /);
    expect(await adapter.run!(connector('ig-a'), 'get_publishing_limit', {})).toEqual({ used: 100, total: 100, left: 0, window: '24 hours' });
    await host.close();
  });

  it('refuses an image that is not JPEG, and a file outside the session attachments', async () => {
    const files = mkdtempSync(join(tmpdir(), 'ahpd-ig-files-'));
    const outside = mkdtempSync(join(tmpdir(), 'ahpd-ig-out-'));
    writeFileSync(join(files, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(outside, 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    const { host, adapter, connector } = await daemon(live, { fetch: publishGraph().fetch });
    await expect(adapter.run!(connector('ig-a'), 'publish_media', { kind: 'image', url: 'https://cdn.example/shot.png' })).rejects.toThrow(/^media_rejected: .*JPEG/);
    await expect(adapter.run!(connector('ig-a'), 'publish_media', { kind: 'image', path: 'shot.png' }, { files })).rejects.toThrow(/^media_rejected: /);
    await expect(adapter.run!(connector('ig-a'), 'publish_media', { kind: 'image', path: join(outside, 'photo.jpg') }, { files })).rejects.toThrow(/^files_refused: /);
    await expect(adapter.run!(connector('ig-a'), 'publish_media', { kind: 'image', path: 'photo.jpg' }, {})).rejects.toThrow(/^files_refused: /);
    await host.close();
  });

  it('serves a session file to Meta under a token, and ends it once the post is published', async () => {
    const files = mkdtempSync(join(tmpdir(), 'ahpd-ig-files-'));
    writeFileSync(join(files, 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    let served: Response | undefined;
    let route: ((request: Request) => Promise<Response>) | undefined;
    const graph = publishGraph();
    const fetch: FetchLike = async (input, init) => {
      const url = new URL(String(input));
      // Meta fetches the image when the container is made.
      if (url.pathname.endsWith('/111/media') && init?.method === 'POST') served = await route!(new Request(url.searchParams.get('image_url')!));
      return await graph.fetch(input, init);
    };
    const made = await daemon(live, { fetch });
    route = made.route;
    await made.adapter.run!(made.connector('ig-a'), 'publish_media', { kind: 'image', path: 'photo.jpg' }, { files });
    expect(served?.status).toBe(200);
    expect(served?.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await served!.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    const container = graph.calls.find((one) => one.method === 'POST' && one.url.includes('/111/media?'))!;
    const imageUrl = new URL(container.url).searchParams.get('image_url')!;
    expect(imageUrl).toMatch(/^https:\/\/ahpd\.example\/plugins\/instagram\/media\/[\w-]{32}$/);
    expect((await made.route(new Request(imageUrl))).status).toBe(404);
    expect(JSON.stringify(await made.adapter.run!(made.connector('ig-a'), 'list_publications', {}))).not.toContain(imageUrl.split('/').at(-1)!);
    await made.host.close();
  });

  it('serves a message file for an hour, then forgets it', async () => {
    const files = mkdtempSync(join(tmpdir(), 'ahpd-ig-files-'));
    writeFileSync(join(files, 'menu.pdf'), '%PDF-1.4');
    let clock = 1_000_000_000_000;
    const graph = fakeGraph((call) => (call.url.includes('/messages') ? { message_id: 'mid.f1' } : undefined));
    const { host, adapter, connector, route } = await daemon(live, { fetch: graph.fetch, now: () => clock });
    await adapter.run!(connector('ig-a'), 'send_media', { to: 'u1', media: 'document', paths: ['menu.pdf'] }, { files });
    const sent = JSON.parse(graph.calls.find((one) => one.url.includes('/messages'))!.body!) as { message: { attachment: { type: string; payload: { url: string } } } };
    expect(sent.message.attachment.type).toBe('file');
    const url = sent.message.attachment.payload.url;
    expect((await route(new Request(url))).status).toBe(200);
    clock += 2 * 3_600_000;
    expect((await route(new Request(url))).status).toBe(404);
    await host.close();
  });

  it('answers HEAD on a served file from its size, and streams GET from disk', async () => {
    const files = mkdtempSync(join(tmpdir(), 'ahpd-ig-files-'));
    const bytes = new Uint8Array(300 * 1024).map((_, i) => i % 251);
    writeFileSync(join(files, 'clip.mp4'), bytes);
    const graph = fakeGraph((call) => (call.url.includes('/messages') ? { message_id: 'mid.h1' } : undefined));
    const { host, adapter, connector, route } = await daemon(live, { fetch: graph.fetch });
    await adapter.run!(connector('ig-a'), 'send_media', { to: 'u1', media: 'video', paths: ['clip.mp4'] }, { files });
    const url = (JSON.parse(graph.calls.find((one) => one.url.includes('/messages'))!.body!) as { message: { attachment: { payload: { url: string } } } }).message.attachment.payload.url;

    const got = await route(new Request(url));
    expect(got.headers.get('content-length')).toBe(String(bytes.byteLength));
    expect(got.headers.get('content-type')).toBe('video/mp4');
    const chunks: Uint8Array[] = [];
    const reader = got.body!.getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    // A stream from disk comes in chunks of 64 KiB, where a file read whole would come as one.
    expect(chunks.length).toBeGreaterThan(1);
    expect(Buffer.concat(chunks)).toEqual(Buffer.from(bytes));

    // HEAD reads only the size: a file nobody may read still answers it.
    chmodSync(join(files, 'clip.mp4'), 0o000);
    const head = await route(new Request(url, { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(bytes.byteLength));
    expect(head.body).toBeNull();
    chmodSync(join(files, 'clip.mp4'), 0o600);
    await host.close();
  });

  it('goes on with a video Meta is still processing, and fails it after 24 hours', async () => {
    const graph = publishGraph({ statuses: ['IN_PROGRESS'] });
    const { host, adapter, connector, fired, settle } = await daemon(live, { fetch: graph.fetch });
    const out = await adapter.run!(connector('ig-a'), 'publish_media', { kind: 'reel', url: 'https://cdn.example/clip.mp4', caption: 'Clip' }) as Record<string, unknown>;
    expect(out).toMatchObject({ state: 'publishing', note: expect.stringContaining('still processing') });
    const container = graph.calls.find((one) => one.method === 'POST' && one.url.includes('/111/media?'))!;
    expect(new URL(container.url).searchParams.get('media_type')).toBe('REELS');
    for (let i = 0; i < 400 && !fired.some((one) => one.event === 'publication_failed'); i += 1) await settle();
    expect(fired.find((one) => one.event === 'publication_failed')?.data).toMatchObject({ jobId: out['id'], error: expect.stringContaining('24 hours') });
    expect(graph.calls.filter((one) => one.url.includes('media_publish'))).toHaveLength(0);
    await host.close();
  });

  it('after a restart, finds a container Meta published already, and publishes a finished one once', async () => {
    const records = memoryRecords();
    const collection = await records.collection('instagram-publications');
    const at = new Date(1_766_000_000_000).toISOString();
    const job = (id: string, containerId: string) => ({
      id, connectorId: 'ig-a', kind: 'image', caption: id, media: [{ media: 'image', url: 'https://cdn.example/a.jpg' }], options: {},
      state: 'publishing', containerId, createdAt: at, updatedAt: at, mediaExpiresAt: 1_766_000_000_000 + 86_400_000,
    });
    await collection.put(job('pdone', 'c7'));
    await collection.put(job('pready', 'c8'));
    const graph = fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith('/c7')) return { status_code: 'PUBLISHED' };
      if (url.pathname.endsWith('/c8')) return { status_code: 'FINISHED' };
      if (url.pathname.endsWith('/111/media')) return { data: [{ id: 'm7', caption: 'pdone', permalink: 'https://www.instagram.com/p/m7/', timestamp: at }] };
      if (url.pathname.endsWith('/media_publish')) return { id: 'm8' };
      return undefined;
    });
    const { host, fired, settle } = await daemon(live, { fetch: graph.fetch, now: () => 1_766_000_100_000 }, records);
    for (let i = 0; i < 50 && fired.filter((one) => one.event === 'publication_published').length < 2; i += 1) await settle();
    const published = fired.filter((one) => one.event === 'publication_published').map((one) => one.data);
    expect(published).toEqual(expect.arrayContaining([
      expect.objectContaining({ jobId: 'pdone', mediaId: 'm7', permalink: 'https://www.instagram.com/p/m7/' }),
      expect.objectContaining({ jobId: 'pready', mediaId: 'm8' }),
    ]));
    const publishes = graph.calls.filter((one) => one.url.includes('media_publish'));
    expect(publishes).toHaveLength(1);
    expect(new URL(publishes[0]!.url).searchParams.get('creation_id')).toBe('c8');
    expect(await collection.get('pdone')).toMatchObject({ state: 'published', mediaId: 'm7' });
    await host.close();
  });
});

describe('effects, setups and Facebook Login extras', () => {
  const fb = { 'ig-f': { login: 'facebook', pageId: 'page-1', accountId: '111', appSecret: 's', verifyToken: 'vt', token: 'tok-f' } };

  it('says each action effect, and which actions each setup runs', async () => {
    const { host, adapter, connector } = await daemon({ ...fb, 'ig-a': { accountId: '222', appSecret: 's', verifyToken: 'vt', token: 't', simulate: true } }, { fetch: fakeGraph(() => undefined).fetch });
    const effect = (name: string) => adapter.capabilities.find((one) => one.name === name)?.effect;
    expect([effect('list_comments'), effect('send_message'), effect('delete_comment'), effect('delete_media'), effect('publish_media')]).toEqual(['read', 'write', 'destructive', 'destructive', 'write']);
    expect(adapter.capabilities.filter((one) => one.type === 'action').every((one) => one.effect !== undefined)).toBe(true);
    const onIg = adapter.actions!(connector('ig-a'))!;
    const onFb = adapter.actions!(connector('ig-f'))!;
    expect(onIg).toContain('set_ice_breakers');
    expect(onIg).not.toContain('delete_media');
    expect(onFb).toEqual(expect.arrayContaining(['delete_media', 'like', 'search_hashtag', 'discover_business', 'list_live_media', 'publish_media']));
    await expect(adapter.run!(connector('ig-a'), 'delete_media', { mediaId: 'm1' })).rejects.toThrow(/^unsupported: delete_media needs Facebook Login/);
    await host.close();
  });

  it('names the ids a call touched for the audit, and never the text', async () => {
    const { host, adapter, connector } = await daemon({ 'ig-a': { accountId: '111', appSecret: 's', verifyToken: 'vt', token: 't', simulate: true } });
    const touched: string[] = [];
    await adapter.run!(connector('ig-a'), 'reply_to_comment', { commentId: 'c42', text: 'secret words' }, { target: (...ids) => { touched.push(...ids); } });
    expect(touched).toContain('c42');
    expect(touched.join(' ')).not.toContain('secret words');
    await host.close();
  });

  it('deletes media, likes, searches a hashtag once and discovers a business on Facebook Login', async () => {
    const graph = fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith('/ig_hashtag_search')) return { data: [{ id: 'h1' }] };
      if (url.pathname.endsWith('/h1/top_media')) return { data: [{ id: 'x1' }] };
      if (url.searchParams.get('fields')?.startsWith('business_discovery')) return { business_discovery: { id: '9', username: 'other', media: { data: [{ id: 'y1' }] } }, id: '111' };
      return undefined;
    });
    const { host, adapter, connector } = await daemon(fb, { fetch: graph.fetch });
    await adapter.run!(connector('ig-f'), 'delete_media', { mediaId: 'm1' });
    expect(graph.calls.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(graph.calls.at(-1)!.url).toMatch(/^https:\/\/graph\.facebook\.com\/v27\.0\/m1/);
    await adapter.run!(connector('ig-f'), 'like', { commentId: 'c1' });
    expect(graph.calls.at(-1)!.url).toContain('/111/likes?comment_id=c1');
    await adapter.run!(connector('ig-f'), 'like', { mediaId: 'm2', unlike: true });
    expect(graph.calls.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(await adapter.run!(connector('ig-f'), 'search_hashtag', { hashtag: '#Coffee' })).toMatchObject({ hashtagId: 'h1', items: [{ id: 'x1' }] });
    await adapter.run!(connector('ig-f'), 'search_hashtag', { hashtag: 'coffee', order: 'top' });
    expect(graph.calls.filter((one) => one.url.includes('ig_hashtag_search'))).toHaveLength(1);
    expect(await adapter.run!(connector('ig-f'), 'discover_business', { username: '@other' })).toMatchObject({ username: 'other', media: { items: [{ id: 'y1' }] } });
    await expect(adapter.run!(connector('ig-f'), 'discover_business', { username: 'a}b' })).rejects.toThrow('username');
    await host.close();
  });

  it('sets ice breakers, and sends with the HUMAN_AGENT tag only for a person', async () => {
    const graph = fakeGraph((call) => (call.url.includes('/messages') ? { message_id: 'mid.h1' } : undefined));
    const { host, adapter, connector } = await daemon({ 'ig-a': { accountId: '111', appSecret: 's', verifyToken: 'vt', token: 't' } }, { fetch: graph.fetch });
    await adapter.run!(connector('ig-a'), 'set_ice_breakers', { questions: [{ question: 'Opening hours?', key: 'hours' }] });
    const set = graph.calls.at(-1)!;
    expect(set.url).toContain('/me/messenger_profile');
    expect(JSON.parse(set.body!)).toMatchObject({ platform: 'instagram', ice_breakers: [{ locale: 'default', call_to_actions: [{ question: 'Opening hours?', payload: 'hours' }] }] });
    await expect(adapter.run!(connector('ig-a'), 'set_ice_breakers', { questions: Array.from({ length: 5 }, (_, i) => ({ question: `q${i}`, key: `k${i}` })) })).rejects.toThrow('unsupported');

    await adapter.run!(connector('ig-a'), 'send_message', { to: 'u1', text: 'Sorry for the wait', humanAgent: true }, { caller: { via: 'session', person: 'ana' } });
    expect(JSON.parse(graph.calls.at(-1)!.body!)).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT', message: { text: 'Sorry for the wait' } });
    await expect(adapter.run!(connector('ig-a'), 'send_message', { to: 'u1', text: 'x', humanAgent: true }, { caller: { via: 'automation' } })).rejects.toThrow(/^unsupported: the HUMAN_AGENT tag/);
    await host.close();
  });

  it('uploads a local video to a resumable container on Facebook Login', async () => {
    const files = mkdtempSync(join(tmpdir(), 'ahpd-ig-files-'));
    writeFileSync(join(files, 'clip.mp4'), Buffer.from('video-bytes'));
    const graph = fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.hostname === 'rupload.facebook.com') return { success: true, message: 'Upload successful.' };
      if (url.pathname.endsWith('/content_publishing_limit')) return { data: [{ quota_usage: 0, config: { quota_total: 100 } }] };
      if (url.pathname.endsWith('/111/media') && call.method === 'POST') return { id: 'cv1' };
      if (url.pathname.endsWith('/cv1')) return { status_code: 'FINISHED' };
      if (url.pathname.endsWith('/media_publish')) return { id: 'mv1' };
      return undefined;
    });
    const { host, adapter, connector } = await daemon(fb, { fetch: graph.fetch });
    const out = await adapter.run!(connector('ig-f'), 'publish_media', { kind: 'reel', path: 'clip.mp4', caption: 'Reel' }, { files, caller: { via: 'session', person: 'ana' } });
    expect(out).toMatchObject({ state: 'published', mediaId: 'mv1' });
    const container = new URL(graph.calls.find((one) => one.method === 'POST' && one.url.includes('/111/media?'))!.url);
    expect(container.searchParams.get('upload_type')).toBe('resumable');
    expect(container.searchParams.get('video_url')).toBeNull();
    const upload = graph.calls.find((one) => one.url.startsWith('https://rupload.facebook.com/ig-api-upload/v27.0/cv1'))!;
    expect(upload.auth).toBe('OAuth tok-f');
    await host.close();
  });
});

describe('Unified Login', () => {
  /** A fake Graph API of a system user token that reaches one account, `1784` (@shop), and no Page. */
  const unifiedGraph = (accounts: Record<string, unknown>[] = [{ id: '1784', username: 'shop' }], appId = '900') => fakeGraph((call) => {
    const url = new URL(call.url);
    if (url.pathname.endsWith('/app')) return { id: appId, name: 'Shop App' };
    if (url.pathname.endsWith('/me/assigned_instagram_accounts')) return { data: accounts, paging: { cursors: { before: 'a', after: 'b' } } };
    if (url.pathname.endsWith('/me/accounts')) return { data: [] };
    if (url.pathname.endsWith('/me/permissions')) return { data: [{ permission: 'instagram_basic', status: 'granted' }] };
    if (url.pathname.endsWith('/1784') && call.method === 'GET') return { id: '1784', username: 'shop', followers_count: 3, media_count: 1 };
    if (url.pathname.endsWith('/1784/subscribed_apps') && call.method === 'GET') return { data: [{ id: appId, subscribed_fields: ['messages', 'comments'] }] };
    if (url.pathname.endsWith('/1784/messages')) return { recipient_id: 'igsid-1', message_id: 'mid.u1' };
    if (url.pathname.endsWith('/1784/conversations')) return { data: [] };
    if (url.pathname.endsWith('/1784/content_publishing_limit')) return { data: [{ quota_usage: 0, config: { quota_total: 100 } }] };
    return undefined;
  });
  const unified = (over: Record<string, unknown> = {}) => ({ login: 'unified', token: 'EAAunified', appId: '900', appSecret: 's-u', verifyToken: 'vt', ...over });

  it('finds the one account the system user reaches, on graph.facebook.com, with no Page and no token exchange', async () => {
    const graph = unifiedGraph();
    const { host, adapter, connector } = await daemon({ 'ig-u': unified() }, { fetch: graph.fetch });
    const result = await adapter.check!(connector('ig-u'));
    expect(result).toMatchObject({ result: 'ok', message: expect.stringContaining('@shop on Unified Login') });
    expect(result.message).not.toContain('EAAunified');
    expect(graph.calls.every((one) => one.url.startsWith('https://graph.facebook.com/v27.0/'))).toBe(true);
    expect(graph.calls.map((one) => new URL(one.url).pathname)).toEqual(expect.arrayContaining([
      '/v27.0/app', '/v27.0/me/assigned_instagram_accounts', '/v27.0/1784/subscribed_apps',
    ]));
    expect(graph.calls.some((one) => /access_token|\/accounts$/.test(new URL(one.url).pathname))).toBe(false);
    expect(new URL(graph.calls.find((one) => one.url.includes('assigned_instagram_accounts'))!.url).searchParams.get('fields')).toBe('id,username');
    expect(await adapter.run!(connector('ig-u'), 'get_account', {})).toMatchObject({ setup: 'unified', profile: { id: '1784' } });
    await host.close();
  });

  it('asks for accountId when the token reaches several accounts, and says when it reaches none', async () => {
    const many = await daemon({ 'ig-u': unified() }, { fetch: unifiedGraph([{ id: '1', username: 'one' }, { id: '2', username: 'two' }]).fetch });
    expect(await many.adapter.check!(many.connector('ig-u'))).toMatchObject({ result: 'failed', message: expect.stringMatching(/set accountId to one of: @one \(1\), @two \(2\)/) });
    await many.host.close();
    const none = await daemon({ 'ig-u': unified() }, { fetch: unifiedGraph([]).fetch });
    expect(await none.adapter.check!(none.connector('ig-u'))).toMatchObject({ result: 'failed', message: expect.stringContaining('reaches no Instagram account') });
    await none.host.close();
    const named = unifiedGraph([{ id: '1', username: 'one' }, { id: '2', username: 'two' }]);
    const set = await daemon({ 'ig-u': unified({ accountId: '1784' }) }, { fetch: named.fetch });
    expect(await set.adapter.check!(set.connector('ig-u'))).toMatchObject({ result: 'ok', message: expect.stringContaining('@shop') });
    expect(named.calls.some((one) => one.url.includes('assigned_instagram_accounts'))).toBe(false);
    await set.host.close();
  });

  it('messages, lists, publishes and sets ice breakers on the account id, and subscribes it on open', async () => {
    const graph = unifiedGraph();
    const { host, adapter, connector, driver, settle } = await daemon({ 'ig-u': unified({ accountId: '1784' }) }, { fetch: graph.fetch });
    await settle();
    const subscribe = graph.calls.find((one) => one.method === 'POST' && one.url.includes('/subscribed_apps'))!;
    expect(new URL(subscribe.url).pathname).toBe('/v27.0/1784/subscribed_apps');
    expect(new URL(subscribe.url).searchParams.get('subscribed_fields')).toContain('comments');
    expect((await driver.send('ig-u', { chatId: 'igsid-1' }, { kind: 'text', text: 'hi' })).externalId).toBe('mid.u1');
    expect(graph.calls.at(-1)!.url).toBe('https://graph.facebook.com/v27.0/1784/messages');
    await adapter.run!(connector('ig-u'), 'send_private_reply', { commentId: 'c1', text: 'see inbox' });
    expect(graph.calls.at(-1)!.url).toBe('https://graph.facebook.com/v27.0/1784/messages');
    await adapter.run!(connector('ig-u'), 'list_conversations', {});
    const listed = new URL(graph.calls.at(-1)!.url);
    expect([listed.pathname, listed.searchParams.get('platform')]).toEqual(['/v27.0/1784/conversations', 'instagram']);
    expect(await adapter.run!(connector('ig-u'), 'get_publishing_limit', {})).toBeDefined();
    expect(graph.calls.at(-1)!.url).toMatch(/^https:\/\/graph\.facebook\.com\/v27\.0\/1784\/content_publishing_limit/);
    await adapter.run!(connector('ig-u'), 'list_comments', { mediaId: 'm1' });
    expect(graph.calls.at(-1)!.url).toMatch(/^https:\/\/graph\.facebook\.com\/v27\.0\/m1\/comments/);
    await adapter.run!(connector('ig-u'), 'set_ice_breakers', { questions: [{ question: 'Hours?', key: 'hours' }] });
    expect(graph.calls.at(-1)!.url).toBe('https://graph.facebook.com/v27.0/1784/messenger_profile');
    expect(graph.calls.every((one) => one.auth === 'Bearer EAAunified')).toBe(true);
    await host.close();
  });

  it('never refreshes the token nor fires token_expiring', async () => {
    let clock = 1_000_000_000_000;
    const graph = unifiedGraph();
    const { host, settle, fired, written } = await daemon({ 'ig-u': unified({ accountId: '1784' }) }, { fetch: graph.fetch, now: () => clock, refreshEveryMs: 5 });
    await settle();
    clock += 90 * 86_400_000;
    await new Promise((resolve) => setTimeout(resolve, 30));
    await settle();
    expect(written).toEqual([]);
    expect(fired.filter((one) => one.event === 'token_expiring')).toEqual([]);
    expect(graph.calls.some((one) => one.url.includes('access_token'))).toBe(false);
    await host.close();
  });

  it('serves what Instagram Login serves, and not the Facebook Login extras', async () => {
    const { host, adapter, connector } = await daemon({
      'ig-u': unified({ accountId: '1784', simulate: true }),
      'ig-a': { accountId: '222', appSecret: 's', verifyToken: 'vt', token: 't', simulate: true },
    });
    const onUnified = adapter.actions!(connector('ig-u'))!;
    expect(onUnified).toEqual(expect.arrayContaining([...adapter.actions!(connector('ig-a'))!]));
    for (const fbOnly of ['delete_media', 'like', 'search_hashtag', 'discover_business', 'list_live_media']) expect(onUnified).not.toContain(fbOnly);
    await expect(adapter.run!(connector('ig-u'), 'like', { mediaId: 'm1' })).rejects.toThrow(/^unsupported: like needs Facebook Login .*; this connector uses Unified Login$/);
    await host.close();
  });

  it('takes a webhook entry keyed by the account id, signed with the Meta app secret', async () => {
    const { host, post, settle, ingested } = await daemon({ 'ig-u': unified({ accountId: '1784' }) }, { fetch: unifiedGraph().fetch });
    const body = JSON.stringify({ object: 'instagram', entry: [messageEntry('1784', 'mid.w1')] });
    expect((await post(body, sign(body, 'other-secret'))).status).toBe(401);
    expect(await (await post(body, sign(body, 's-u'))).json()).toMatchObject({ received: 1 });
    await settle();
    expect(ingested).toEqual([expect.objectContaining({ kind: 'message', connectorId: 'ig-u', externalId: 'mid.w1', chatId: 'igsid-1' })]);
    await host.close();
  });

  it('keeps a saved connector with no login on Instagram Login, while a new form starts on Unified Login', () => {
    expect(loginOf({})).toBe('instagram');
    expect(loginOf({ login: 'something-else' })).toBe('instagram');
    expect(loginOf({ login: 'unified' })).toBe('unified');
    expect(configOf({ id: 'old', adapter: 'instagram', owner: 'host', config: { token: 't' } }, 'v27.0').login).toBe('instagram');
    expect((INSTAGRAM_SCHEMA['properties'] as Record<string, Record<string, unknown>>)['login']).toMatchObject({ default: 'unified', enum: ['unified', 'instagram', 'facebook'] });
  });
});

describe('a check of the wrong setup', () => {
  it('says a Facebook-side token does not serve Instagram Login, and an Instagram token does not serve the others, with no call', async () => {
    const graph = fakeGraph(() => undefined);
    const { host, adapter, connector } = await daemon({
      'ig-a': { login: 'instagram', token: 'EAAsecretvalue', appSecret: 's', verifyToken: 'vt' },
      'ig-u': { login: 'unified', token: 'IGAAsecretvalue', appSecret: 's', verifyToken: 'vt' },
      'ig-f': { login: 'facebook', pageId: 'p1', token: 'IGAAothervalue', appSecret: 's', verifyToken: 'vt' },
    }, { fetch: graph.fetch });
    const before = graph.calls.length;
    const onIg = await adapter.check!(connector('ig-a'));
    expect(onIg).toMatchObject({ result: 'failed', message: expect.stringContaining('Facebook-side token (EAA...)') });
    expect(onIg.message).toContain('use login unified, or facebook with a Page');
    expect(await adapter.check!(connector('ig-u'))).toMatchObject({ result: 'failed', message: expect.stringContaining('Instagram Login token (IG...)') });
    expect(await adapter.check!(connector('ig-f'))).toMatchObject({ result: 'failed', message: expect.stringContaining('use login instagram') });
    expect(graph.calls.length).toBe(before);
    expect(JSON.stringify([onIg])).not.toContain('secretvalue');
    await host.close();
  });

  it('says the app id does not match the token\'s app, without the token', async () => {
    const graph = fakeGraph((call) => (new URL(call.url).pathname.endsWith('/app') ? { id: '555', name: 'Another App' } : undefined));
    const { host, adapter, connector } = await daemon({ 'ig-u': { login: 'unified', token: 'EAAtokvalue', appId: '900', appSecret: 's', verifyToken: 'vt' } }, { fetch: graph.fetch });
    const result = await adapter.check!(connector('ig-u'));
    expect(result).toMatchObject({ result: 'failed', message: expect.stringContaining("The app id 900 does not match the token's app 555 (Another App)") });
    expect(result.message).not.toContain('EAAtokvalue');
    await host.close();
  });

  it('says a Facebook Login token reaches no Page, or names the Pages it reaches', async () => {
    const none = await daemon({ 'ig-f': { login: 'facebook', token: 'EAAx', appSecret: 's', verifyToken: 'vt' } }, { fetch: fakeGraph((call) => (call.url.includes('/me/accounts') ? { data: [] } : undefined)).fetch });
    expect(await none.adapter.check!(none.connector('ig-f'))).toMatchObject({ result: 'failed', message: expect.stringContaining('The token reaches no Page') });
    await none.host.close();
    const some = await daemon({ 'ig-f': { login: 'facebook', token: 'EAAx', appSecret: 's', verifyToken: 'vt' } }, { fetch: fakeGraph((call) => (call.url.includes('/me/accounts') ? { data: [{ id: 'p1', name: 'Shop Page' }] } : undefined)).fetch });
    expect(await some.adapter.check!(some.connector('ig-f'))).toMatchObject({ result: 'failed', message: 'A Facebook Login connector needs pageId; the token reaches the Pages p1 (Shop Page)' });
    await some.host.close();
  });
});

/*
 * One outbound message in its two id forms, from a live Unified Login test on 2026-12-26,
 * both whole as Meta sent them: the webhook echo's `mid` and the send answer's `message_id`,
 * which is also the id the conversations API lists. A reaction naming the `new_` form was
 * taken that day; the webhook form was refused as "invalid or deleted".
 */
const IG_ACCOUNT = '17841414788325388';
const ECHO_MID = 'aWdfZAG1faXRlbToxOklHTWVzc2FnZAUlEOjE3ODQxNDE0Nzg4MzI1Mzg4OjM0MDI4MjM2Njg0MTcxMDMwMTI0NDI1OTkzMjc0OTI1MjYwNTI5ODozMzE3MzI1NzEzOTIyNzYyNDIwNzc0Mzc5Mjg1NDMzNTQ4OAZDZD';
const SEND_MID = 'bmV3X2lnX2RtX2l0ZAW06MTpJR01lc3NhZA2VJRDoxNzg0MTQxNDc4ODMyNTM4ODozNDAyODIzNjY4NDE3MTAzMDEyNDQyNTk5MzI3NDkyNTI2MDUyOTg6MzMxNzMyNTcxMzkyMjc2MjQyMDc3NDM3OTI4NTQzMzU0ODgZD';
const ITEM = `ig_dm_item:1:IGMessageID:${IG_ACCOUNT}:340282366841710301244259932749252605298:33173257139227624207743792854335488`;

describe('the two forms of a message id', () => {
  it('decodes Meta\'s base64, where ZA stands for Z and ZD for =, and finds one key for both forms', () => {
    expect(decodeMetaBase64(ECHO_MID)).toBe(ITEM);
    expect(decodeMetaBase64(SEND_MID)).toBe(`new_${ITEM}`);
    expect(canonicalMid(ECHO_MID)).toBe(ITEM);
    expect(canonicalMid(SEND_MID)).toBe(ITEM);
    expect(webhookMid(SEND_MID)).toBe(ECHO_MID);
    expect(webhookMid(ECHO_MID)).toBe(ECHO_MID);
    expect(targetMid(ECHO_MID)).toBe(SEND_MID);
    expect(targetMid(SEND_MID)).toBe(SEND_MID);
  });

  it('keeps an id that is not that form as it came', () => {
    for (const raw of ['mid.own', 'm_abc123', 'aGVsbG8gd29ybGQ', 'aWdfZG1faXRlbTox', '', 'ZZ']) {
      expect(canonicalMid(raw)).toBe(raw);
      expect(webhookMid(raw)).toBe(raw);
      expect(targetMid(raw)).toBe(raw);
    }
    // Standard base64 of the item, with a bare Z, is not Meta's form.
    const standard = Buffer.from(ITEM).toString('base64');
    expect(decodeMetaBase64(standard)).toBeUndefined();
  });

  it('answers a reply with the webhook form of the message it answers', () => {
    expect(buildMessageBody({ chatId: 'u1' }, { kind: 'text', text: 'ok', replyTo: SEND_MID })).toMatchObject({ reply_to: { mid: ECHO_MID } });
    expect(buildMessageBody({ chatId: 'u1' }, { kind: 'text', text: 'ok', replyTo: ECHO_MID })).toMatchObject({ reply_to: { mid: ECHO_MID } });
    expect(buildMessageBody({ chatId: 'u1' }, { kind: 'text', text: 'ok', replyTo: 'm_x' })).toMatchObject({ reply_to: { mid: 'm_x' } });
  });
});

describe('the echo of a message ahpd sent', () => {
  const unified = { 'ig-u': { login: 'unified', accountId: IG_ACCOUNT, token: 'EAAtok', appSecret: 's-u', verifyToken: 'vt', echoTakeover: true } };

  /** A fake Graph whose message sends answer only when the test lets them. */
  const heldGraph = () => {
    const calls: Call[] = [];
    const waiting: (() => void)[] = [];
    let answers = [SEND_MID];
    const fetch: FetchLike = async (input, init) => {
      const call: Call = { url: String(input), method: init?.method ?? 'GET', auth: null, ...(typeof init?.body === 'string' ? { body: init.body } : {}) };
      calls.push(call);
      if (call.method === 'POST' && new URL(call.url).pathname.endsWith(`/${IG_ACCOUNT}/messages`) && call.body?.includes('"message"') === true) {
        await new Promise<void>((resolve) => { waiting.push(resolve); });
        const id = answers.shift() ?? 'm_next';
        return new Response(JSON.stringify({ recipient_id: 'igsid-1', message_id: id }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };
    return {
      fetch, calls,
      answerWith: (ids: string[]) => { answers = ids; },
      release: () => { for (const one of waiting.splice(0)) one(); },
      pending: () => waiting.length,
    };
  };

  const echoOf = (mid: string, text: string) => JSON.stringify({
    object: 'instagram',
    entry: [{ id: IG_ACCOUNT, time: 1_766_000_000_000, messaging: [{ sender: { id: IG_ACCOUNT }, recipient: { id: 'igsid-1' }, timestamp: 1_766_000_000_000, message: { mid, text, is_echo: true } }] }],
  });

  it('waits for a send the echo came before, keeps one message with the webhook id, and takes nothing over', async () => {
    const graph = heldGraph();
    const made = await daemon(unified, { fetch: graph.fetch });
    expect(await made.adapter.check!(made.connector('ig-u'))).toMatchObject({ result: 'ok' });
    const sending = made.driver.send('ig-u', { chatId: 'igsid-1' }, { kind: 'text', text: 'from ahpw' });
    for (let i = 0; i < 50 && graph.pending() === 0; i += 1) await made.settle();
    expect(graph.pending()).toBe(1);

    const body = echoOf(ECHO_MID, 'from ahpw');
    expect((await made.post(body, sign(body, 's-u'))).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(made.ingested).toHaveLength(0);

    graph.release();
    const sent = await sending;
    expect(sent.externalId).toBe(ECHO_MID);
    await made.settle();
    expect(made.ingested.filter((one) => one.kind === 'echo')).toHaveLength(0);
    const kept = (await (await made.records.collection('instagram-messages')).list()).map((row) => row['data'] as Record<string, unknown>);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ externalId: ECHO_MID, sentAs: SEND_MID, direction: 'outbound', text: 'from ahpw' });
    await made.host.close();
  });

  it('drops the echo of a send that answered first, though the ids differ in form', async () => {
    const graph = heldGraph();
    const made = await daemon(unified, { fetch: graph.fetch });
    await made.adapter.check!(made.connector('ig-u'));
    const sending = made.driver.send('ig-u', { chatId: 'igsid-1' }, { kind: 'text', text: 'first' });
    for (let i = 0; i < 50 && graph.pending() === 0; i += 1) await made.settle();
    graph.release();
    expect((await sending).externalId).toBe(ECHO_MID);
    const body = echoOf(ECHO_MID, 'first');
    await made.post(body, sign(body, 's-u'));
    await made.settle();
    expect(made.ingested).toHaveLength(0);
    await made.host.close();
  });

  it('still takes an echo from the Instagram app over, also while a send is in flight', async () => {
    const graph = heldGraph();
    const made = await daemon(unified, { fetch: graph.fetch });
    await made.adapter.check!(made.connector('ig-u'));
    const sending = made.driver.send('ig-u', { chatId: 'igsid-1' }, { kind: 'text', text: 'from ahpw' });
    for (let i = 0; i < 50 && graph.pending() === 0; i += 1) await made.settle();
    const appMid = webhookMid(Buffer.from(`new_ig_dm_item:1:IGMessageID:${IG_ACCOUNT}:340282366841710301244259932749252605298:999`).toString('base64').replace(/Z/g, 'ZA').replace(/=/g, 'ZD'));
    const body = echoOf(appMid, 'from the phone');
    await made.post(body, sign(body, 's-u'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(made.ingested).toHaveLength(0);
    graph.release();
    await sending;
    await made.settle();
    const echoes = made.ingested.filter((one) => one.kind === 'echo');
    expect(echoes).toHaveLength(1);
    expect(echoes[0]).toMatchObject({ externalId: appMid, takeover: true, senderName: 'Instagram app', text: 'from the phone' });
    await made.host.close();
  });

  it('takes the echo as the app\'s when the send does not answer in time', async () => {
    const graph = heldGraph();
    const made = await daemon(unified, { fetch: graph.fetch, echoWaitMs: 5 });
    await made.adapter.check!(made.connector('ig-u'));
    const sending = made.driver.send('ig-u', { chatId: 'igsid-1' }, { kind: 'text', text: 'slow' });
    for (let i = 0; i < 50 && graph.pending() === 0; i += 1) await made.settle();
    const body = echoOf(ECHO_MID, 'slow');
    await made.post(body, sign(body, 's-u'));
    for (let i = 0; i < 100 && made.ingested.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
    expect(made.ingested[0]).toMatchObject({ kind: 'echo', externalId: ECHO_MID, takeover: true });
    graph.release();
    await sending;
    await made.host.close();
  });

  it('reacts with the new_ id Meta takes and the picked emoji, and names its own message in a reaction back', async () => {
    const graph = heldGraph();
    const made = await daemon(unified, { fetch: graph.fetch });
    await made.adapter.check!(made.connector('ig-u'));
    const driver = made.driver as unknown as { react(connectorId: string, to: { chatId: string }, target: string, emoji: string): Promise<void> };
    // Messaging keeps the webhook form; the reaction names the new_ form either way.
    await driver.react('ig-u', { chatId: 'igsid-1' }, ECHO_MID, '😂');
    await driver.react('ig-u', { chatId: 'igsid-1' }, SEND_MID, '');
    await made.adapter.run!(made.connector('ig-u'), 'react_to_message', { to: 'igsid-1', messageId: ECHO_MID });
    const reactions = graph.calls.filter((one) => one.body?.includes('react') === true).map((one) => JSON.parse(one.body!) as Record<string, unknown>);
    expect(reactions).toEqual([
      { recipient: { id: 'igsid-1' }, sender_action: 'react', payload: { message_id: SEND_MID, reaction: '😂' } },
      { recipient: { id: 'igsid-1' }, sender_action: 'unreact', payload: { message_id: SEND_MID } },
      { recipient: { id: 'igsid-1' }, sender_action: 'react', payload: { message_id: SEND_MID, reaction: 'love' } },
    ]);

    const sending = made.driver.send('ig-u', { chatId: 'igsid-1' }, { kind: 'text', text: 'hi' });
    for (let i = 0; i < 50 && graph.pending() === 0; i += 1) await made.settle();
    graph.release();
    await sending;
    const back = JSON.stringify({
      object: 'instagram',
      entry: [{ id: IG_ACCOUNT, time: 2, messaging: [
        { sender: { id: 'igsid-1' }, recipient: { id: IG_ACCOUNT }, timestamp: 2, reaction: { mid: ECHO_MID, action: 'react', emoji: '❤' } },
        { sender: { id: 'igsid-1' }, recipient: { id: IG_ACCOUNT }, timestamp: 3, read: { mid: ECHO_MID } },
      ] }],
    });
    await made.post(back, sign(back, 's-u'));
    await made.settle();
    expect(made.ingested).toMatchObject([
      { kind: 'reaction', targetExternalId: ECHO_MID, emoji: '❤' },
      { kind: 'status', externalId: ECHO_MID, status: 'read' },
    ]);
    await made.host.close();
  });
});

describe('the account view', () => {
  /** A picture Meta's CDN serves: a few bytes of a JPEG. */
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const PICTURE_URL = 'https://scontent.cdninstagram.com/v/pic.jpg?oe=1';
  const cdn = (call: Call, bytes: Uint8Array = JPEG, type = 'image/jpeg'): Response | undefined =>
    call.url === PICTURE_URL ? new Response(bytes, { status: 200, headers: { 'content-type': type } }) : undefined;

  /** The views each connector's row carries, as a client that reads every connector gets them. */
  const viewsOf = async (host: Awaited<ReturnType<typeof daemon>>['host'], id: string): Promise<Record<string, { components: Record<string, unknown>; dataModel?: Record<string, unknown> }>> => {
    const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
    await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
    const sub = await conn.handle({ method: 'subscribe', params: { channel: 'x-ahpd-connectors://' } }) as {
      snapshot?: { state?: { records?: { id: string; record?: { views?: Record<string, { components: Record<string, unknown>; dataModel?: Record<string, unknown> }> } }[] } };
    };
    conn.close();
    return sub.snapshot?.state?.records?.find((one) => one.id === id)?.record?.views ?? {};
  };
  const accountOf = async (host: Awaited<ReturnType<typeof daemon>>['host'], id: string): Promise<Record<string, unknown>> =>
    (await viewsOf(host, id))['main']?.dataModel ?? {};
  /** What a client reading `uri` through the host gets. */
  const readOf = async (host: Awaited<ReturnType<typeof daemon>>['host'], uri: string): Promise<{ data: string; encoding: string; contentType?: string }> => {
    const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
    await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
    try {
      return await conn.handle({ method: 'resourceRead', params: { channel: 'ahp-root://', uri, encoding: 'base64' } }) as { data: string; encoding: string; contentType?: string };
    }
    finally {
      conn.close();
    }
  };

  it('shows an Instagram Login account read from graph.instagram.com, with its picture served by the host and no token on the CDN', async () => {
    const graph = fakeGraph((call) => {
      if (call.url.includes('/v27.0/me?')) {
        return { user_id: '1784', username: 'shop', name: 'The Shop', profile_picture_url: PICTURE_URL, followers_count: 12, follows_count: 3, media_count: 7, biography: 'We sell.', id: 'app-1' };
      }
      return cdn(call);
    });
    const { host, settle } = await daemon({ 'ig-a': { accountId: '1784', appId: '900', appSecret: 's', verifyToken: 'vt', token: 'IGtok' } }, { fetch: graph.fetch });
    await settle();
    const views = await viewsOf(host, 'ig-a');
    expect(Object.keys(views).sort()).toEqual(['main', 'webhook']);
    expect(views['main']?.components).toEqual(ACCOUNT_VIEW.components);
    const read = graph.calls.find((one) => one.url.includes('/me?'))!;
    expect(new URL(read.url).origin).toBe('https://graph.instagram.com');
    expect(new URL(read.url).searchParams.get('fields')).toBe('user_id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website');
    const data = await accountOf(host, 'ig-a');
    expect(data).toEqual({
      setup: 'Instagram Login',
      accountId: '1784',
      appId: '900',
      status: 'Read from Meta',
      // Meta's answer as it came, less the picture's URL: no `website` was sent, so none is shown.
      profile: { user_id: '1784', username: 'shop', name: 'The Shop', followers_count: 12, follows_count: 3, media_count: 7, biography: 'We sell.', id: 'app-1' },
      picture: expect.stringMatching(/^instagram-picture:\/\/ig-a\/[0-9a-f]{16}\.jpg$/),
      refreshedAt: expect.any(String),
    });
    expect(await readOf(host, data['picture'] as string)).toEqual({ data: Buffer.from(JPEG).toString('base64'), encoding: 'base64', contentType: 'image/jpeg' });
    // A URI no view names is not served, so an old one stops when the picture changes.
    await expect(readOf(host, 'instagram-picture://ig-a/0000000000000000.jpg')).rejects.toThrow();
    expect(graph.calls.find((one) => one.url === PICTURE_URL)!.auth).toBeNull();
    expect(JSON.stringify(data)).not.toContain('IGtok');
    await host.close();
  });

  it('reads a Facebook Login account by its id on graph.facebook.com', async () => {
    const graph = fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.pathname === '/v27.0/1784') return { id: '1784', username: 'shop', name: 'The Shop', biography: '', website: 'https://shop.test', followers_count: 5, follows_count: 1, media_count: 2 };
      return undefined;
    });
    const { host, settle } = await daemon({ 'ig-f': { login: 'facebook', pageId: 'p1', accountId: '1784', appSecret: 's', verifyToken: 'vt', token: 'EAAtok' } }, { fetch: graph.fetch });
    await settle();
    const read = graph.calls.find((one) => new URL(one.url).pathname === '/v27.0/1784')!;
    expect(new URL(read.url).origin).toBe('https://graph.facebook.com');
    expect(new URL(read.url).searchParams.get('fields')).toBe('id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website');
    // An empty biography is what Meta sent, and no picture URL means no picture and no line about one.
    expect(await accountOf(host, 'ig-f')).toMatchObject({
      setup: 'Facebook Login', status: 'Read from Meta',
      profile: { id: '1784', username: 'shop', biography: '', website: 'https://shop.test' },
    });
    expect(await accountOf(host, 'ig-f')).not.toHaveProperty('picture');
    expect(await accountOf(host, 'ig-f')).not.toHaveProperty('pictureError');
    await host.close();
  });

  it('on Unified Login, says the account is not found yet, and reads it once the check finds it', async () => {
    let assigned: Record<string, unknown>[] = [];
    const graph = fakeGraph((call) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith('/me/assigned_instagram_accounts')) return { data: assigned };
      if (url.pathname.endsWith('/me/permissions')) return { data: [] };
      if (url.pathname.endsWith('/1784') && url.searchParams.get('fields') === 'id,username') return { id: '1784', username: 'shop' };
      if (url.pathname.endsWith('/1784')) return { id: '1784', username: 'shop', followers_count: 3, media_count: 1, profile_picture_url: PICTURE_URL };
      if (url.pathname.endsWith('/1784/subscribed_apps')) return { data: [] };
      return cdn(call);
    });
    const { host, adapter, connector, settle } = await daemon({ 'ig-u': { login: 'unified', appId: '900', appSecret: 's', verifyToken: 'vt', token: 'EAAunified' } }, { fetch: graph.fetch });
    await settle();
    expect(await accountOf(host, 'ig-u')).toEqual({
      setup: 'Unified Login', appId: '900', status: 'Not read from Meta',
      error: expect.stringContaining('the check has not found the Instagram account yet'),
    });
    assigned = [{ id: '1784', username: 'shop' }];
    expect((await adapter.check!(connector('ig-u'))).result).toBe('ok');
    await settle();
    expect(await accountOf(host, 'ig-u')).toEqual({
      setup: 'Unified Login', accountId: '1784', appId: '900', status: 'Read from Meta',
      profile: { id: '1784', username: 'shop', followers_count: 3, media_count: 1 },
      picture: expect.stringMatching(/^instagram-picture:\/\/ig-u\//),
      refreshedAt: expect.any(String),
    });
    await host.close();
  });

  it('asks again without biography and website when Meta refuses them', async () => {
    const graph = fakeGraph((call) => {
      const fields = new URL(call.url).searchParams.get('fields') ?? '';
      if (fields.includes('biography')) return new Response(JSON.stringify({ error: { message: '(#100) Tried accessing nonexisting field (biography)', code: 100 } }), { status: 400 });
      if (call.url.includes('/me?')) return { user_id: '1784', username: 'shop' };
      return undefined;
    });
    const { host, settle } = await daemon({ 'ig-a': { accountId: '1784', appSecret: 's', verifyToken: 'vt', token: 'IGtok' } }, { fetch: graph.fetch });
    await settle();
    expect(await accountOf(host, 'ig-a')).toMatchObject({ status: 'Read from Meta', profile: { user_id: '1784', username: 'shop' } });
    expect(await accountOf(host, 'ig-a')).not.toHaveProperty('error');
    await host.close();
  });

  it('shows a failed read as a line, keeps what Meta sent before, and reads again on schedule', async () => {
    let answer: 'ok' | 'down' | 'renamed' = 'ok';
    const graph = fakeGraph((call) => {
      if (!call.url.includes('/me?')) return undefined;
      if (answer === 'down') return new Response(JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 2 } }), { status: 503 });
      return { user_id: '1784', username: answer === 'ok' ? 'shop' : 'shop2' };
    });
    const { host, adapter, connector, settle } = await daemon({ 'ig-a': { accountId: '1784', appSecret: 's', verifyToken: 'vt', token: 'IGtok' } }, { fetch: graph.fetch, profileEveryMs: 20 });
    await settle();
    expect(await accountOf(host, 'ig-a')).toMatchObject({ status: 'Read from Meta', profile: { username: 'shop' } });
    answer = 'down';
    await new Promise((resolve) => setTimeout(resolve, 30));
    await settle();
    const failed = await accountOf(host, 'ig-a');
    expect(failed).toMatchObject({ status: 'Not read from Meta', profile: { username: 'shop' }, error: expect.stringContaining('Service temporarily unavailable') });
    // The connector still works: a read failing is the view's line, not the connector's state.
    expect((await viewsOf(host, 'ig-a'))['main']).toBeDefined();
    answer = 'renamed';
    expect((await adapter.check!(connector('ig-a'))).result).toBe('ok');
    await settle();
    const again = await accountOf(host, 'ig-a');
    expect(again).toMatchObject({ status: 'Read from Meta', profile: { username: 'shop2' } });
    expect(again).not.toHaveProperty('error');
    await host.close();
  });

  it('names a picture too large or not an image, and shows none', async () => {
    let bytes = new Uint8Array(PICTURE_MAX_BYTES);
    let type = 'image/jpeg';
    const graph = fakeGraph((call) => (call.url.includes('/me?') ? { user_id: '1784', profile_picture_url: PICTURE_URL } : cdn(call, bytes, type)));
    const { host, adapter, connector, settle } = await daemon({ 'ig-a': { accountId: '1784', appSecret: 's', verifyToken: 'vt', token: 'IGtok' } }, { fetch: graph.fetch });
    await settle();
    // 256 KiB is served, more than a view could hold.
    const served = (await accountOf(host, 'ig-a'))['picture'] as string;
    expect(Buffer.from((await readOf(host, served)).data, 'base64').byteLength).toBe(PICTURE_MAX_BYTES);
    bytes = new Uint8Array(PICTURE_MAX_BYTES + 1);
    await adapter.check!(connector('ig-a'));
    await settle();
    expect(await accountOf(host, 'ig-a')).toMatchObject({ pictureError: 'The profile picture is 257 KiB, more than the 256 KiB the host serves' });
    expect(await accountOf(host, 'ig-a')).not.toHaveProperty('picture');
    // The picture no view names any more is not served.
    await expect(readOf(host, served)).rejects.toThrow();
    bytes = new Uint8Array([60, 115, 118, 103]);
    type = 'image/svg+xml';
    await adapter.check!(connector('ig-a'));
    await settle();
    expect(await accountOf(host, 'ig-a')).toMatchObject({ pictureError: expect.stringContaining('image/svg+xml, which is not a PNG, JPEG, GIF or WebP') });
    expect(await accountOf(host, 'ig-a')).not.toHaveProperty('picture');
    await host.close();
  });

  it('reads once more after a running read, when a check asks while it runs', async () => {
    const paths: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const graph = createGraphClient({
      sleep: async () => {},
      fetch: async (input) => {
        const url = new URL(String(input));
        paths.push(url.pathname);
        if (paths.length === 1) await held;
        return new Response(JSON.stringify({ id: url.pathname.split('/').pop(), username: 'shop' }), { status: 200 });
      },
    });
    const cfg = cfgOf({ login: 'unified', accountId: '1', token: 'EAAtok' });
    const views = createAccountViews({ graph, configOf: () => cfg, now: () => 0, warn: () => {} });
    views.attach(cfg, undefined);
    const first = views.refresh(cfg.id);
    // The check learned another account while the first read waited on Meta.
    cfg.accountId = '2';
    const second = views.refresh(cfg.id);
    release();
    await Promise.all([first, second]);
    expect(paths).toEqual(['/v27.0/1', '/v27.0/2']);
    expect(views.dataOf(cfg.id)).toMatchObject({ accountId: '2', profile: { id: '2' } });
  });

  it('makes no call for a token of the wrong side, and says why on the view', async () => {
    const graph = fakeGraph(() => undefined);
    const { host, settle } = await daemon({ 'ig-a': { login: 'instagram', accountId: '1784', token: 'EAAsecret', appSecret: 's', verifyToken: 'vt' } }, { fetch: graph.fetch });
    await settle();
    expect(graph.calls.some((one) => one.url.includes('fields=user_id'))).toBe(false);
    expect(await accountOf(host, 'ig-a')).toMatchObject({ status: 'Not read from Meta', error: expect.stringContaining('Facebook-side token (EAA...)') });
    await host.close();
  });
});

it('registers only what its manifest\'s contracts declare', () => {
  // The daemon holds a plugin to the contracts in its package.json, and refuses a registration they do not name.
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { ahpd: { contracts: PluginContracts } };
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-ig-contracts-'));
  const context: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const held = pluginHost('instagram', context, { records: async () => memoryRecords(), contracts: manifest.ahpd.contracts });
  expect(() => { apply(held.host, {}); }).not.toThrow();
});

it('declares every action input so the host finds no gap in it', () => {
  for (const one of [...INSTAGRAM_CAPABILITIES, ...PUBLISHING_CAPABILITIES, ...EXTRA_CAPABILITIES]) {
    if (one.type === 'action') expect({ action: one.name, gaps: schemaGaps(one.input) }).toEqual({ action: one.name, gaps: [] });
  }
});
