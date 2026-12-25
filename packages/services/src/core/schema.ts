/**
 * JSON Schemas for the neutral `ServiceRecord` and its focused operations,
 * plus dynamic `secretPaths` discovery for `settings.schema` (`format: secret`).
 */

import { isRecord } from '@ahpd/sdk';

/** Valid service name slug (letters, digits, dot, underscore, hyphen; starts with alphanumeric). */
export const SERVICE_NAME_PATTERN = '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$';
export const SERVICE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u;

/** Valid environment variable name. */
export const ENV_VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/u;

const execSchema: Record<string, unknown> = {
  type: 'object',
  description: 'Program to run: argv array by default, or explicit shell string.',
  properties: {
    argv: { type: 'array', items: { type: 'string' }, minItems: 1 },
    shell: { type: 'string', minLength: 1 },
  },
};

const envSecretsSchema: Record<string, unknown> = {
  type: 'object',
  description: 'Secret environment variables (stored in the vault). On configure, send the full map using "" for kept secrets.',
  additionalProperties: { type: 'string', secret: true },
};

const plainEnvSchema: Record<string, unknown> = {
  type: 'object',
  description: 'Plain environment variables limited to names in the plugin plainEnv option.',
  additionalProperties: { type: 'string' },
};

const restartSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    policy: { type: 'string', enum: ['always', 'on_failure', 'no'] },
    backoffSeconds: { type: 'number', minimum: 0 },
    maxRestarts: { type: 'integer', minimum: 0 },
  },
  required: ['policy'],
};

const dependsOnSchema: Record<string, unknown> = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      condition: { type: 'string', enum: ['started', 'ready', 'completed'] },
    },
    required: ['name', 'condition'],
  },
};

const healthCheckSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['http', 'exec'] },
    url: { type: 'string' },
    argv: { type: 'array', items: { type: 'string' }, minItems: 1 },
    intervalSeconds: { type: 'number', exclusiveMinimum: 0 },
    timeoutSeconds: { type: 'number', exclusiveMinimum: 0 },
    retries: { type: 'integer', minimum: 1 },
  },
  required: ['kind'],
};

const healthSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    startup: healthCheckSchema,
    readiness: healthCheckSchema,
    liveness: healthCheckSchema,
  },
};

const scheduleSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    cron: { type: 'string', minLength: 1 },
    interval: { type: 'string', minLength: 1 },
    timezone: { type: 'string' },
    runOnStart: { type: 'boolean' },
  },
};

const memorySchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    alarm: { type: 'number', exclusiveMinimum: 0 },
    kill: { type: 'number', exclusiveMinimum: 0 },
  },
};

const stopSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    signal: { type: 'string', minLength: 1 },
    timeoutSeconds: { type: 'number', exclusiveMinimum: 0 },
  },
};

const reloadSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    signal: { type: 'string', minLength: 1 },
    argv: { type: 'array', items: { type: 'string' }, minItems: 1 },
  },
};

const actionSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    id: { type: 'string', pattern: SERVICE_NAME_PATTERN },
    label: { type: 'string' },
    description: { type: 'string' },
    icon: { type: 'string' },
    confirmation: { type: 'string' },
    grant: { type: 'string' },
    long: { type: 'boolean' },
    input: { type: 'object' },
    exec: {
      type: 'object',
      properties: {
        argv: { type: 'array', items: { type: 'string' }, minItems: 1 },
        timeoutSeconds: { type: 'number', exclusiveMinimum: 0 },
      },
      required: ['argv'],
    },
    http: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        port: { type: 'integer', minimum: 1, maximum: 65535 },
        path: { type: 'string', minLength: 1 },
        timeoutSeconds: { type: 'number', exclusiveMinimum: 0 },
      },
      required: ['port', 'path'],
    },
  },
  required: ['id'],
};

const settingsSchema: Record<string, unknown> = {
  type: 'object',
  properties: {
    schema: { type: 'object' },
    values: { type: 'object' },
    deliver: {
      oneOf: [
        { type: 'string', enum: ['env'] },
        {
          type: 'object',
          properties: {
            file: { type: 'string', minLength: 1 },
            format: { type: 'string', enum: ['json', 'env'] },
          },
          required: ['file'],
        },
      ],
    },
    onChange: { type: 'string', enum: ['reload', 'restart', 'none'] },
  },
};

