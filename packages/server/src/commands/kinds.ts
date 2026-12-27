/**
 * `ahpd <kind> <operation>`: a command for each operation a kind's list offers.
 *
 * One bridge turns an operation into a declaration. The operation's id names
 * the verb, its label and description are the help, its grant is the scope,
 * and its input schema's fields are the flags. An operation on one record takes
 * the record's id on the line, and `list` prints the records the caller may
 * read. So a shell, `/api`, AHP and a client's buttons offer the same verbs, and
 * a verb added to the list is a command with no code here.
 *
 * Served, a command runs the operation through `ServedFacts.invoke`, which asks
 * what `x-ahpd/invokeOperation` asks over AHP. At the terminal it sends the same
 * input to the recorded daemon's `/api`, as `plugin apply` does, because the
 * records, the vault and the open connections are the running daemon's.
 *
 * Connectors are the first kind. A kind a plugin adds reaches the terminal
 * through the daemon's manifest, as `--remote` reads it, in a later change.
 */

import { output } from '@cofold/commands';
import type { Command, CommandContext, Field, Output, Registry } from '@cofold/commands';
import { HttpError, httpTransport } from '@cofold/remote';
import { readFileSync } from 'node:fs';
import { parseYaml } from '@cofold/yaml';
import { bag, connectorOperations, isRecord } from '@ahpd/sdk';
import type { Operation, Principal } from '@ahpd/sdk';
import { running } from '../daemon.js';
import { API_PREFIX } from '../http.js';
import { answering, ask, here } from '../ask.js';
import { conflict, stop } from './options.js';
import { reachable, tokenIn } from './paths.js';
import type { InvokeParams, ServedFacts } from './served.js';

/** How long a terminal command waits for the daemon: a create opens and checks the connector. */
const API_WAIT_MS = 60_000;

/** One kind as the bridge reads it. */
export interface Kind {
  /** The word on the line and in the path, such as `connector`. */
  name: string;
  /** The same word for many, as a list's help says it. */
  plural: string;
  /** The list's URI, which its operations are invoked on. */
  channel: string;
  /** Every operation the list offers, as it lists them. */
  operations(): Operation[];
  /** One record as a line of `list` and of a command's answer. */
  line(record: Record<string, unknown>): string;
  /** How a field is typed at the terminal, where it is not the field's own name. */
  flags?: Record<string, Field['cli']>;
  /** A field's value when none is given, for `create` alone: an edit keeps what the record holds. */
  defaults?: Record<string, unknown>;
  /**
   * What one operation's answer becomes, where the kind does more with it than
   * print the record: a sign-in's start, which the terminal follows to its
   * finish. Nothing answered is the record printed as a line.
   */
  after?(operation: Operation, answer: unknown, context: CommandContext, served: boolean): Promise<Output | undefined>;
  /** Commands of the kind's own beside its operations', such as a sign-in's finish. */
  commands?(registry: Registry<object>, served?: ServedFacts): Command[];
  /** Fields of the kind's own beside the schema's, for the operations `takes` names. */
  extra?: {
    takes(operation: Operation): boolean;
    /** The fields, served or at the terminal: a secret is standard input only at the terminal. */
    fields(served: boolean): Record<string, Field>;
    /** Fold the extra fields into the input the operation takes. */
    fold(context: CommandContext, input: Record<string, unknown>, served: boolean): Promise<void>;
  };
}

/** The verb after the kind: `connector/create` is `create`. */
const verbOf = (operation: Operation): string => operation.id.slice(operation.id.lastIndexOf('/') + 1);

/** Whether an operation runs on one record, and so takes its id. */
const onRecord = (operation: Operation): boolean => operation.scopes.some((one) => one !== 'list');

/** The effect a command declares, from its verb. */
const effectOf = (operation: Operation): 'add' | 'change' | 'remove' => {
  const verb = verbOf(operation);
  if (verb === 'create') return 'add';
  if (verb === 'remove') return 'remove';
  return 'change';
};

/** The fields of an operation's input schema, each as a command's field. */
const schemaFields = (kind: Kind, operation: Operation): Record<string, Field> => {
  const properties = bag(bag(operation.input).properties);
  const defaults = defaultsOf(kind, operation);
  const fields: Record<string, Field> = {};
  for (const [name, raw] of Object.entries(properties)) {
    const { title: _title, minLength: _min, ...schema } = bag(raw);
    const cli = kind.flags?.[name];
    const fallback = defaults[name];
    // The default is applied after `--from-file` is read, so a file's value
    // wins over it; help still says it.
    const said = typeof schema.description === 'string' ? schema.description : '';
    fields[name] = {
      ...schema,
      ...(fallback === undefined ? {} : { description: `${said} ${String(fallback)} when not given.`.trim() }),
      ...(cli === undefined ? {} : { cli }),
    } as Field;
  }
  return fields;
};

