/**
 * The OAuth 2.0 authorization code flow a redirect sign-in runs.
 *
 * An adapter declares its provider's authorization and token endpoints, its
 * scopes, and the fields of its schema that hold the client id and the client
 * secret. The host builds the authorization URL with a `state` and, unless the
 * adapter turns it off, a PKCE S256 challenge (RFC 7636). It serves the
 * callback, and exchanges the code at the token endpoint (RFC 6749 4.1.3).
 * An adapter whose provider does not follow the RFC gives its own `url` and
 * `exchange` instead, and the host calls them with the same values.
 *
 * `refreshSignIn` is the same token endpoint asked with a refresh token
 * (RFC 6749 section 6). The host calls it itself before a token it signed in
 * expires, when the answer said `expires_in`; a plugin may still call it with
 * the connector it holds, and write the values back with
 * `x-ahpd/connectors/secret`. An adapter's own `exchange` or `refresh` may
 * answer `expires_in` beside the fields, which is read as the lifetime and
 * never written.
 *
 * No function here logs, and no error it throws carries a code, a verifier, a
 * token or a secret: a refusal from the provider is `HTTP <status>` alone.
 * https://www.rfc-editor.org/rfc/rfc6749#section-4.1
 * https://www.rfc-editor.org/rfc/rfc7636#section-4
 */
import type { RedirectExchangeAsked, RedirectSignIn, RedirectUrlAsked } from '../types/connectors.js';

export type { RedirectExchangeAsked, RedirectUrlAsked } from '../types/connectors.js';

/** A string a config field holds, or nothing. */
const fieldOf = (config: Record<string, unknown>, field: string | undefined): string | undefined => {
  if (field === undefined) return undefined;
  const value = config[field];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

/** The authorization URL a person opens, as the adapter declared it. */
export const authorizeUrl = (signIn: RedirectSignIn, asked: RedirectUrlAsked): string => {
  if (signIn.url !== undefined) return signIn.url(asked);
  if (signIn.authorize === undefined) throw new Error(`${signIn.title} declares no authorize URL`);
  const url = new URL(signIn.authorize);
  const clientId = fieldOf(asked.config, signIn.clientId);
  url.searchParams.set('response_type', 'code');
  if (clientId !== undefined) url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', asked.redirectUri);
  url.searchParams.set('state', asked.state);
  if (signIn.scopes !== undefined && signIn.scopes.length > 0) url.searchParams.set('scope', signIn.scopes.join(signIn.scopeSeparator ?? ' '));
  if (asked.challenge !== undefined) {
    url.searchParams.set('code_challenge', asked.challenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  for (const [key, value] of Object.entries(signIn.params ?? {})) url.searchParams.set(key, value);
  return url.toString();
};

/** The values a token answer fills: the access token, and the refresh token where both are declared. */
export const tokenValues = (signIn: Pick<RedirectSignIn, 'title' | 'field' | 'refreshField'>, answer: unknown): Record<string, string> => {
  const held = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  const access = held['access_token'];
  if (typeof access !== 'string' || access === '') throw new Error(`${signIn.title} answered no access token`);
  const refresh = held['refresh_token'];
  return {
    [signIn.field]: access,
    ...(signIn.refreshField !== undefined && typeof refresh === 'string' && refresh !== '' ? { [signIn.refreshField]: refresh } : {}),
  };
};

/**
 * What a token endpoint answered: the values by field, and how many seconds
 * the access token lasts when the answer said (`expires_in`, RFC 6749 5.1).
 */
export interface TokenAnswer {
  values: Record<string, string>;
  expiresIn?: number;
}

/** A lifetime in seconds, read off `expires_in` as a number or a numeric string. */
const lifetimeOf = (value: unknown): number | undefined => {
  const seconds = typeof value === 'string' && /^\d+(\.\d+)?$/u.test(value.trim()) ? Number(value) : value;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
};

/** An adapter's own exchange or refresh, its `expires_in` taken out of the values. */
const ownAnswer = (answered: Record<string, string>): TokenAnswer => {
  if (typeof answered !== 'object' || answered === null) return { values: answered };
  const { expires_in: lasts, ...values } = answered as Record<string, string> & { expires_in?: unknown };
  const expiresIn = lifetimeOf(lasts);
  return expiresIn === undefined ? { values } : { values, expiresIn };
};

/** One POST of a form to the token endpoint, answered as JSON, refused as `HTTP <status>`. */
const tokenCall = async (
  signIn: RedirectSignIn,
  form: Record<string, string>,
  config: Record<string, unknown>,
  fetching: typeof fetch,
): Promise<TokenAnswer> => {
  if (signIn.token === undefined) throw new Error(`${signIn.title} declares no token URL`);
  const clientId = fieldOf(config, signIn.clientId);
  const clientSecret = fieldOf(config, signIn.clientSecret);
  const body = new URLSearchParams({
    ...form,
    ...(clientId === undefined ? {} : { client_id: clientId }),
    ...(clientSecret === undefined ? {} : { client_secret: clientSecret }),
  });
  const answer = await fetching(signIn.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
    redirect: 'error',
  });
  if (!answer.ok) throw new Error(`HTTP ${String(answer.status)}`);
  let parsed: unknown;
  try {
    parsed = await answer.json();
  }
  catch {
    throw new Error(`${signIn.title} answered a token that is not JSON`);
  }
  const values = tokenValues(signIn, parsed);
  const expiresIn = lifetimeOf((parsed as Record<string, unknown> | null)?.['expires_in']);
  return expiresIn === undefined ? { values } : { values, expiresIn };
};

/** Exchange the code the provider sent back for the values of the sign-in's fields. */
export const exchangeCode = async (
  signIn: RedirectSignIn,
  asked: RedirectExchangeAsked,
  fetching: typeof fetch = fetch,
): Promise<Record<string, string>> => (await exchangeToken(signIn, asked, fetching)).values;

/** Exchange the code, and answer the token's lifetime beside the values. */
export const exchangeToken = async (
  signIn: RedirectSignIn,
  asked: RedirectExchangeAsked,
  fetching: typeof fetch = fetch,
): Promise<TokenAnswer> => {
  if (signIn.exchange !== undefined) return ownAnswer(await signIn.exchange(asked));
  return await tokenCall(signIn, {
    grant_type: 'authorization_code',
    code: asked.code,
    redirect_uri: asked.redirectUri,
    ...(asked.verifier === undefined ? {} : { code_verifier: asked.verifier }),
  }, asked.config, fetching);
};

/**
 * Ask the provider for fresh values with the refresh token one connector holds.
 *
 * `config` is the connector's config as `open` was handed it, each secret read
 * back. The answer is the values to write back with `x-ahpd/connectors/secret`:
 * the access token, and a new refresh token where the provider rotated it.
 */
export const refreshSignIn = async (
  signIn: RedirectSignIn,
  config: Record<string, unknown>,
  fetching: typeof fetch = fetch,
): Promise<Record<string, string>> => (await refreshToken(signIn, config, fetching)).values;

/** Refresh, and answer the new token's lifetime beside the values. */
export const refreshToken = async (
  signIn: RedirectSignIn,
  config: Record<string, unknown>,
  fetching: typeof fetch = fetch,
): Promise<TokenAnswer> => {
  if (signIn.refresh !== undefined) return ownAnswer(await signIn.refresh(config));
  const refresh = fieldOf(config, signIn.refreshField);
  if (refresh === undefined) throw new Error(`${signIn.title} holds no refresh token`);
  return await tokenCall(signIn, { grant_type: 'refresh_token', refresh_token: refresh }, config, fetching);
};
