/**
 * Meta's webhook for Instagram: the handshake, the signature, and what a delivery holds.
 *
 * The handshake and the `X-Hub-Signature-256` check are WhatsApp's, copied, on
 * the SDK's HMAC helper. One delivery batches entries for many accounts, so the
 * route finds the connectors of each `entry[].id` and checks the signature with
 * their secrets only. This file turns one entry into items the plugin acts on;
 * it holds no state.
 */

import { createHash } from 'node:crypto';
import { safeEqual, verifyHmac } from '@ahpd/sdk';
import { INSTAGRAM } from './types.js';
import type { InstagramConnectorConfig, MessageEvent } from './types.js';

/**
 * Whether Meta's `X-Hub-Signature-256` header is the HMAC-SHA256 of the raw body with `appSecret`.
 * Fails closed on an empty secret, a missing header or one that is not `sha256=<64 hex>`.
 */
export const verifyMetaSignature = (rawBody: Buffer, signatureHeader: string | null, appSecret: string): boolean => {
  if (signatureHeader === null || !/^sha256=[0-9a-fA-F]{64}$/.test(signatureHeader.trim())) return false;
  return verifyHmac({ secret: appSecret, data: rawBody, signature: signatureHeader, prefix: 'sha256=' });
};

/** Meta's `GET` handshake: the challenge back when a connector's verify token matches. */
export const handleVerifyChallenge = (url: URL, connectors: readonly InstagramConnectorConfig[]): Response => {
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode !== 'subscribe' || token === null || challenge === null) {
    return new Response('Missing hub verification parameters', { status: 400 });
  }
  const matched = connectors.some((one) => one.verifyToken.trim() !== '' && safeEqual(one.verifyToken, token));
  if (!matched) return new Response('Invalid verify token', { status: 403 });
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
};

const asObj = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

const asStr = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : undefined;

const asList = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/** A time Meta sent in milliseconds or seconds, as ISO. */
const isoOf = (value: unknown): string => {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw <= 0) return new Date().toISOString();
  return new Date(raw < 1e12 ? raw * 1000 : raw).toISOString();
};

/** The ids every entry of a delivery names, which are the accounts it is about. */
export const accountIdsOf = (body: unknown): string[] => {
  const ids = new Set<string>();
  for (const raw of asList(asObj(body)?.['entry'])) {
    const id = asStr(asObj(raw)?.['id']);
    if (id !== undefined) ids.add(id);
  }
  return [...ids];
};

/** A comment the account heard, on its media or on a live broadcast. */
export interface HeardComment {
  commentId: string;
  mediaId?: string;
  mediaProductType?: string;
  parentId?: string;
  text: string;
  fromId?: string;
  username?: string;
  at: string;
}

/** One thing a delivery holds, for one connector, with the key it is deduplicated by. */
export type WebhookItem =
  | { type: 'message'; key: string; event: MessageEvent; story?: 'mention' | 'reply'; storyId?: string }
  | { type: 'echo'; key: string; mid: string; chatId: string; text: string; messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'system'; media?: { id?: string; url?: string }; at: string; raw: Record<string, unknown> }
  | { type: 'reaction'; key: string; chatId: string; senderId: string; mid: string; emoji: string; at: string; raw: Record<string, unknown> }
  | { type: 'read'; key: string; mid: string; at: string; raw: Record<string, unknown> }
  | { type: 'standby'; key: string; chatId: string }
  | { type: 'handover'; key: string; chatId: string; toUs: boolean }
  | { type: 'comment'; key: string; comment: HeardComment; live: boolean }
  | { type: 'mention'; key: string; commentId?: string; mediaId?: string; at: string };

/** The key of an item with no id of its own: a hash of what it holds. */
const hashKey = (prefix: string, value: unknown): string =>
  `${prefix}:${createHash('sha256').update(JSON.stringify(value) ?? '', 'utf8').digest('hex').slice(0, 32)}`;

type MessageKind = MessageEvent['messageType'];

/** An attachment's type as a message type, and its text where the message has none. */
const attachmentKind = (type: string): { kind: MessageKind; label: string } => {
  switch (type) {
    case 'image': return { kind: 'image', label: '[image]' };
    case 'video': return { kind: 'video', label: '[video]' };
    case 'audio': return { kind: 'audio', label: '[audio]' };
    case 'file': return { kind: 'document', label: '[file]' };
    case 'story_mention': return { kind: 'image', label: '[story mention]' };
    case 'like_heart': return { kind: 'sticker', label: '❤️' };
    case 'ig_reel':
    case 'reel': return { kind: 'text', label: '[reel]' };
    case 'share': return { kind: 'text', label: '[shared post]' };
    default: return { kind: 'text', label: `[${type}]` };
  }
};

