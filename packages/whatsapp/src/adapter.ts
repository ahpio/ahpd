import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Adapter, Capability, Connector, ConnectorOwner } from '@ahpd/sdk';
import type { GraphClient } from './graph.js';
import type { ChoiceOption, InboundEvent, OutboundMessage, StoredWhatsAppMessage, WhatsAppConnectorConfig } from './types.js';

export const WHATSAPP_ADAPTER = 'whatsapp';

export const WHATSAPP_CAPABILITIES: Capability[] = [
  {
    type: 'receive',
    name: 'webhook',
    title: 'Meta Cloud API Webhook',
    description: 'Receives WhatsApp Business Cloud API messages, reactions, statuses, and group events.',
    path: '/plugins/whatsapp',
  },
  {
    type: 'action',
    name: 'send_message',
    title: 'Send WhatsApp Message',
    description: 'Send a text or interactive choices (buttons/list) WhatsApp message to a phone number, BSUID, or group.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number (E.164), BSUID, or group id.' },
        text: { type: 'string', description: 'Message body text.' },
        isGroup: { type: 'boolean', description: 'True when sending to a WhatsApp group id.' },
        replyTo: { type: 'string', description: 'Optional WhatsApp message id (wamid) to reply to.' },
        choices: {
          type: 'array',
          description: 'Optional interactive choices (<=3 reply buttons, 4-10 list rows, >10 numbered text).',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
            },
            required: ['key', 'label'],
          },
        },
      },
      required: ['to', 'text'],
    },
  },
  {
    type: 'action',
    name: 'send_file',
    title: 'Send WhatsApp File',
    description: 'Send an image, audio, video, or document via public URL, media ID, or local file upload.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number, BSUID, or group id.' },
        media: { type: 'string', enum: ['image', 'audio', 'video', 'document'], description: 'Media type.' },
        uri: { type: 'string', description: 'Public https:// URL, Meta media ID, or local file path to upload.' },
        caption: { type: 'string', description: 'Optional caption.' },
        filename: { type: 'string', description: 'Optional filename for documents.' },
        mime: { type: 'string', description: 'Optional MIME type when uploading a local file.' },
      },
      required: ['to', 'media', 'uri'],
    },
  },
  {
    type: 'action',
    name: 'send_template',
    title: 'Send WhatsApp Template',
    description: 'Send an approved WhatsApp Business template message (allowed outside the 24-hour window).',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number or BSUID.' },
        name: { type: 'string', description: 'Approved template name.' },
        language: { type: 'string', description: 'Language code (e.g. pt_BR, en_US).' },
        values: { type: 'array', items: { type: 'string' }, description: 'Body parameter values.' },
      },
      required: ['to', 'name'],
    },
  },
  {
    type: 'action',
    name: 'react',
    title: 'React to WhatsApp Message',
    description: 'Send or remove an emoji reaction on a WhatsApp message.',
    input: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient phone number, BSUID, or group id.' },
        messageId: { type: 'string', description: 'Target message id (wamid).' },
        emoji: { type: 'string', description: 'Emoji character, or empty string to remove reaction.' },
      },
      required: ['to', 'messageId', 'emoji'],
    },
  },
  {
    type: 'action',
    name: 'read_messages',
    title: 'Read Stored WhatsApp Messages',
    description: 'Read stored inbound and outbound WhatsApp messages kept by this connector.',
    input: {
      type: 'object',
      properties: {
        chatId: { type: 'string', description: 'Optional filter by chat/sender id (BSUID, phone, or group id).' },
        limit: { type: 'number', description: 'Maximum messages to return (default 50).' },
      },
    },
  },
  {
    type: 'action',
    name: 'profile_get',
    title: 'Get WhatsApp Business Profile',
    description: 'Read the WhatsApp Business profile (about, description, address, email, websites, photo).',
    input: { type: 'object', properties: {} },
  },
  {
    type: 'action',
    name: 'profile_set',
    title: 'Update WhatsApp Business Profile',
    description: 'Update fields on the WhatsApp Business profile.',
    input: {
      type: 'object',
      properties: {
        about: { type: 'string' },
        address: { type: 'string' },
        description: { type: 'string' },
        email: { type: 'string' },
        vertical: { type: 'string' },
        websites: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    type: 'action',
    name: 'profile_picture_set',
    title: 'Set WhatsApp Profile Picture',
    description: 'Update the WhatsApp Business profile picture using a Meta media handle.',
    input: {
      type: 'object',
      properties: {
        handle: { type: 'string', description: 'Uploaded Meta profile picture handle.' },
      },
      required: ['handle'],
    },
  },
  {
    type: 'action',
    name: 'template_list',
    title: 'List WhatsApp Templates',
    description: 'List message templates configured on the WhatsApp Business Account (WABA).',
    input: { type: 'object', properties: {} },
  },
  {
    type: 'action',
    name: 'group_create',
    title: 'Create WhatsApp Group',
    description: 'Create a WhatsApp Business group via the official Groups API (requires Official Business Account, up to 8 participants).',
    input: {
      type: 'object',
      properties: {
        subject: { type: 'string', description: 'Group subject/title.' },
        description: { type: 'string', description: 'Optional group description.' },
      },
      required: ['subject'],
    },
  },
  {
    type: 'action',
    name: 'group_invite_link',
    title: 'Get WhatsApp Group Invite Link',
    description: 'Fetch the invite link for a WhatsApp Business group.',
    input: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: 'WhatsApp group id.' },
      },
      required: ['groupId'],
    },
  },
  {
    type: 'action',
    name: 'simulate_inbound',
    title: 'Simulate Inbound WhatsApp Message',
    description: 'Inject a simulated inbound WhatsApp message (or button choice) into ahpd messaging to test flows, bots, and inbox locally without Meta.',
    input: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Sender BSUID or phone number (e.g. BR.12345 or +5511999990000).' },
        phone: { type: 'string', description: 'Optional sender phone number.' },
        name: { type: 'string', description: 'Sender display name.' },
        text: { type: 'string', description: 'Inbound message text.' },
        choiceKey: { type: 'string', description: 'Optional button/list choice key to simulate tapping an option.' },
        groupId: { type: 'string', description: 'Optional group id for simulated group messages.' },
      },
      required: ['from', 'text'],
    },
  },
];

