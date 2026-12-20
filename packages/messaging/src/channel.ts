import type { ChannelHandle, PluginChannel, PluginMethod, Principal } from '@ahpd/sdk';
import { canReadConversation, CONVERSATIONS_CHANNEL, conversationToFlatRecord } from './conversations-list.js';
import type { MessagingHub } from './hub.js';
import type { MessagingStore } from './store.js';
import type { ConversationRecord, MessageActionDeclaration, MessageRecord } from './types.js';

export { canReadConversation, CONVERSATIONS_CHANNEL };

export const MESSAGES_CHANNEL = 'x-ahpd-messages';

const BASE_MESSAGE_ACTIONS: MessageActionDeclaration[] = [
  {
    id: 'conversation/reply',
    label: 'Reply',
    icon: 'reply',
    placement: 'quick',
    clientAction: 'quoteReply',
  },
  {
    id: 'conversation/react',
    label: 'React',
    icon: 'smile',
    placement: 'quick',
    input: {
      type: 'object',
      required: ['emoji'],
      properties: {
        emoji: { type: 'string', format: 'emoji', title: 'Reaction' },
      },
    },
  },
  {
    id: 'conversation/favorite',
    label: 'Favorite',
    icon: 'star',
    placement: 'quick',
    toggle: { field: 'favorites', containsSelf: true },
  },
  {
    id: 'conversation/pin',
    label: 'Pin',
    icon: 'pin',
    placement: 'menu',
    toggle: { field: 'pinned' },
  },
  {
    id: 'messaging/retry',
    label: 'Retry send',
    icon: 'refresh',
    placement: 'quick',
  },
];

const groupReactions = (map: Record<string, string>): { emoji: string; by: string[] }[] => {
  const byEmoji = new Map<string, string[]>();
  for (const [actor, emoji] of Object.entries(map)) {
    if (!emoji) continue;
    const list = byEmoji.get(emoji) ?? [];
    list.push(actor);
    byEmoji.set(emoji, list);
  }
  return [...byEmoji.entries()].map(([emoji, by]) => ({ emoji, by }));
};

export function messageToFlatRecord(msg: MessageRecord, hub: MessagingHub): Record<string, unknown> {
  const driver = hub.platform(msg.platform);
  const actions: string[] = ['conversation/reply'];
  if (driver?.capabilities.reactions !== false) actions.push('conversation/react');
  actions.push('conversation/favorite', 'conversation/pin');
  if (msg.direction === 'outbound' && msg.status === 'failed') actions.push('messaging/retry');

  return {
    id: msg.id,
    conversationId: msg.conversationId,
    ...(msg.turnId === undefined ? {} : { turnId: msg.turnId }),
    externalId: msg.externalId,
    direction: msg.direction,
    sender: msg.sender,
    ...(msg.senderName === undefined ? {} : { senderName: msg.senderName }),
    ...(msg.replyTo === undefined ? {} : { replyTo: msg.replyTo }),
    text: msg.text,
    messageType: msg.messageType,
    status: msg.status,
    ...(msg.error === undefined ? {} : { error: msg.error }),
    reactions: groupReactions(msg.reactions),
    favorites: msg.favorites ?? [],
    pinned: msg.pinned === true,
    actions,
    timestamp: msg.timestamp,
  };
}

/**
 * Live flat thread channel: `x-ahpd-messages://<conversationId>` (or sessionUri).
 * Returns `{ conversation, messages, messageActions }` with flat fields and no `_meta` nesting.
 */
