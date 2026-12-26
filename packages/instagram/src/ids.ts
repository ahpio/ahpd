/**
 * The two forms Meta gives one Instagram message id.
 *
 * The Send API answers `message_id` as the base64 of
 * `new_ig_dm_item:1:IGMessageID:<account>:<thread>:<message>`. The webhook names
 * the same message, in its echo, its reactions and its read receipts, as the
 * base64 of `ig_dm_item:1:IGMessageID:<account>:<thread>:<message>`. Meta writes
 * `ZA` wherever standard base64 has `Z`, with no `=` padding. A reaction or a
 * reply needs the webhook form; the send form is refused as "invalid or deleted".
 *
 * An id that is not one of these, such as a Facebook Login `m_...` mid or a
 * test's `mid.1`, is kept as it came.
 */

const ITEM = /^(new_)?(ig_dm_item:\d+:[\x21-\x7e]+)$/;

/** Meta's base64 text, decoded, or `undefined` when it is not that. */
export const decodeMetaBase64 = (raw: string): string | undefined => {
  const trimmed = raw.replace(/=+$/, '');
  // Every `Z` Meta writes is followed by the `A` it adds; an id with a bare `Z` is not this form.
  if (trimmed === '' || !/^[A-Za-z0-9+/_-]+$/.test(trimmed) || /Z(?!A)/.test(trimmed)) return undefined;
  const standard = trimmed.replace(/ZA/g, 'Z').replace(/-/g, '+').replace(/_/g, '/');
  if (standard.length % 4 === 1) return undefined;
  const text = Buffer.from(standard, 'base64').toString('utf8');
  return ITEM.test(text) ? text : undefined;
};

/** Text in Meta's base64: standard base64, no padding, `Z` written `ZA`. */
export const encodeMetaBase64 = (text: string): string =>
  Buffer.from(text, 'utf8').toString('base64').replace(/=+$/, '').replace(/Z/g, 'ZA');

/** The key one message has in both forms: the decoded `ig_dm_item:...`, or the raw id when it does not decode. */
export const canonicalMid = (raw: string): string => {
  const decoded = decodeMetaBase64(raw);
  return decoded === undefined ? raw : ITEM.exec(decoded)![2]!;
};

/** The webhook form of an id: a send answer re-encoded without `new_`, any other id as it came. */
export const webhookMid = (raw: string): string => {
  const decoded = decodeMetaBase64(raw);
  const match = decoded === undefined ? null : ITEM.exec(decoded);
  return match?.[1] === undefined ? raw : encodeMetaBase64(match[2]!);
};