export interface WhatsAppAdapterDeps {
  defaultGraphVersion: string;
  graph: GraphClient;
  connectors: Map<string, WhatsAppConnectorConfig>;
  storeMessage(msg: StoredWhatsAppMessage): Promise<void>;
  readMessages(connectorId: string, chatId?: string, limit?: number): Promise<StoredWhatsAppMessage[]>;
  emitInbound(event: InboundEvent): Promise<void>;
}

const configFromConnector = (connector: Connector, defaultGraphVersion: string): WhatsAppConnectorConfig => {
  const cfg = connector.config;
  const phoneNumberId = typeof cfg['phoneNumberId'] === 'string' ? cfg['phoneNumberId'].trim() : '';
  const wabaId = typeof cfg['wabaId'] === 'string' && cfg['wabaId'].trim() !== '' ? cfg['wabaId'].trim() : undefined;
  const graphVersion = typeof cfg['graphVersion'] === 'string' && cfg['graphVersion'].trim() !== '' ? cfg['graphVersion'].trim() : defaultGraphVersion;
  const responder = typeof cfg['responder'] === 'string' && cfg['responder'].trim() !== '' ? cfg['responder'].trim() : undefined;
  const token = typeof cfg['token'] === 'string' ? cfg['token'] : '';
  const appSecret = typeof cfg['appSecret'] === 'string' ? cfg['appSecret'] : '';
  const verifyToken = typeof cfg['verifyToken'] === 'string' ? cfg['verifyToken'] : '';
  return {
    id: connector.id,
    owner: connector.owner as ConnectorOwner,
    phoneNumberId,
    ...(wabaId === undefined ? {} : { wabaId }),
    graphVersion,
    token,
    appSecret,
    verifyToken,
    ...(responder === undefined ? {} : { responder }),
    allowPersons: cfg['allowPersons'] !== false,
    simulate: cfg['simulate'] === true,
  };
};