export function messagesChannel(store: MessagingStore, hub: MessagingHub): PluginChannel {
  return {
    grant: 'messaging:view',
    authorize: async (_uri, reader) => reader.can('session:read') === true,
    describe: () => ({
      title: 'Conversation Messages',
      description: 'Live messages, delivery statuses, reactions, favorites, pins, and declarative message actions for an open conversation.',
    }),
    snapshot: async (uri, reader) => {
      const parsedPath = decodeURIComponent(uri.replace(/^x-ahpd-messages:\/\//i, '').split('?')[0] ?? '');
      if (parsedPath === '') return { conversation: null, messages: [], messageActions: BASE_MESSAGE_ACTIONS };
      const conv = await store.getConversation(parsedPath) ?? await store.findConversationBySession(parsedPath);
      if (conv === undefined || !canReadConversation(conv, reader)) {
        return { conversation: null, messages: [], messageActions: BASE_MESSAGE_ACTIONS };
      }
      const messages = (await store.listMessages(conv.id, 200)).map((one) => messageToFlatRecord(one, hub));
      return {
        conversation: { id: conv.id, ...conversationToFlatRecord(conv, hub) },
        messages,
        messageActions: BASE_MESSAGE_ACTIONS,
      };
    },
  };
}

export function publishThreadConversationUpdate(handle: ChannelHandle | undefined, conversation: ConversationRecord, hub: MessagingHub): void {
  if (handle === undefined) return;
  const visible = (reader: Principal | undefined) => canReadConversation(conversation, reader);
  const flat = { id: conversation.id, ...conversationToFlatRecord(conversation, hub) };
  handle.publish(`${MESSAGES_CHANNEL}://${conversation.id}`, { type: `${MESSAGES_CHANNEL}/conversationUpdated`, conversation: flat }, { visible });
  handle.publish(`${MESSAGES_CHANNEL}://${encodeURIComponent(conversation.sessionUri)}`, { type: `${MESSAGES_CHANNEL}/conversationUpdated`, conversation: flat }, { visible });
}

export function publishThreadMessageUpdate(handle: ChannelHandle | undefined, conversation: ConversationRecord | undefined, message: MessageRecord, hub: MessagingHub): void {
  if (handle === undefined) return;
  const visible = (reader: Principal | undefined) => conversation === undefined || canReadConversation(conversation, reader);
  const flat = messageToFlatRecord(message, hub);
  handle.publish(`${MESSAGES_CHANNEL}://${message.conversationId}`, { type: `${MESSAGES_CHANNEL}/messageUpdated`, message: flat }, { visible });
  if (conversation !== undefined) {
    handle.publish(`${MESSAGES_CHANNEL}://${encodeURIComponent(conversation.sessionUri)}`, { type: `${MESSAGES_CHANNEL}/messageUpdated`, message: flat }, { visible });
  }
}

export function messagingMethods(hub: MessagingHub, store: MessagingStore): Record<string, PluginMethod> {
  const resolveSessionUri = async (params: Record<string, unknown>): Promise<string> => {
    const raw = String(params['session'] ?? params['conversation'] ?? params['id'] ?? '').trim();
    if (raw === '') throw new Error('Expected session or conversation id');
    const byId = await store.getConversation(raw);
    return byId?.sessionUri ?? raw;
  };

  return {
    'x-ahpd/messaging/take': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params, reader) => {
        const sessionUri = await resolveSessionUri(params);
        const assignee = typeof params['assignee'] === 'string' && params['assignee'] !== ''
          ? params['assignee']
          : reader !== undefined ? `user:${reader.id}` : 'user:root';
        const conversation = await hub.take(sessionUri, assignee);
        return { conversation };
      },
    },
    'x-ahpd/messaging/release': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params) => {
        const sessionUri = await resolveSessionUri(params);
        const rawTarget = String(params['target'] ?? 'waiting');
        const target = rawTarget === 'flow' || rawTarget === 'bot' ? rawTarget : 'waiting';
        const responder = typeof params['responder'] === 'string' ? params['responder'] : undefined;
        const conversation = await hub.release(sessionUri, target, responder);
        return { conversation };
      },
    },
    'x-ahpd/messaging/assign': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params) => {
        const sessionUri = await resolveSessionUri(params);
        const assignee = String(params['assignee'] ?? '').trim();
        if (assignee === '') throw new Error('assignee is required (e.g. user:ana)');
        const conversation = await hub.assign(sessionUri, assignee);
        return { conversation };
      },
    },
    'x-ahpd/messaging/close': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params) => {
        const sessionUri = await resolveSessionUri(params);
        const conversation = await hub.closeConversation(sessionUri);
        return { conversation };
      },
    },
    'x-ahpd/messaging/read': {
      grant: 'messaging:view',
      authorize: async (_params, reader) => reader.can('session:read') === true,
      handle: async (params) => {
        const raw = String(params['conversation'] ?? params['session'] ?? params['id'] ?? '').trim();
        if (raw === '') throw new Error('Expected conversation or session id');
        const conversation = await hub.markRead(raw);
        return { conversation };
      },
    },
    'x-ahpd/messaging/messageAction': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params, reader) => {
        const conversation = String(params['conversation'] ?? params['session'] ?? '').trim();
        const messageId = String(params['messageId'] ?? params['turn'] ?? '').trim();
        const action = String(params['action'] ?? '').trim();
        if (conversation === '' || messageId === '' || action === '') {
          throw new Error('conversation, messageId (or turn), and action are required');
        }
        const actor = reader !== undefined ? `user:${reader.id}` : 'user:root';
        const input = typeof params['input'] === 'object' && params['input'] !== null
          ? params['input'] as Record<string, unknown>
          : {};
        const message = await hub.performMessageAction({ conversation, messageId, action, actor, input });
        return { message: messageToFlatRecord(message, hub) };
      },
    },
    'x-ahpd/messaging/link': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params, reader) => {
        const person = typeof params['person'] === 'string' && params['person'].startsWith('user:')
          ? params['person']
          : reader !== undefined ? `user:${reader.id}` : undefined;
        if (person === undefined) throw new Error('Cannot determine host person to link');
        const connectorId = typeof params['connectorId'] === 'string' ? params['connectorId'] : undefined;
        const issued = hub.issueLinkCode(person, connectorId);
        return { code: issued.code, person: issued.person, expiresAt: new Date(issued.expiresAt).toISOString() };
      },
    },
    'x-ahpd/messaging/send-template': {
      grant: 'messaging:manage',
      authorize: async (_params, reader) => reader.can('session:write') === true,
      handle: async (params, reader) => {
        const sessionUri = await resolveSessionUri(params);
        const name = String(params['name'] ?? '').trim();
        const language = typeof params['language'] === 'string' && params['language'] !== '' ? params['language'] : 'en_US';
        if (name === '') throw new Error('Template name is required');
        const values = Array.isArray(params['values'])
          ? params['values'].map(String)
          : typeof params['values'] === 'object' && params['values'] !== null
            ? Object.fromEntries(Object.entries(params['values'] as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
            : undefined;
        const sender = reader !== undefined ? `user:${reader.id}` : 'messaging:operator';
        const message = await hub.sendTemplateToConversation(sessionUri, sender, name, language, values);
        return { message };
      },
    },
    'x-ahpd/messaging/conversations': {
      grant: 'messaging:view',
      authorize: async (_params, reader) => reader.can('session:read') === true,
      handle: async (params, reader) => {
        const all = (await store.listConversations()).filter((one) => canReadConversation(one, reader));
        const mode = typeof params['mode'] === 'string' ? params['mode'] : undefined;
        const connectorId = typeof params['connectorId'] === 'string' ? params['connectorId'] : undefined;
        const assignee = typeof params['assignee'] === 'string' ? params['assignee'] : undefined;
        const team = typeof params['team'] === 'string' ? params['team'] : undefined;
        const conversations = all.filter((one) => {
          if (mode && one.mode !== mode) return false;
          if (connectorId && one.connectorId !== connectorId) return false;
          if (assignee && one.assignee !== assignee) return false;
          if (team && one.waitingTeam !== team && one.owner !== team) return false;
          return true;
        });
        return { conversations };
      },
    },
  };
}
