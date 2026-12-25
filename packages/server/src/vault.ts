/**
 * The daemon's own vault: one plain JSON file in the configuration directory.
 *
 * The store
 * settled - the fallback a `vault` port is read through until a plugin registers
 * one of its own, in the same shape the host's other files are written. It is
 * not encrypted; encrypting it, and the key a daemon is started with, is the
 * idea `the-local-vault-is-encrypted`.
 */

import { readJson, scopeOf, SECRET_SUBJECTS, writeJsonAtomic } from '@ahpd/sdk';
import type { Vault } from '@ahpd/sdk';

/** Host record subjects excluded from implied own row secrets (connectors, agents, tunnels). */
const HOST_SECRET_SUBJECTS: ReadonlySet<string> = new Set(SECRET_SUBJECTS);

/** What one file holds, so a file written by hand or by a later version is said and not guessed at. */
interface Saved {
  version: number;
  secrets: Record<string, string>;
}

/**
 * What the file is made at, and left at.
 *
 * Set on create and never left to the umask, because what this file holds is
 * everybody's credentials and 0644 is a mode that gives them to the machine.
 */
const OWNER_ONLY = 0o600;

/** What the file was written as, or why it is not something this can read. */
const readSaved = (file: string): Saved => {
  const read = readJson(file);
  if (!read.ok) {
    // A file that is not there is a vault holding nothing yet, which is where a
    // daemon starts before anybody has set a secret.
    if (read.kind === 'missing') return { version: 1, secrets: {} };
    // The code and nothing else: what a system call says about a file this one
    // holds can be a line of it, and every refusal here reaches the log.
    if (read.kind === 'unreadable') {
      throw new Error(`${file} could not be read as a vault: ${read.code ?? 'the file could not be opened'}`);
    }
    // A fixed sentence, never the parser's: `JSON.parse` quotes the source it
    // choked on, which is the secret the file was holding.
    throw new Error(`${file} is not a vault: it is not JSON`);
  }
  const body = read.value as Partial<Saved> | null;
  const secrets = body === null || typeof body !== 'object' ? undefined : body.secrets;
  if (body === null || typeof body !== 'object' || typeof secrets !== 'object' || secrets === null
    || Array.isArray(secrets) || Object.values(secrets).some((one) => typeof one !== 'string')) {
    throw new Error(`${file} is not a vault: it holds no secrets map of strings`);
  }
  // Only this version, and never a later one rewritten as this one: a file a
  // newer version wrote carries keys this one would drop, so it is refused and
  // left as it is rather than read as a vault holding less than it does.
  if (body.version !== 1) throw new Error(`${file} is not a vault: it is not version 1`);
  return { version: 1, secrets: secrets as Record<string, string> };
};

/**
 * The vault over one file, read on every call.
 *
 * The file is read again each time rather than kept in memory, so a write from
 * the terminal's `ahpd vault set` lands in a daemon that is already running at
 * the next read. Two writers at once is last-rename-wins, which is what one
 * whole-file store is.
 */
export function fileVault(options: { file: string }): Vault {
  const { file } = options;
  return {
    get: async (name) => readSaved(file).secrets[name],
    set: async (name, value) => {
      scopeOf(name);
      const body = readSaved(file);
      writeSaved(file, { ...body.secrets, [name]: value });
    },
    delete: async (name) => {
      // Checked as `set` checks it, so a name nothing may write is not a name a
      // caller may take a stored value out of either.
      scopeOf(name);
      const body = readSaved(file);
      if (body.secrets[name] === undefined) return false;
      const { [name]: _gone, ...rest } = body.secrets;
      writeSaved(file, rest);
      return true;
    },
    list: async () => Object.keys(readSaved(file).secrets).sort(),
  };
}

/**
 * The whole map, written beside the file and moved over it.
 *
 * Temporary file and rename so a daemon killed mid-write leaves the last good
 * file rather than half of this one, which matters more here than anywhere else
 * in the daemon: half a vault is a secret nobody can read back.
 */
const writeSaved = (file: string, secrets: Record<string, string>): void => {
  const body: Saved = { version: 1, secrets };
  writeJsonAtomic(file, body, { mode: OWNER_ONLY });
};

/** Single safe segment for a vault binding label (no whitespace, slashes, or colons). */
const BINDING_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u;