/** Whether `id` is one of the account's own ids. */
const isOwn = (cfg: InstagramConnectorConfig, id: string | undefined): boolean =>
  id !== undefined && (id === cfg.accountId || id === cfg.appUserId || id === cfg.pageId);

/**
 * The entry as Meta sent it, narrowed to one of its `messaging` items: the one an event is about.
 * One entry can batch items of other chats, which a reader of this message may not read, so those
 * are left out; nothing else changes. Messaging keeps it for the message's raw view.
 */
export const entryFor = (entry: Record<string, unknown>, item: unknown): Record<string, unknown> => {
  const { messaging: _messaging, standby: _standby, changes: _changes, ...rest } = entry;
  return { ...rest, messaging: [item] };
};

/** One `messaging` or `standby` item as the plugin's items. */
const messagingItems = (cfg: InstagramConnectorConfig, entry: Record<string, unknown>, raw: unknown, standby: boolean): WebhookItem[] => {
  const one = asObj(raw);
  if (one === undefined) return [];
  const vendor = (): Record<string, unknown> => entryFor(entry, raw);
  const senderId = asStr(asObj(one['sender'])?.['id']);
  const recipientId = asStr(asObj(one['recipient'])?.['id']);
  const at = isoOf(one['timestamp']);
  const message = asObj(one['message']);
  const fromOwn = isOwn(cfg, senderId);
  const chatId = fromOwn ? recipientId : senderId;
  if (chatId === undefined) return [];

  if (standby) return [{ type: 'standby', key: hashKey('sb', one), chatId }];

  const passed = asObj(one['pass_thread_control']);
  const taken = asObj(one['take_thread_control']);
  if (passed !== undefined || taken !== undefined) {
    const owner = asStr(passed?.['new_owner_app_id']);
    return [{ type: 'handover', key: hashKey('ho', one), chatId, toUs: passed !== undefined && owner !== undefined && owner === cfg.appId }];
  }

  const reaction = asObj(one['reaction']);
  if (reaction !== undefined) {
    const mid = asStr(reaction['mid']);
    if (mid === undefined || senderId === undefined) return [];
    const emoji = reaction['action'] === 'unreact' ? '' : (asStr(reaction['emoji']) ?? asStr(reaction['reaction']) ?? '❤️');
    return [{ type: 'reaction', key: `r:${mid}:${senderId}:${emoji}:${at}`, chatId, senderId, mid, emoji, at, raw: vendor() }];
  }

  const read = asObj(one['read']);
  if (read !== undefined) {
    const mid = asStr(read['mid']);
    return mid === undefined ? [] : [{ type: 'read', key: `s:${mid}`, mid, at, raw: vendor() }];
  }

  const postback = asObj(one['postback']);
  if (postback !== undefined && senderId !== undefined) {
    const mid = asStr(postback['mid']) ?? hashKey('pb', one);
    const title = asStr(postback['title']) ?? '';
    const payload = asStr(postback['payload']);
    return [{
      type: 'message',
      key: `m:${mid}`,
      event: base(cfg, mid, at, chatId, senderId, title, 'choice', { ...(payload === undefined ? {} : { choiceKey: payload, choiceLabel: title }), raw: vendor() }),
    }];
  }

  if (message === undefined) return [];
  const mid = asStr(message['mid']);
  if (mid === undefined || message['is_deleted'] === true) return [];
  const text = asStr(message['text']) ?? '';
  const attachments = asList(message['attachments']).map(asObj).filter((a): a is Record<string, unknown> => a !== undefined);
  const first = attachments[0];
  const firstType = asStr(first?.['type']);
  const firstUrl = asStr(asObj(first?.['payload'])?.['url']);
  const shape = firstType === undefined ? { kind: 'text' as MessageKind, label: '' } : attachmentKind(firstType);
  const body = text !== '' ? text : message['is_unsupported'] === true ? '[a message Instagram does not show to apps]' : shape.label;

  if (message['is_echo'] === true || fromOwn) {
    const echoKind = shape.kind === 'location' || shape.kind === 'contact' || shape.kind === 'choice' ? 'text' : shape.kind;
    return [{
      type: 'echo',
      key: `e:${mid}`,
      mid,
      chatId,
      text: body,
      messageType: echoKind,
      ...(firstUrl === undefined ? {} : { media: { url: firstUrl } }),
      at,
      raw: vendor(),
    }];
  }

  if (senderId === undefined) return [];
  const quick = asStr(asObj(message['quick_reply'])?.['payload']);
  const replyTo = asObj(message['reply_to']);
  const story = asObj(replyTo?.['story']);
  const extra: Partial<MessageEvent> = {
    ...(quick === undefined ? {} : { choiceKey: quick, choiceLabel: text }),
    ...(asStr(replyTo?.['mid']) === undefined ? {} : { replyToExternalId: asStr(replyTo?.['mid'])! }),
    // An attachment's CDN URL is both its id and its URL, so messaging downloads it before it expires.
    ...(firstUrl === undefined || shape.kind === 'text' ? {} : { media: { id: firstUrl, url: firstUrl } }),
    raw: vendor(),
  };
  const kind: MessageKind = quick !== undefined ? 'choice' : shape.kind;
  const item: WebhookItem = { type: 'message', key: `m:${mid}`, event: base(cfg, mid, at, chatId, senderId, body, kind, extra) };
  if (firstType === 'story_mention') item.story = 'mention';
  else if (story !== undefined) item.story = 'reply';
  const storyId = asStr(story?.['id']);
  if (storyId !== undefined) item.storyId = storyId;
  return [item];
};

