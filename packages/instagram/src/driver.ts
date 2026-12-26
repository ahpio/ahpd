/**
 * The `messaging.platform` driver: how `@ahpd/messaging` sends through an Instagram connector.
 *
 * Instagram has a 24-hour window and no templates. A question goes out as quick
 * replies, up to 13, each title cut at 20 characters; a `buttons` menu of up to
 * 3 goes out as a button template. The hub already turns more options than any
 * form holds into numbered text.
 */

import { InstagramError } from './graph.js';
import type { GraphClient } from './graph.js';
import { INSTAGRAM } from './types.js';
import type { InstagramConnectorConfig, MessagingRuntime, OutboundMessage, PlatformAddress } from './types.js';

const clamp = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, Math.max(1, max - 1))}…`;

/** The capabilities the driver declares, which the hub and flows read. */
export const INSTAGRAM_CAPABILITIES = {
  window: { hours: 24, template: false },
  choices: { buttons: 3, quickReplies: 13 },
  edit: false,
  delete: false,
  reactions: true,
  typing: true,
  media: ['image', 'audio', 'video', 'document'] as ('image' | 'audio' | 'video' | 'document')[],
};

/** The attachment type Meta names for a media kind. */
const attachmentType = (media: 'image' | 'audio' | 'video' | 'document'): string => (media === 'document' ? 'file' : media);

/** Where a connector sends: the account on Instagram Login and Unified Login, the Page on Facebook Login. */
export const sendPathOf = (cfg: InstagramConnectorConfig): string => {
  if (cfg.login === 'facebook') {
    if (cfg.pageId === undefined || cfg.pageId === '') throw new InstagramError('unsupported', 'a Facebook Login connector needs pageId to send messages');
    return `${cfg.pageId}/messages`;
  }
  // On Unified Login `me` is the system user, so a send needs the account id the check found.
  if (cfg.login === 'unified') {
    if (cfg.accountId === '') throw new InstagramError('unsupported', 'the check has not found the Instagram account yet; set accountId or run the check');
    return `${cfg.accountId}/messages`;
  }
  return `${cfg.accountId === '' ? 'me' : cfg.accountId}/messages`;
};

/** The JSON body of a send, from a normalized message. */
export const buildMessageBody = (to: PlatformAddress, message: OutboundMessage): Record<string, unknown> => {
  const recipient = { id: to.chatId };
  const replyTo = (one: { replyTo?: string }): Record<string, unknown> => (one.replyTo === undefined ? {} : { reply_to: { mid: one.replyTo } });

  if (message.kind === 'text') {
    return { recipient, message: { text: message.text }, ...replyTo(message) };
  }
  if (message.kind === 'media') {
    if (!/^https:\/\//i.test(message.uri)) {
      throw new InstagramError('unsupported', 'Instagram takes an attachment only from a public https: URL');
    }
    return {
      recipient,
      message: { attachment: { type: attachmentType(message.media), payload: { url: message.uri } } },
      ...replyTo(message),
    };
  }
  if (message.kind === 'choices') {
    const menu = message.menu ?? 'auto';
    if (menu === 'buttons' && message.options.length > 0 && message.options.length <= 3) {
      return {
        recipient,
        message: {
          attachment: {
            type: 'template',
            payload: {
              template_type: 'button',
              text: clamp(message.text, 640),
              buttons: message.options.map((one) => ({ type: 'postback', title: clamp(one.label.trim() || one.key, 20), payload: clamp(one.key, 1000) })),
            },
          },
        },
      };
    }
    if (message.options.length > 0 && message.options.length <= 13) {
      return {
        recipient,
        message: {
          text: message.text,
          quick_replies: message.options.map((one) => ({ content_type: 'text', title: clamp(one.label.trim() || one.key, 20), payload: clamp(one.key, 1000) })),
        },
        ...replyTo(message),
      };
    }
    const numbered = message.options.map((one, i) => `${i + 1}. ${one.label}`).join('\n');
    return { recipient, message: { text: `${message.text}\n\n${numbered}` }, ...replyTo(message) };
  }
  if (message.kind === 'template') {
    throw new InstagramError('unsupported', 'Instagram has no message templates');
  }
  if (message.kind === 'location') {
    const where = message.name ?? `${message.lat},${message.lng}`;
    return { recipient, message: { text: `${where}${message.address === undefined ? '' : `, ${message.address}`} https://maps.google.com/?q=${message.lat},${message.lng}` } };
  }
  return { recipient, message: { text: `${message.name}${message.phone === undefined ? '' : ` ${message.phone}`}` } };
};