/** Full JSON Schema for a neutral service record (`create` and `update`). */
export const SERVICE_RECORD_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['name', 'exec'],
  properties: {
    name: { type: 'string', pattern: SERVICE_NAME_PATTERN, title: 'Name' },
    exec: execSchema,
    cwd: { type: 'string', title: 'Working directory' },
    user: { type: 'string', title: 'OS user' },
    env: envSecretsSchema,
    plainEnv: plainEnvSchema,
    restart: restartSchema,
    dependsOn: dependsOnSchema,
    health: healthSchema,
    schedule: scheduleSchema,
    memory: memorySchema,
    stop: stopSchema,
    reload: reloadSchema,
    boot: { type: 'boolean', title: 'Start at boot' },
    type: { type: 'string', enum: ['simple', 'notify', 'oneshot'], title: 'Service type' },
    actions: { type: 'array', items: actionSchema },
    settings: settingsSchema,
    owner: { type: 'string', title: 'Owner' },
    source: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['file', 'program', 'agent', 'ci'] },
        id: { type: 'string', minLength: 1 },
      },
      required: ['kind', 'id'],
    },
    deploy: { type: 'object', title: 'Deploy declaration' },
    ifVersion: { type: 'string', title: 'If version' },
    // Live / read-only fields managed by the host and supervisor.
    provenance: {
      type: 'string',
      enum: ['owned', 'inherited', 'overridden', 'foreign'],
      'x-ahpd-live': true,
    },
    version: { type: 'string', 'x-ahpd-live': true },
    drifted: { type: 'boolean', 'x-ahpd-live': true },
    driftFields: { type: 'array', items: { type: 'string' }, 'x-ahpd-live': true },
    driftKind: { type: 'string', enum: ['configure', 'command'], 'x-ahpd-live': true },
    status: {
      type: 'string',
      enum: ['running', 'starting', 'backoff', 'stopped', 'failed', 'completed', 'unreachable'],
      'x-ahpd-live': true,
    },
    pid: { type: 'integer', 'x-ahpd-live': true },
    restarts: { type: 'integer', 'x-ahpd-live': true },
    startedAt: { type: 'string', 'x-ahpd-live': true },
    memoryBytes: { type: 'integer', 'x-ahpd-live': true },
    healthResults: { type: 'object', 'x-ahpd-live': true },
  },
};

/**
 * Focused form schema for `configure` (`service:configure`).
 *
 * Only non-command fields appear here. When `env` is supplied, clients must
 * send the full `env` map (using `""` for kept secrets) because `listChannel`
 * replaces the entire `env` map when `env` is present in `input`.
 */
export const CONFIGURE_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    ifVersion: { type: 'string', title: 'If version' },
    env: envSecretsSchema,
    plainEnv: plainEnvSchema,
    restart: restartSchema,
    dependsOn: dependsOnSchema,
    health: healthSchema,
    schedule: scheduleSchema,
    memory: memorySchema,
    stop: stopSchema,
    reload: {
      type: 'object',
      properties: { signal: { type: 'string', minLength: 1 } },
      required: ['signal'],
    },
    boot: { type: 'boolean' },
    owner: { type: 'string' },
    settings: {
      type: 'object',
      properties: {
        values: { type: 'object' },
        onChange: { type: 'string', enum: ['reload', 'restart', 'none'] },
      },
    },
  },
};

/** Focused form schema for `setCommand` (`service:command`, gated by `remoteCommands`). */
export const SET_COMMAND_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    ifVersion: { type: 'string', title: 'If version' },
    exec: execSchema,
    cwd: { type: 'string' },
    user: { type: 'string' },
    type: { type: 'string', enum: ['simple', 'notify', 'oneshot'] },
    env: envSecretsSchema,
    health: healthSchema,
    reload: reloadSchema,
    actions: { type: 'array', items: actionSchema },
    settings: settingsSchema,
    deploy: { type: 'object' },
  },
};

/** Input schema for bounded `logs` reads (1–1000 lines). */
export const LOGS_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    lines: { type: 'integer', minimum: 1, maximum: 1000, default: 200 },
  },
};

/** Input schema for row-specific `accept` operation (exact drifted revision). */
export const ACCEPT_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['ifVersion'],
  properties: {
    ifVersion: { type: 'string', minLength: 1, title: 'Revision to accept' },
  },
};

/**
 * Dynamic `ListKind.secretPaths(record)` hook for services:
 * discovers every `settings.values.<key>` whose `settings.schema.properties.<key>`
 * declares `format: "secret"` or `secret: true`.
 */
export const serviceSecretPaths = (record: Record<string, unknown>): string[] => {
  const settings = isRecord(record['settings']) ? record['settings'] : undefined;
  const schema = settings !== undefined && isRecord(settings['schema']) ? settings['schema'] : undefined;
  const props = schema !== undefined && isRecord(schema['properties']) ? schema['properties'] : undefined;
  if (props === undefined) return [];
  const out: string[] = [];
  for (const [key, def] of Object.entries(props)) {
    if (!isRecord(def)) continue;
    if (def['format'] === 'secret' || def['secret'] === true) {
      if (/^[A-Za-z0-9._-]+$/u.test(key)) out.push(`settings.values.${key}`);
    }
  }
  return out;
};