/** The defaults an operation's fields take: the kind's, for `create` alone. */
const defaultsOf = (kind: Kind, operation: Operation): Record<string, unknown> =>
  (verbOf(operation) === 'create' ? kind.defaults ?? {} : {});

/** The terminal's `--from-file`: the record as a JSON or YAML file, or `-` for standard input. */
const FROM_FILE: Field = {
  type: 'string',
  description: 'The record as a JSON or YAML file, with the same fields as the flags and config as an object. A flag given beside it wins. - reads standard input.',
  cli: { value: 'PATH' },
};

/** The flag a field is typed as at the terminal, without its dashes. */
const flagName = (kind: Kind, field: string): string => {
  const named = kind.flags?.[field]?.flag;
  return named === undefined ? field.replace(/[A-Z]/gu, (one) => `-${one.toLowerCase()}`) : named.replace(/^--/u, '');
};

/**
 * What `--from-file` holds: one object whose keys are the operation's fields.
 *
 * Read here at the terminal, so the daemon is sent values and never a path. A
 * key the operation does not take is refused by name, because a misspelled
 * `configs` would otherwise send nothing and say nothing.
 */
const readFromFile = async (
  context: CommandContext,
  path: string,
  takes: readonly string[],
  command: string,
): Promise<Record<string, unknown>> => {
  let text: string;
  if (path === '-') {
    text = await context.stdin();
  } else {
    try { text = readFileSync(path, 'utf8'); }
    catch (error) { stop(`${command} could not read ${path}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  let parsed: unknown;
  try { parsed = parseYaml(text); }
  catch (error) { stop(`${path} is not JSON or YAML: ${error instanceof Error ? error.message : String(error)}`); }
  if (!isRecord(parsed)) stop(`${path} holds no object; it takes the fields ${takes.join(', ')}`);
  const unknown = Object.keys(parsed).filter((key) => !takes.includes(key));
  if (unknown.length > 0) stop(`${path} names ${unknown.join(', ')}, which ${command} does not take; it takes ${takes.join(', ')}`);
  return parsed;
};

/**
 * The file's values with the flags over them. An object both give, such as
 * `config`, is merged one level, so `--config` changes the fields it names and
 * keeps the file's others.
 */
export const overlaid = (file: Record<string, unknown>, flags: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...file };
  for (const [name, value] of Object.entries(flags)) {
    out[name] = isRecord(out[name]) && isRecord(value) ? { ...out[name], ...value } : value;
  }
  return out;
};

/** The JSON-RPC code a channel refused with, as an HTTP error a caller reads. */
export const refusal = (error: unknown): never => {
  const said = error as { code?: unknown; message?: unknown };
  const message = typeof said.message === 'string' ? said.message : String(error);
  if (said.code === -32009) throw new HttpError(403, message);
  if (said.code === -32001) throw new HttpError(404, message);
  if (said.code === -32602) stop(message);
  return conflict(message);
};

/**
 * The recorded daemon's `/api`, or a refusal that says what to start or turn
 * on. The token is the one its connect URL carries, as `plugin apply` sends.
 */
const daemonApi = (): { base: string; token: string | undefined } => {
  const held = running();
  if (held === undefined) stop('No daemon is running. Start one with ahpd start.');
  if (held.api === undefined) stop('The running daemon serves no HTTP API. Turn it on with ahpd config set httpApi true, then ahpd restart.');
  return { base: `${reachable(held.api)}${API_PREFIX}`, token: tokenIn(held.connectUrl) };
};

/** Send one command's input to the recorded daemon's `/api`, and answer what it answered. */
export const throughApi = async (method: 'GET' | 'POST', path: string, input: Record<string, unknown>, waitMs = API_WAIT_MS): Promise<unknown> => {
  const { base, token } = daemonApi();
  const transport = httpTransport({
    baseUrl: base,
    timeoutMs: waitMs,
    ...(token === undefined ? {} : { headers: { authorization: `Bearer ${token}` } }),
  });
  return await transport.request({ method, path }, input);
};

/** The caller of a served command, which `checkScopes` has already admitted. */
export const actorOf = (context: Pick<CommandContext, 'request'>): Principal => context.request?.actor as Principal;

/** What one command answers: the record as a line, or the removal. */
export const answered = (kind: Kind, id: string | undefined, answer: unknown): Output => {
  const row = bag(answer);
  if (Object.keys(row).length === 0) return output({}, `Removed ${kind.name} ${id ?? ''}.\n`);
  return output(row, `${kind.line(row)}\n`);
};

/**
 * Declare `<kind> list` and one command for each operation of the kind.
 *
 * Served, each runs in the daemon. At the terminal each sends its input to the
 * recorded daemon's `/api`.
 */
export const declareKind = (registry: Registry<object>, kind: Kind, served?: ServedFacts): Command[] => {
  const listPath = `/${kind.name}/list`;
  const list = registry.action({
    id: `${kind.name}.list`,
    summary: `The ${kind.plural} you may read`,
    surfaces: { cli: { pattern: [kind.name, 'list'] }, http: { method: 'GET', path: listPath } },
    effect: 'read',
    resource: { kind: kind.name },
    input: {},
    scopes: [`${kind.name}:list`],
    run: async (context) => {
      let rows: Record<string, unknown>[];
      if (served === undefined) {
        rows = (await throughApi('GET', listPath, {}) as unknown[]).map(bag);
      } else {
        if (served.records === undefined) conflict('This daemon is not ready yet.');
        const records = await served.records(kind.channel, actorOf(context)).catch(refusal);
        rows = records.map((one) => ({ ...one.record, id: one.id }));
      }
      return output(rows, rows.length === 0 ? `No ${kind.plural}.\n` : `${rows.map(kind.line).join('\n')}\n`);
    },
  });

  const commands = kind.operations().map((operation) => {
    const verb = verbOf(operation);
    const target = onRecord(operation);
    const path = target ? `/${kind.name}/${verb}/{id}` : `/${kind.name}/${verb}`;
    const fields = schemaFields(kind, operation);
    const extra = kind.extra?.takes(operation) === true ? kind.extra : undefined;
    const own = extra?.fields(served !== undefined) ?? {};
    const takesId = target || 'id' in fields;
    const required = bag(operation.input).required;
    const fromFile = served === undefined && operation.input !== undefined;
    /*
     * A create's field this operation does not take, such as the adapter on an
     * update, is declared hidden and sent on, so a file a record was made from
     * serves its updates and the list refuses a value that would change it.
     */
    const createOf = kind.operations().find((one) => verbOf(one) === 'create');
    const carried: Record<string, Field> = {};
    if (operation.input !== undefined && createOf !== undefined && createOf !== operation) {
      for (const [name, field] of Object.entries(schemaFields(kind, createOf))) {
        if (name === 'id' || name in fields) continue;
        carried[name] = { ...field, cli: { ...field.cli, hidden: true } } as Field;
      }
    }
    const declared: Record<string, Field> = {
      ...carried,
      ...fields,
      ...(takesId ? { id: { type: 'string', description: `The ${kind.name}'s id.` } } : {}),
      ...own,
      ...(fromFile ? { fromFile: FROM_FILE } : {}),
    };
    const needed = (Array.isArray(required) ? required : []).filter((one): one is string => typeof one === 'string' && one !== 'id');
    /*
     * What a file may name: this operation's fields and the create's, so the
     * file a record was made from serves its updates too. A create's field the
     * update does not take, such as the adapter, is sent on, and the list
     * refuses it when it would change the record.
     */
    const fileKeys = [...new Set(['id', ...Object.keys(fields), ...Object.keys(carried)])];
    return registry.action({
      id: `${kind.name}.${verb}`,
      summary: operation.label === undefined ? `${verb} a ${kind.name}` : `${operation.label}: ${operation.description ?? ''}`.trim(),
      ...(operation.confirmation === undefined ? {} : { description: operation.confirmation }),
      surfaces: { cli: { pattern: [kind.name, verb, ...(takesId ? [':id'] : [])] }, http: { method: 'POST', path } },
      effect: effectOf(operation),
      resource: target ? { kind: kind.name, key: 'id' } : { kind: kind.name },
      input: declared,
      // A required field may come from `--from-file` at the terminal, so it is
      // asked after the file is read, in `missingOf`, on both surfaces.
      required: [] as readonly string[],
      scopes: [operation.grant],
      run: async (context) => {
        const id = takesId ? context.value<string>('id') : undefined;
        const flags: Record<string, unknown> = {};
        for (const name of [...Object.keys(fields), ...Object.keys(carried)]) {
          const value = name === 'id' ? id : context.optional<unknown>(name);
          if (value !== undefined) flags[name] = value;
        }
        const filePath = fromFile ? context.optional<string>('fromFile') : undefined;
        if (filePath === '-' && context.optional<string>('secret') !== undefined) {
          stop('--from-file - and --secret both read standard input; put the secret in the file, or read the file from a path');
        }
        // A file may name the id, so one file serves a create and its updates;
        // the id on the line is the one used.
        const file = filePath === undefined ? {} : await readFromFile(context, filePath, fileKeys, `${kind.name} ${verb}`);
        const input = overlaid(file, flags);
        delete input.id;
        if (fields.id !== undefined && id !== undefined) input.id = id;
        await extra?.fold(context, input, served !== undefined);
        for (const [name, value] of Object.entries(defaultsOf(kind, operation))) {
          if (input[name] === undefined) input[name] = value;
        }
        const missing = needed.filter((name) => input[name] === undefined);
        if (missing.length > 0) {
          stop(`${kind.name} ${verb} needs ${missing.map((one) => `--${flagName(kind, one)}`).join(', ')}${fromFile ? ', on the line or in --from-file' : ''}`);
        }
        if (served === undefined) {
          const sent = { ...input, ...(target ? { id } : {}) };
          const answer = await throughApi('POST', path, sent);
          return await kind.after?.(operation, answer, context, false) ?? answered(kind, id, answer);
        }
        if (served.invoke === undefined) conflict('This daemon is not ready yet.');
        const params: InvokeParams = {
          channel: kind.channel,
          operationId: operation.id,
          ...(target && id !== undefined ? { target: { id } } : {}),
          ...(operation.input === undefined ? {} : { input }),
        };
        const answer = await served.invoke(params, actorOf(context)).catch(refusal);
        return await kind.after?.(operation, answer, context, true) ?? answered(kind, id, answer);
      },
    });
  });

  return [list, ...commands, ...(kind.commands?.(registry, served) ?? [])];
};