/** What the driver needs from the plugin. */
export interface DriverDeps {
  graph: GraphClient;
  /** The open connector, or a refusal when it is not open. */
  config(connectorId: string): InstagramConnectorConfig;
  /** The chat a message was in, so a read receipt can name its person. */
  chatOf(connectorId: string, externalId: string): Promise<string | undefined>;
  /** Whether Meta's inbox holds this chat, so the plugin does not answer. */
  heldByInbox(connectorId: string, chatId: string): boolean;
  /** Keep a message the plugin sent, so its echo is not taken for a person on the app. */
  sent(connectorId: string, chatId: string, externalId: string, message: OutboundMessage, payload: Record<string, unknown>): Promise<void>;
  /** Make a file reachable from Meta, and answer its URL; absent until the media route is built. */
  serveMedia?(connectorId: string, bytes: Uint8Array, mime: string, filename?: string): Promise<string>;
  /** Hand the messaging runtime to the plugin. */
  started(runtime: MessagingRuntime | undefined): void;
}

/** The driver contributed to `messaging.platform`. */
export const createDriver = (deps: DriverDeps) => ({
  platform: INSTAGRAM,
  capabilities: INSTAGRAM_CAPABILITIES,
  start: (runtime: MessagingRuntime) => { deps.started(runtime); },
  send: async (connectorId: string, to: PlatformAddress, message: OutboundMessage): Promise<{ externalId: string }> => {
    const cfg = deps.config(connectorId);
    if (deps.heldByInbox(connectorId, to.chatId)) {
      throw new InstagramError('unsupported', "Meta's inbox holds this conversation; ahpd answers again once the inbox passes it back");
    }
    const body = buildMessageBody(to, message);
    const limit = message.kind === 'media' && (message.media === 'audio' || message.media === 'video') ? 'sendMedia' : 'send';
    const answer = await deps.graph.request(cfg, sendPathOf(cfg), { method: 'POST', json: body, limit });
    const externalId = typeof answer['message_id'] === 'string' ? answer['message_id'] : '';
    if (externalId === '') throw new InstagramError('meta_error', 'Meta answered no message id');
    await deps.sent(connectorId, to.chatId, externalId, message, body);
    return { externalId };
  },
  react: async (connectorId: string, to: PlatformAddress, targetExternalId: string, emoji: string): Promise<void> => {
    const cfg = deps.config(connectorId);
    await deps.graph.request(cfg, sendPathOf(cfg), {
      method: 'POST',
      limit: 'send',
      json: {
        recipient: { id: to.chatId },
        sender_action: emoji === '' ? 'unreact' : 'react',
        payload: { message_id: targetExternalId, ...(emoji === '' ? {} : { reaction: 'love' }) },
      },
    });
  },
  markRead: async (connectorId: string, externalId: string, typing?: boolean): Promise<void> => {
    const cfg = deps.config(connectorId);
    const chatId = await deps.chatOf(connectorId, externalId);
    if (chatId === undefined) return;
    await deps.graph.request(cfg, sendPathOf(cfg), { method: 'POST', limit: 'send', json: { recipient: { id: chatId }, sender_action: 'mark_seen' } });
    if (typing === true) {
      await deps.graph.request(cfg, sendPathOf(cfg), { method: 'POST', limit: 'send', json: { recipient: { id: chatId }, sender_action: 'typing_on' } });
    }
  },
  /** An inbound attachment's id is its CDN URL, which is read before it expires. */
  downloadMedia: async (_connectorId: string, mediaId: string): Promise<{ bytes: Uint8Array; mime: string }> => await deps.graph.fetchBytes(mediaId),
  ...(deps.serveMedia === undefined ? {} : {
    uploadMedia: async (connectorId: string, bytes: Uint8Array, mime: string, filename?: string): Promise<{ id: string }> =>
      ({ id: await deps.serveMedia!(connectorId, bytes, mime, filename) }),
  }),
  stop: () => { deps.started(undefined); },
});
