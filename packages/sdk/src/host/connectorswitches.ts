/**
 * A session's connectors, each as an MCP server customization with a switch.
 *
 * Every connector the session's owner may read is listed in the session's
 * customizations, the way VS Code lists the connectors of a signed-in account
 * on its MCP Servers page. A connector that is on is bound to the session
 * under an alias, so its adapter's action tools are offered; one that is off
 * is not. The switch has the scopes every other customization has: this
 * session, the folder, and every session. The folder and global decisions are
 * the enablement store's, and the session's own is held here, in memory, as a
 * backend customization's is.
 *
 * A session a plugin owns, or one a plugin's reader answers bindings for, is
 * left as it is: a bot binds its own connectors, and no switch is listed.
 *
 * The `connectors` map a session was started with stays: a connector it names
 * is on, as the session's own decision, and keeps the alias the map gave it.
 */

import { BINDINGS_SCHEME, bindingTarget } from '../connectors/bindings.js';
import { toolsOf } from '../connectors/actions.js';
import { readsConnector } from '../connectors/channel.js';
import { connectorChannelUri, connectorDisplayName, connectorPageUri } from './mcpchannel.js';
import { isRecordSlug } from '../resources/records.js';
import { str } from '../utils/values.js';
import type { EnablementStore } from '../plugins/enablement.js';
import type { Bag } from '../types/common.js';
import type { ConnectorRef, ServedAdapter } from '../types/connectors.js';
import type { Principal } from '../types/users.js';

/** The `_meta` key VS Code reads a host MCP server's source from. */
const SOURCE_KEY = 'agentHost.mcpServerSource';
/** The `_meta` key VS Code reads a connector's name from, which it labels "name (Connector)". */
const DISPLAY_NAME_KEY = 'vscode.mcpServerDisplayName';
/** The `_meta` key that says which alias the model names the connector by. */
const ALIAS_KEY = 'ahpd.connectorAlias';
/** The `_meta` key that says which account the connector is, as its last check said. */
const ACCOUNT_KEY = 'ahpd.connectorAccount';

/** What the switches read of the host they serve. */
export interface SwitchHost {
  /** Every stored connector, or nothing on a host that serves none. */
  refs(): readonly ConnectorRef[] | undefined;
  /** The adapters: which run actions, and each connector's icons. */
  adapters(): Record<string, ServedAdapter>;
  /** Whether one connector runs one action, as its adapter's `actions` says; absent, it runs them all. */
  supports?(id: string, action: string): boolean;
  /** Where the folder and global decisions are kept, or nothing. */
  store(): EnablementStore | undefined;
  /**
   * Who reads the connectors of one session: its owner's principal, nothing
   * for the host's own session, or `'nobody'` for a person this process has
   * not met.
   */
  readerOf(uri: string): Principal | 'nobody' | undefined;
  /** Whether a plugin owns the session, or a plugin's reader binds its connectors. */
  pluginSession(uri: string): boolean;
  /** The session's bindings before any switch: what plugins answer, and its start map. */
  heldBindings(uri: string): Record<string, string>;
  /** The folder a session's folder decisions are kept under. */
  workingDirectoryOf(uri: string): string | undefined;
  /** The sessions this host holds open. */
  sessions(): Iterable<string>;
  /** Say a session's customizations again. */
  publish(uri: string): void;
  /** Hand a session's chats their tools again, and say its server tools. */
  retool(uri: string): void;
  /** Whether the agent is told of a switch, as the root key says. */
  notes(): boolean;
  /** Told each time a session's connectors are listed, with the entries just made. */
  listed?(uri: string, entries: readonly Bag[]): void;
}

/** What the switches offer the host. */
export interface ConnectorSwitches {
  /** The session's connectors as customizations, after the backend's and the clients'. */
  customizationsOf(uri: string): Bag[];
  /** The session's bindings with its switches laid over `held`. */
  bindingsOf(uri: string, held: Record<string, string>): Record<string, string>;
  /**
   * Take a client's switch of one connector, if the id names one.
   *
   * `keeps` says whether the sender may write a folder or a global decision.
   * Answers `false` for an id that names no connector, which leaves the toggle
   * to the rest of the host.
   */
  toggle(uri: string, id: string, enablement: Bag[], keeps: boolean): boolean;
  /** Publish and retool every open session whose connectors moved. */
  moved(): void;
  /** The notes a session's next turn carries, said once. */
  notesOf(uri: string): string[];
  /** Keep one more note for a session's next turn. */
  note(uri: string, text: string): void;
  /** Forget a session that is gone. */
  forget(uri: string): void;
}