export function createWhatsAppAdapter(deps: WhatsAppAdapterDeps): Adapter {
  return {
    name: WHATSAPP_ADAPTER,
    title: 'WhatsApp Business',
    description: 'WhatsApp Business Cloud API phone number: webhooks, messaging inbox bridge, and MCP actions.',
    icons: [{ src: 'mark:whatsapp' }],
    schema: {
      type: 'object',
      properties: {
        phoneNumberId: { type: 'string', title: 'Phone Number ID', description: 'Meta WhatsApp Business Phone Number ID.' },
        wabaId: { type: 'string', title: 'WABA ID', description: 'WhatsApp Business Account ID (needed for template listing).' },
        graphVersion: { type: 'string', title: 'Graph API Version', description: 'Meta Graph API version (default v25.0).' },
        token: { type: 'string', title: 'Access Token', format: 'password', description: 'Permanent system-user access token (stored in vault).' },
        appSecret: { type: 'string', title: 'App Secret', format: 'password', description: 'Meta App Secret for HMAC-SHA256 webhook verification.' },
        verifyToken: { type: 'string', title: 'Webhook Verify Token', format: 'password', description: 'Shared token for Meta GET webhook challenge.' },
        responder: { type: 'string', title: 'Default Responder', description: 'Optional default responder URI, such as flow://support-welcome or bot://support.' },
        allowPersons: { type: 'boolean', title: 'Allow Linked Persons', description: 'Let host users link their WhatsApp account on this number (default true).' },
        simulate: { type: 'boolean', title: 'Simulate Mode', description: 'Run locally without hitting graph.facebook.com (for local testing and validation).' },
      },
      required: ['phoneNumberId'],
    },
    capabilities: WHATSAPP_CAPABILITIES,

    open: (connector) => {
      const parsed = configFromConnector(connector, deps.defaultGraphVersion);
      deps.connectors.set(connector.id, parsed);
      return () => {
        deps.connectors.delete(connector.id);
      };
    },

    check: async (connector) => {
      const cfg = configFromConnector(connector, deps.defaultGraphVersion);
      if (cfg.phoneNumberId === '') return { result: 'failed', message: 'phoneNumberId is required' };
      if (cfg.simulate) return { result: 'ok', message: 'WhatsApp connector ready (simulate mode)' };
      if (cfg.token === '') return { result: 'denied', message: 'Access token is missing' };
      try {
        await deps.graph.getProfile(cfg);
        return { result: 'ok', message: `Connected to Meta Graph API (${cfg.graphVersion})` };
      }
      catch (error) {
        return { result: 'failed', message: error instanceof Error ? error.message : String(error) };
      }
    },

    run: async (connector, action, input) => {
      const cfg = deps.connectors.get(connector.id) ?? configFromConnector(connector, deps.defaultGraphVersion);

      if (action === 'send_message') {
        const to = String(input['to'] ?? '').trim();
        const text = String(input['text'] ?? '');
        if (to === '') throw new Error('to is required');
        const isGroup = input['isGroup'] === true;
        const replyTo = typeof input['replyTo'] === 'string' ? input['replyTo'] : undefined;
        let outbound: OutboundMessage;
        if (Array.isArray(input['choices']) && input['choices'].length > 0) {
          const options: ChoiceOption[] = input['choices'].map((one: Record<string, unknown>) => ({
            key: String(one['key']),
            label: String(one['label']),
            ...(typeof one['description'] === 'string' ? { description: one['description'] } : {}),
          }));
          outbound = { kind: 'choices', text, options, ...(replyTo ? { replyTo } : {}) };
        }
        else {
          outbound = { kind: 'text', text, ...(replyTo ? { replyTo } : {}) };
        }
        const sent = await deps.graph.sendMessage(cfg, { chatId: to, isGroup }, outbound);
        await deps.storeMessage({
          id: `wa-${randomUUID().slice(0, 12)}`,
          connectorId: cfg.id,
          externalId: sent.externalId,
          chatId: to,
          senderId: cfg.phoneNumberId,
          direction: 'outbound',
          messageType: outbound.kind,
          text,
          status: 'sent',
          timestamp: new Date().toISOString(),
          payload: sent.payload,
        });
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_file') {
        const to = String(input['to'] ?? '').trim();
        const media = String(input['media'] ?? 'document') as 'image' | 'audio' | 'video' | 'document';
        let uri = String(input['uri'] ?? '').trim();
        if (to === '' || uri === '') throw new Error('to and uri are required');
        // If uri looks like a local filesystem path, upload it to Meta Media API first.
        if (!/^https?:\/\//i.test(uri) && (uri.startsWith('/') || uri.startsWith('./') || uri.includes('/'))) {
          const bytes = await readFile(uri);
          const mime = typeof input['mime'] === 'string' && input['mime'] !== '' ? input['mime'] : 'application/octet-stream';
          const uploaded = await deps.graph.uploadMedia(cfg, new Uint8Array(bytes), mime, typeof input['filename'] === 'string' ? input['filename'] : basename(uri));
          uri = uploaded.id;
        }
        const sent = await deps.graph.sendMessage(cfg, { chatId: to }, {
          kind: 'media',
          media,
          uri,
          ...(typeof input['caption'] === 'string' ? { caption: input['caption'] } : {}),
          ...(typeof input['filename'] === 'string' ? { filename: input['filename'] } : {}),
        });
        await deps.storeMessage({
          id: `wa-${randomUUID().slice(0, 12)}`,
          connectorId: cfg.id,
          externalId: sent.externalId,
          chatId: to,
          senderId: cfg.phoneNumberId,
          direction: 'outbound',
          messageType: media,
          text: typeof input['caption'] === 'string' ? input['caption'] : `[${media}: ${uri}]`,
          status: 'sent',
          timestamp: new Date().toISOString(),
          payload: sent.payload,
        });
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'send_template') {
        const to = String(input['to'] ?? '').trim();
        const name = String(input['name'] ?? '').trim();
        const language = typeof input['language'] === 'string' && input['language'] !== '' ? input['language'] : 'en_US';
        const values = Array.isArray(input['values']) ? input['values'].map(String) : undefined;
        if (to === '' || name === '') throw new Error('to and name are required');
        const sent = await deps.graph.sendMessage(cfg, { chatId: to }, {
          kind: 'template',
          name,
          language,
          ...(values === undefined ? {} : { values }),
        });
        await deps.storeMessage({
          id: `wa-${randomUUID().slice(0, 12)}`,
          connectorId: cfg.id,
          externalId: sent.externalId,
          chatId: to,
          senderId: cfg.phoneNumberId,
          direction: 'outbound',
          messageType: 'template',
          text: `[template: ${name}]`,
          status: 'sent',
          timestamp: new Date().toISOString(),
          payload: sent.payload,
        });
        return { ok: true, externalId: sent.externalId, simulated: cfg.simulate };
      }

      if (action === 'react') {
        await deps.graph.react(cfg, { chatId: String(input['to']) }, String(input['messageId']), String(input['emoji'] ?? ''));
        return { ok: true };
      }

      if (action === 'read_messages') {
        const chatId = typeof input['chatId'] === 'string' && input['chatId'].trim() !== '' ? input['chatId'].trim() : undefined;
        const limit = typeof input['limit'] === 'number' && input['limit'] > 0 ? input['limit'] : 50;
        const messages = await deps.readMessages(cfg.id, chatId, limit);
        return { count: messages.length, messages };
      }

      if (action === 'profile_get') return await deps.graph.getProfile(cfg);
      if (action === 'profile_set') return await deps.graph.updateProfile(cfg, input);
      if (action === 'profile_picture_set') return await deps.graph.setProfilePicture(cfg, String(input['handle'] ?? ''));
      if (action === 'template_list') return { templates: await deps.graph.listTemplates(cfg) };
      if (action === 'group_create') {
        return await deps.graph.createGroup(cfg, String(input['subject'] ?? ''), typeof input['description'] === 'string' ? input['description'] : undefined);
      }
      if (action === 'group_invite_link') return await deps.graph.getGroupInviteLink(cfg, String(input['groupId'] ?? ''));

      if (action === 'simulate_inbound') {
        const from = String(input['from'] ?? '').trim();
        const text = String(input['text'] ?? '');
        if (from === '') throw new Error('from is required');
        const choiceKey = typeof input['choiceKey'] === 'string' && input['choiceKey'] !== '' ? input['choiceKey'] : undefined;
        const groupId = typeof input['groupId'] === 'string' && input['groupId'] !== '' ? input['groupId'] : undefined;
        const externalId = `wamid.sim.in.${randomUUID()}`;
        const timestamp = new Date().toISOString();
        const event: InboundEvent = {
          kind: 'message',
          platform: 'whatsapp',
          connectorId: cfg.id,
          ...(cfg.owner === undefined ? {} : { owner: cfg.owner }),
          ...(cfg.responder === undefined ? {} : { responder: cfg.responder }),
          allowPersons: cfg.allowPersons,
          externalId,
          timestamp,
          chatId: groupId ?? from,
          ...(groupId === undefined ? {} : { isGroup: true }),
          senderId: from,
          ...(typeof input['name'] === 'string' && input['name'] !== '' ? { senderName: input['name'] } : {}),
          ...(typeof input['phone'] === 'string' && input['phone'] !== '' ? { senderPhone: input['phone'] } : {}),
          text,
          messageType: choiceKey !== undefined ? 'choice' : 'text',
          ...(choiceKey !== undefined ? { choiceKey, choiceLabel: text } : {}),
        };
        await deps.emitInbound(event);
        return { ok: true, externalId, connectorId: cfg.id };
      }

      throw new Error(`Unknown WhatsApp action: ${action}`);
    },
  };
}
