import { createHash, randomUUID } from 'node:crypto';
import { reason } from '@ahpd/sdk';
import type { PluginHost, StoredRecord } from '@ahpd/sdk';
import { createWhatsAppAdapter } from './adapter.js';
import { createGraphClient } from './graph.js';
import { MESSAGING_PLATFORM_SLOT } from './types.js';
import type {
  InboundEvent, MessagingRuntime, OutboundMessage, PlatformAddress,
  StoredWhatsAppMessage, WhatsAppConnectorConfig, WhatsAppPluginOptions,
} from './types.js';
import { handleVerifyChallenge, parseMetaWebhook, verifyMetaSignature } from './webhook.js';

export const name = 'whatsapp';
export const title = 'WhatsApp Business';
export const defaults: WhatsAppPluginOptions = {
  graphVersion: 'v25.0',
};

export function apply(host: PluginHost, rawOptions: Record<string, unknown> = {}): void {
  const defaultGraphVersion = typeof rawOptions['graphVersion'] === 'string' && rawOptions['graphVersion'].trim() !== ''
    ? rawOptions['graphVersion'].trim()
    : 'v25.0';
  const fetchImpl = typeof rawOptions['fetch'] === 'function' ? rawOptions['fetch'] as typeof fetch : fetch;

  const graph = createGraphClient(fetchImpl);
  const connectors = new Map<string, WhatsAppConnectorConfig>();
  const messagesCollection = host.records('whatsapp-messages');
  let messagingRuntime: MessagingRuntime | undefined;

  const storeMessage = async (msg: StoredWhatsAppMessage): Promise<void> => {
    const id = `wa-${createHash('sha256').update(`${msg.connectorId}\u0000${msg.externalId}`, 'utf8').digest('hex').slice(0, 24)}`;
    await messagesCollection.put({ id, data: msg });
  };

  const readMessages = async (connectorId: string, chatId?: string, limit = 50): Promise<StoredWhatsAppMessage[]> => {
    const rows = await messagesCollection.list();
    const out: StoredWhatsAppMessage[] = [];
    for (const row of rows) {
      const parsed = (row as StoredRecord)['data'] as StoredWhatsAppMessage | undefined;
      if (parsed === undefined) continue;
      if (parsed.connectorId !== connectorId) continue;
      if (chatId !== undefined && parsed.chatId !== chatId && parsed.senderId !== chatId) continue;
      out.push(parsed);
    }
    out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return out.slice(-limit);
  };

  const emitInbound = async (event: InboundEvent): Promise<void> => {
    if (event.kind === 'message') {
      await storeMessage({
        id: `wa-${randomUUID().slice(0, 12)}`,
        connectorId: event.connectorId,
        externalId: event.externalId,
        chatId: event.chatId,
        senderId: event.senderId,
        ...(event.senderName ? { senderName: event.senderName } : {}),
        ...(event.senderPhone ? { senderPhone: event.senderPhone } : {}),
        direction: 'inbound',
        messageType: event.messageType,
        text: event.text,
        status: 'delivered',
        timestamp: event.timestamp,
      });
    }
    if (messagingRuntime !== undefined) {
      await messagingRuntime.ingest(event);
    }
  };

  const findByPhoneId = (phoneNumberId: string): WhatsAppConnectorConfig | undefined => {
    for (const one of connectors.values()) {
      if (one.phoneNumberId === phoneNumberId) return one;
    }
    return undefined;
  };

  // 1. Register the `whatsapp` Connector Adapter (MCP actions + connector form + vault secrets)
  host.registerAdapter(createWhatsAppAdapter({
    defaultGraphVersion,
    graph,
    connectors,
    storeMessage,
    readMessages,
    emitInbound,
  }));

  // 2. Register the Meta Cloud API webhook route at `/plugins/whatsapp`
  host.registerRoute(async (request) => {
    const url = new URL(request.url);
    if (request.method === 'GET') {
      return handleVerifyChallenge(url, [...connectors.values()]);
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const rawBytes = Buffer.from(await request.arrayBuffer());
    const signature = request.headers.get('x-hub-signature-256');
    const allConnectors = [...connectors.values()];
    if (allConnectors.length === 0) {
      return new Response('No WhatsApp connector configured', { status: 404 });
    }

    // Fail closed: require at least one configured connector whose appSecret verifies the HMAC signature
    // (unless ALL configured connectors are explicitly in local `simulate` mode and no signature was provided).
    const allSimulate = allConnectors.every((one) => one.simulate);
    const verified = allConnectors.some((one) => verifyMetaSignature(rawBytes, signature, one.appSecret));
    if (!verified && !(allSimulate && signature === null)) {
      return new Response('Invalid or missing X-Hub-Signature-256', { status: 401 });
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBytes.toString('utf8'));
    }
    catch {
      return new Response('Invalid JSON body', { status: 400 });
    }

    const parsed = parseMetaWebhook(body, findByPhoneId);
    for (const p of parsed.problems) {
      const configured = [...connectors.values()].map((one) => `${one.id}=${one.phoneNumberId}`).join(', ');
      host.log.warn(`whatsapp webhook: ${p}${configured ? ` (configured connectors: ${configured})` : ''}`);
    }

    // Persist & ingest events; return 200 to Meta cleanly
    for (const ev of parsed.events) {
      try {
        await emitInbound(ev);
      }
      catch (error) {
        host.log.warn(`whatsapp webhook ingest failed: ${reason(error)}`);
      }
    }

    return new Response(JSON.stringify({ ok: true, received: parsed.events.length }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  // 3. Contribute the WhatsApp MessagingPlatform driver into `@ahpd/messaging` via the SDK hook
  host.contribute(MESSAGING_PLATFORM_SLOT, {
    platform: 'whatsapp',
    capabilities: {
      window: { hours: 24, template: true },
      choices: { buttons: 3, list: 10 },
      groups: { maxParticipants: 8, invite: 'link' as const },
      edit: false,
      delete: false,
      reactions: true,
      typing: true,
      media: ['image', 'audio', 'video', 'document'] as const,
    },
    start: (runtime: MessagingRuntime) => {
      messagingRuntime = runtime;
    },
    send: async (connectorId: string, to: PlatformAddress, message: OutboundMessage) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      const sent = await graph.sendMessage(cfg, to, message);
      await storeMessage({
        id: `wa-${randomUUID().slice(0, 12)}`,
        connectorId: cfg.id,
        externalId: sent.externalId,
        chatId: to.chatId,
        senderId: cfg.phoneNumberId,
        direction: 'outbound',
        messageType: message.kind,
        text: message.kind === 'text' ? message.text : message.kind === 'choices' ? message.text : `[${message.kind}]`,
        status: 'sent',
        timestamp: new Date().toISOString(),
        payload: sent.payload,
      });
      return { externalId: sent.externalId };
    },
    react: async (connectorId: string, to: PlatformAddress, targetExternalId: string, emoji: string) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      await graph.react(cfg, to, targetExternalId, emoji);
    },
    markRead: async (connectorId: string, externalId: string, typing?: boolean) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      await graph.markRead(cfg, externalId, typing);
    },
    downloadMedia: async (connectorId: string, mediaId: string) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      return await graph.downloadMedia(cfg, mediaId);
    },
    uploadMedia: async (connectorId: string, bytes: Uint8Array, mime: string, filename?: string) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      return await graph.uploadMedia(cfg, bytes, mime, filename);
    },
    stop: () => {
      messagingRuntime = undefined;
      connectors.clear();
    },
  });
}
