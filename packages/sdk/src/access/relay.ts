/**
 * Verifiable relay proofs and scoped standing delegations for plugins acting
 * for an owner.
 *
 * Two distinct mechanisms:
 * 1. **Per-call proof (`ahpd.actsFor` + `ahpd.actsForProof`)**: short-lived
 *    ephemeral HMAC-SHA256 proof minted on an incoming user call, bound to
 *    `(plugin, user:<id>)`. Multi-use within its 60s TTL; never minted or
 *    accepted for `root:`.
 * 2. **Root presence (`mintPresence`)**: the same short-lived HMAC, minted
 *    only for `root:` when a root connection calls a plugin's method, and
 *    accepted only by `resolve` asked with `presence: true` - which
 *    `PluginHost.delegate` alone asks. It relays nothing: a root call still
 *    needs a standing delegation, and this is what lets a root connection's
 *    save make one, as a person's per-call proof does for them.
 * 3. **Delegated authority (`ahpd.delegation: "dlg_..."`, or `(plugin, owner,
 *    subject)` lookup)**: revocable record in `users.delegations.json`, bound
 *    to `(owner, plugin, subject, grants, scope?, agents?)`. Effective
 *    permissions are computed live at execution time as the intersection of
 *    `owner`'s current grants and `delegation.grants`.
 */

import { createHmac, randomBytes } from 'node:crypto';
import { safeEqual } from '../utils/hmac.js';
import { holds, holdsAny } from './users.js';
import type { Owner } from '../types/usage.js';
import type { Delegation, Grant, Principal, Users } from '../types/users.js';

/** Default lifetime of a host-minted per-call relay proof: 60 seconds. */
export const RELAY_PROOF_TTL_MS = 60_000;

const PREFIX = 'relay';
/** The prefix of a root connection's presence proof, which relays nothing. */
const PRESENCE = 'presence';

export interface RelayAuthorityOptions {
  /** Users directory consulted for revocable standing delegations. */
  users?: Pick<Users, 'delegationOf' | 'delegations'>;
  /** Lifetime of a per-call proof in milliseconds. Defaults to `RELAY_PROOF_TTL_MS`. */
  ttlMs?: number;
  /** Clock override for tests. */
  now?: () => number;
}

export interface RelayAsk {
  /** The calling plugin id (`principal.plugin`). */
  readonly plugin: string;
  /** Explicit delegation id (`dlg_...`), from `ahpd.delegation` or `SecretWork.delegationId`. */
  readonly delegationId?: unknown;
  /** Claimed owner (`user:<id>` or `root:<host>`), from `ahpd.actsFor` or `SecretWork.owner`. */
  readonly owner?: unknown;
  /** Host-minted per-call proof (`ahpd.actsForProof` or `SecretWork.proof`). */
  readonly proof?: unknown;
  /** Specific actor subject (e.g. `bot:nightly-review` from `ahpd.participant` or `SecretWork.subject`). */
  readonly subject?: string | undefined;
  /** Grant required by the requested action, checked against `delegation.grants`. */
  readonly grant?: Grant | undefined;
  /** Agent provider requested on `createSession`, checked against `delegation.agents`. */
  readonly agent?: string | undefined;
  /**
   * Whether a root connection's presence proof is asked for, rather than a
   * relay: only `PluginHost.delegate` asks it, and any other ask refuses one.
   */
  readonly presence?: true;
}

export type VerifiedRelay =
  | {
      readonly mode: 'proof';
      readonly owner: Owner;
      readonly actor: `plugin:${string}`;
    }
  | {
      readonly mode: 'presence';
      readonly owner: Owner;
      readonly actor: `plugin:${string}`;
    }
  | {
      readonly mode: 'delegation';
      readonly owner: Owner;
      readonly actor: `plugin:${string}`;
      readonly delegation: Delegation;
    };

export type RelayOutcome =
  | { readonly ok: true; readonly relay: VerifiedRelay }
  | { readonly ok: false; readonly reason: string };

export interface RelayAuthority {
  /**
   * Mint a short-lived per-call proof for `(plugin, owner)`.
   *
   * Only `user:<id>` owners receive per-call proofs; `root:` and other owners
   * answer `undefined` because `root:` requires an explicit standing delegation.
   */
  mint(plugin: string, owner: Owner): string | undefined;
  /**
   * Mint a short-lived proof that a root connection is calling `plugin` now,
   * for `root:` owners only. It is no relay proof: `resolve` takes it only when
   * asked with `presence: true`, which only `PluginHost.delegate` does.
   */
  mintPresence(plugin: string, owner: Owner): string | undefined;
  /** Verify a per-call proof against exact `(plugin, owner)` and expiry. */
  verifyProof(proof: unknown, plugin: string, owner: Owner): boolean;
  /**
   * Resolve and verify either an explicit `delegationId`, a live per-call
   * `proof`, or a matching subject-scoped standing delegation.
   */
  resolve(ask: RelayAsk): Promise<RelayOutcome>;
}