/** The binding value, id and URI one connector goes by. */
export const connectorTarget = (ref: Pick<ConnectorRef, 'adapter' | 'id'>): string => `${BINDINGS_SCHEME}${ref.adapter}/${ref.id}`;

/**
 * An alias made from a title: lowercase, a dash for each run of anything else,
 * cut to a slug's length. Nothing where the title has nothing to make one of.
 */
const slugOf = (title: string | undefined): string | undefined => {
  if (title === undefined) return undefined;
  const made = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '');
  const cut = made.replace(/^[^a-z]+/u, '').slice(0, 40).replace(/-+$/u, '');
  return isRecordSlug(cut) ? cut : undefined;
};

/** A free alias from `base`: itself, or `base-2`, `base-3` and on, cut to a slug's length. */
const freeAlias = (base: string, taken: Set<string>): string | undefined => {
  if (!taken.has(base)) return base;
  for (let at = 2; at < 100; at += 1) {
    const suffix = `-${String(at)}`;
    const one = `${base.slice(0, 40 - suffix.length).replace(/-+$/u, '')}${suffix}`;
    if (isRecordSlug(one) && !taken.has(one)) return one;
  }
  return undefined;
};

/** One connector as the session sees it: its ref, the alias it goes by, and whether the start map named it. */
interface Listed {
  ref: ConnectorRef;
  target: string;
  alias: string;
  started: boolean;
}

/** One connector a session has bound, as a note names it. */
interface Bound {
  alias: string;
  name: string;
  adapter: string;
}

/** What a connector's row says when it does not answer. */
const STATE_WORDS: Record<string, string> = {
  unauthorized: 'Its provider refused its credential.',
  failed: 'It could not be opened.',
  invalid: 'Its settings are not complete.',
  unavailable: 'No plugin serves its adapter.',
};