/** One connector as a line: its id, adapter, owner, state and title. */
const connectorLine = (row: Record<string, unknown>): string =>
  [row.id, row.adapter, row.owner ?? '-', row.state ?? '-', row.title ?? ''].map(String).join('  ').trimEnd();

/** `--set KEY=VALUE` values as config fields, or a refusal naming the one that is not. */
const pairsOf = (values: readonly string[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const one of values) {
    const at = one.indexOf('=');
    if (at <= 0) stop(`--set takes KEY=VALUE, and ${one} is not one`);
    out[one.slice(0, at)] = one.slice(at + 1);
  }
  return out;
};

/** The method that finishes a connector sign-in, served under `/api` as `connector signin-finish`. */
const SIGNIN_FINISH = 'x-ahpd/connectors/signin-finish';

/** How long a pasted code's sign-in lasts on the daemon, which a finish waits no longer than. */
const CODE_SIGNIN_MS = 10 * 60 * 1000;

/** How long a finish may wait: as long as the start said it lasts, and a little more for the answer. */
const finishWait = (started: Record<string, unknown>): number =>
  (typeof started.expires === 'number' ? started.expires * 1000 : CODE_SIGNIN_MS) + 30_000;

/** What a person does next, for a start answered over `/api`, where nothing waits. */
const nextStep = (started: Record<string, unknown>): string => {
  const state = String(started.state ?? '');
  if (started.flow === 'device') return `Open ${String(started.url)} and enter ${String(started.code)}. Then run: ahpd connector signin-finish ${state}\n`;
  if (started.flow === 'redirect') return `Open ${String(started.url)} and sign in. Then run: ahpd connector signin-finish ${state}\n`;
  return `Open ${String(started.url)} and sign in. Then run: ahpd connector signin-finish ${state} --code <the code it shows>\n`;
};

