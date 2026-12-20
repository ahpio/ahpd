import { randomUUID } from 'node:crypto';
import type { ChoiceOption, FetchLike, OutboundMessage, PlatformAddress, WhatsAppConnectorConfig } from './types.js';

const GRAPH_BASE = 'https://graph.facebook.com';

const clamp = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, Math.max(1, max - 1))}…`;

/**
 * Build a Meta Cloud API `/messages` JSON payload from a normalized `OutboundMessage`,
 * automatically honoring Meta's interactive limits:
 * - <=3 choices -> reply buttons (max 20-char labels, body max 1024)
 * - 4..10 choices -> interactive list (max 10 rows, 24-char title, 72-char description)
 * - >10 choices -> numbered plain text fallback
 */
export const buildMetaMessagePayload = (
  to: PlatformAddress,
  message: OutboundMessage,
): Record<string, unknown> => {
  const recipient = to.phone ?? to.chatId;
  const base: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: to.isGroup ? 'group' : 'individual',
    to: recipient,
  };

  if (message.kind === 'text') {
    return {
      ...base,
      type: 'text',
      text: { preview_url: false, body: message.text },
      ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
    };
  }

  if (message.kind === 'media') {
    const isUrl = /^https?:\/\//i.test(message.uri);
    const mediaBody: Record<string, unknown> = isUrl ? { link: message.uri } : { id: message.uri };
    if (message.caption && message.media !== 'audio') mediaBody['caption'] = message.caption;
    if (message.filename && message.media === 'document') mediaBody['filename'] = message.filename;
    return {
      ...base,
      type: message.media,
      [message.media]: mediaBody,
      ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
    };
  }

  if (message.kind === 'choices') {
    const opts: ChoiceOption[] = message.options;
    if (opts.length > 0 && opts.length <= 3) {
      // Reply buttons (up to 3, label <= 20 chars, unique)
      const seen = new Set<string>();
      const buttons = opts.map((opt, idx) => {
        let label = clamp(opt.label.trim() || opt.key, 20);
        if (seen.has(label.toLowerCase())) label = clamp(`${idx + 1}. ${label}`, 20);
        seen.add(label.toLowerCase());
        return { type: 'reply', reply: { id: clamp(opt.key, 256), title: label } };
      });
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          ...(message.header ? { header: { type: 'text', text: clamp(message.header, 60) } } : {}),
          body: { text: clamp(message.text, 1024) },
          ...(message.footer ? { footer: { text: clamp(message.footer, 60) } } : {}),
          action: { buttons },
        },
        ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
      };
    }
    if (opts.length > 3 && opts.length <= 10) {
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          ...(message.header ? { header: { type: 'text', text: clamp(message.header, 60) } } : {}),
          body: { text: clamp(message.text, 1024) },
          ...(message.footer ? { footer: { text: clamp(message.footer, 60) } } : {}),
          action: {
            button: clamp(message.button ?? 'Options', 20),
            sections: [
              {
                title: 'Options',
                rows: opts.map((opt) => ({
                  id: clamp(opt.key, 200),
                  title: clamp(opt.label.trim() || opt.key, 24),
                  ...(opt.description ? { description: clamp(opt.description, 72) } : {}),
                })),
              },
            ],
          },
        },
        ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
      };
    }
    // >10 options -> numbered plain text
    const numbered = opts.map((opt, i) => `${i + 1}. ${opt.label}`).join('\n');
    return {
      ...base,
      type: 'text',
      text: { preview_url: false, body: `${message.text}\n\n${numbered}` },
      ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
    };
  }

  if (message.kind === 'template') {
    const paramValues = Array.isArray(message.values)
      ? message.values
      : message.values !== undefined
        ? Object.values(message.values)
        : [];
    const components = paramValues.length > 0
      ? [{ type: 'body', parameters: paramValues.map((val) => ({ type: 'text', text: String(val) })) }]
      : undefined;
    return {
      ...base,
      type: 'template',
      template: {
        name: message.name,
        language: { code: message.language },
        ...(components === undefined ? {} : { components }),
      },
    };
  }

  if (message.kind === 'location') {
    return {
      ...base,
      type: 'location',
      location: {
        latitude: message.lat,
        longitude: message.lng,
        ...(message.name ? { name: message.name } : {}),
        ...(message.address ? { address: message.address } : {}),
      },
    };
  }

  // Contact card
  return {
    ...base,
    type: 'contacts',
    contacts: [
      {
        name: { formatted_name: message.name, first_name: message.name },
        ...(message.phone ? { phones: [{ phone: message.phone, type: 'CELL' }] } : {}),
      },
    ],
  };
};

export interface GraphClient {
  sendMessage(config: WhatsAppConnectorConfig, to: PlatformAddress, message: OutboundMessage): Promise<{ externalId: string; payload: Record<string, unknown> }>;
  react(config: WhatsAppConnectorConfig, to: PlatformAddress, targetExternalId: string, emoji: string): Promise<void>;
  markRead(config: WhatsAppConnectorConfig, messageId: string, typing?: boolean): Promise<void>;
  downloadMedia(config: WhatsAppConnectorConfig, mediaId: string): Promise<{ bytes: Uint8Array; mime: string }>;
  uploadMedia(config: WhatsAppConnectorConfig, bytes: Uint8Array, mime: string, filename?: string): Promise<{ id: string }>;
  getProfile(config: WhatsAppConnectorConfig): Promise<Record<string, unknown>>;
  updateProfile(config: WhatsAppConnectorConfig, patch: Record<string, unknown>): Promise<Record<string, unknown>>;
  setProfilePicture(config: WhatsAppConnectorConfig, mediaHandle: string): Promise<Record<string, unknown>>;
  listTemplates(config: WhatsAppConnectorConfig): Promise<Record<string, unknown>[]>;
  createGroup(config: WhatsAppConnectorConfig, subject: string, description?: string): Promise<Record<string, unknown>>;
  getGroupInviteLink(config: WhatsAppConnectorConfig, groupId: string): Promise<{ inviteLink: string }>;
}

export function createGraphClient(fetchImpl: FetchLike = fetch): GraphClient {
  const requestJson = async (
    config: WhatsAppConnectorConfig,
    path: string,
    init: RequestInit = {},
  ): Promise<Record<string, unknown>> => {
    const version = config.graphVersion || 'v25.0';
    const url = `${GRAPH_BASE}/${version}/${path.replace(/^\/+/, '')}`;
    const headers: Record<string, string> = {
      authorization: `Bearer ${config.token}`,
      ...(init.body !== undefined && typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    const response = await fetchImpl(url, { ...init, headers });
    const text = await response.text();
    let body: Record<string, unknown> = {};
    try { body = text === '' ? {} : JSON.parse(text) as Record<string, unknown>; }
    catch { body = { raw: text }; }
    if (!response.ok) {
      const errObj = typeof body['error'] === 'object' && body['error'] !== null ? body['error'] as Record<string, unknown> : undefined;
      const msg = typeof errObj?.['message'] === 'string' ? errObj['message'] : `Meta Graph API ${response.status}: ${text.slice(0, 200)}`;
      throw new Error(msg);
    }
    return body;
  };

  return {
    sendMessage: async (config, to, message) => {
      const payload = buildMetaMessagePayload(to, message);
      if (config.simulate) {
        return { externalId: `wamid.sim.${randomUUID()}`, payload };
      }
      const res = await requestJson(config, `${config.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const messages = Array.isArray(res['messages']) ? res['messages'] as Record<string, unknown>[] : [];
      const externalId = typeof messages[0]?.['id'] === 'string' ? messages[0]['id'] : `wamid.${randomUUID()}`;
      return { externalId, payload };
    },

    react: async (config, to, targetExternalId, emoji) => {
      if (config.simulate) return;
      const payload = {
        messaging_product: 'whatsapp',
        recipient_type: to.isGroup ? 'group' : 'individual',
        to: to.phone ?? to.chatId,
        type: 'reaction',
        reaction: { message_id: targetExternalId, emoji },
      };
      await requestJson(config, `${config.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    markRead: async (config, messageId, typing) => {
      if (config.simulate) return;
      const payload: Record<string, unknown> = {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
        ...(typing ? { typing_indicator: { type: 'text' } } : {}),
      };
      await requestJson(config, `${config.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    downloadMedia: async (config, mediaId) => {
      if (config.simulate) {
        return { bytes: new Uint8Array(), mime: 'application/octet-stream' };
      }
      const meta = await requestJson(config, mediaId, { method: 'GET' });
      const url = typeof meta['url'] === 'string' ? meta['url'] : '';
      if (url === '') throw new Error(`Meta Graph API returned no download URL for media ${mediaId}`);
      const res = await fetchImpl(url, { headers: { authorization: `Bearer ${config.token}` } });
      if (!res.ok) throw new Error(`Failed to download WhatsApp media ${mediaId}: HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      const mime = typeof meta['mime_type'] === 'string' ? meta['mime_type'] : (res.headers.get('content-type') ?? 'application/octet-stream');
      return { bytes: buf, mime };
    },

    uploadMedia: async (config, bytes, mime, filename) => {
      if (config.simulate) return { id: `media.sim.${randomUUID()}` };
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', mime);
      form.append('file', new Blob([bytes.slice()], { type: mime }), filename ?? 'file');
      const res = await requestJson(config, `${config.phoneNumberId}/media`, {
        method: 'POST',
        body: form,
      });
      const id = typeof res['id'] === 'string' ? res['id'] : '';
      if (id === '') throw new Error('Meta Graph API returned no media id on upload');
      return { id };
    },

    getProfile: async (config) => {
      if (config.simulate) {
        return { phoneNumberId: config.phoneNumberId, about: 'Simulated WhatsApp Business', description: 'Local test mode' };
      }
      const res = await requestJson(
        config,
        `${config.phoneNumberId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`,
        { method: 'GET' },
      );
      const data = Array.isArray(res['data']) ? res['data'] as Record<string, unknown>[] : [];
      return data[0] ?? res;
    },

    updateProfile: async (config, patch) => {
      if (config.simulate) return { success: true, simulated: true, ...patch };
      return await requestJson(config, `${config.phoneNumberId}/whatsapp_business_profile`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', ...patch }),
      });
    },

    setProfilePicture: async (config, mediaHandle) => {
      if (config.simulate) return { success: true, simulated: true, profile_picture_handle: mediaHandle };
      return await requestJson(config, `${config.phoneNumberId}/whatsapp_business_profile`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', profile_picture_handle: mediaHandle }),
      });
    },

    listTemplates: async (config) => {
      if (config.simulate) {
        return [{ name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }];
      }
      if (!config.wabaId) throw new Error('wabaId is required on the WhatsApp connector to list message templates');
      const res = await requestJson(config, `${config.wabaId}/message_templates?limit=100`, { method: 'GET' });
      return Array.isArray(res['data']) ? res['data'] as Record<string, unknown>[] : [];
    },

    createGroup: async (config, subject, description) => {
      if (config.simulate) {
        return { id: `grp.sim.${randomUUID().slice(0, 8)}`, subject, invite_link: `https://chat.whatsapp.com/sim-${randomUUID().slice(0, 8)}` };
      }
      return await requestJson(config, `${config.phoneNumberId}/groups`, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          subject,
          ...(description ? { description } : {}),
        }),
      });
    },

    getGroupInviteLink: async (config, groupId) => {
      if (config.simulate) {
        return { inviteLink: `https://chat.whatsapp.com/sim-${groupId}` };
      }
      const res = await requestJson(config, `${groupId}/invite_link`, { method: 'GET' });
      return { inviteLink: typeof res['invite_link'] === 'string' ? res['invite_link'] : '' };
    },
  };
}
