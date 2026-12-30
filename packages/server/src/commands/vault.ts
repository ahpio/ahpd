/**
 * `ahpd vault`: the secrets this host's work needs, by name and never printed.
 *
 * Three actions declared once each and told which they are, the way `usage` is:
 * served, the vault is the daemon's own and a plugin may have replaced it; at a
 * terminal it is the file beside the configuration. A value is never taken from
 * argv, because argv is in `ps` and in the shell's history, so the terminal
 * reads it from piped standard input and refuses a terminal there, where there
 * is no way to ask for one without echoing it back.
 *
 * What these answer is a name and whether it is set. A name is not a secret, so
 * the listing can say everything about where a value comes from and nothing
 * about what it is.
 */

import { output } from '@cofold/commands';
import type { Command, CommandContext, Registry } from '@cofold/commands';
import { HttpError } from '@cofold/remote';
import { secretRef, vaultRefusal } from '@ahpd/sdk';
import type { Principal, Vault } from '@ahpd/sdk';
import { loadConfig, vaultBindingsPath, vaultPath } from '../config.js';
import { fileVault, fileVaultBindings, ownBindingOfSecret, type VaultBindings } from '../vault.js';
import { isRoot } from './authorize.js';
import { conflict, stop, vaultAt } from './options.js';
import type { ServedFacts } from './served.js';
import { bounded } from './user.js';

/**
 * The store this run reads and writes.
 *
 * Served, the daemon's own, which a plugin may have replaced. On a line it is
 * the file beside the configuration, the way `usage` reads its folder: a verb
 * that let a flag name a vault would answer about a store nothing else reads.
 */
const vaultOf = (served?: ServedFacts): Vault => {
  if (served !== undefined) {
    if (served.vault === undefined) stop('This daemon has no vault, so it has no secrets to manage.');
    return served.vault();
  }
  return fileVault({ file: vaultPath() });
};

/** The bindings store this run reads and writes (`vault.bindings.json` beside `vault.json`). */
const bindingsOf = (served?: ServedFacts): VaultBindings =>
  served?.vaultBindings?.() ?? fileVaultBindings({ file: vaultBindingsPath() });

/**
 * Whether this caller may write this name.
 *
 * `host:` is the daemon's own configuration and takes `config:write`, `team:`
 * takes `team:write` and a membership in that team, and `user:` is the person's
 * own and takes nothing but being them. No grant of its own: these are the
 * grants the scopes already named, asked again where a secret's scope is the
 * question, as says.
 */
const mayWrite = (context: Pick<CommandContext, 'request' | 'surface'>, name: string): void => {
  asked(context, name, 'write');
};

/**
 * The SDK's `vaultRefusal`, said as a command refuses: a grant this caller
 * lacks through `bounded`, which a line at the terminal passes, and a scope
 * that is not theirs as a 403.
 */
const asked = (context: Pick<CommandContext, 'request' | 'surface'>, name: string, wants: 'read' | 'write'): void => {
  const actor = context.request?.actor as Principal | undefined;
  if (actor === undefined || isRoot(actor)) return;
  const refusal = vaultRefusal(actor, name, wants);
  if (refusal === undefined) return;
  if ('grant' in refusal) {
    bounded(context, [refusal.grant]);
    // A line at the terminal holds every grant, and the scope is asked still.
    const rest = vaultRefusal({ ...actor, can: () => true }, name, wants);
    if (rest !== undefined && 'reason' in rest) throw new HttpError(403, rest.reason);
    return;
  }
  throw new HttpError(403, refusal.reason);
};

/**
 * Whether this caller may see this name, which is the same scopes written the
 * way `list` reads them: `config:read` for `host:` and the writer's own rule for
 * a team's and a person's, since a name nobody may write is a name nobody may
 * be told about either.
 */
const mayList = (context: Pick<CommandContext, 'request' | 'surface'>, name: string): void => {
  asked(context, name, 'read');
};

/** The caller's refusal for one name, caught rather than thrown by the listing below. */
const refused = (context: Pick<CommandContext, 'request' | 'surface'>, name: string): boolean => {
  try {
    mayList(context, name);
    return false;
  }
  catch {
    return true;
  }
};

