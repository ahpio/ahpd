import type { ConnectorOwner } from '@ahpd/sdk';

/** SDK contribution slot shared with `@ahpd/messaging`. */
export const MESSAGING_PLATFORM_SLOT = 'messaging.platform';

/** The adapter's name, which is also the platform's slug and the trigger type. */
export const INSTAGRAM = 'instagram';

/** The default Graph API version. */
export const DEFAULT_GRAPH_VERSION = 'v27.0';

/** Which setup a connector calls the API through. */
export type InstagramLogin = 'instagram' | 'facebook' | 'unified';

/** The setups, as a person reads them. */
export const LOGIN_TITLES: Record<InstagramLogin, string> = {
  instagram: 'Instagram Login',
  facebook: 'Facebook Login',
  unified: 'Unified Login',
};

/**
 * The setup a stored config names. A config with no `login`, or one this
 * plugin does not know, is Instagram Login, as it was before the other setups
 * came, so a saved connector never changes setup on its own.
 */
export const loginOf = (config: Record<string, unknown>): InstagramLogin =>
  config['login'] === 'facebook' ? 'facebook' : config['login'] === 'unified' ? 'unified' : 'instagram';

/** Configuration of one Instagram connector: one professional account. */
export interface InstagramConnectorConfig {
  id: string;
  owner?: ConnectorOwner;
  /** `instagram` calls `graph.instagram.com`; `facebook` calls `graph.facebook.com` through a Page; `unified` calls `graph.facebook.com` with a system user token and no Page. */
  login: InstagramLogin;
  /** The Instagram account id that webhooks and the API name. `check` fills it when empty. */
  accountId: string;
  /** On Instagram Login, the app-scoped id `/me` answers beside the account id, which some webhooks name. */
  appUserId?: string;
  /** The Facebook Page linked to the account, on Facebook Login only. */
  pageId?: string;
  /** The access token. */
  token: string;
  /** The Meta app id, for the token exchange and the check that the token is this app's. */
  appId?: string;
  /** The Meta app secret: it signs each webhook and the token exchange. */
  appSecret: string;
  /** The word Meta sends to verify the webhook URL. */
  verifyToken: string;
  /** Default responder URI (e.g. `flow://welcome` or `bot://support`). */
  responder?: string;
  /** Whether host persons link their Instagram account on this connector (default true). */
  allowPersons: boolean;
  /** Whether a reply sent from the Instagram app pauses the flow or the bot (default true). */
  echoTakeover: boolean;
  /** The Graph API version. */
  graphVersion: string;
  /** The daemon's public `https:` origin, which Meta fetches served media from. Learned from the webhook when empty. */
  publicUrl?: string;
  /** Send nothing to Meta, and keep what would be sent. */
  simulate: boolean;
}

/** One message the plugin kept, for `read_conversation` and the echo check. */
export interface StoredInstagramMessage {
  id: string;
  connectorId: string;
  externalId: string;
  /** The other person's IGSID. */
  chatId: string;
  senderId: string;
  senderName?: string;
  direction: 'inbound' | 'outbound';
  messageType: string;
  text: string;
  timestamp: string;
  /** The send answer's id, when it differs from `externalId`, the webhook form messaging keeps. */
  sentAs?: string;
  /** What would have been sent, in simulate mode. */
  payload?: Record<string, unknown>;
}

/** Injectable fetch, for the Graph client and tests. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/*
 * Structural copies of `@ahpd/messaging`'s contract, so this plugin does not
 * import that package at run time, as `@ahpd/whatsapp` does.
 */

/** How a `choices` message draws its options. */
export type ChoiceMenu = 'auto' | 'buttons' | 'list' | 'quickReplies';

export interface ChoiceOption {
  key: string;
  label: string;
  description?: string;
}

export interface PlatformAddress {
  chatId: string;
  phone?: string;
  isGroup?: boolean;
}

export type OutboundMessage =
  | { kind: 'text'; text: string; replyTo?: string }
  | { kind: 'media'; media: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string; mime?: string; replyTo?: string }
  | { kind: 'choices'; text: string; options: ChoiceOption[]; menu?: ChoiceMenu; button?: string; header?: string; footer?: string; replyTo?: string }
  | { kind: 'template'; name: string; language: string; values?: Record<string, string> | string[] }
  | { kind: 'location'; lat: number; lng: number; name?: string; address?: string }
  | { kind: 'contact'; name: string; phone?: string; vcard?: string };

export type DeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

export type MessageEvent = {
  kind: 'message';
  platform: string;
  connectorId: string;
  owner?: ConnectorOwner;
  responder?: string;
  allowPersons?: boolean;
  externalId: string;
  timestamp: string;
  chatId: string;
  isGroup?: boolean;
  senderId: string;
  senderName?: string;
  senderUsername?: string;
  text: string;
  messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'location' | 'contact' | 'choice' | 'system';
  replyToExternalId?: string;
  choiceKey?: string;
  choiceLabel?: string;
  media?: { id?: string; url?: string; mime?: string; filename?: string; caption?: string };
  /** The webhook entry that carried this message, narrowed to it, for messaging's raw view. */
  raw?: unknown;
};

export type EchoEvent = {
  kind: 'echo';
  platform: string;
  connectorId: string;
  externalId: string;
  timestamp: string;
  chatId: string;
  text: string;
  messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'system';
  media?: { id?: string; url?: string; mime?: string; filename?: string; caption?: string };
  senderName?: string;
  takeover?: boolean;
  raw?: unknown;
};

export type InboundEvent =
  | MessageEvent
  | EchoEvent
  | { kind: 'status'; platform: string; connectorId: string; externalId: string; status: DeliveryStatus; timestamp: string; error?: string; raw?: unknown }
  | { kind: 'reaction'; platform: string; connectorId: string; chatId: string; senderId: string; targetExternalId: string; emoji: string; timestamp: string; raw?: unknown };

export interface MessagingRuntime {
  ingest(event: InboundEvent): Promise<void>;
}

/** The plugin's options. */
export interface InstagramPluginOptions {
  /** Default Graph API version (default `v27.0`). */
  graphVersion?: string;
  /** A custom fetch, for tests. */
  fetch?: FetchLike;
  /** How often each open connector's profile is read again, in milliseconds (default 6 hours). */
  profileEveryMs?: number;
}