const isUserOwner = (owner: unknown): owner is Owner =>
  typeof owner === 'string' && owner.startsWith('user:') && owner.length > 'user:'.length;

const isRootOwner = (owner: unknown): owner is Owner =>
  typeof owner === 'string' && owner.startsWith('root:') && owner.length > 'root:'.length;

const isValidOwner = (owner: unknown): owner is Owner => isUserOwner(owner) || isRootOwner(owner);

/**
 * Narrow a live principal (or delegated `root:`) to the intersection with a
 * standing delegation's explicit `grants`.
 *
 * For a person, `can(grant)` asks BOTH `principal.can(grant)` (live against
 * `users.json`) AND `holds(delegation.grants, grant)`, so losing a role
 * immediately shrinks the delegation. For `root:`, `can(grant)` is capped
 * strictly to `delegation.grants`.
 */
export const narrowPrincipal = (principal: Principal | undefined, delegation: Delegation): Principal => {
  const allowed = new Set<string>(delegation.grants);
  if (principal === undefined) {
    return Object.freeze({
      id: delegation.owner,
      roles: Object.freeze([]),
      memberships: Object.freeze(delegation.scope === undefined ? [] : [delegation.scope]),
      can: (grant: Grant) => holds(allowed, grant),
      canSome: (grant: Grant) => holdsAny(allowed, grant),
    });
  }
  return Object.freeze({
    id: principal.id,
    roles: Object.freeze([...principal.roles]),
    ...(principal.memberships === undefined ? {} : { memberships: Object.freeze([...principal.memberships]) }),
    ...(principal.standing === undefined ? {} : { standing: () => principal.standing!() }),
    can: (grant: Grant) => principal.can(grant) && holds(allowed, grant),
    canSome: (grant: Grant) => (principal.canSome !== undefined ? principal.canSome(grant) : principal.can(grant)) && holdsAny(allowed, grant),
  });
};