/**
 * Every `$secret` name the configuration names, and where it named it.
 *
 * A name may be written down before anybody has set it, which is what a plugin
 * somebody is preparing looks like, and a listing that answered only about the
 * names the vault holds would not show that the plugin is waiting for one.
 */
const referencedIn = (value: unknown, at: string): Map<string, string> => {
  const named = new Map<string, string>();
  const ref = secretRef(value);
  if (ref !== undefined) {
    named.set(ref, at);
    return named;
  }
  if (Array.isArray(value)) {
    for (const [index, one] of value.entries()) {
      for (const [name, where] of referencedIn(one, `${at}[${String(index)}]`)) {
        if (!named.has(name)) named.set(name, where);
      }
    }
    return named;
  }
  if (typeof value !== 'object' || value === null) return named;
  for (const [key, one] of Object.entries(value)) {
    for (const [name, where] of referencedIn(one, at === '' ? key : `${at}.${key}`)) {
      if (!named.has(name)) named.set(name, where);
    }
  }
  return named;
};

/** One name as the listing answers it, and never a value. */
export interface SecretRow {
  /** The name, as `host:`, `team:` or `user:` spells it. */
  name: string;
  /** Whether the vault holds a value for it. */
  set: boolean;
  /** Where the configuration names it, for one the vault does not hold. */
  referenced?: string;
}

/** One binding row answered by `ahpd vault bindings`. */
export interface VaultBindingRow {
  /** The program or service name the secrets are bound to. */
  name: string;
  /** The secret names explicitly allowed in `vault.bindings.json` for `ahpd vault exec`. */
  secrets: string[];
  /** Own list-row secrets (`host:<list>/<row>/<VAR>`) implied without a bind line, when any exist. */
  implied?: string[];
}

