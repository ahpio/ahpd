/**
 * `ahpd config`: say where the configuration is, and what it says.
 *
 * The files are read as the daemon reads them, merged and with relative paths
 * made absolute, and printed as JSON values beside the file that set each key -
 * no key is checked or interpreted here.
 */

import { existsSync } from 'node:fs';
import { output } from '@cofold/commands';
import type { Command, CommandContext, Output, Registry } from '@cofold/commands';
import { HttpError } from '@cofold/remote';
import type { PluginSpec, Principal, ToolCaller } from '@ahpd/sdk';
import { secretRef } from '@ahpd/sdk';
import { configDir, configPath, loadConfig, type Config } from '../config.js';
import { running } from '../daemon.js';
import { optionsSchemaOf, pluginIdOf, schemaOf } from '../plugins.js';
import { ConfigWriteError, servedDaemonValues, writeDaemonConfig } from '../rootconfig.js';
import { isRoot, SIGN_IN } from './authorize.js';
import { flagFields, hasCredential, serverFields, stop, typedValue } from './options.js';
import { refusedCommand } from './scopes.js';
import type { ServedFacts } from './served.js';

/**
 * The userinfo of any URL in a sentence, which is where a spec's credential is.
 *
 * `git+https://user:pat@host/repo` is a spec npm installs from, and the part
 * before the `@` is the private repository's credential. The scheme is matched
 * loosely because npm takes several, and the authority stops at `/`, `?`, `#`,
 * `@` or whitespace so `@` in a path, query string or fragment never matches.
 */
