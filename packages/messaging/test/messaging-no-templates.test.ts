/*
 * Messaging on a platform with a window and no templates, as Instagram is: the window error,
 * choices drawn as quick replies, and an echo of the business's own reply from the vendor's app.
 *
 * The platform is a fake driver contributed to the slot, so nothing reaches a vendor.
 */

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryRecords } from '@ahpd/sdk';
import type { PluginHost } from '@ahpd/sdk';
import { createMessagingHub, createMessagingStore, MESSAGING_PLATFORM_SLOT, MESSAGING_RESPONDER_SLOT } from '../src/index.js';
import type { InboundEvent, MessagingPlatform, MessagingResponder, OutboundMessage, PlatformCapabilities } from '../src/index.js';
import { fitChoices } from '../src/hub.js';
import { createMediaStore } from '../src/media.js';

const INSTAGRAM_LIKE: PlatformCapabilities = {
  window: { hours: 24, template: false },
  choices: { buttons: 3, quickReplies: 13 },
  edit: false,
  delete: false,
  reactions: true,
  typing: true,
};

const WHATSAPP_LIKE: PlatformCapabilities = {
  window: { hours: 24, template: true },
  choices: { buttons: 3, list: 10 },
  edit: false,
  delete: false,
  reactions: true,
  typing: true,
};

const setup = async (capabilities: PlatformCapabilities) => {
  const records = memoryRecords();
  const store = createMessagingStore({
    contacts: await records.collection('contacts'),
    conversations: await records.collection('conversations'),
    messages: await records.collection('messages'),
    dedupe: await records.collection('dedupe'),
    links: await records.collection('links'),
  });
  const sent: OutboundMessage[] = [];
  const answered: string[] = [];
  const driver: MessagingPlatform = {
    platform: 'gram',
    capabilities,
    start: () => {},
    send: async (_connector, _to, message) => {
      sent.push(message);
      return { externalId: `out.${sent.length}` };
    },
  };
  const responder: MessagingResponder = {
    mode: 'bot',
    onMessage: async (event) => { answered.push(event.message.text); },
  };
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-msg-'));
  const host = {
    configDir: dir,
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, trace: () => {} },
    problem: () => {},
    fireTrigger: () => {},
    personKey: async () => undefined,
    contributions: (slot: string) => (slot === MESSAGING_PLATFORM_SLOT ? [driver] : slot === MESSAGING_RESPONDER_SLOT ? [responder] : []),
  } as unknown as PluginHost;
  const hub = createMessagingHub(host, store, {}, {
    onConversationChanged: () => {},
    onMessageChanged: () => {},
    onContactChanged: () => {},
  }, createMediaStore(join(dir, 'media')));
  await hub.startPlatforms();
  return { hub, store, sent, answered };
};

const inbound = (text: string, id: string): InboundEvent => ({
  kind: 'message',
  platform: 'gram',
  connectorId: 'acct',
  responder: 'bot://helper',
  externalId: id,
  timestamp: new Date().toISOString(),
  chatId: 'igsid-1',
  senderId: 'igsid-1',
  senderName: 'Maria',
  text,
  messageType: 'text',
});

describe('the window on a platform with no templates', () => {
  it('says the window is closed, with no template to offer', async () => {
    const { hub, store, sent } = await setup(INSTAGRAM_LIKE);
    await hub.ingest(inbound('hi', 'mid.1'));
    const conv = (await store.listConversations())[0]!;
    await store.saveConversation({ ...conv, windowUntil: new Date(Date.now() - 1000).toISOString() });
    await expect(hub.sendReply(conv.id, 'user:ana', { kind: 'text', text: 'late' }))
      .rejects.toThrow(/^window_closed: the 24-hour messaging window for Maria has closed\. gram has no message templates/);
    await expect(hub.sendTemplateToConversation(conv.id, 'user:ana', 'hello', 'en_US'))
      .rejects.toThrow(/^unsupported: gram has no message templates/);
    expect(sent).toHaveLength(0);
  });

  it('keeps the template advice where the platform has templates', async () => {
    const { hub, store } = await setup(WHATSAPP_LIKE);
    await hub.ingest(inbound('hi', 'mid.1'));
    const conv = (await store.listConversations())[0]!;
    await store.saveConversation({ ...conv, windowUntil: new Date(Date.now() - 1000).toISOString() });
    await expect(hub.sendReply(conv.id, 'user:ana', { kind: 'text', text: 'late' }))
      .rejects.toThrow('Send an approved template with message_template instead.');
  });
});