/** A line to the person at the terminal, kept off standard output so `--json` stays one answer. */
const tell = (line: string): void => { process.stderr.write(`${line}\n`); };

/**
 * Follow a sign-in the terminal started to its finish, as `gh auth login` does.
 *
 * A device code is shown with its page, and the finish waits for the approval.
 * A redirect's page is shown, and the finish waits for the provider to call the
 * daemon back. A pasted code is asked for, or read from standard input when
 * nobody is at the terminal, so a script pipes it in.
 */
const followSignIn = async (started: Record<string, unknown>, context: CommandContext): Promise<unknown> => {
  const state = String(started.state ?? '');
  if (started.flow === 'device') {
    tell(`Open ${String(started.url)} and enter the code ${String(started.code)}.`);
    tell('Waiting for the approval...');
    return await throughApi('POST', '/connector/signin-finish', { state }, finishWait(started));
  }
  if (started.flow === 'redirect') {
    tell(`Open ${String(started.url)} and sign in.`);
    tell('Waiting for the provider to answer...');
    return await throughApi('POST', '/connector/signin-finish', { state }, finishWait(started));
  }
  tell(`Open ${String(started.url)} and sign in.`);
  const code = answering(here)
    ? await ask('Paste the code it shows', '')
    : (await context.stdin()).trim();
  if (code === '') stop('The sign-in needs the code the provider showed. Run the sign-in again, and paste it.');
  return await throughApi('POST', '/connector/signin-finish', { state, code }, finishWait(started));
};

