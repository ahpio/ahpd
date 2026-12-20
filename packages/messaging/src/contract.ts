/**
 * Shared contract between `@ahpd/messaging` and platform plugins (`@ahpd/whatsapp`,
 * future `@ahpd/telegram`, `@ahpd/instagram`, `@ahpd/webchat`, `@ahpd/discord`).
 *
 * Platform plugins contribute a `MessagingPlatform` into the SDK slot
 * `MESSAGING_PLATFORM_SLOT` via `host.contribute(MESSAGING_PLATFORM_SLOT, driver)`.
 * Transport-agnostic: a platform pushes inbound events into `runtime.ingest(event)`
 * whether they arrive over HTTP webhooks, long polling, or a WebSocket server.
 */

import type { ConnectorOwner } from '@ahpd/sdk';

/** The SDK contribution slot name every messaging platform driver registers under. */
export const MESSAGING_PLATFORM_SLOT = 'messaging.platform';

/** Capabilities declared by a messaging platform driver. */
export interface PlatformCapabilities {
  /** Messaging window rules (e.g. 24h + templates on WhatsApp/Meta; absent on Telegram/WebSocket). */
  window?: { hours: number; template: boolean };
  /** Interactive choice limits; `@ahpd/messaging` and `@ahpd/flow` use these to adapt menus. */
  choices: { buttons: number; list?: number; quickReplies?: number };
  /** Group support, if any. */
  groups?: { maxParticipants?: number; invite: 'link' | 'add' };
  edit: boolean;
  delete: boolean;
  reactions: boolean;
  typing: boolean;
  /** Supported media attachment types (e.g. `['image', 'audio', 'video', 'document']`); empty/absent means text-only. */
  media?: ('image' | 'audio' | 'video' | 'document')[];
}

/** Where to deliver an outbound message on a platform. */
export interface PlatformAddress {
  /** Platform-scoped user/chat id (e.g. BSUID on WhatsApp, chat_id on Telegram, socket room on webchat). */
  chatId: string;
  /** Optional phone number fallback when the platform uses both (e.g. WhatsApp auth templates). */
  phone?: string;
  /** Whether the target is a group conversation. */
  isGroup?: boolean;
}

/** One interactive option in a `choices` message. */
export interface ChoiceOption {
  key: string;
  label: string;
  description?: string;
}

/** Platform-agnostic outbound message payload. */
export type OutboundMessage =
  | { kind: 'text'; text: string; replyTo?: string }
  | { kind: 'media'; media: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string; mime?: string; replyTo?: string }
  | { kind: 'choices'; text: string; options: ChoiceOption[]; button?: string; header?: string; footer?: string; replyTo?: string }
  | { kind: 'template'; name: string; language: string; values?: Record<string, string> | string[] }
  | { kind: 'location'; lat: number; lng: number; name?: string; address?: string }
  | { kind: 'contact'; name: string; phone?: string; vcard?: string };

/** Monotonic delivery status values. */
export type DeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

/** Normalized inbound event pushed by any platform plugin into `@ahpd/messaging`. */
export type InboundEvent =
  | {
    kind: 'message';
    platform: string;
    connectorId: string;
    owner?: ConnectorOwner;
    /** Default responder configured on this connector (e.g. `flow://support-welcome` or `bot://support`). */
    responder?: string;
    /** Whether linked host persons are allowed on this connector. */
    allowPersons?: boolean;
    externalId: string;
    timestamp: string;
    chatId: string;
    isGroup?: boolean;
    groupTitle?: string;
    senderId: string;
    senderName?: string;
    senderPhone?: string;
    senderUsername?: string;
    text: string;
    messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'location' | 'contact' | 'choice' | 'system';
    replyToExternalId?: string;
    choiceKey?: string;
    choiceLabel?: string;
    media?: { id?: string; url?: string; mime?: string; filename?: string; caption?: string };
    location?: { lat: number; lng: number; name?: string; address?: string };
    raw?: Record<string, unknown>;
  }
  | {
    kind: 'status';
    platform: string;
    connectorId: string;
    externalId: string;
    status: DeliveryStatus;
    timestamp: string;
    error?: string;
  }
  | {
    kind: 'reaction';
    platform: string;
    connectorId: string;
    chatId: string;
    senderId: string;
    targetExternalId: string;
    emoji: string;
    timestamp: string;
  }
  | {
    kind: 'group_update';
    platform: string;
    connectorId: string;
    chatId: string;
    title?: string;
    added?: { id: string; name?: string; phone?: string }[];
    removed?: string[];
    timestamp: string;
  };

/** Runtime callbacks handed to each platform driver by `@ahpd/messaging`. */
export interface MessagingRuntime {
  /** Deliver one normalized inbound event into `@ahpd/messaging`. */
  ingest(event: InboundEvent): Promise<void>;
}

/** What every platform plugin contributes into `MESSAGING_PLATFORM_SLOT`. */
export interface MessagingPlatform {
  /** Platform slug, e.g. `'whatsapp'`, `'telegram'`, `'instagram'`, `'webchat'`. */
  readonly platform: string;
  /** Platform capabilities used by `@ahpd/messaging` and `@ahpd/flow`. */
  readonly capabilities: PlatformCapabilities;
  /** Called once by `@ahpd/messaging` so the platform can push inbound events. */
  start(runtime: MessagingRuntime): void | Promise<void>;
  /** Send a normalized outbound message through the given connector. */
  send(connectorId: string, to: PlatformAddress, message: OutboundMessage): Promise<{ externalId: string }>;
  /** Optional reaction support. */
  react?(connectorId: string, to: PlatformAddress, targetExternalId: string, emoji: string): Promise<void>;
  /** Optional read receipt + typing indicator. */
  markRead?(connectorId: string, externalId: string, typing?: boolean): Promise<void>;
  /** Optional media download for inbound attachments. */
  downloadMedia?(connectorId: string, mediaId: string): Promise<{ bytes: Uint8Array; mime: string }>;
  /** Optional media upload for outbound attachments. */
  uploadMedia?(connectorId: string, bytes: Uint8Array, mime: string, filename?: string): Promise<{ id: string }>;
  /** Optional shutdown hook. */
  stop?(): void | Promise<void>;
}