describe('choices as the platform draws them', () => {
  const options = (count: number) => Array.from({ length: count }, (_, i) => ({ key: `k${i}`, label: `Option ${i + 1}` }));

  it('sends an auto menu as quick replies where they fit', () => {
    expect(fitChoices({ kind: 'choices', text: 'Pick', options: options(5) }, INSTAGRAM_LIKE)).toMatchObject({ menu: 'quickReplies' });
    expect(fitChoices({ kind: 'choices', text: 'Pick', options: options(2), menu: 'buttons' }, INSTAGRAM_LIKE)).toMatchObject({ menu: 'buttons' });
  });

  it('sends more options than any form holds as numbered text', () => {
    const fitted = fitChoices({ kind: 'choices', text: 'Pick', options: options(14) }, INSTAGRAM_LIKE);
    expect(fitted.kind).toBe('text');
    expect((fitted as { text: string }).text).toContain('14. Option 14');
  });

  it('leaves a platform without quick replies as it was', () => {
    const message: OutboundMessage = { kind: 'choices', text: 'Pick', options: options(5) };
    expect(fitChoices(message, WHATSAPP_LIKE)).toBe(message);
    expect(fitChoices({ ...message, menu: 'quickReplies' }, WHATSAPP_LIKE)).not.toHaveProperty('menu');
    expect(fitChoices({ kind: 'choices', text: 'Pick', options: options(11) }, WHATSAPP_LIKE).kind).toBe('text');
  });

  it('hands the driver the fitted message', async () => {
    const { hub, store, sent } = await setup(INSTAGRAM_LIKE);
    await hub.ingest(inbound('hi', 'mid.1'));
    const conv = (await store.listConversations())[0]!;
    await hub.sendReply(conv.id, 'bot:helper', { kind: 'choices', text: 'Pick', options: options(4) });
    expect(sent.at(-1)).toMatchObject({ kind: 'choices', menu: 'quickReplies' });
  });
});

describe('an echo of a reply sent from the app', () => {
  const echo = (id: string, takeover: boolean): InboundEvent => ({
    kind: 'echo',
    platform: 'gram',
    connectorId: 'acct',
    externalId: id,
    timestamp: new Date().toISOString(),
    chatId: 'igsid-1',
    text: 'answered from the phone',
    messageType: 'text',
    takeover,
  });

  it('is kept as outbound and, as a takeover, stops the bot', async () => {
    const { hub, store, answered } = await setup(INSTAGRAM_LIKE);
    await hub.ingest(inbound('hi', 'mid.1'));
    expect(answered).toEqual(['hi']);
    const conv = (await store.listConversations())[0]!;
    expect(conv.mode).toBe('bot');

    await hub.ingest(echo('mid.echo.1', true));
    const after = (await store.getConversation(conv.id))!;
    expect(after.mode).toBe('person');
    expect(after.assignee).toBe('app:gram');
    const messages = await store.listMessages(conv.id, 10);
    const kept = messages.find((one) => one.externalId === 'mid.echo.1');
    expect(kept).toMatchObject({ direction: 'outbound', sender: 'app:gram', senderName: 'gram app', text: 'answered from the phone' });

    await hub.ingest(inbound('are you there?', 'mid.2'));
    expect(answered).toEqual(['hi']);
  });

  it('is kept once, and leaves the bot when it is no takeover', async () => {
    const { hub, store } = await setup(INSTAGRAM_LIKE);
    await hub.ingest(inbound('hi', 'mid.1'));
    const conv = (await store.listConversations())[0]!;
    await hub.ingest(echo('mid.echo.2', false));
    await hub.ingest(echo('mid.echo.2', false));
    expect((await store.getConversation(conv.id))!.mode).toBe('bot');
    const messages = await store.listMessages(conv.id, 10);
    expect(messages.filter((one) => one.externalId === 'mid.echo.2')).toHaveLength(1);
  });

  it('drops the echo of a message ahpd sent', async () => {
    const { hub, store } = await setup(INSTAGRAM_LIKE);
    await hub.ingest(inbound('hi', 'mid.1'));
    const conv = (await store.listConversations())[0]!;
    const sent = await hub.sendReply(conv.id, 'bot:helper', { kind: 'text', text: 'hello' });
    await hub.ingest(echo(sent.externalId, true));
    expect((await store.getConversation(conv.id))!.mode).toBe('bot');
    const messages = await store.listMessages(conv.id, 10);
    expect(messages.filter((one) => one.externalId === sent.externalId)).toHaveLength(1);
  });
});