const USERINFO = /([a-zA-Z][\w+.-]*:\/\/)[^/?#@\s]+@/gu;

/** What an answer says in place of a value it will not carry. */
export const SET = '<set>';

/** One sentence with every URL's userinfo replaced. */
export const withoutUserinfoIn = (text: string): string => text.replace(USERINFO, `$1${SET}@`);

/** A plugin spec with the userinfo of its URL, string or `source`, replaced. */
export const withoutUserinfo = (spec: PluginSpec): PluginSpec => {
  if (typeof spec === 'string') return withoutUserinfoIn(spec);
  const masked: PluginSpec = 'source' in spec && spec.source !== undefined
    ? { ...spec, source: withoutUserinfoIn(spec.source) }
    : { ...spec, name: withoutUserinfoIn(spec.name) };
  return masked;
};

/** A schema or a value that is one object, or `undefined` for anything else. */
const object = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/**
 * What no schema said: every value answers `<set>`.
 *
 * The whole of a plugin's options, for one whose schema was never read.
 */
const NOTHING_MARKED = { additionalProperties: { writeOnly: true } };

/** What one value answers, walked against the schema that describes it. */
const walk = (schema: Record<string, unknown>, value: unknown): unknown => {
  // A reference is a name and not a value, so it answers as written whatever the
  // schema says about the option it is written for: hiding it would hide only
  // where the value comes from.
  if (secretRef(value) !== undefined) return value;
  // A plugin option is marked `writeOnly` and a vault field `secret`; neither is
  // answered, whichever of the two a schema says.
  if (schema['writeOnly'] === true || schema['secret'] === true) return SET;
  const items = object(schema['items']);
  if (Array.isArray(value)) return items === undefined ? value : value.map((one) => walk(items, one));
  const held = object(value);
  if (held === undefined) return value;
  return Object.fromEntries(Object.entries(held).map(([key, one]) => [key, walk(schemaOf(schema, key), one)]));
};

/**
 * What one value answers, given the options schema the plugin declared.
 *
 * A credential is honoured wherever in that schema it says so, whether the node
 * says `writeOnly`, as a plugin option does, or `secret`, as a vault field
 * does: one nested under an option of its own - a search provider's key under a
 * web tool - answers `<set>` the same way one at the top does. A value the
 * schema does not describe is carried as it is: only the plugin's own
 * declarations say what of its options is a secret.
 *
 * `schema` is `undefined` for a plugin whose schema was never read, one that
 * could not be imported or is switched off and so was never loaded: nothing
 * marks a value, so every one answers `<set>`.
 *
 * Every answer about a plugin's options goes through this one mask, so root
 * state, `GET /api/config`, `GET /api/plugin/list` and `POST /api/plugin/config`
 * say the same thing about the same value.
 */
export const maskValue = (schema: Record<string, unknown> | undefined, value: unknown): unknown =>
  walk(schema ?? NOTHING_MARKED, value);

/**
 * What one option's value answers, given the schema of the options around it.
 *
 * No schema at all is not the same as a schema that does not name the option:
 * one that does not name it says nothing, and one that was never read says
 * every value is a credential.
 */
export const maskOption = (schema: Record<string, unknown> | undefined, option: string, value: unknown): unknown =>
  schema === undefined ? (secretRef(value) === undefined ? SET : value) : walk(schemaOf(schema, option), value);

/**
 * The key each entry of `plugins` is carried under in root config.
 *
 * `plugins.<id>`, always: a plugin is loaded once and its options make its
 * variants, so there is one entry per id to key.
 */
export const keyed = (specs: readonly PluginSpec[]): { key: string; spec: PluginSpec }[] =>
  specs.map((spec) => ({ key: `plugins.${pluginIdOf(spec, { configDir: configDir(), cwd: process.cwd() })}`, spec }));

/**
 * The options schema to mask each of these plugin keys with.
 *
 * The schema is read from the module a load would import, the way `plugin
 * config` reads it: a daemon answers from modules it has already imported, so
 * this runs no code the daemon has not already run. A spec that is switched off,
 * or whose module does not import, is answered `undefined` and so hides every
 * value.
 */
export const schemasFor = async (specs: PluginSpec[]): Promise<Map<string, Record<string, unknown> | undefined>> => {
  const schemas = new Map<string, Record<string, unknown> | undefined>();
  for (const { key, spec } of keyed(specs)) {
    if (schemas.has(key)) continue;
    schemas.set(key, undefined);
    if (typeof spec !== 'string' && spec.enabled === false) continue;
    try {
      schemas.set(key, await optionsSchemaOf(spec, { configDir: configDir(), cwd: process.cwd() }));
    }
    catch {
      // Said by its effect: nothing marks a value, so every one answers `<set>`.
    }
  }
  return schemas;
};

/**
 * A plugin entry as an answer shows it: every value its schema marks
 * `writeOnly` or `secret` as `<set>`, and every other as the file holds it. An
 * entry that is only a name, or has no options, is answered as it is.
 */
export const withoutOptionValues = (spec: PluginSpec, schema: Record<string, unknown> | undefined): PluginSpec =>
  typeof spec === 'object' && spec !== null && spec.options !== undefined
    ? { ...spec, options: maskValue(schema, spec.options) as Record<string, unknown> }
    : spec;

/**
 * One plugin entry with both of its secrets replaced: the URL's userinfo, then
 * every option value its schema marks. The order matters only in that the name
 * is read before the options object is rebuilt.
 */
export const withoutSpecSecrets = (spec: PluginSpec, schema: Record<string, unknown> | undefined): PluginSpec =>
  withoutOptionValues(withoutUserinfo(spec), schema);

/**
 * What a served answer says about the file, sharing the same projection as
 * WebSocket `rootConfig.values()`.
 *
 * All `file-only` keys (`connectionToken`, `connectionTokenFile`,
 * `withoutConnectionToken`) are omitted. `mcpServers` env and headers are
 * masked as `<set>`, and plugin entries mask both URL userinfo and option
 * values marked `writeOnly` or `secret`. The terminal's own unserved `config`
 * is the process owner reading their own file and keeps printing everything.
 */
const withoutSecrets = async (found: Config): Promise<Config> => {
  const projected = servedDaemonValues(found as Record<string, unknown>) as Config;
  if (!Array.isArray(found.plugins)) return projected;
  const schemas = await schemasFor(found.plugins);
  return {
    ...projected,
    plugins: keyed(found.plugins).map(({ key, spec }) => withoutSpecSecrets(spec, schemas.get(key))),
  };
};

export const declareConfig = (registry: Registry<object>, served?: ServedFacts): Command => registry.action({
  id: 'daemon.config',
  summary: 'Say where the configuration is, and what it says',
  description: 'Every file the daemon reads, then every key they hold and which file set it.',
  surfaces: { cli: { pattern: ['config'] }, http: { method: 'GET', path: '/config' } },
  // The settings are the daemon's own, so this is done to no kind of row.
  effect: 'read',
  // Served, the file is the daemon's own, so no field could name another.
  ...(served === undefined ? { input: flagFields } : {}),
  scopes: ['config:settings'],
  run: async (context) => {
    /*
     * Served, the files are the daemon's own: a named one that is gone is a
     * daemon that never wrote it, and the path it would have read is still the
     * answer. The terminal's own `--config-file` that names nothing is worth
     * complaining about, so `loadConfig` still refuses it.
     */
    const asked = served === undefined ? context.optional<string>('configFile') : served.options.configFile;
    const at = asked ?? configPath();
    const loaded = served !== undefined && asked !== undefined && !existsSync(asked)
      ? { values: {}, files: [], sourceOf: () => undefined }
      : loadConfig(asked);
    const answer = served === undefined ? loaded.values : await withoutSecrets(loaded.values);
    const rows = Object.entries(answer);
    const sources = Object.fromEntries(rows.map(([key]) => [key, loaded.sourceOf(key) ?? at]));
    // Which file set a key is worth a column only when there is more than one.
    const from = (key: string): string => (loaded.files.length > 1 ? ` (${sources[key] ?? at})` : '');
    const text = `${(loaded.files.length === 0 ? [at] : loaded.files).join('\n')}\n${rows.length === 0
      ? '  (nothing set)\n'
      : `${rows.map(([key, value]) => `  ${key}: ${JSON.stringify(value)}${from(key)}`).join('\n')}\n`}`;
    return output({ path: at, files: loaded.files, config: answer, sources }, text);
  },
});

/** What a written setting tells the person when a daemon runs on the old value. */
const RESTART = 'Restart the daemon to load the change: ahpd restart';

/**
 * `ahpd config set <key> <value>` and `ahpd config unset <key>`: one setting of
 * the daemon's configuration file, written or removed through the same shared
 * writer as WebSocket `root/configChanged`.
 *
 * Served over HTTP, key classification, caller checks (`file-only`, `root-only`,
 * `config:change`), `mcpServers` merge, `oldNameOf` cleanup, validation, live
 * application, and warnings all come from the shared writer. At the local CLI,
 * the same writer runs with `remote: false` so the file owner can still edit
 * `file-only` and `root-only` keys while `plugins` remains refused.
 */
export const declareConfigWrite = (registry: Registry<object>, served?: ServedFacts): Command[] => {
  const fileFields = served === undefined ? { configFile: serverFields.configFile } : {};
  const keyField = { type: 'string', description: 'One setting, as config.json names it.' } as const;
  const write = (doing: 'set' | 'unset') => async (context: CommandContext): Promise<Output> => {
    const key = context.value<string>('key');
    const named = served === undefined ? context.optional<string>('configFile') : served.options.configFile;
    const file = named ?? configPath();
    const values: Record<string, unknown> = {
      [key]: doing === 'set' ? typedValue(context.value<string>('value')) : null,
    };

    if (served === undefined) {
      let result;
      try {
        result = await writeDaemonConfig(values, { file, configFile: named, remote: false });
      }
      catch (error) {
        if (error instanceof ConfigWriteError) stop(error.message);
        throw error;
      }
      if (!result.changed) {
        context.write(`${file} sets no ${key}.\n`);
        return output({ key }, '');
      }
      const restart = named === undefined && running() !== undefined;
      const said = `${doing === 'set' ? 'Set' : 'Unset'} ${key}.\n${restart ? `${RESTART}\n` : ''}`;
      return output({ key, ...(restart ? { restart: true } : {}) }, said);
    }

    const actor = context.request?.actor as Principal | undefined;
    if (actor === undefined) throw new HttpError(401, SIGN_IN);
    const caller: ToolCaller = isRoot(actor) ? { root: true } : { principal: actor };
    const sharedPort = served.rootConfig?.();
    let result;
    try {
      result = sharedPort !== undefined
        ? await sharedPort.writeDetailed(values, caller)
        : await writeDaemonConfig(values, {
          file: served.configFile,
          configFile: served.options.configFile,
          startedWithCredential: hasCredential(served.options),
          rootConfigWrite: served.options.rootConfigWrite,
          remote: true,
          hasUsers: served.users !== undefined,
          caller,
        });
    }
    catch (error) {
      if (error instanceof ConfigWriteError) {
        if (error.kind === 'forbidden') {
          throw refusedCommand(actor, `daemon.config.${doing}`, undefined, error.message);
        }
        stop(error.message);
      }
      throw error;
    }

    if (!result.changed) {
      context.write(`${file} sets no ${key}.\n`);
      return output({ key }, '');
    }

    for (const warning of result.warnings ?? []) served.warn?.(warning);
    await served.valuesMoved?.();
    const restart = result.restartNeeded === true;
    if (restart) served.markRestart?.();
    const lines = [
      `${doing === 'set' ? 'Set' : 'Unset'} ${key}.`,
      ...(result.warnings ?? []),
      ...(restart ? [RESTART] : []),
    ];
    return output({
      key,
      ...(restart ? { restart: true } : {}),
      ...(result.warnings === undefined ? {} : { warnings: result.warnings }),
    }, `${lines.join('\n')}\n`);
  };
  return [
    registry.action({
      id: 'daemon.config.set',
      summary: 'Set one setting of the daemon',
      description: 'The value is read as JSON when it parses, and as text otherwise.',
      surfaces: { cli: { pattern: ['config', 'set', ':key', ':value'] }, http: { method: 'POST', path: '/config/set' } },
      // The settings are the daemon's own, so this is done to no kind of row.
      effect: 'change',
      input: { ...fileFields, key: keyField, value: { type: 'string', description: 'The value: JSON when it parses, otherwise text.' } },
      required: ['key', 'value'],
      scopes: ['config:change'],
      run: write('set'),
    }),
    registry.action({
      id: 'daemon.config.unset',
      summary: 'Remove one setting of the daemon',
      surfaces: { cli: { pattern: ['config', 'unset', ':key'] }, http: { method: 'POST', path: '/config/unset' } },
      effect: 'change',
      input: { ...fileFields, key: keyField },
      required: ['key'],
      scopes: ['config:change'],
      run: write('unset'),
    }),
  ];
};
