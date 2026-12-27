/**
 * A signature of a body with a secret, checked in a time that does not depend on the value.
 *
 * A webhook route checks that a body was signed with a secret it keeps. The
 * header's name and its prefix are each vendor's own, so they stay in the
 * plugin; this is the HMAC and the comparison, which every route shares.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** How a digest is written. */
export type HmacEncoding = 'hex' | 'base64' | 'base64url';

/** What `verifyHmac` checks. */
export interface HmacCheck {
  /** The secret the sender signed with. An empty secret fails every check. */
  secret: string | Uint8Array;
  /** The bytes that were signed, exactly as they arrived. */
  data: string | Uint8Array;
  /** The signature the sender sent. Absent fails the check. */
  signature: string | null | undefined;
  /** The hash, as `node:crypto` names it. `sha256` unless said. */
  algorithm?: string;
  /** How the digest is written. `hex` unless said. */
  encoding?: HmacEncoding;
  /** What the sender writes before the digest, such as `sha256=`. Nothing unless said. */
  prefix?: string;
}

/** Two values are equal, in a time that does not depend on where they differ or on their lengths. */
export const safeEqual = (given: string | Uint8Array, kept: string | Uint8Array): boolean => timingSafeEqual(
  createHash('sha256').update(given).digest(),
  createHash('sha256').update(kept).digest(),
);

/** The HMAC of `data` with `secret`, written in `encoding`. */
export const hmacOf = (
  secret: string | Uint8Array,
  data: string | Uint8Array,
  algorithm = 'sha256',
  encoding: HmacEncoding = 'hex',
): string => createHmac(algorithm, secret).update(data).digest(encoding);

/**
 * Whether `signature` is the HMAC of `data` with `secret`.
 *
 * It fails closed: an empty secret, a missing signature or one without the
 * prefix is `false`. A hex digest is compared without regard to case.
 */
export const verifyHmac = (check: HmacCheck): boolean => {
  const { secret, data, signature } = check;
  const encoding = check.encoding ?? 'hex';
  const prefix = check.prefix ?? '';
  if (secret.length === 0 || (typeof secret === 'string' && secret.trim() === '')) return false;
  if (typeof signature !== 'string') return false;
  const given = signature.trim();
  if (!given.startsWith(prefix)) return false;
  const digest = given.slice(prefix.length);
  if (digest === '') return false;
  const expected = hmacOf(secret, data, check.algorithm ?? 'sha256', encoding);
  return safeEqual(encoding === 'hex' ? digest.toLowerCase() : digest, expected);
};