const base = (
  cfg: InstagramConnectorConfig,
  mid: string,
  at: string,
  chatId: string,
  senderId: string,
  text: string,
  messageType: MessageKind,
  extra: Partial<MessageEvent>,
): MessageEvent => ({
  kind: 'message',
  platform: INSTAGRAM,
  connectorId: cfg.id,
  ...(cfg.owner === undefined ? {} : { owner: cfg.owner }),
  ...(cfg.responder === undefined ? {} : { responder: cfg.responder }),
  allowPersons: cfg.allowPersons,
  externalId: mid,
  timestamp: at,
  chatId,
  senderId,
  text,
  messageType,
  ...extra,
});

/** One `changes` item: a comment, a live comment or a mention. */
const changeItems = (raw: unknown, at: string): WebhookItem[] => {
  const change = asObj(raw);
  const field = asStr(change?.['field']);
  const value = asObj(change?.['value']);
  if (field === undefined || value === undefined) return [];
  if (field === 'comments' || field === 'live_comments') {
    const commentId = asStr(value['id']);
    if (commentId === undefined) return [];
    const from = asObj(value['from']);
    const media = asObj(value['media']);
    const comment: HeardComment = {
      commentId,
      text: asStr(value['text']) ?? '',
      at,
      ...(asStr(media?.['id']) === undefined ? {} : { mediaId: asStr(media?.['id'])! }),
      ...(asStr(media?.['media_product_type']) === undefined ? {} : { mediaProductType: asStr(media?.['media_product_type'])! }),
      ...(asStr(value['parent_id']) === undefined ? {} : { parentId: asStr(value['parent_id'])! }),
      ...(asStr(from?.['id']) === undefined ? {} : { fromId: asStr(from?.['id'])! }),
      ...(asStr(from?.['username']) === undefined ? {} : { username: asStr(from?.['username'])! }),
    };
    const live = field === 'live_comments';
    return [{ type: 'comment', key: `${live ? 'l' : 'c'}:${commentId}`, comment, live }];
  }
  if (field === 'mentions') {
    const commentId = asStr(value['comment_id']);
    const mediaId = asStr(value['media_id']);
    if (commentId === undefined && mediaId === undefined) return [];
    return [{
      type: 'mention',
      key: `n:${commentId ?? mediaId!}`,
      ...(commentId === undefined ? {} : { commentId }),
      ...(mediaId === undefined ? {} : { mediaId }),
      at,
    }];
  }
  return [];
};

/** Everything one entry holds for its connector. */
export const parseEntry = (cfg: InstagramConnectorConfig, rawEntry: unknown): WebhookItem[] => {
  const entry = asObj(rawEntry);
  if (entry === undefined) return [];
  const at = isoOf(entry['time']);
  return [
    ...asList(entry['messaging']).flatMap((one) => messagingItems(cfg, entry, one, false)),
    ...asList(entry['standby']).flatMap((one) => messagingItems(cfg, entry, one, true)),
    ...asList(entry['changes']).flatMap((one) => changeItems(one, at)),
  ];
};