/** Plain allowlist label without slashes (such as `web` or `service:web`). */
const PLAIN_BINDING_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u;

/** Whether a single segment is safe (non-empty, matches `BINDING_SEGMENT`, and is not `.` or `..`). */
const isSafeSegment = (segment: string): boolean =>
  segment !== '' && segment !== '.' && segment !== '..' && BINDING_SEGMENT.test(segment);

/**
 * Whether `name` is a valid vault binding label.
 *
 * Accepts either a plain label without slashes (`web`, `service:web`) or an
 * instance list row label `<list>:<instance>/<id>` (such as `deploy:staging/web`),
 * up to 128 characters total, with no empty, `.` or `..` segments.
 */
export const isBindingName = (name: string): boolean => {
  if (name.length === 0 || name.length > 128) return false;
  if (!name.includes('/')) return PLAIN_BINDING_NAME.test(name);
  const colon = name.indexOf(':');
  if (colon <= 0 || name.indexOf(':', colon + 1) !== -1) return false;
  const list = name.slice(0, colon);
  const rest = name.slice(colon + 1);
  const segments = rest.split('/');
  if (segments.length !== 2) return false;
  return isSafeSegment(list) && isSafeSegment(segments[0]!) && isSafeSegment(segments[1]!);
};

/**
 * Parse a `<list>:<rowKey>` binding label into `{ list, rowKey }`, or
 * `undefined` when `label` is not a list-row label (for example a plain label
 * with no colon, or one with extra colons).
 */
export const parseRowBindingLabel = (label: string): { list: string; rowKey: string } | undefined => {
  if (!isBindingName(label)) return undefined;
  const colon = label.indexOf(':');
  if (colon <= 0 || label.indexOf(':', colon + 1) !== -1) return undefined;
  const list = label.slice(0, colon);
  const rowKey = label.slice(colon + 1);
  if (!isSafeSegment(list) || rowKey === '') return undefined;
  const rowSegments = rowKey.split('/');
  if (rowSegments.length !== 1 && rowSegments.length !== 2) return undefined;
  if (!rowSegments.every(isSafeSegment)) return undefined;
  return { list, rowKey };
};

/**
 * Whether `secret` is an implied own secret for `label`:
 * label `<list>:<rowKey>` automatically allows `host:<list>/<rowKey>/<VAR>`
 * with no entry in `vault.bindings.json`.
 *
 * Host record subjects (`SECRET_SUBJECTS`: `connector`, `agent`, `tunnel`) are
 * excluded because the host stores their own secrets under
 * `host:<subject>/<id>/<field>`; those still require an explicit bind line.
 *
 * `<VAR>` must be a single segment with no `/`, so `deploy:staging` can never
 * read `host:deploy/staging/web/API_KEY`.
 */
export const impliedOwnSecret = (label: string, secret: string): boolean => {
  const parsed = parseRowBindingLabel(label);
  if (parsed === undefined || HOST_SECRET_SUBJECTS.has(parsed.list)) return false;
  const prefix = `host:${parsed.list}/${parsed.rowKey}/`;
  if (!secret.startsWith(prefix)) return false;
  const variable = secret.slice(prefix.length);
  return variable !== ''
    && !variable.includes('/')
    && !variable.includes(':')
    && !/[\s\p{Cc}]/u.test(variable)
    && variable !== '.'
    && variable !== '..';
};

/**
 * If `secret` is an own list-row secret (`host:<list>/<id>/<VAR>` or
 * `host:<list>/<instance>/<id>/<VAR>`), return its implied binding label
 * (`<list>:<id>` or `<list>:<instance>/<id>`). Host record subjects
 * (`SECRET_SUBJECTS`) are excluded and return `undefined`.
 */
export const ownBindingOfSecret = (secret: string): string | undefined => {
  if (!secret.startsWith('host:')) return undefined;
  const rest = secret.slice('host:'.length);
  if (/[\s\p{Cc}]/u.test(rest) || rest.includes(':')) return undefined;
  const segments = rest.split('/');
  if (segments.length !== 3 && segments.length !== 4) return undefined;
  const list = segments[0]!;
  if (HOST_SECRET_SUBJECTS.has(list)) return undefined;
  const rowKey = segments.length === 3 ? segments[1]! : `${segments[1]!}/${segments[2]!}`;
  const label = `${list}:${rowKey}`;
  return impliedOwnSecret(label, secret) ? label : undefined;
};

