/**
 * The key on a plugin's `createSession` `_meta` that names the owner the new
 * session acts for, a `user:` or `root:` owner.
 *
 * The session stays the plugin's, and each of its turns is checked as that
 * owner rather than as the host: a bot's private session acts for the bot's
 * owner. Only a plugin's own connection may name one, and only an owner the
 * host can answer for; anything else refuses the create.
 */
export const ACTS_FOR_META = 'ahpd.actsFor';

/**
 * The key on a plugin's `_meta` carrying a short-lived host-signed proof bound
 * to that plugin and the `user:<id>` owner named in `ahpd.actsFor`.
 *
 * Used for live relays where a person's call reached a plugin and the plugin
 * calls back into the host on their behalf. Asynchronous work without a live
 * proof (and any `root:` owner) requires a standing delegation in `Users`.
 */
export const ACTS_FOR_PROOF_META = 'ahpd.actsForProof';

/**
 * The key on a plugin's `_meta` naming a standing delegation id (`dlg_...`)
 * under which the plugin exercises explicitly delegated authority.
 *
 * Distinct from impersonation: the host looks up the delegation record in
 * `users.delegations.json`, checks that it belongs to the calling plugin and
 * subject, intersects its grants live with the grantor's current grants, and
 * records the delegation id in audit logs and attribution.
 */
export const DELEGATION_META = 'ahpd.delegation';
