import { randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import type { MessageAttachment } from '@microsoft/agent-host-protocol';
import { ACTS_FOR_META, CONVERSATION_PROVIDER, reason } from '@ahpd/sdk';
import type { ConnectorOwner, ConversationBridge, Participant, PluginHost } from '@ahpd/sdk';
import { MESSAGING_PLATFORM_SLOT } from './contract.js';
import type { InboundEvent, MessagingPlatform, OutboundMessage, PlatformAddress } from './contract.js';
import { createMediaStore, extensionForMime, mediaUriOf } from './media.js';
import type { MediaStore, StoredMediaMeta } from './media.js';
import type { MessagingStore } from './store.js';
import type { ContactRecord, ConversationMode, ConversationRecord, MessageMedia, MessageRecord, MessagingOptions, PendingLinkCode, PersonLink } from './types.js';

export const MESSAGING_META_KEY = 'ahpd.messaging';

/** Parse a responder URI (`flow://id` or `bot://slug`) into its conversation participant id and mode. */
export const responderParticipantOf = (responder: string | undefined): { participantId: string; mode: 'flow' | 'bot' } | undefined => {
  if (responder === undefined || responder.trim() === '') return undefined;
  const trimmed = responder.trim();
  if (trimmed.startsWith('flow://')) {
    const id = trimmed.slice('flow://'.length).trim();
    return id === '' ? undefined : { participantId: `flow:${id}`, mode: 'flow' };
  }
  if (trimmed.startsWith('flow:')) {
    const id = trimmed.slice('flow:'.length).trim();
    return id === '' ? undefined : { participantId: `flow:${id}`, mode: 'flow' };
  }
  if (trimmed.startsWith('bot://')) {
    const slug = trimmed.slice('bot://'.length).trim();
    return slug === '' ? undefined : { participantId: `bot:${slug}`, mode: 'bot' };
  }
  if (trimmed.startsWith('bot:')) {
    const slug = trimmed.slice('bot:'.length).trim();
    return slug === '' ? undefined : { participantId: `bot:${slug}`, mode: 'bot' };
  }
  return undefined;
};

/** Build a standard AHP session attachment pointing at `messaging-media://<id>/<filename>`. */
const toSessionAttachment = (media: MessageMedia): MessageAttachment => {
  const uri = media.uri ?? mediaUriOf(media.id, media.mime, media.filename);
  const label = media.filename && media.filename.trim() !== ''
    ? media.filename.trim()
    : `${media.type}.${extensionForMime(media.mime)}`;
  return {
    type: 'resource',
    uri,
    label,
    contentType: media.mime,
    displayKind: media.type === 'image' || media.type === 'sticker' ? 'image' : 'document',
  } as MessageAttachment;
};

/** Whether a participant id is an automated responder (`flow:*` or `bot:*`). */
const isResponderParticipant = (id: string): boolean => id.startsWith('flow:') || id.startsWith('bot:');

export interface ApprovalRequest {
  id: string;
  session: string;
  chat: string;
  person: string;
  title: string;
  description?: string;
}

export interface MessagingHubEvents {
  onConversationChanged(conversation: ConversationRecord): void;
  onMessageChanged(message: MessageRecord): void;
  onContactChanged(contactId: string): void;
}

export interface MessagingHub {
  /** Discover and start all platforms contributed via `MESSAGING_PLATFORM_SLOT`. */
  startPlatforms(): Promise<void>;
  /** Stop all attached bridges and platforms. */
  close(): Promise<void>;
  /** Platform map by slug. */
  platform(name: string): MessagingPlatform | undefined;
  /** Ingest one normalized inbound event from any platform driver. */
  ingest(event: InboundEvent): Promise<void>;
  /** Open or find a conversation for a contact (used by contact `start` operation). */
  ensureConversationForContact(contact: ContactRecord): Promise<ConversationRecord>;

  // Outbound & conversation controls
  sendReply(sessionUri: string, senderParticipant: string, message: OutboundMessage): Promise<MessageRecord>;
  sendTemplateToConversation(sessionUri: string, senderParticipant: string, name: string, language: string, values?: Record<string, string> | string[]): Promise<MessageRecord>;
  react(sessionUri: string, targetExternalId: string, emoji: string): Promise<void>;
  markRead(conversationOrSession: string): Promise<ConversationRecord>;
  performMessageAction(params: {
    conversation: string;
    messageId: string;
    action: string;
    actor: string;
    input?: Record<string, unknown>;
  }): Promise<MessageRecord>;
  sendMediaToConversation(params: {
    conversation: string;
    sender: string;
    senderName?: string;
    type: 'image' | 'audio' | 'video' | 'document';
    mime: string;
    filename?: string;
    caption?: string;
    bytes: Uint8Array;
    replyTo?: string;
  }): Promise<MessageRecord>;
  readMedia(id: string): Promise<{ meta: StoredMediaMeta; bytes: Uint8Array } | undefined>;
  take(sessionUri: string, assignee: string): Promise<ConversationRecord>;
  release(sessionUri: string, target: 'waiting' | 'flow' | 'bot', responder?: string, team?: string): Promise<ConversationRecord>;
  assign(sessionUri: string, assignee: string): Promise<ConversationRecord>;
  closeConversation(sessionUri: string): Promise<ConversationRecord>;
  updateConversation(id: string, patch: { title?: string; mode?: ConversationMode; responder?: string; assignee?: string; waitingTeam?: string }): Promise<ConversationRecord>;
  handoff(sessionUri: string, target: { team?: string; person?: string; bot?: string; flow?: string; note?: string }): Promise<ConversationRecord>;
  updateContact(contactId: string, patch: { vars?: Record<string, unknown>; tags?: string[]; verified?: boolean; optedOut?: boolean; client?: string }): Promise<ContactRecord>;

  // Linked persons & approvals
  issueLinkCode(person: string, connectorId?: string): PendingLinkCode;
  notifyApprovalNeeded(approval: ApprovalRequest): Promise<void>;
  resolveSessionMeta(sessionUri: string): Record<string, unknown> | undefined;
}

export function createMessagingHub(
  host: PluginHost,
  store: MessagingStore,
  options: MessagingOptions,
  events: MessagingHubEvents,
  mediaStore: MediaStore = createMediaStore(join(host.configDir, 'messaging-media')),
): MessagingHub {
  const platforms = new Map<string, MessagingPlatform>();
  const startedPlatforms = new Set<string>();
  const bridgeDisposers = new Map<string, () => void>();
  const pendingCodes = new Map<string, PendingLinkCode>();
  const pendingApprovals = new Map<string, ApprovalRequest>();
  const sessionMetaCache = new Map<string, ConversationRecord>();
  const inboundQueues = new Map<string, Promise<void>>();
  const outboundQueues = new Map<string, Promise<void>>();
  const linkTtlMs = (options.linkCodeTtlSeconds ?? 600) * 1000;

  /** Run `fn` sequentially for a given key so slow media I/O cannot reorder messages in the same chat. */
  const enqueue = async <T>(queues: Map<string, Promise<void>>, key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    const tail = prev.then(() => next);
    queues.set(key, tail);
    await prev;
    try {
      return await fn();
    }
    finally {
      release();
      if (queues.get(key) === tail) queues.delete(key);
    }
  };

  let pluginConn: Awaited<ReturnType<PluginHost['connect']>> | undefined;
  let pluginConnReady: Promise<ReturnType<PluginHost['connect']>> | undefined;
  const conn = async (): Promise<ReturnType<PluginHost['connect']>> => {
    if (pluginConnReady !== undefined) return await pluginConnReady;
    pluginConnReady = (async () => {
      const peer = host.connect();
      await peer.request('initialize', {
        clientId: 'messaging',
        protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
      });
      pluginConn = peer;
      return peer;
    })();
    return await pluginConnReady;
  };

  const cacheConversation = (record: ConversationRecord): void => {
    sessionMetaCache.set(record.sessionUri, record);
    events.onConversationChanged(record);
  };

  const windowError = (conv: ConversationRecord, platform: MessagingPlatform): string | undefined => {
    if (platform.capabilities.window === undefined) return undefined;
    if (conv.windowUntil === undefined) {
      return `Messaging window is not open for ${conv.title}. Send an approved template with message_template instead.`;
    }
    if (Date.now() > Date.parse(conv.windowUntil)) {
      return `The ${platform.capabilities.window.hours}-hour messaging window for ${conv.title} has closed. Send an approved template with message_template instead.`;
    }
    return undefined;
  };

  const addressOf = (conv: ConversationRecord): PlatformAddress => ({
    chatId: conv.externalChatId,
    ...(conv.contactPhone === undefined ? {} : { phone: conv.contactPhone }),
    isGroup: conv.isGroup,
  });

  /** Build a `ConversationBridge` for one bridged host conversation session. */
  const attachBridge = (sessionUri: string): void => {
    if (bridgeDisposers.has(sessionUri)) return;
    const bridge: ConversationBridge = {
      beforeSend: async (msg) => await enqueue(outboundQueues, sessionUri, async () => {
        const conv = await store.findConversationBySession(sessionUri);
        if (conv === undefined) return undefined;
        const driver = platforms.get(conv.platform);
        if (driver === undefined) return { reject: `Messaging platform ${conv.platform} is not loaded.` };

        // Check window before accepting the turn.
        const blocked = windowError(conv, driver);
        if (blocked !== undefined) return { reject: blocked };

        // Implicit takeover when a host person (`user:<id>`) types in the conversation.
        if (msg.participant?.startsWith('user:') === true && (conv.mode !== 'person' || conv.assignee !== msg.participant)) {
          await claimConversation(conv, msg.participant);
        }

        // Resolve external replyTo message id if replying to a bridged turn.
        let replyToExternal: string | undefined;
        if (msg.replyTo !== undefined) {
          const msgs = await store.listMessages(conv.id);
          replyToExternal = msgs.find((one) => one.turnId === msg.replyTo)?.externalId;
        }

        // Dispatch outbound message via platform driver (preserving embedded media attachments or `@ahpd/flow` choices).
        const firstEmbedded = Array.isArray(msg.attachments)
          ? msg.attachments.find((one): one is Record<string, unknown> =>
            typeof one === 'object' && one !== null
            && (one as Record<string, unknown>)['type'] === 'embeddedResource'
            && typeof (one as Record<string, unknown>)['data'] === 'string')
          : undefined;

        let outbound: OutboundMessage;
        let outboundMedia: MessageMedia | undefined;
        let outboundType = 'text';

        if (firstEmbedded !== undefined) {
          const mime = typeof firstEmbedded['contentType'] === 'string' && firstEmbedded['contentType'] !== ''
            ? firstEmbedded['contentType']
            : 'application/octet-stream';
          const filename = typeof firstEmbedded['label'] === 'string' && firstEmbedded['label'] !== ''
            ? firstEmbedded['label']
            : undefined;
          const mediaType: 'image' | 'audio' | 'video' | 'document' = mime.startsWith('image/')
            ? 'image'
            : mime.startsWith('audio/')
              ? 'audio'
              : mime.startsWith('video/')
                ? 'video'
                : 'document';
          const bytes = new Uint8Array(Buffer.from(String(firstEmbedded['data']), 'base64'));
          const saved = await mediaStore.save({
            bytes,
            mime,
            ...(filename === undefined ? {} : { filename }),
            conversationId: conv.id,
          });
          let mediaId: string | undefined;
          if (driver.uploadMedia !== undefined) {
            const uploaded = await driver.uploadMedia(conv.connectorId, bytes, mime, filename);
            mediaId = uploaded.id;
          }
          outboundType = mediaType;
          outboundMedia = {
            id: saved.id,
            uri: mediaUriOf(saved.id, saved.mime, saved.filename),
            type: mediaType,
            mime: saved.mime,
            ...(saved.filename === undefined ? {} : { filename: saved.filename }),
            ...(msg.text.trim() === '' ? {} : { caption: msg.text }),
            size: saved.size,
          };
          outbound = {
            kind: 'media',
            media: mediaType,
            uri: mediaId ?? saved.id,
            mime,
            ...(filename === undefined ? {} : { filename }),
            ...(msg.text.trim() === '' ? {} : { caption: msg.text }),
            ...(replyToExternal === undefined ? {} : { replyTo: replyToExternal }),
          };
        }
        else {
          const flowMeta = typeof msg.meta?.['ahpd.flow'] === 'object' && msg.meta['ahpd.flow'] !== null
            ? msg.meta['ahpd.flow'] as Record<string, unknown>
            : undefined;
          outbound = Array.isArray(flowMeta?.['choices']) && flowMeta['choices'].length > 0
            ? {
              kind: 'choices',
              text: typeof flowMeta['text'] === 'string' ? flowMeta['text'] : msg.text,
              options: flowMeta['choices'] as { key: string; label: string; description?: string }[],
              ...(typeof flowMeta['button'] === 'string' ? { button: flowMeta['button'] } : {}),
              ...(replyToExternal === undefined ? {} : { replyTo: replyToExternal }),
            }
            : {
              kind: 'text',
              text: msg.text,
              ...(replyToExternal === undefined ? {} : { replyTo: replyToExternal }),
            };
        }
        const sent = await driver.send(conv.connectorId, addressOf(conv), outbound);

        const now = new Date().toISOString();
        const sender = msg.participant ?? 'user:unknown';
        const record: MessageRecord = {
          id: `m-${randomUUID().slice(0, 12)}`,
          conversationId: conv.id,
          connectorId: conv.connectorId,
          platform: conv.platform,
          externalId: sent.externalId,
          turnId: msg.turn,
          direction: 'outbound',
          sender,
          senderName: sender.replace(/^(user:|flow:|bot:)/, ''),
          ...(msg.replyTo === undefined ? {} : { replyTo: msg.replyTo }),
          text: msg.text,
          messageType: outboundType,
          ...(outboundMedia === undefined ? {} : { media: outboundMedia }),
          status: 'sent',
          reactions: {},
          timestamp: now,
        };
        await store.saveMessage(record);
        events.onMessageChanged(record);

        const updated: ConversationRecord = {
          ...conv,
          lastMessageText: msg.text.slice(0, 200),
          lastMessageAt: now,
          updatedAt: now,
        };
        await store.saveConversation(updated);
        cacheConversation(updated);

        return {
          meta: {
            [MESSAGING_META_KEY]: {
              platform: conv.platform,
              connectorId: conv.connectorId,
              conversationId: conv.id,
              externalId: sent.externalId,
              direction: 'outbound',
            },
          },
        };
      }),
    };
    const dispose = host.conversationAttachBridge(sessionUri, bridge);
    bridgeDisposers.set(sessionUri, dispose);
  };

  /** Mute all automated responder participants (`flow:*` / `bot:*`) on a bridged conversation. */
  const setResponderSpeaking = async (sessionUri: string, speaks: 'always' | 'mention-or-reply' | 'observe', ensureParticipantId?: string): Promise<void> => {
    const current = await host.conversationParticipants(sessionUri);
    if (current === undefined) return;
    let found = false;
    const next: Participant[] = current.map((one) => {
      if (ensureParticipantId !== undefined && one.id === ensureParticipantId) {
        found = true;
        return { ...one, speaks };
      }
      if (isResponderParticipant(one.id)) {
        return { ...one, speaks: ensureParticipantId === undefined ? speaks : 'observe' };
      }
      return one;
    });
    if (ensureParticipantId !== undefined && !found) {
      next.push({ id: ensureParticipantId, speaks });
    }
    await host.conversationSetParticipants(sessionUri, next);
  };

  /** Ensure a participant id (such as `user:root` or `contact:<id>`) is listed on the conversation before posting. */
  const ensureParticipant = async (sessionUri: string, id: string, name?: string): Promise<void> => {
    const current = await host.conversationParticipants(sessionUri);
    if (current === undefined || current.some((one) => one.id === id)) return;
    await host.conversationSetParticipants(sessionUri, [
      ...current,
      { id, ...(name !== undefined && name !== '' ? { name } : {}) },
    ]);
  };

  const claimConversation = async (conv: ConversationRecord, assignee: string): Promise<ConversationRecord> => {
    const now = new Date().toISOString();
    const { waitingTeam: _drop, ...rest } = conv;
    const updated: ConversationRecord = {
      ...rest,
      mode: 'person',
      assignee,
      unreadCount: 0,
      responderChangedAt: now,
      updatedAt: now,
    };
    await store.saveConversation(updated);
    cacheConversation(updated);
    try {
      await setResponderSpeaking(conv.sessionUri, 'observe');
    }
    catch (error) {
      host.log.warn(`messaging: failed to mute responder on takeover for ${conv.sessionUri}: ${reason(error)}`);
    }
    return updated;
  };

  /** Resolve or create an external contact record from an inbound message. */
  const resolveContact = async (event: Extract<InboundEvent, { kind: 'message' }>): Promise<ContactRecord> => {
    const now = event.timestamp || new Date().toISOString();
    const existing = await store.findContact(event.connectorId, event.senderId);
    if (existing !== undefined) {
      const updated: ContactRecord = {
        ...existing,
        name: event.senderName && event.senderName.trim() !== '' ? event.senderName.trim() : existing.name,
        ...(event.senderPhone ? { phone: event.senderPhone } : {}),
        ...(event.senderUsername ? { username: event.senderUsername } : {}),
        lastSpoke: now,
        updatedAt: now,
      };
      await store.saveContact(updated);
      events.onContactChanged(updated.id);
      return updated;
    }
    const created: ContactRecord = {
      id: `c-${event.platform}-${randomUUID().slice(0, 10)}`,
      platform: event.platform,
      connectorId: event.connectorId,
      externalUserId: event.senderId,
      ...(event.senderPhone ? { phone: event.senderPhone } : {}),
      name: event.senderName && event.senderName.trim() !== '' ? event.senderName.trim() : event.senderId,
      ...(event.senderUsername ? { username: event.senderUsername } : {}),
      ...(event.owner === undefined ? {} : { owner: event.owner }),
      tags: [],
      vars: {},
      verified: false,
      optedOut: false,
      lastSpoke: now,
      createdAt: now,
      updatedAt: now,
    };
    await store.saveContact(created);
    events.onContactChanged(created.id);
    return created;
  };

  /** Create a host `conversation` session for an external chat and attach its bridge. */
  const createBridgedConversation = async (params: {
    platform: string;
    connectorId: string;
    externalChatId: string;
    isGroup: boolean;
    title: string;
    owner?: ConnectorOwner;
    contact?: ContactRecord;
    responder?: string;
    windowUntil?: string;
  }): Promise<ConversationRecord> => {
    const id = `conv-${randomUUID().slice(0, 12)}`;
    const sessionUri = `ahp-session:/${randomUUID()}`;
    const responderUri = params.responder ?? options.defaultResponder;
    const resp = responderParticipantOf(responderUri);
    const participants: Participant[] = [];

    if (params.owner !== undefined && (params.owner.startsWith('user:') || params.owner.startsWith('team:'))) {
      participants.push({ id: params.owner });
    }
    if (params.contact !== undefined) {
      participants.push({ id: `contact:${params.contact.id}`, name: params.contact.name });
    }
    if (resp !== undefined) {
      participants.push({ id: resp.participantId, speaks: params.isGroup ? 'mention-or-reply' : 'always' });
    }

    const client = await conn();
    const actsFor = params.owner !== undefined && (params.owner.startsWith('user:') || params.owner.startsWith('root:'))
      ? params.owner
      : undefined;
    await client.request('createSession', {
      channel: sessionUri,
      provider: CONVERSATION_PROVIDER,
      config: { title: params.title, participants },
      ...(actsFor === undefined ? {} : { _meta: { 'ahpd.actsFor': actsFor } }),
    });

    const now = new Date().toISOString();
    const record: ConversationRecord = {
      id,
      sessionUri,
      platform: params.platform,
      connectorId: params.connectorId,
      externalChatId: params.externalChatId,
      isGroup: params.isGroup,
      title: params.title,
      ...(params.owner === undefined ? {} : { owner: params.owner }),
      ...(params.contact === undefined ? {} : { contactId: params.contact.id, ...(params.contact.phone === undefined ? {} : { contactPhone: params.contact.phone }) }),
      mode: resp?.mode ?? 'waiting',
      ...(responderUri === undefined ? {} : { responder: responderUri }),
      ...(resp === undefined && params.owner?.startsWith('team:') ? { waitingTeam: params.owner } : {}),
      ...(params.windowUntil === undefined ? {} : { windowUntil: params.windowUntil }),
      unreadCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await store.saveConversation(record);
    attachBridge(sessionUri);
    cacheConversation(record);
    return record;
  };

  /** Ensure a contact participant exists on an existing conversation session. */
  const ensureContactParticipant = async (sessionUri: string, contact: ContactRecord): Promise<void> => {
    const current = await host.conversationParticipants(sessionUri);
    if (current === undefined) return;
    const pid = `contact:${contact.id}`;
    if (current.some((one) => one.id === pid)) return;
    await host.conversationSetParticipants(sessionUri, [...current, { id: pid, name: contact.name }]);
  };

  /** Handle a linked host person (`user:<id>`) writing on WhatsApp/Telegram. */
  const handleLinkedPersonMessage = async (link: PersonLink, event: Extract<InboundEvent, { kind: 'message' }>): Promise<void> => {
    const driver = platforms.get(event.platform);
    const addr: PlatformAddress = { chatId: event.chatId, ...(event.senderPhone ? { phone: event.senderPhone } : {}) };

    // Handle interactive approval replies (`approve:<id>` / `deny:<id>`).
    if (event.choiceKey !== undefined && (event.choiceKey.startsWith('approve:') || event.choiceKey.startsWith('deny:'))) {
      const approved = event.choiceKey.startsWith('approve:');
      const reqId = event.choiceKey.slice(event.choiceKey.indexOf(':') + 1);
      const pending = pendingApprovals.get(reqId);
      if (pending === undefined || pending.person !== link.person) {
        if (driver !== undefined) {
          await driver.send(event.connectorId, addr, { kind: 'text', text: 'That approval request is no longer pending.' });
        }
        return;
      }
      pendingApprovals.delete(reqId);
      const key = await host.personKey(link.person);
      if (key === undefined) {
        if (driver !== undefined) {
          await driver.send(event.connectorId, addr, { kind: 'text', text: `Cannot act as ${link.person}: user requires an external issuer.` });
        }
        return;
      }
      const client = await conn();
      await client.request('dispatchAction', {
        channel: pending.chat,
        action: { type: 'chat/toolCallConfirmed', toolCallId: pending.id, confirmed: approved },
      });
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, { kind: 'text', text: approved ? `Approved: ${pending.title}` : `Denied: ${pending.title}` });
      }
      return;
    }

    // Route regular linked-person messages into their personal bridged conversation via `personKey`.
    const key = await host.personKey(link.person);
    if (key === undefined) {
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, {
          kind: 'text',
          text: `Cannot route messages as ${link.person} because that account requires an external identity issuer.`,
        });
      }
      return;
    }

    let sessionUri = link.sessionUri;
    if (sessionUri === undefined || !(await host.sessionOpens(sessionUri))) {
      sessionUri = `ahp-session:/${randomUUID()}`;
      const client = await conn();
      const resp = responderParticipantOf(event.responder ?? options.defaultResponder);
      const participants: Participant[] = [
        { id: link.person },
        ...(resp === undefined ? [] : [{ id: resp.participantId, speaks: 'always' as const }]),
      ];
      await client.request('createSession', {
        channel: sessionUri,
        provider: CONVERSATION_PROVIDER,
        config: { title: `${link.person} (${event.platform})`, participants },
        _meta: { [ACTS_FOR_META]: link.person },
      });
      const updatedLink: PersonLink = { ...link, sessionUri };
      await store.saveLink(updatedLink);

      // Register a bridged conversation record so replies go back to the person's phone.
      const windowHours = driver?.capabilities.window?.hours;
      const windowUntil = windowHours === undefined ? undefined : new Date(Date.now() + windowHours * 3600_000).toISOString();
      const now = new Date().toISOString();
      const convRecord: ConversationRecord = {
        id: `conv-person-${randomUUID().slice(0, 10)}`,
        sessionUri,
        platform: event.platform,
        connectorId: event.connectorId,
        externalChatId: event.chatId,
        isGroup: false,
        title: `${link.person} (${event.platform})`,
        owner: link.person as ConnectorOwner,
        ...(event.senderPhone ? { contactPhone: event.senderPhone } : {}),
        mode: responderParticipantOf(event.responder ?? options.defaultResponder)?.mode ?? 'person',
        ...(windowUntil === undefined ? {} : { windowUntil }),
        unreadCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      await store.saveConversation(convRecord);
      attachBridge(sessionUri);
      cacheConversation(convRecord);
    }
    else {
      attachBridge(sessionUri);
    }

    // Mirror inbound turn as the linked person (`skipBridge: true` avoids echoing back to their phone).
    await host.conversationPost(sessionUri, link.person, event.text, {
      skipBridge: true,
      meta: {
        [MESSAGING_META_KEY]: {
          platform: event.platform,
          connectorId: event.connectorId,
          externalId: event.externalId,
          direction: 'inbound',
          linkedPerson: link.person,
          ...(event.choiceKey === undefined ? {} : { choiceKey: event.choiceKey }),
        },
      },
    });
  };

  /** Check for `link <code>` message and complete linking if valid. */
  const tryCompleteLinkCode = async (event: Extract<InboundEvent, { kind: 'message' }>): Promise<boolean> => {
    const match = /^\s*link\s+(\d{6})\s*$/i.exec(event.text);
    if (!match) return false;
    const code = match[1] as string;
    const pending = pendingCodes.get(code);
    const driver = platforms.get(event.platform);
    const addr: PlatformAddress = { chatId: event.chatId, ...(event.senderPhone ? { phone: event.senderPhone } : {}) };
    if (pending === undefined || pending.expiresAt < Date.now()) {
      pendingCodes.delete(code);
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, { kind: 'text', text: 'That link code is invalid or has expired.' });
      }
      return true;
    }
    if (pending.connectorId !== undefined && pending.connectorId !== event.connectorId) {
      return false;
    }
    pendingCodes.delete(code);
    const key = await host.personKey(pending.person);
    if (key === undefined) {
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, {
          kind: 'text',
          text: `Could not link ${pending.person}: account requires an external identity issuer.`,
        });
      }
      return true;
    }
    const link: PersonLink = {
      id: `link-${randomUUID().slice(0, 12)}`,
      platform: event.platform,
      connectorId: event.connectorId,
      externalUserId: event.senderId,
      person: pending.person,
      linkedAt: new Date().toISOString(),
    };
    await store.saveLink(link);
    if (driver !== undefined) {
      await driver.send(event.connectorId, addr, {
        kind: 'text',
        text: `Linked to ${pending.person} on ${host.hostName}.`,
      });
    }
    return true;
  };

  const ingest = async (event: InboundEvent): Promise<void> => {
    if (event.kind === 'message' || event.kind === 'group_update') {
      await enqueue(inboundQueues, `${event.connectorId}:${event.chatId}`, async () => await ingestNow(event));
      return;
    }
    await ingestNow(event);
  };

  const ingestNow = async (event: InboundEvent): Promise<void> => {
    if (event.kind === 'status') {
      const updated = await store.updateMessageStatus(event.connectorId, event.externalId, event.status, event.error);
      if (updated !== undefined) events.onMessageChanged(updated);
      return;
    }

    if (event.kind === 'reaction') {
      const updated = await store.updateMessageReaction(event.connectorId, event.targetExternalId, event.senderId, event.emoji);
      if (updated !== undefined) events.onMessageChanged(updated);
      return;
    }

    if (event.kind === 'group_update') {
      const conv = await store.findConversationByExternal(event.connectorId, event.chatId);
      if (conv === undefined) return;
      attachBridge(conv.sessionUri);
      const current = await host.conversationParticipants(conv.sessionUri);
      if (current === undefined) return;
      let next = [...current];
      for (const added of event.added ?? []) {
        const contact = await store.findContact(event.connectorId, added.id);
        const pid = contact === undefined ? `contact:${added.id}` : `contact:${contact.id}`;
        if (!next.some((one) => one.id === pid)) {
          next.push({ id: pid, ...(added.name ? { name: added.name } : {}) });
        }
      }
      if (event.removed && event.removed.length > 0) {
        const removedSet = new Set(event.removed);
        const toDrop = new Set<string>();
        for (const extId of removedSet) {
          const contact = await store.findContact(event.connectorId, extId);
          toDrop.add(contact === undefined ? `contact:${extId}` : `contact:${contact.id}`);
        }
        next = next.filter((one) => !toDrop.has(one.id));
      }
      await host.conversationSetParticipants(conv.sessionUri, next);
      if (event.title !== undefined && event.title !== conv.title) {
        const updated = { ...conv, title: event.title, updatedAt: new Date().toISOString() };
        await store.saveConversation(updated);
        cacheConversation(updated);
      }
      return;
    }

    // Inbound message
    const fresh = await store.markSeen(event.connectorId, event.externalId);
    if (!fresh) return;

    // 1. Check link code handshake
    if (event.allowPersons !== false && await tryCompleteLinkCode(event)) return;

    // 2. Check linked host person (for 1:1 messages)
    if (!event.isGroup && event.allowPersons !== false) {
      const link = await store.findLink(event.connectorId, event.senderId);
      if (link !== undefined) {
        await handleLinkedPersonMessage(link, event);
        return;
      }
    }

    // 3. External contact conversation
    const contact = await resolveContact(event);
    const driver = platforms.get(event.platform);
    const windowHours = driver?.capabilities.window?.hours;
    const windowUntil = windowHours === undefined ? undefined : new Date(Date.now() + windowHours * 3600_000).toISOString();

    let conv = await store.findConversationByExternal(event.connectorId, event.chatId);
    if (conv === undefined) {
      conv = await createBridgedConversation({
        platform: event.platform,
        connectorId: event.connectorId,
        externalChatId: event.chatId,
        isGroup: event.isGroup === true,
        title: event.isGroup ? (event.groupTitle ?? event.chatId) : contact.name,
        ...(event.owner === undefined ? {} : { owner: event.owner }),
        contact,
        ...(event.responder === undefined ? {} : { responder: event.responder }),
        ...(windowUntil === undefined ? {} : { windowUntil }),
      });
    }
    else {
      attachBridge(conv.sessionUri);
      await ensureContactParticipant(conv.sessionUri, contact);
      // Re-open closed conversation back to its default responder
      let nextMode: ConversationMode = conv.mode;
      if (conv.mode === 'closed') {
        const resp = responderParticipantOf(conv.responder ?? event.responder ?? options.defaultResponder);
        nextMode = resp?.mode ?? 'waiting';
        if (resp !== undefined) {
          await setResponderSpeaking(conv.sessionUri, conv.isGroup ? 'mention-or-reply' : 'always', resp.participantId);
        }
      }
      conv = {
        ...conv,
        mode: nextMode,
        ...(windowUntil === undefined ? {} : { windowUntil }),
        ...(contact.phone === undefined ? {} : { contactPhone: contact.phone }),
        unreadCount: conv.unreadCount + 1,
        lastMessageText: event.text.slice(0, 200),
        lastMessageAt: event.timestamp,
        updatedAt: new Date().toISOString(),
      };
      await store.saveConversation(conv);
      cacheConversation(conv);
    }

    // Map external replyTo to internal turn id if known
    let replyToTurn: string | undefined;
    if (event.replyToExternalId !== undefined) {
      const parent = await store.findMessageByExternal(event.connectorId, event.replyToExternalId);
      replyToTurn = parent?.turnId;
    }

    const turnMeta: Record<string, unknown> = {
      [MESSAGING_META_KEY]: {
        platform: event.platform,
        connectorId: event.connectorId,
        conversationId: conv.id,
        contactId: contact.id,
        externalId: event.externalId,
        direction: 'inbound',
        messageType: event.messageType,
        ...(event.choiceKey === undefined ? {} : { choiceKey: event.choiceKey, choiceLabel: event.choiceLabel }),
        ...(event.location === undefined ? {} : { location: event.location }),
        ...(event.media === undefined ? {} : { media: event.media }),
        ...(conv.windowUntil === undefined ? {} : { windowUntil: conv.windowUntil }),
        ...(conv.responderChangedAt === undefined ? {} : { responderChangedAt: conv.responderChangedAt }),
        contactVars: contact.vars,
        contactTags: contact.tags,
        contactName: contact.name,
      },
    };

    // Download & persist inbound media when present so UI clients can render images/audio/video/docs
    let storedMedia: MessageMedia | undefined;
    if (event.media !== undefined) {
      const m = event.media;
      const mediaKind: MessageMedia['type'] =
        event.messageType === 'image' || event.messageType === 'audio' || event.messageType === 'video' || event.messageType === 'sticker'
          ? event.messageType
          : 'document';
      if (m.id !== undefined && driver?.downloadMedia !== undefined) {
        try {
          const downloaded = await driver.downloadMedia(event.connectorId, m.id);
          const saved = await mediaStore.save({
            bytes: downloaded.bytes,
            mime: downloaded.mime || m.mime || 'application/octet-stream',
            ...(m.filename === undefined ? {} : { filename: m.filename }),
            conversationId: conv.id,
          });
          storedMedia = {
            id: saved.id,
            uri: mediaUriOf(saved.id, saved.mime, saved.filename),
            type: mediaKind,
            mime: saved.mime,
            ...(saved.filename === undefined ? {} : { filename: saved.filename }),
            ...(m.caption === undefined ? {} : { caption: m.caption }),
            size: saved.size,
          };
        }
        catch (error) {
          host.log.warn(`messaging: failed to download inbound media ${m.id}: ${reason(error)}`);
        }
      }
      if (storedMedia === undefined && m.url !== undefined) {
        storedMedia = {
          id: m.id ?? `ext-${randomUUID().slice(0, 10)}`,
          type: mediaKind,
          mime: m.mime ?? 'application/octet-stream',
          ...(m.filename === undefined ? {} : { filename: m.filename }),
          ...(m.caption === undefined ? {} : { caption: m.caption }),
          url: m.url,
        };
      }
    }

    const mediaPreviewLabel = (type: MessageMedia['type']): string =>
      type === 'image' ? '📷 Image' : type === 'audio' ? '🎵 Audio' : type === 'video' ? '🎬 Video' : type === 'sticker' ? '🏷 Sticker' : '📄 Document';
    const isMediaPlaceholder = storedMedia !== undefined && /^\[(image|audio|video|document|sticker)\]$/i.test(event.text.trim());
    const cleanText = isMediaPlaceholder ? (storedMedia?.caption ?? '') : event.text;

    if (storedMedia !== undefined) {
      const preview = cleanText !== '' ? cleanText : (storedMedia.filename ?? mediaPreviewLabel(storedMedia.type));
      conv = { ...conv, lastMessageText: preview.slice(0, 200), lastMessageAt: event.timestamp, updatedAt: event.timestamp };
      await store.saveConversation(conv);
      cacheConversation(conv);
    }

    const turnText = cleanText !== ''
      ? cleanText
      : storedMedia !== undefined
        ? (storedMedia.filename ?? mediaPreviewLabel(storedMedia.type))
        : event.text;

    const turnId = await host.conversationPost(conv.sessionUri, `contact:${contact.id}`, turnText, {
      ...(replyToTurn === undefined ? {} : { replyTo: replyToTurn }),
      ...(storedMedia === undefined ? {} : { attachments: [toSessionAttachment(storedMedia)] }),
      meta: turnMeta,
      skipBridge: true,
    });

    const msgRecord: MessageRecord = {
      id: `m-${randomUUID().slice(0, 12)}`,
      conversationId: conv.id,
      connectorId: event.connectorId,
      platform: event.platform,
      externalId: event.externalId,
      turnId,
      direction: 'inbound',
      sender: `contact:${contact.id}`,
      senderName: contact.name,
      ...(replyToTurn === undefined ? {} : { replyTo: replyToTurn }),
      text: cleanText,
      messageType: event.messageType,
      ...(storedMedia === undefined ? {} : { media: storedMedia }),
      status: 'delivered',
      reactions: {},
      timestamp: event.timestamp,
    };
    await store.saveMessage(msgRecord);
    events.onMessageChanged(msgRecord);

    // Fire automation trigger
    host.fireTrigger('messaging', 'message', {
      platform: event.platform,
      connectorId: event.connectorId,
      conversationId: conv.id,
      sessionUri: conv.sessionUri,
      contactId: contact.id,
      contactName: contact.name,
      text: event.text,
      messageType: event.messageType,
      ...(event.choiceKey === undefined ? {} : { choiceKey: event.choiceKey }),
      mode: conv.mode,
    }, conv.owner);
  };

  const sendStructured = async (sessionUri: string, senderParticipant: string, message: OutboundMessage): Promise<MessageRecord> =>
    await enqueue(outboundQueues, sessionUri, async () => {
      const conv = await store.findConversationBySession(sessionUri);
    if (conv === undefined) throw new Error(`No bridged messaging conversation found for session ${sessionUri}`);
    const driver = platforms.get(conv.platform);
    if (driver === undefined) throw new Error(`Messaging platform ${conv.platform} is not loaded`);

    if (message.kind !== 'template') {
      const blocked = windowError(conv, driver);
      if (blocked !== undefined) throw new Error(blocked);
    }

    const sent = await driver.send(conv.connectorId, addressOf(conv), message);
    const renderedText = message.kind === 'text'
      ? message.text
      : message.kind === 'choices'
        ? `${message.text}\n${message.options.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`
        : message.kind === 'template'
          ? `[template: ${message.name}]`
          : message.kind === 'media'
            ? (message.caption ?? `[${message.media}: ${message.uri}]`)
            : message.kind === 'location'
              ? `[location: ${message.name ?? `${message.lat},${message.lng}`}]`
              : `[contact: ${message.name}]`;

    attachBridge(conv.sessionUri);
    // Ensure sender participant is listed if it's a responder
    const current = await host.conversationParticipants(conv.sessionUri);
    if (current !== undefined && !current.some((one) => one.id === senderParticipant)) {
      await host.conversationSetParticipants(conv.sessionUri, [...current, { id: senderParticipant }]);
    }

    const turnId = await host.conversationPost(conv.sessionUri, senderParticipant, renderedText, {
      skipBridge: true,
      meta: {
        [MESSAGING_META_KEY]: {
          platform: conv.platform,
          connectorId: conv.connectorId,
          conversationId: conv.id,
          externalId: sent.externalId,
          direction: 'outbound',
          messageType: message.kind,
          ...(message.kind === 'choices' ? { choices: message.options } : {}),
          ...(message.kind === 'template' ? { template: message.name, language: message.language } : {}),
        },
      },
    });

    const now = new Date().toISOString();
    const record: MessageRecord = {
      id: `m-${randomUUID().slice(0, 12)}`,
      conversationId: conv.id,
      connectorId: conv.connectorId,
      platform: conv.platform,
      externalId: sent.externalId,
      turnId,
      direction: 'outbound',
      sender: senderParticipant,
      text: renderedText,
      messageType: message.kind,
      status: 'sent',
      reactions: {},
      timestamp: now,
    };
    await store.saveMessage(record);
    events.onMessageChanged(record);

    const updated: ConversationRecord = {
      ...conv,
      lastMessageText: renderedText.slice(0, 200),
      lastMessageAt: now,
      updatedAt: now,
    };
      await store.saveConversation(updated);
      cacheConversation(updated);
      return record;
    });

  return {
    startPlatforms: async () => {
      // Warm existing conversations so bridges & session metadata are live after restart.
      for (const existing of await store.listConversations()) {
        sessionMetaCache.set(existing.sessionUri, existing);
        try { attachBridge(existing.sessionUri); }
        catch { /* host conversations store may not be open yet in unit tests */ }
      }
      const contributed = host.contributions<MessagingPlatform>(MESSAGING_PLATFORM_SLOT);
      for (const driver of contributed) {
        if (typeof driver?.platform !== 'string' || typeof driver.start !== 'function') continue;
        platforms.set(driver.platform, driver);
        if (startedPlatforms.has(driver.platform)) continue;
        startedPlatforms.add(driver.platform);
        await driver.start({ ingest });
      }
    },

    close: async () => {
      for (const dispose of bridgeDisposers.values()) dispose();
      bridgeDisposers.clear();
      for (const driver of platforms.values()) {
        await driver.stop?.();
      }
      pluginConn?.close();
      pluginConn = undefined;
    },

    platform: (name) => platforms.get(name),
    ingest,

    ensureConversationForContact: async (contact) => {
      const existing = await store.findConversationByExternal(contact.connectorId, contact.externalUserId);
      if (existing !== undefined) {
        attachBridge(existing.sessionUri);
        return existing;
      }
      return await createBridgedConversation({
        platform: contact.platform,
        connectorId: contact.connectorId,
        externalChatId: contact.externalUserId,
        isGroup: false,
        title: contact.name,
        ...(contact.owner === undefined ? {} : { owner: contact.owner }),
        contact,
      });
    },

    sendReply: sendStructured,
    sendTemplateToConversation: (sessionUri, senderParticipant, name, language, values) =>
      sendStructured(sessionUri, senderParticipant, { kind: 'template', name, language, ...(values === undefined ? {} : { values }) }),

    react: async (sessionUri, targetExternalId, emoji) => {
      const conv = await store.findConversationBySession(sessionUri);
      if (conv === undefined) throw new Error(`No bridged messaging conversation found for session ${sessionUri}`);
      const driver = platforms.get(conv.platform);
      if (driver?.react === undefined) throw new Error(`Platform ${conv.platform} does not support reactions`);
      await driver.react(conv.connectorId, addressOf(conv), targetExternalId, emoji);
      const updated = await store.updateMessageReaction(conv.connectorId, targetExternalId, 'self', emoji);
      if (updated !== undefined) events.onMessageChanged(updated);
    },

    take: async (sessionUri, assignee) => {
      const conv = await store.findConversationBySession(sessionUri);
      if (conv === undefined) throw new Error(`No bridged conversation for ${sessionUri}`);
      attachBridge(conv.sessionUri);
      return await claimConversation(conv, assignee);
    },

    assign: async (sessionUri, assignee) => {
      const conv = await store.findConversationBySession(sessionUri);
      if (conv === undefined) throw new Error(`No bridged conversation for ${sessionUri}`);
      attachBridge(conv.sessionUri);
      return await claimConversation(conv, assignee);
    },

    release: async (sessionUri, target, responder, team) => {
      const conv = await store.findConversationBySession(sessionUri);
      if (conv === undefined) throw new Error(`No bridged conversation for ${sessionUri}`);
      attachBridge(conv.sessionUri);
      const now = new Date().toISOString();
      if (target === 'waiting') {
        await setResponderSpeaking(conv.sessionUri, 'observe');
        const { assignee: _a, waitingTeam: _w, ...rest } = conv;
        const rawTeam = team?.trim();
        const explicitTeam = rawTeam !== undefined && rawTeam !== ''
          ? (rawTeam.includes(':') ? rawTeam : `team:${rawTeam}`)
          : undefined;
        const waitingTeam = explicitTeam ?? (conv.owner?.startsWith('team:') ? conv.owner : conv.waitingTeam);
        const updated: ConversationRecord = {
          ...rest,
          mode: 'waiting',
          ...(waitingTeam === undefined ? {} : { waitingTeam }),
          responderChangedAt: now,
          updatedAt: now,
        };
        await store.saveConversation(updated);
        cacheConversation(updated);
        host.fireTrigger('messaging', 'waiting', { conversationId: updated.id, sessionUri, team: updated.waitingTeam }, updated.owner);
        return updated;
      }
      const nextResponder = responder ?? conv.responder ?? options.defaultResponder;
      const parsed = responderParticipantOf(nextResponder);
      if (parsed === undefined) throw new Error(`Release to ${target} requires a valid responder URI (flow://<id> or bot://<slug>)`);
      await setResponderSpeaking(conv.sessionUri, conv.isGroup ? 'mention-or-reply' : 'always', parsed.participantId);
      const { assignee: _a2, waitingTeam: _w2, ...rest2 } = conv;
      const updated: ConversationRecord = {
        ...rest2,
        mode: parsed.mode,
        ...(nextResponder === undefined ? {} : { responder: nextResponder }),
        responderChangedAt: now,
        updatedAt: now,
      };
      await store.saveConversation(updated);
      cacheConversation(updated);
      return updated;
    },

    closeConversation: async (sessionUri) => {
      const conv = await store.findConversationBySession(sessionUri);
      if (conv === undefined) throw new Error(`No bridged conversation for ${sessionUri}`);
      attachBridge(conv.sessionUri);
      await setResponderSpeaking(conv.sessionUri, 'observe');
      const { assignee: _a, waitingTeam: _w, ...rest } = conv;
      const now = new Date().toISOString();
      const updated: ConversationRecord = {
        ...rest,
        mode: 'closed',
        unreadCount: 0,
        responderChangedAt: now,
        updatedAt: now,
      };
      await store.saveConversation(updated);
      cacheConversation(updated);
      return updated;
    },

    updateConversation: async (id, patch) => {
      const existing = await store.getConversation(id) ?? await store.findConversationBySession(id);
      if (existing === undefined) throw new Error(`Conversation ${id} not found`);
      attachBridge(existing.sessionUri);

      const rawResponder = patch.responder?.trim();
      const rawAssignee = patch.assignee?.trim();
      const rawWaitingTeam = patch.waitingTeam?.trim();
      const rawTitle = patch.title?.trim();

      // Normalize responder URI if the user typed a bare slug with mode `bot`/`flow` or `bot:<slug>`
      let normalizedResponder = rawResponder !== undefined && rawResponder !== '' ? rawResponder : existing.responder;
      if (rawResponder !== undefined && rawResponder === '') {
        normalizedResponder = undefined;
      }
      else if (normalizedResponder !== undefined && !normalizedResponder.includes('://')) {
        if (normalizedResponder.startsWith('bot:')) normalizedResponder = `bot://${normalizedResponder.slice(4)}`;
        else if (normalizedResponder.startsWith('flow:')) normalizedResponder = `flow://${normalizedResponder.slice(5)}`;
        else if (patch.mode === 'bot') normalizedResponder = `bot://${normalizedResponder}`;
        else if (patch.mode === 'flow') normalizedResponder = `flow://${normalizedResponder}`;
      }

      // Infer mode if responder changed without an explicit mode change
      const parsedResponder = responderParticipantOf(normalizedResponder);
      let nextMode: ConversationMode = patch.mode ?? existing.mode;
      if (patch.mode === undefined && rawResponder !== undefined && parsedResponder !== undefined) {
        nextMode = parsedResponder.mode;
      }

      // Apply participant speaking/assignment changes on the underlying host conversation
      if (nextMode === 'bot' || nextMode === 'flow') {
        if (parsedResponder === undefined || parsedResponder.mode !== nextMode) {
          throw new Error(`Mode '${nextMode}' requires a valid responder URI (e.g. ${nextMode}://<name>).`);
        }
        await setResponderSpeaking(existing.sessionUri, existing.isGroup ? 'mention-or-reply' : 'always', parsedResponder.participantId);
      }
      else {
        await setResponderSpeaking(existing.sessionUri, 'observe');
      }

      if (nextMode === 'person' && rawAssignee !== undefined && rawAssignee !== '') {
        await ensureParticipant(existing.sessionUri, rawAssignee);
      }

      const now = new Date().toISOString();
      const { responder: _r, assignee: _a, waitingTeam: _w, ...base } = existing;
      const finalAssignee = nextMode === 'person' ? (rawAssignee || existing.assignee || 'user:root') : undefined;
      const finalWaitingTeam = nextMode === 'waiting' ? (rawWaitingTeam || existing.waitingTeam) : undefined;
      const responderChanged = nextMode !== existing.mode || normalizedResponder !== existing.responder;

      const updated: ConversationRecord = {
        ...base,
        ...(rawTitle !== undefined && rawTitle !== '' ? { title: rawTitle } : {}),
        mode: nextMode,
        ...(normalizedResponder === undefined ? {} : { responder: normalizedResponder }),
        ...(finalAssignee === undefined ? {} : { assignee: finalAssignee }),
        ...(finalWaitingTeam === undefined ? {} : { waitingTeam: finalWaitingTeam }),
        ...(nextMode === 'closed' ? { unreadCount: 0 } : {}),
        ...(responderChanged ? { responderChangedAt: now } : {}),
        updatedAt: now,
      };
      await store.saveConversation(updated);
      cacheConversation(updated);
      return updated;
    },

    handoff: async (sessionUri, target) => {
      const conv = await store.findConversationBySession(sessionUri);
      if (conv === undefined) throw new Error(`No bridged conversation for ${sessionUri}`);
      attachBridge(conv.sessionUri);
      const now = new Date().toISOString();
      if (target.person !== undefined && target.person.trim() !== '') {
        const raw = target.person.trim();
        const assignee = raw.includes(':') ? raw : `user:${raw}`;
        return await claimConversation(conv, assignee);
      }
      if (target.bot !== undefined && target.bot.trim() !== '') {
        const slug = target.bot.trim().replace(/^bot:\/\/|^bot:/, '');
        const uri = `bot://${slug}`;
        const parsed = responderParticipantOf(uri)!;
        await setResponderSpeaking(conv.sessionUri, conv.isGroup ? 'mention-or-reply' : 'always', parsed.participantId);
        const { assignee: _a, waitingTeam: _w, ...rest } = conv;
        const updated: ConversationRecord = { ...rest, mode: 'bot', responder: uri, responderChangedAt: now, updatedAt: now };
        await store.saveConversation(updated);
        cacheConversation(updated);
        return updated;
      }
      if (target.flow !== undefined && target.flow.trim() !== '') {
        const id = target.flow.trim().replace(/^flow:\/\/|^flow:/, '');
        const uri = `flow://${id}`;
        const parsed = responderParticipantOf(uri)!;
        await setResponderSpeaking(conv.sessionUri, conv.isGroup ? 'mention-or-reply' : 'always', parsed.participantId);
        const { assignee: _a, waitingTeam: _w, ...rest } = conv;
        const updated: ConversationRecord = { ...rest, mode: 'flow', responder: uri, responderChangedAt: now, updatedAt: now };
        await store.saveConversation(updated);
        cacheConversation(updated);
        return updated;
      }
      // Team handoff -> waiting queue
      await setResponderSpeaking(conv.sessionUri, 'observe');
      const { assignee: _a, waitingTeam: _w, ...rest } = conv;
      const rawTeam = target.team?.trim();
      const waitingTeam = rawTeam !== undefined && rawTeam !== ''
        ? (rawTeam.includes(':') ? rawTeam : `team:${rawTeam}`)
        : (conv.owner?.startsWith('team:') ? conv.owner : undefined);
      const updated: ConversationRecord = {
        ...rest,
        mode: 'waiting',
        ...(waitingTeam === undefined ? {} : { waitingTeam }),
        responderChangedAt: now,
        updatedAt: now,
      };
      await store.saveConversation(updated);
      cacheConversation(updated);
      host.fireTrigger('messaging', 'waiting', {
        conversationId: updated.id,
        sessionUri,
        team: waitingTeam,
        ...(target.note === undefined ? {} : { note: target.note }),
      }, updated.owner);
      return updated;
    },

    updateContact: async (contactId, patch) => {
      const existing = await store.getContact(contactId);
      if (existing === undefined) throw new Error(`Contact ${contactId} not found`);
      const updated: ContactRecord = {
        ...existing,
        ...(patch.vars === undefined ? {} : { vars: { ...existing.vars, ...patch.vars } }),
        ...(patch.tags === undefined ? {} : { tags: [...new Set([...existing.tags, ...patch.tags])] }),
        ...(patch.verified === undefined ? {} : { verified: patch.verified }),
        ...(patch.optedOut === undefined ? {} : { optedOut: patch.optedOut }),
        ...(patch.client === undefined ? {} : { client: patch.client }),
        updatedAt: new Date().toISOString(),
      };
      await store.saveContact(updated);
      events.onContactChanged(updated.id);
      return updated;
    },

    issueLinkCode: (person, connectorId) => {
      const code = String(randomInt(100000, 999999));
      const pending: PendingLinkCode = {
        code,
        person,
        ...(connectorId === undefined ? {} : { connectorId }),
        expiresAt: Date.now() + linkTtlMs,
      };
      pendingCodes.set(code, pending);
      return pending;
    },

    notifyApprovalNeeded: async (approval) => {
      const links = await store.findLinksForPerson(approval.person);
      if (links.length === 0) return;
      pendingApprovals.set(approval.id, approval);
      for (const link of links) {
        const driver = platforms.get(link.platform);
        if (driver === undefined) continue;
        const addr: PlatformAddress = { chatId: link.externalUserId };
        try {
          await driver.send(link.connectorId, addr, {
            kind: 'choices',
            text: `Approval needed: ${approval.title}${approval.description ? `\n${approval.description}` : ''}`,
            options: [
              { key: `approve:${approval.id}`, label: 'Approve' },
              { key: `deny:${approval.id}`, label: 'Deny' },
            ],
          });
        }
        catch (error) {
          host.log.warn(`messaging: failed to deliver approval notification to ${link.person} on ${link.platform}: ${reason(error)}`);
        }
      }
    },

    markRead: async (conversationOrSession) => {
      const conv = await store.getConversation(conversationOrSession) ?? await store.findConversationBySession(conversationOrSession);
      if (conv === undefined) throw new Error(`Conversation ${conversationOrSession} not found`);
      if (conv.unreadCount === 0) return conv;
      const updated: ConversationRecord = {
        ...conv,
        unreadCount: 0,
        updatedAt: new Date().toISOString(),
      };
      await store.saveConversation(updated);
      cacheConversation(updated);
      return updated;
    },

    performMessageAction: async ({ conversation, messageId, action, actor, input = {} }) => {
      const conv = await store.getConversation(conversation) ?? await store.findConversationBySession(conversation);
      if (conv === undefined) throw new Error(`Conversation ${conversation} not found`);
      const messages = await store.listMessages(conv.id, 500);
      const target = messages.find((one) => one.id === messageId || one.turnId === messageId || one.externalId === messageId);
      if (target === undefined) throw new Error(`Message ${messageId} not found in conversation ${conv.id}`);

      if (action === 'conversation/react') {
        const emoji = String(input['emoji'] ?? '').trim();
        const driver = platforms.get(conv.platform);
        if (driver?.capabilities.reactions && driver.react !== undefined && target.externalId !== '') {
          await driver.react(conv.connectorId, addressOf(conv), target.externalId, emoji);
        }
        const reactions = { ...target.reactions };
        if (emoji === '') delete reactions[actor];
        else reactions[actor] = emoji;
        const updated: MessageRecord = { ...target, reactions };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      if (action === 'conversation/favorite') {
        const current = new Set(target.favorites ?? []);
        if (current.has(actor)) current.delete(actor);
        else current.add(actor);
        const updated: MessageRecord = { ...target, favorites: [...current] };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      if (action === 'conversation/pin') {
        const updated: MessageRecord = { ...target, pinned: target.pinned !== true };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      if (action === 'messaging/retry') {
        if (target.direction !== 'outbound') throw new Error('Only outbound messages can be retried');
        const driver = platforms.get(conv.platform);
        if (driver === undefined) throw new Error(`Platform ${conv.platform} is not loaded`);
        const sent = await driver.send(conv.connectorId, addressOf(conv), { kind: 'text', text: target.text });
        const { error: _drop, ...rest } = target;
        const updated: MessageRecord = {
          ...rest,
          externalId: sent.externalId,
          status: 'sent',
        };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      throw new Error(`Unsupported message action: ${action}`);
    },

    sendMediaToConversation: async ({ conversation, sender, senderName, type, mime, filename, caption, bytes, replyTo }) => {
      const initial = await store.getConversation(conversation) ?? await store.findConversationBySession(conversation);
      if (initial === undefined) throw new Error(`Conversation ${conversation} not found`);
      return await enqueue(outboundQueues, initial.sessionUri, async () => {
        const conv = await store.getConversation(initial.id) ?? initial;
        const driver = platforms.get(conv.platform);
        if (driver === undefined) throw new Error(`Messaging platform ${conv.platform} is not loaded`);

      const supported = driver.capabilities.media ?? [];
      if (supported.length > 0 && !supported.includes(type)) {
        throw new Error(`${conv.platform} does not support ${type} attachments.`);
      }

      const blocked = windowError(conv, driver);
      if (blocked !== undefined) throw new Error(blocked);

      if ((sender.startsWith('user:') || sender.startsWith('root:')) && (conv.mode !== 'person' || conv.assignee !== sender)) {
        await claimConversation(conv, sender);
      }

      let replyToExternal: string | undefined;
      if (replyTo !== undefined) {
        const msgs = await store.listMessages(conv.id, 200);
        replyToExternal = msgs.find((one) => one.turnId === replyTo || one.id === replyTo)?.externalId;
      }

      const saved = await mediaStore.save({
        bytes,
        mime,
        ...(filename === undefined ? {} : { filename }),
        conversationId: conv.id,
      });

      let mediaId: string | undefined;
      if (driver.uploadMedia !== undefined) {
        const uploaded = await driver.uploadMedia(conv.connectorId, bytes, mime, filename);
        mediaId = uploaded.id;
      }

      const outbound: OutboundMessage = {
        kind: 'media',
        media: type,
        uri: mediaId ?? saved.id,
        mime,
        ...(filename === undefined ? {} : { filename }),
        ...(caption === undefined || caption === '' ? {} : { caption }),
        ...(replyToExternal === undefined ? {} : { replyTo: replyToExternal }),
      };
      const sent = await driver.send(conv.connectorId, addressOf(conv), outbound);

      const label = caption && caption.trim() !== ''
        ? caption.trim()
        : filename || (type === 'image' ? '📷 Image' : type === 'audio' ? '🎵 Audio' : type === 'video' ? '🎬 Video' : '📄 Document');

      const storedMedia: MessageMedia = {
        id: saved.id,
        uri: mediaUriOf(saved.id, saved.mime, saved.filename),
        type,
        mime: saved.mime,
        ...(saved.filename === undefined ? {} : { filename: saved.filename }),
        ...(caption === undefined || caption === '' ? {} : { caption }),
        size: saved.size,
      };
      attachBridge(conv.sessionUri);
      await ensureParticipant(conv.sessionUri, sender, senderName);
      let turnId: string | undefined;
      try {
        turnId = await host.conversationPost(conv.sessionUri, sender, label, {
          ...(replyTo === undefined ? {} : { replyTo }),
          attachments: [toSessionAttachment(storedMedia)],
          skipBridge: true,
        });
      }
      catch (error) {
        host.log.warn(`messaging: failed to mirror outbound media turn to ${conv.sessionUri}: ${reason(error)}`);
      }

      const now = new Date().toISOString();
      const record: MessageRecord = {
        id: `m-${randomUUID().slice(0, 12)}`,
        conversationId: conv.id,
        connectorId: conv.connectorId,
        platform: conv.platform,
        externalId: sent.externalId,
        ...(turnId === undefined ? {} : { turnId }),
        direction: 'outbound',
        sender,
        senderName: senderName ?? sender.replace(/^(user:|flow:|bot:)/, ''),
        ...(replyTo === undefined ? {} : { replyTo }),
        text: caption ?? '',
        messageType: type,
        media: storedMedia,
        status: 'sent',
        reactions: {},
        timestamp: now,
      };
      await store.saveMessage(record);
      events.onMessageChanged(record);

      const updated: ConversationRecord = {
        ...conv,
        lastMessageText: label.slice(0, 200),
        lastMessageAt: now,
        updatedAt: now,
      };
      await store.saveConversation(updated);
      cacheConversation(updated);
      return record;
      });
    },

    readMedia: async (id) => await mediaStore.read(id),

    resolveSessionMeta: (sessionUri) => {
      const conv = sessionMetaCache.get(sessionUri);
      if (conv === undefined) return undefined;
      return {
        id: conv.id,
        platform: conv.platform,
        connectorId: conv.connectorId,
        contactId: conv.contactId,
        mode: conv.mode,
        assignee: conv.assignee,
        waitingTeam: conv.waitingTeam,
        windowUntil: conv.windowUntil,
        isGroup: conv.isGroup,
      };
    },
  };
}