export const declareVault = (registry: Registry<object>, served?: ServedFacts): Command[] => {
  /*
   * Where the vault is, and no other daemon flag; served, the daemon's own, so
   * no field could name another.
   *
   * It is `vault list`'s alone among the three. A listing reads a configuration
   * to say where a name is referenced before it is set, and the two that write
   * reach `vaultPath()` - the vault beside the configuration this run reads - so
   * a flag naming another file would keep a secret in a store nothing else
   * opens, and one that took the flag and read it by nothing is worse still.
   */
  const fields = served === undefined ? vaultAt : {};
  const writing = {};

  const set = registry.action({
    id: 'vault.set',
    summary: 'Keep a value under a name',
    description: 'At a terminal the value is standard input, pipe the value on standard input, and never the command line. Over /api it is the body\'s "value".',
    surfaces: { cli: { pattern: ['vault', 'set', ':name'] }, http: { method: 'POST', path: '/vault/set/{name}' } },
    // A create: the name is not in the vault yet, and setting it again replaces
    // what it held, which is not a row a list returned.
    effect: 'add',
    resource: { kind: 'secret' },
    input: {
      ...writing,
      name: { type: 'string', description: 'The name to keep it under, as host:<name>, team:<team>/<name> or user:<id>/<name>.' },
      ...(served === undefined ? {} : { value: { type: 'string', description: 'The value to keep. No verb here ever answers it.' } }),
    },
    /*
     * No grant of its own, because the grant depends on the name and a
     * declaration is written before the name is read. The body asks again, per
     * the scope the name is in, the way `usage.list` holds its caller.
     */
    scopes: [],
    run: async (context) => {
      bounded(context, []);
      const vault = vaultOf(served);
      const name = context.value<string>('name');
      mayWrite(context, name);
      let value: string;
      if (served !== undefined) {
        value = context.required<string>('value');
      }
      else {
        // Read to its end, and one trailing newline dropped, so `ahpd vault set
        // host:x < secret.txt` keeps the file's last line and nothing else.
        const piped = await context.stdin();
        if (piped === '') stop('vault set takes no value on the line: pipe the value on standard input, where nothing echoes it.');
        value = piped.replace(/\n$/u, '');
      }
      await vault.set(name, value);
      return output({ name, set: true }, `Kept ${name}.\n`);
    },
  });

  const remove = registry.action({
    id: 'vault.delete',
    summary: 'Take a name out',
    description: 'A name the vault does not hold is a conflict, so a script can tell an absent name from a taken one.',
    surfaces: { cli: { pattern: ['vault', 'delete', ':name'] }, http: { method: 'POST', path: '/vault/delete/{name}' } },
    // The name is what keys the row, so the confirm a removal asks for can say
    // which secret it is about to take out.
    effect: 'remove',
    resource: { kind: 'secret', key: 'name' },
    input: { ...writing, name: { type: 'string', description: 'The name to take out.' } },
    scopes: [],
    run: async (context) => {
      bounded(context, []);
      const vault = vaultOf(served);
      const name = context.value<string>('name');
      mayWrite(context, name);
      if (!await vault.delete(name)) conflict(`The vault holds no ${name}.`);
      return output({ name, set: false }, `Took ${name} out.\n`);
    },
  });

  const list = registry.action({
    id: 'vault.list',
    summary: 'Every name this host keeps a secret under',
    description: 'Each name and whether it is set, plus where the configuration names one the vault does not hold. No value is ever answered.',
    surfaces: { cli: { pattern: ['vault', 'list'] }, http: { method: 'GET', path: '/vault/list' } },
    // No key: this is the listing, and each row carries the `name` the verbs
    // above take.
    effect: 'read',
    resource: { kind: 'secret' },
    input: fields,
    scopes: [],
    run: async (context) => {
      bounded(context, []);
      const vault = vaultOf(served);
      const held = await vault.list();
      // The configuration this process reads, wherever it reads it: a reference
      // is written there before the secret behind it exists.
      const input = context.input as Readonly<Record<string, unknown>>;
      const values = loadConfig(served === undefined
        ? (typeof input['configFile'] === 'string' ? input['configFile'] : undefined)
        : served.configFile).values;
      const rows: SecretRow[] = [...held]
        .filter((name) => !refused(context, name))
        .map((name) => ({ name, set: true }));
      for (const [name, where] of referencedIn(values, '')) {
        if (held.includes(name) || refused(context, name)) continue;
        rows.push({ name, set: false, referenced: where });
      }
      rows.sort((one, other) => one.name.localeCompare(other.name));
      return output(rows, rows.length === 0
        ? 'no secrets\n'
        : `${rows.map((one) => `${one.name}  ${one.set ? 'set' : `not set, named at ${one.referenced}`}\n`).join('')}`);
    },
  });

  const bind = registry.action({
    id: 'vault.bind',
    summary: 'Allow a named program to read a vault secret via vault exec',
    description: 'Records <secret> in <name>\'s binding in vault.bindings.json so `ahpd vault exec <name>` may inject it.',
    surfaces: { cli: { pattern: ['vault', 'bind', ':name', ':secret'] }, http: { method: 'POST', path: '/vault/bind' } },
    effect: 'add',
    resource: { kind: 'secret-binding' },
    input: {
      name: { type: 'string', description: 'The program or service label passed to `ahpd vault exec <name>`.' },
      secret: { type: 'string', description: 'The vault secret name to allow, as host:<name>, team:<team>/<name> or user:<id>/<name>.' },
    },
    required: ['name', 'secret'],
    scopes: [],
    run: async (context) => {
      bounded(context, []);
      const name = context.value<string>('name');
      const secret = context.value<string>('secret');
      mayWrite(context, secret);
      const added = await bindingsOf(served).bind(name, secret);
      return output(
        { name, secret, bound: true, added },
        added ? `Bound ${secret} to ${name}.\n` : `${secret} is already bound to ${name}.\n`,
      );
    },
  });

  const unbind = registry.action({
    id: 'vault.unbind',
    summary: 'Revoke a named program\'s binding to a vault secret',
    description: 'Removes <secret> from <name>\'s binding in vault.bindings.json. Refuses with a conflict if not bound.',
    surfaces: { cli: { pattern: ['vault', 'unbind', ':name', ':secret'] }, http: { method: 'POST', path: '/vault/unbind' } },
    effect: 'remove',
    resource: { kind: 'secret-binding', key: 'name' },
    input: {
      name: { type: 'string', description: 'The program or service label.' },
      secret: { type: 'string', description: 'The vault secret name to revoke.' },
    },
    required: ['name', 'secret'],
    scopes: [],
    run: async (context) => {
      bounded(context, []);
      const name = context.value<string>('name');
      const secret = context.value<string>('secret');
      mayWrite(context, secret);
      if (!await bindingsOf(served).unbind(name, secret)) {
        conflict(`${name} is not bound to ${secret}.`);
      }
      return output({ name, secret, bound: false }, `Unbound ${secret} from ${name}.\n`);
    },
  });

  const bindings = registry.action({
    id: 'vault.bindings',
    summary: 'List secret bindings for vault exec',
    description: 'Shows each binding name and the secret names it may read. Never prints secret values.',
    surfaces: { cli: { pattern: ['vault', 'bindings'] }, http: { method: 'GET', path: '/vault/bindings' } },
    effect: 'read',
    resource: { kind: 'secret-binding' },
    input: {
      name: { type: 'string', cli: { flag: '--name', value: '<name>' }, description: 'Show only the binding for this program name.' },
    },
    scopes: [],
    run: async (context) => {
      bounded(context, []);
      const filter = context.input['name'];
      const wanted = typeof filter === 'string' && filter !== '' ? filter : undefined;
      const store = bindingsOf(served);
      const explicitMap = wanted !== undefined
        ? { [wanted]: await store.get(wanted) }
        : await store.list();

      // Derive implied own row secrets (`host:<list>/<row>/<VAR>`) from the vault.
      const impliedMap = new Map<string, string[]>();
      let vaultNames: string[] = [];
      try {
        vaultNames = await vaultOf(served).list();
      }
      catch {
        // When a daemon has no vault configured, list explicit bindings alone.
      }
      for (const secret of vaultNames) {
        const label = ownBindingOfSecret(secret);
        if (label === undefined) continue;
        if (wanted !== undefined && label !== wanted) continue;
        const list = impliedMap.get(label) ?? [];
        list.push(secret);
        impliedMap.set(label, list);
      }

      const labels = [...new Set([...Object.keys(explicitMap), ...impliedMap.keys()])].sort();
      const rows: VaultBindingRow[] = [];
      for (const name of labels) {
        const visibleExplicit = (explicitMap[name] ?? []).filter((secret) => !refused(context, secret));
        const explicitSet = new Set(visibleExplicit);
        const visibleImplied = [...new Set(impliedMap.get(name) ?? [])]
          .filter((secret) => !explicitSet.has(secret) && !refused(context, secret))
          .sort();
        if (visibleExplicit.length === 0 && visibleImplied.length === 0) continue;
        rows.push({
          name,
          secrets: visibleExplicit,
          ...(visibleImplied.length === 0 ? {} : { implied: visibleImplied }),
        });
      }
      return output(
        rows,
        rows.length === 0
          ? 'no bindings\n'
          : `${rows.map((one) => {
            const items = [
              ...one.secrets,
              ...(one.implied ?? []).map((secret) => `${secret} (implied)`),
            ];
            return `${one.name}  ${items.join(', ')}\n`;
          }).join('')}`,
      );
    },
  });

  const commands: Command[] = [set, remove, list, bind, unbind, bindings];
  if (served === undefined) {
    commands.push(registry.action({
      id: 'vault.exec',
      summary: 'Run a program with vault secrets in its environment (CLI only, no daemon needed)',
      description: 'Usage: ahpd vault exec <name> [--env KEY=<ref> ...] [--clear-env] -- <program> [args...]. Reads vault.json directly with no daemon running, enforces vault.bindings.json fail-closed, injects secrets into the child environment only, and executes <program> directly without a shell.',
      surfaces: { cli: { pattern: ['vault', 'exec', ':name'] } },
      effect: 'read',
      input: {
        name: { type: 'string', description: 'Binding label checked against vault.bindings.json.' },
        env: { type: 'string', cli: { flag: '--env', value: 'KEY=<ref>' }, description: 'Inject vault secret <ref> as environment variable KEY (repeatable).' },
        clearEnv: { type: 'boolean', cli: { flag: '--clear-env' }, description: 'Start the child with a clean environment instead of inheriting process.env.' },
      },
      scopes: [],
      run: () => stop('vault exec requires -- <program> [args...]. Run `ahpd vault exec --help` for usage.'),
    }));
  }

  return commands;
};