/**
 * The two forms Meta gives one Instagram message id.
 *
 * The Send API answers `message_id` as the base64 of
 * `new_ig_dm_item:1:IGMessageID:<account>:<thread>:<message>`. The webhook names
 * the same message, in its echo, its reactions and its read receipts, as the
 * base64 of `ig_dm_item:1:IGMessageID:<account>:<thread>:<message>`. Meta escapes
 * standard base64: `ZA` stands for `Z` and `ZD` for the `=` padding. The
 * conversations API names every message, the contact's too, in the `new_`
 * form, and a reaction is taken only with that form: the webhook form is
 * refused as "invalid or deleted" (Unified Login, Graph v27.0, 2026-12-26).
 *
 * An id that is not one of these, such as a Facebook Login `m_...` mid or a
 * test's `mid.1`, is kept as it came.
 */

const ITEM = /^(new_)?(ig_dm_item:\d+:[\x21-\x7e]+)$/;

/** Meta's escapes of standard base64: `ZA` is `Z` and `ZD` is `=`. */
const UNESCAPE: Record<string, string> = { A: 'Z', D: '=' };

/** Meta's base64 text, decoded, or `undefined` when it is not that. */
export const decodeMetaBase64 = (raw: string): string | undefined => {
  if (raw === '' || !/^[A-Za-z0-9+/_=-]+$/.test(raw)) return undefined;
  let standard = '';
  for (let i = 0; i < raw.length; i += 1) {
    const one = raw[i]!;
    if (one !== 'Z') { standard += one; continue; }
    // Every `Z` Meta writes starts an escape; an id with a bare `Z` is not this form.
    const escaped = UNESCAPE[raw[i + 1] ?? ''];
    if (escaped === undefined) return undefined;
    standard += escaped;
    i += 1;
  }
  standard = standard.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (standard.length % 4 === 1) return undefined;
  const text = Buffer.from(standard, 'base64').toString('utf8');
  return ITEM.test(text) ? text : undefined;
};

/** Text in Meta's base64: standard base64, `Z` written `ZA` and each `=` written `ZD`. */
export const encodeMetaBase64 = (text: string): string =>
  Buffer.from(text, 'utf8').toString('base64').replace(/Z/g, 'ZA').replace(/=/g, 'ZD');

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

/**
 * The form Meta takes as a reaction's target: the `new_` form, any id that is not this form as it came.
 * A reply's `reply_to.mid` takes the webhook form instead (`webhookMid`); the `new_` form is refused there.
 */
export const targetMid = (raw: string): string => {
  const decoded = decodeMetaBase64(raw);
  const match = decoded === undefined ? null : ITEM.exec(decoded);
  return match === null ? raw : encodeMetaBase64(`new_${match[2]!}`);
};