export const createRelayAuthority = (options: RelayAuthorityOptions = {}): RelayAuthority => {
  const secret = randomBytes(32);
  const ttlMs = options.ttlMs ?? RELAY_PROOF_TTL_MS;
  const now = options.now ?? (() => Date.now());

  const sign = (encodedPayload: string): Buffer =>
    createHmac('sha256', secret).update(encodedPayload).digest();

  const minted = (prefix: string, plugin: string, owner: Owner): string => {
    const payload = Buffer.from(JSON.stringify({ p: plugin, o: owner, exp: now() + ttlMs }), 'utf8').toString('base64url');
    const mac = sign(`${prefix}.${payload}`).toString('base64url');
    return `${prefix}.${payload}.${mac}`;
  };

  const mint = (plugin: string, owner: Owner): string | undefined =>
    (plugin === '' || !isUserOwner(owner) ? undefined : minted(PREFIX, plugin, owner));

  const mintPresence = (plugin: string, owner: Owner): string | undefined =>
    (plugin === '' || !isRootOwner(owner) ? undefined : minted(PRESENCE, plugin, owner));

  /** Whether `proof` is one this authority minted under `prefix` for `(plugin, owner)`, unexpired. */
  const verifyMinted = (prefix: string, proof: unknown, plugin: string, owner: Owner): boolean => {
    if (typeof proof !== 'string' || plugin === '') return false;
    const parts = proof.split('.');
    if (parts.length !== 3 || parts[0] !== prefix) return false;
    const [, encodedPayload, encodedMac] = parts;
    if (!encodedPayload || !encodedMac) return false;
    let givenMac: Buffer;
    try {
      givenMac = Buffer.from(encodedMac, 'base64url');
    } catch {
      return false;
    }
    // The prefix is signed too, so a token of one kind cannot be read as the other.
    const expectedMac = sign(`${prefix}.${encodedPayload}`);
    if (!safeEqual(givenMac, expectedMac)) return false;
    try {
      const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as { p?: unknown; o?: unknown; exp?: unknown };
      if (parsed.p !== plugin || parsed.o !== owner) return false;
      if (typeof parsed.exp !== 'number' || parsed.exp <= now()) return false;
      return true;
    } catch {
      return false;
    }
  };

  const verifyProof = (proof: unknown, plugin: string, owner: Owner): boolean =>
    isUserOwner(owner) && verifyMinted(PREFIX, proof, plugin, owner);

  const checkDelegation = (delegation: Delegation, ask: RelayAsk): string | undefined => {
    if (delegation.expiresAt !== undefined && delegation.expiresAt <= now()) {
      return `delegation ${delegation.id} has expired`;
    }
    if (delegation.plugin !== ask.plugin) {
      return `delegation ${delegation.id} belongs to plugin ${delegation.plugin}, not ${ask.plugin}`;
    }
    if (ask.owner !== undefined && ask.owner !== delegation.owner) {
      return `delegation ${delegation.id} is for ${delegation.owner}, not ${String(ask.owner)}`;
    }
    if (ask.subject !== undefined && ask.subject !== delegation.subject) {
      return `delegation ${delegation.id} is bound to subject ${delegation.subject}, not ${ask.subject}`;
    }
    if (ask.grant !== undefined && !holds(new Set(delegation.grants), ask.grant)) {
      return `delegation ${delegation.id} does not grant ${ask.grant}`;
    }
    if (ask.agent !== undefined && delegation.agents !== undefined && !delegation.agents.includes(ask.agent)) {
      return `delegation ${delegation.id} does not allow agent ${ask.agent}`;
    }
    return undefined;
  };

  const resolve = async (ask: RelayAsk): Promise<RelayOutcome> => {
    if (ask.plugin === '') return { ok: false, reason: 'missing plugin id' };

    // 1. Explicit delegated authority (`ahpd.delegation: "dlg_..."`).
    if (ask.delegationId !== undefined) {
      if (typeof ask.delegationId !== 'string' || ask.delegationId === '') {
        return { ok: false, reason: 'delegation id must be a non-empty string' };
      }
      const found = await options.users?.delegationOf?.(ask.delegationId);
      if (found === undefined) {
        return { ok: false, reason: `no active delegation called ${ask.delegationId}` };
      }
      const problem = checkDelegation(found, ask);
      if (problem !== undefined) return { ok: false, reason: problem };
      return {
        ok: true,
        relay: { mode: 'delegation', owner: found.owner, actor: `plugin:${ask.plugin}`, delegation: found },
      };
    }

    if (!isValidOwner(ask.owner)) {
      return { ok: false, reason: `an owner must be user:<id> or root:<host>, not ${typeof ask.owner === 'string' ? ask.owner : typeof ask.owner}` };
    }

    // A root connection present now, asked for by `delegate` alone and never a relay.
    if (ask.presence === true) {
      if (isRootOwner(ask.owner) && verifyMinted(PRESENCE, ask.proof, ask.plugin, ask.owner)) {
        return { ok: true, relay: { mode: 'presence', owner: ask.owner, actor: `plugin:${ask.plugin}` } };
      }
      return { ok: false, reason: `invalid or expired presence proof for plugin ${ask.plugin} and ${ask.owner}` };
    }

    // 2. Live per-call proof (`user:` only).
    if (ask.proof !== undefined) {
      if (verifyProof(ask.proof, ask.plugin, ask.owner)) {
        return { ok: true, relay: { mode: 'proof', owner: ask.owner, actor: `plugin:${ask.plugin}` } };
      }
      return { ok: false, reason: `invalid or expired relay proof for plugin ${ask.plugin} acting for ${ask.owner}` };
    }

    // 3. Subject-bound standing delegation lookup (never a plugin-wide wildcard).
    if (ask.subject === undefined || ask.subject === '') {
      return { ok: false, reason: `plugin ${ask.plugin} has no relay proof or delegation id to act for ${ask.owner}` };
    }
    const candidates = await options.users?.delegations?.({ owner: ask.owner, plugin: ask.plugin, subject: ask.subject }) ?? [];
    for (const candidate of candidates) {
      if (checkDelegation(candidate, ask) === undefined) {
        return {
          ok: true,
          relay: { mode: 'delegation', owner: candidate.owner, actor: `plugin:${ask.plugin}`, delegation: candidate },
        };
      }
    }
    return {
      ok: false,
      reason: `plugin ${ask.plugin} has no active delegation for ${ask.owner} (subject ${ask.subject}${ask.grant === undefined ? '' : `, grant ${ask.grant}`})`,
    };
  };

  return { mint, mintPresence, verifyProof, resolve };
};