/** What `vault.bindings.json` holds on disk. */
interface SavedBindings {
  version: number;
  bindings: Record<string, string[]>;
}

/** Per-name allowlist of vault secret names that `ahpd vault exec <name>` may inject. */
export interface VaultBindings {
  /** Every binding name mapped to its sorted secret names. */
  list(): Promise<Record<string, string[]>>;
  /** Sorted secret names allowed for `name` (empty when unbound). */
  get(name: string): Promise<string[]>;
  /** Allow `name` to read `secret`. Answers `true` when added, `false` when already bound. */
  bind(name: string, secret: string): Promise<boolean>;
  /** Remove `secret` from `name`'s binding. Answers `true` when removed, `false` when absent. */
  unbind(name: string, secret: string): Promise<boolean>;
  /** Whether `name` is bound to `secret`. */
  allows(name: string, secret: string): Promise<boolean>;
}

const checkBindingName = (name: string): void => {
  if (!isBindingName(name)) {
    throw new Error(`${JSON.stringify(name)} is not a valid binding name: use letters, digits, ".", "_", ":" or "-", starting with a letter or digit`);
  }
};

const readSavedBindings = (file: string): SavedBindings => {
  const read = readJson(file);
  if (!read.ok) {
    if (read.kind === 'missing') return { version: 1, bindings: {} };
    if (read.kind === 'unreadable') {
      throw new Error(`${file} could not be read as vault bindings: ${read.code ?? 'the file could not be opened'}`);
    }
    throw new Error(`${file} is not vault bindings: it is not JSON`);
  }
  const body = read.value as Partial<SavedBindings> | null;
  const bindings = body === null || typeof body !== 'object' ? undefined : body.bindings;
  if (
    body === null || typeof body !== 'object'
    || typeof bindings !== 'object' || bindings === null || Array.isArray(bindings)
    || Object.entries(bindings).some(([name, list]) => (
      !isBindingName(name)
      || !Array.isArray(list)
      || list.some((one) => typeof one !== 'string')
    ))
  ) {
    throw new Error(`${file} is not vault bindings: it holds no bindings map of string lists`);
  }
  if (body.version !== 1) throw new Error(`${file} is not vault bindings: it is not version 1`);
  return { version: 1, bindings: bindings as Record<string, string[]> };
};

const writeSavedBindings = (file: string, bindings: Record<string, string[]>): void => {
  writeJsonAtomic(file, { version: 1, bindings }, { mode: OWNER_ONLY });
};

/**
 * File-backed secret bindings (`vault.bindings.json`), mode 0600, read on
 * every call and fail-closed on malformed files.
 */
export function fileVaultBindings(options: { file: string }): VaultBindings {
  const { file } = options;
  return {
    list: async () => {
      const saved = readSavedBindings(file).bindings;
      const out: Record<string, string[]> = {};
      for (const name of Object.keys(saved).sort()) {
        out[name] = [...new Set(saved[name])].sort();
      }
      return out;
    },
    get: async (name) => {
      checkBindingName(name);
      const held = readSavedBindings(file).bindings[name];
      return held === undefined ? [] : [...new Set(held)].sort();
    },
    bind: async (name, secret) => {
      checkBindingName(name);
      scopeOf(secret);
      const saved = readSavedBindings(file).bindings;
      const current = new Set(saved[name] ?? []);
      if (current.has(secret)) return false;
      current.add(secret);
      writeSavedBindings(file, { ...saved, [name]: [...current].sort() });
      return true;
    },
    unbind: async (name, secret) => {
      checkBindingName(name);
      scopeOf(secret);
      const saved = readSavedBindings(file).bindings;
      const current = new Set(saved[name] ?? []);
      if (!current.delete(secret)) return false;
      const next = { ...saved };
      if (current.size === 0) delete next[name];
      else next[name] = [...current].sort();
      writeSavedBindings(file, next);
      return true;
    },
    allows: async (name, secret) => {
      if (!isBindingName(name)) return false;
      const held = readSavedBindings(file).bindings[name];
      return held !== undefined && held.includes(secret);
    },
  };
}