/**
 * `connector signin-finish`: the finish of a sign-in, for a start answered over
 * `/api`, or one a script finishes later. The state is its starter's, so the
 * same caller finishes it.
 */
const signinFinishCommand = (registry: Registry<object>, served?: ServedFacts): Command[] => [registry.action({
  id: 'connector.signin-finish',
  summary: 'Finish a sign-in: the pasted code, or the approval a device or redirect sign-in waits for',
  surfaces: { cli: { pattern: ['connector', 'signin-finish', ':state'] }, http: { method: 'POST', path: '/connector/signin-finish' } },
  effect: 'change',
  resource: { kind: 'connector' },
  input: {
    state: { type: 'string', description: 'The state the sign-in started with.' },
    code: { type: 'string', description: 'The code the provider showed, for a sign-in that pastes one.', cli: { value: 'CODE' } },
  },
  scopes: ['connector:put'],
  run: async (context) => {
    const code = context.optional<string>('code');
    const params = { state: context.value<string>('state'), ...(code === undefined ? {} : { code }) };
    let answer: unknown;
    if (served === undefined) {
      answer = await throughApi('POST', '/connector/signin-finish', params, CODE_SIGNIN_MS + 30_000);
    } else {
      if (served.call === undefined) conflict('This daemon is not ready yet.');
      answer = await served.call(SIGNIN_FINISH, params, actorOf(context)).catch(refusal);
    }
    return answered(connectorKind, undefined, answer);
  },
})];

/**
 * The connectors kind: `ahpd connector <verb>`.
 *
 * Create and update take the adapter's config three ways, folded in this
 * order: `--config` as a JSON object, `--set KEY=VALUE` for one field, and at
 * the terminal `--secret FIELD`, whose value is standard input so no shell
 * history or process list holds it.
 */
export const connectorKind: Kind = {
  name: 'connector',
  plural: 'connectors',
  channel: 'x-ahpd-connectors://',
  operations: connectorOperations,
  line: connectorLine,
  flags: {
    tags: { flag: '--tag', value: 'TAG' },
    config: { value: 'JSON' },
  },
  defaults: { owner: 'host' },
  after: async (operation, answer, context, served) => {
    if (operation.id !== 'connector/signin') return undefined;
    const started = bag(answer);
    if (served) return output(started, nextStep(started));
    const row = bag(await followSignIn(started, context));
    return output(row, `Signed in. ${connectorLine(row)}\n`);
  },
  commands: signinFinishCommand,
  extra: {
    takes: (operation) => ['connector/create', 'connector/update'].includes(operation.id),
    fields: (served) => ({
      set: {
        type: 'array',
        items: { type: 'string' },
        description: 'One config field, as KEY=VALUE. Repeatable.',
        cli: { value: 'KEY=VALUE' },
      },
      ...(served ? {} : {
        secret: {
          type: 'string',
          description: 'The config field whose value is standard input, such as key. Pipe the value; nothing echoes it.',
          cli: { value: 'FIELD' },
        },
      }),
    }),
    fold: async (context, input, served) => {
      const set = context.optional<string[]>('set') ?? [];
      const secret = served ? undefined : context.optional<string>('secret');
      if (set.length === 0 && secret === undefined) return;
      const config: Record<string, unknown> = { ...bag(input.config), ...pairsOf(set) };
      if (secret !== undefined) {
        const piped = (await context.stdin()).replace(/\r?\n$/u, '');
        if (piped === '') stop(`--secret ${secret} takes its value on standard input: pipe it, as in printf %s "$KEY" | ahpd connector ...`);
        config[secret] = piped;
      }
      input.config = config;
      delete input.set;
    },
  },
};

/** Every kind the daemon declares commands for. */
export const builtInKinds = (): Kind[] => [connectorKind];

/** Declare the commands of every built-in kind. */
export const declareKinds = (registry: Registry<object>, served?: ServedFacts): Command[] =>
  builtInKinds().flatMap((kind) => declareKind(registry, kind, served));