export function connectorSwitches(host: SwitchHost): ConnectorSwitches {
  /** Each session's own decisions, by connector. */
  const own = new Map<string, Map<string, boolean>>();
  /** What each session had bound when it was last read, by binding value. */
  const lastBound = new Map<string, Map<string, Bound>>();
  /** The notes each session's next turn carries. */
  const notes = new Map<string, string[]>();

  /** The connectors one session's owner may read, by id. */
  const readable = (uri: string): ConnectorRef[] => {
    const refs = host.refs();
    if (refs === undefined || host.pluginSession(uri)) return [];
    const reader = host.readerOf(uri);
    if (reader === 'nobody') return [];
    const adapters = host.adapters();
    return refs
      // A connector that runs no action has no tool to offer, so it is no switch.
      .filter((one) => toolsOf(adapters[one.adapter], one.id, host.supports).length > 0)
      .filter((one) => reader === undefined || readsConnector(one.owner, reader))
      .slice()
      .sort((one, two) => one.id.localeCompare(two.id) || one.adapter.localeCompare(two.adapter));
  };

  /**
   * The session's connectors, each with the alias it goes by.
   *
   * A connector the held bindings name keeps the alias they gave it. Every
   * other one takes its title as a slug, or its id, made free of every alias
   * already taken, in the order of the ids: the same connectors give the same
   * aliases.
   */
  const listedOf = (uri: string, held: Record<string, string>): Listed[] => {
    const named = new Map<string, string>();
    for (const [alias, value] of Object.entries(held)) {
      if (!isRecordSlug(alias) || bindingTarget(value) === undefined) continue;
      if (!named.has(value)) named.set(value, alias);
    }
    const taken = new Set(Object.keys(held));
    const out: Listed[] = [];
    for (const ref of readable(uri)) {
      const target = connectorTarget(ref);
      const startAlias = named.get(target);
      if (startAlias !== undefined) {
        out.push({ ref, target, alias: startAlias, started: true });
        continue;
      }
      const alias = freeAlias(slugOf(ref.title) ?? ref.id, taken) ?? freeAlias(ref.id, taken);
      if (alias === undefined) continue;
      taken.add(alias);
      out.push({ ref, target, alias, started: false });
    }
    return out;
  };

  /**
   * One connector's decisions in one session, most specific first.
   *
   * The session's own, or on for one the start map named; then the folder's
   * and the global one from the store. A connector whose record says it is
   * off by default and for which every session says nothing carries a global
   * entry of off, which is how a client reads that default.
   */
  const entriesOf = (uri: string, one: Listed): Bag[] => {
    const store = host.store();
    const mine = own.get(uri)?.get(one.target) ?? (one.started ? true : undefined);
    const out: Bag[] = mine === undefined ? [] : [{ kind: 'session', enabled: mine }];
    const dir = host.workingDirectoryOf(uri);
    const inFolder = store === undefined || dir === undefined ? undefined : store.folder(dir, one.target);
    if (dir !== undefined && inFolder !== undefined) out.push({ kind: 'workspace', uri: dir, enabled: inFolder });
    const everywhere = store?.global(one.target);
    if (everywhere !== undefined) out.push({ kind: 'global', enabled: everywhere });
    else if (one.ref.sessionDefault === 'off') out.push({ kind: 'global', enabled: false });
    return out;
  };

  /** Whether a connector is on: the most specific decision, and on where there is none. */
  const onIn = (uri: string, one: Listed): boolean => entriesOf(uri, one)[0]?.enabled !== false;

  /** The state a client reads for one connector. */
  const stateOf = (ref: ConnectorRef): Bag => {
    if (ref.state === undefined || ref.state === 'ready') return { kind: 'ready' };
    if (ref.state === 'disabled') return { kind: 'stopped' };
    return { kind: 'error', error: { errorType: ref.state, message: STATE_WORDS[ref.state] ?? ref.state } };
  };

  /** One connector as a session's customization. */
  const customizationOf = (uri: string, one: Listed): Bag => {
    // The name is the id, which never changes: the settings file is keyed by
    // it. A client draws the display name, title and account, instead.
    const shown = connectorDisplayName(one.ref);
    const icons = host.adapters()[one.ref.adapter]?.icons;
    const entries = entriesOf(uri, one);
    return {
      type: 'mcpServer',
      id: one.target,
      // The page a client opens, named for its format; the id stays the binding value.
      uri: connectorPageUri(one.ref),
      name: one.ref.id,
      ...(icons === undefined || icons.length === 0 ? {} : { icons }),
      state: stateOf(one.ref),
      ...(entries.length === 0 ? {} : { enablement: entries }),
      /*
       * Its tools over an `mcp://` channel, as AHP's MCP Apps section has a
       * host serve a server's: `tools/list` and `tools/call`. The channel is
       * there while the connector is on in this session and ready, as the
       * specification lets a host clear it outside `ready`. Every client is
       * sent both, whether or not it declared `mcpApps`, as VS Code's own
       * host publishes them.
       * https://github.com/microsoft/agent-host-protocol/blob/47e5e833/docs/specification/mcp-channel.md
       */
      ...(onIn(uri, one) && (one.ref.state === undefined || one.ref.state === 'ready')
        ? { channel: connectorChannelUri(uri, one.ref) }
        : {}),
      // `listChanged`: the host says on the channel when what `tools/list` answers moves.
      mcpApp: { capabilities: { serverTools: { listChanged: true } } },
      _meta: {
        [SOURCE_KEY]: 'account',
        [DISPLAY_NAME_KEY]: shown,
        [ALIAS_KEY]: one.alias,
        ...(one.ref.account === undefined ? {} : { [ACCOUNT_KEY]: one.ref.account }),
      },
    };
  };

  const customizationsOf = (uri: string): Bag[] => {
    const entries = host.refs() === undefined ? [] : listedOf(uri, host.heldBindings(uri)).map((one) => customizationOf(uri, one));
    host.listed?.(uri, entries);
    return entries;
  };

  /**
   * The bindings with the switches laid over them: a connector that is on and
   * not bound is added under its alias, and one the start map bound that the
   * session switched off is taken out. A binding of a connector this reader
   * may not read is left as it was, for the check on each call to refuse.
   */
  const withSwitches = (uri: string, held: Record<string, string>): { bindings: Record<string, string>; bound: Map<string, Bound> } => {
    const bindings = { ...held };
    const bound = new Map<string, Bound>();
    for (const one of listedOf(uri, held)) {
      const on = onIn(uri, one);
      if (one.started && !on) {
        for (const [alias, value] of Object.entries(bindings)) if (value === one.target) delete bindings[alias];
        continue;
      }
      if (!on) continue;
      if (!one.started) bindings[one.alias] = one.target;
      bound.set(one.target, { alias: one.alias, name: one.ref.title ?? one.ref.id, adapter: one.ref.adapter });
    }
    return { bindings, bound };
  };

  const bindingsOf = (uri: string, held: Record<string, string>): Record<string, string> => {
    if (host.refs() === undefined || host.pluginSession(uri)) return held;
    const { bindings, bound } = withSwitches(uri, held);
    // The first reading is what a later switch is compared with.
    if (!lastBound.has(uri)) lastBound.set(uri, bound);
    return bindings;
  };

  /** The sentences a switch is told to the agent in. */
  const noteOn = (one: Bound): string =>
    `The connector "${one.name}" (${one.adapter}) is now on in this session, as ${one.alias}. Its actions are offered as tools.`;
  const noteOff = (one: Bound): string =>
    `The connector "${one.name}" (${one.adapter}) is now off in this session. Its tools are no longer offered.`;

  const moved = (): void => {
    for (const uri of host.sessions()) {
      host.publish(uri);
      if (host.refs() === undefined || host.pluginSession(uri)) continue;
      const { bound } = withSwitches(uri, host.heldBindings(uri));
      const was = lastBound.get(uri);
      lastBound.set(uri, bound);
      const said = JSON.stringify([...bound].sort());
      if (was !== undefined && JSON.stringify([...was].sort()) === said) continue;
      host.retool(uri);
      if (was === undefined || !host.notes()) continue;
      const told = [
        ...[...bound].filter(([target]) => !was.has(target)).map(([, one]) => noteOn(one)),
        ...[...was].filter(([target]) => !bound.has(target)).map(([, one]) => noteOff(one)),
      ];
      if (told.length > 0) notes.set(uri, [...(notes.get(uri) ?? []), ...told]);
    }
  };

  const toggle = (uri: string, id: string, enablement: Bag[], keeps: boolean): boolean => {
    if (host.refs() === undefined || !id.startsWith(BINDINGS_SCHEME)) return false;
    const one = listedOf(uri, host.heldBindings(uri)).find((listed) => listed.target === id);
    // A connector this session does not list is one its owner may not read, or
    // one that is gone: nothing is decided, and nothing else is asked.
    if (one === undefined) return true;
    /** What the client decided at one scope, or nothing where it decided nothing there. */
    const decided = (kind: string): boolean | undefined => {
      const entry = enablement.find((held) => str(held.kind) === kind);
      return entry === undefined ? undefined : entry.enabled !== false;
    };
    const store = host.store();
    const base = one.ref.sessionDefault !== 'off';
    let mine: boolean | undefined;
    if (store !== undefined && keeps) {
      /*
       * The folder a folder decision is about: the one the entry names, or
       * this session's own, as a toggle of any other customization reads it.
       * The decision for every session goes in first, so a folder's is kept
       * against the one it now inherits.
       */
      const named = enablement.find((entry) => str(entry.kind) === 'workspace')?.uri;
      const folder = typeof named === 'string' && named !== '' ? named : host.workingDirectoryOf(uri);
      store.setGlobal(one.target, decided('global'), base);
      if (folder !== undefined) store.setFolder(folder, one.target, decided('workspace'), base);
      mine = decided('session');
    }
    else {
      // Nowhere to keep a decision about a folder or every session, so the
      // most specific entry stands for this session.
      mine = decided('session') ?? (enablement.length === 0 ? undefined : enablement[0]?.enabled !== false);
    }
    const held = own.get(uri) ?? new Map<string, boolean>();
    own.set(uri, held);
    if (mine === undefined) held.delete(one.target);
    else held.set(one.target, mine);
    moved();
    return true;
  };

  const notesOf = (uri: string): string[] => {
    const held = notes.get(uri) ?? [];
    notes.delete(uri);
    return held;
  };

  const note = (uri: string, text: string): void => {
    notes.set(uri, [...(notes.get(uri) ?? []), text]);
  };

  const forget = (uri: string): void => {
    own.delete(uri);
    lastBound.delete(uri);
    notes.delete(uri);
  };

  return { customizationsOf, bindingsOf, toggle, moved, notesOf, note, forget };
}
