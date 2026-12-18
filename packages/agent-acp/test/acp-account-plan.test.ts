import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Bag, Connector, PluginView, QuotaSnapshots, Session, Start, ViewHandle } from '@ahpd/sdk';
import { withViewData } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { acpAgent, OpenLogins } from '../src/index.js';
import { forgetFacts, noteAccount, noteUsage } from '../src/facts.js';
import { contextOf, quotaModelOf } from '../src/mapping.js';
import type { AcpOptions, AcpUsageShape } from '../src/types.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * An ACP session shows the shared plan of its account in `sessionState._meta`
 * (`quotaSnapshots` and `ahpd.account`) and freezes `quotaSnapshots` onto each
 * turn's usage `_meta`. Watched sessions hear `session/metaChanged` when the
 * plan moves; unwatched sessions and unchanged reads send nothing. Opening a
 * watched session and ending a turn read the row's usage command at most once
 * a minute per account, and `usageReadMinutes` polls on a timer while watched.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const FAKE_USAGE_SHAPE: AcpUsageShape = {
  args: ['usage', '--json'],
  parse: () => undefined,
};

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const settle = async (times = 20): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((resolve) => { setImmediate(resolve); });
};

const started: Session[] = [];

beforeEach(() => {
  forgetFacts();
});

afterEach(async () => {
  vi.useRealTimers();
  for (const session of started.splice(0)) await session.close();
  forgetFacts();
});

const openSession = async (
  name: string,
  options: Partial<AcpOptions> = {},
): Promise<{ session: Session; sessionActions: Bag[]; chatActions: Bag[] }> => {
  const sessionActions: Bag[] = [];
  const chatActions: Bag[] = [];
  const agent = acpAgent({
    command: process.execPath,
    args: [FIXTURE],
    provider: 'acp-plan',
    ...options,
  });
  const opening: Start = {
    uri: `ahp-session:/${name}`,
    chatUri: `ahp-chat:/${name}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit: (channel, action) => {
      if (channel === 'session') sessionActions.push(action);
      else chatActions.push(action);
    },
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
  };
  const session = await agent.create(opening);
  started.push(session);
  return { session, sessionActions, chatActions };
};

const metaOf = (session: Session): Bag => ((session.sessionState()._meta ?? {}) as Bag);
const metaChanges = (actions: Bag[]): Bag[] => actions.filter((one) => one.type === 'session/metaChanged');

const viewOf = (): { view: ViewHandle; data: () => unknown } => {
  let held: PluginView | undefined;
  const view: ViewHandle = {
    showView: (one) => { held = one; },
    setViewData: (path, value) => { if (held !== undefined) held = withViewData(held, path, value); },
    clearView: () => { held = undefined; },
  };
  return { view, data: () => held?.dataModel };
};

it('puts quotaSnapshots and ahpd.account in sessionState, notifies watched sessions only on change, and omits plans for rows without usage', async () => {
  let current: QuotaSnapshots = {
    weekly: { remainingPercentage: 80, resetDate: '2026-12-25T00:00:00.000Z' },
  };
  let reads = 0;
  const readUsage: NonNullable<AcpOptions['readUsage']> = async () => {
    reads += 1;
    return current;
  };

  const a = await openSession('watched-a', { usage: FAKE_USAGE_SHAPE, readUsage });
  const b = await openSession('unwatched-b', { usage: FAKE_USAGE_SHAPE, readUsage });

  noteAccount(process.execPath, { email: 'alice@example.com', plan: 'Google AI Pro' });
  a.session.watched?.(true);
  await until(() => metaOf(a.session).quotaSnapshots !== undefined);

  expect(reads).toBe(1);
  expect(metaOf(a.session).quotaSnapshots).toEqual(current);
  expect(metaOf(a.session)['ahpd.account']).toEqual({ subscriptionType: 'Google AI Pro' });
  // Email stays masked and view-only, never in session _meta.
  expect(JSON.stringify(metaOf(a.session))).not.toContain('alice@example.com');
  // Unwatched sibling sees the shared plan in its state, but emitted no session/metaChanged.
  expect(metaOf(b.session).quotaSnapshots).toEqual(current);
  expect(metaChanges(a.sessionActions)).toHaveLength(1);
  expect(metaChanges(b.sessionActions)).toHaveLength(0);

  // Unchanged plan update sends nothing.
  noteUsage(process.execPath, { weekly: { remainingPercentage: 80, resetDate: '2026-12-25T00:00:00.000Z' } });
  expect(metaChanges(a.sessionActions)).toHaveLength(1);

  // Changed plan update notifies watched session a, not unwatched session b.
  current = { weekly: { remainingPercentage: 65, resetDate: '2026-12-25T00:00:00.000Z' } };
  noteUsage(process.execPath, current);
  expect(metaChanges(a.sessionActions)).toHaveLength(2);
  expect(metaOf(a.session).quotaSnapshots).toEqual(current);
  expect(metaChanges(b.sessionActions)).toHaveLength(0);

  // A program with no usage command runs no read and carries no plan.
  forgetFacts();
  let noUsageReads = 0;
  const plain = await openSession('plain', {
    readUsage: async () => { noUsageReads += 1; return current; },
  });
  plain.session.watched?.(true);
  await settle();
  expect(noUsageReads).toBe(0);
  expect(metaOf(plain.session).quotaSnapshots).toBeUndefined();
});

it('freezes quotaSnapshots on turn usage _meta and reads at turn end at most once a minute', async () => {
  let pct = 70;
  let reads = 0;
  const readUsage: NonNullable<AcpOptions['readUsage']> = async () => {
    reads += 1;
    return { weekly: { remainingPercentage: pct, resetDate: '2026-12-25T00:00:00.000Z' } };
  };

  // Seed the plan before the turn runs; keep askedAt old enough so turn end triggers a read.
  const s = await openSession('turn-usage', { usage: FAKE_USAGE_SHAPE, readUsage });
  noteUsage(process.execPath, { weekly: { remainingPercentage: 90, resetDate: '2026-12-25T00:00:00.000Z' } }, 0);

  s.session.watched?.(true);
  // First watch reads once (pct = 70).
  await until(() => reads === 1);

  // Run a turn that reports usage (`window` causes acp-server.mjs to send usage_update).
  await s.session.sendMessage('t1', 'window');
  await until(() => s.chatActions.some((one) => one.type === 'chat/turnComplete' && one.turnId === 't1'));

  // Turn usage carries the frozen plan at that turn (70%), and turn-end read was rate-limited within the minute.
  const turn = s.session.allTurns().find((one) => one.id === 't1');
  expect((turn?.usage as Bag | undefined)?._meta).toMatchObject({
    quotaSnapshots: { weekly: { remainingPercentage: 70, resetDate: '2026-12-25T00:00:00.000Z' } },
  });
  expect(reads).toBe(1);

  // Even when the shared plan moves later, the finished turn keeps its snapshot as it was at that turn.
  pct = 40;
  noteUsage(process.execPath, { weekly: { remainingPercentage: 40, resetDate: '2026-12-25T00:00:00.000Z' } });
  expect((turn?.usage as Bag | undefined)?._meta).toMatchObject({
    quotaSnapshots: { weekly: { remainingPercentage: 70, resetDate: '2026-12-25T00:00:00.000Z' } },
  });
});

it('polls on usageReadMinutes while watched, stops when unwatched, and starts no timer at 0', async () => {
  vi.useFakeTimers();
  let pct = 90;
  let reads = 0;
  const readUsage: NonNullable<AcpOptions['readUsage']> = async () => {
    reads += 1;
    pct -= 10;
    return { weekly: { remainingPercentage: pct, resetDate: '2026-12-25T00:00:00.000Z' } };
  };

  // Default usageReadMinutes (0): reads once on first watch, then never again on a timer.
  const off = await openSession('timer-off', { usage: FAKE_USAGE_SHAPE, readUsage });
  off.session.watched?.(true);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(reads).toBe(1);
  off.session.watched?.(false);

  // usageReadMinutes: 5 reads on watch, then every 5 minutes while watched, and stops when unwatched.
  forgetFacts();
  reads = 0;
  const on = await openSession('timer-on', { usage: FAKE_USAGE_SHAPE, usageReadMinutes: 5, readUsage });
  on.session.watched?.(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(reads).toBe(1);

  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(reads).toBe(2);

  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(reads).toBe(3);

  on.session.watched?.(false);
  await vi.advanceTimersByTimeAsync(15 * 60_000);
  expect(reads).toBe(3);
});

it('shares one plan between acp-login view and watched sessions on that login', async () => {
  const logins = new OpenLogins();
  const loginView = viewOf();
  const connector: Connector = {
    id: 'agy-work',
    adapter: 'acp-login',
    owner: 'host',
    config: { env: { HOME: '/tmp/fake-agy-home' }, preset: 'antigravity' },
  };
  const stop = logins.opened(connector, loginView.view);

  let seenEnv: Readonly<Record<string, string>> | undefined;
  const s = await openSession('login-session', {
    logins: ['agy-work'],
    agentLogins: { open: logins, owner: () => 'host' },
    usage: FAKE_USAGE_SHAPE,
    readUsage: async (_program, _shape, env) => {
      seenEnv = env;
      return { weekly: { remainingPercentage: 55, resetDate: '2026-12-25T00:00:00.000Z' } };
    },
  });

  s.session.watched?.(true);
  await until(() => metaOf(s.session).quotaSnapshots !== undefined);

  expect(seenEnv?.['HOME']).toBe('/tmp/fake-agy-home');
  expect(metaOf(s.session).quotaSnapshots).toEqual({
    weekly: { remainingPercentage: 55, resetDate: '2026-12-25T00:00:00.000Z' },
  });
  expect(loginView.data()).toMatchObject({
    windows: [expect.objectContaining({ name: 'Weekly', left: 55, used: 45 })],
  });

  // A subsequent login view measure reaches the watched session.
  const held = logins.held('agy-work');
  expect(held).toBeDefined();
  logins.measured('agy-work', held!.fingerprint, {
    weekly: { remainingPercentage: 30, resetDate: '2026-12-25T00:00:00.000Z' },
  });
  expect(metaOf(s.session).quotaSnapshots).toEqual({
    weekly: { remainingPercentage: 30, resetDate: '2026-12-25T00:00:00.000Z' },
  });
  expect(metaChanges(s.sessionActions)).toHaveLength(2);
  stop();
});

it('fills ahpd.context (with free) and ahpd.model in sessionState._meta and notifies on updates', async () => {
  const s = await openSession('context-and-model');
  // Initial open sets ahpd.model without emitting a premature session/metaChanged.
  expect(metaOf(s.session)['ahpd.model']).toBe('fast');
  expect(metaOf(s.session)['ahpd.context']).toBeUndefined();
  expect(metaChanges(s.sessionActions)).toHaveLength(0);

  // A turn with usage_update mirrors ahpd.context (including free) onto sessionState._meta and notifies.
  await s.session.sendMessage('t1', 'window');
  await until(() => s.chatActions.some((one) => one.type === 'chat/turnComplete' && one.turnId === 't1'));
  expect(metaOf(s.session)['ahpd.context']).toEqual({ used: 4200, size: 200000, free: 195800 });
  expect(metaChanges(s.sessionActions)).toHaveLength(1);

  // Changing the model updates ahpd.model in sessionState._meta and notifies.
  const changed = await s.session.setConfig?.('model', 'thorough');
  expect(changed).toBe(true);
  expect(metaOf(s.session)['ahpd.model']).toBe('thorough');
  expect(metaChanges(s.sessionActions)).toHaveLength(2);
});

it('fills turn.usage.model from PromptResponse._meta.quota.model_usage and ahpd.connectors from the login', async () => {
  const logins = new OpenLogins();
  const loginView = viewOf();
  const connector: Connector = {
    id: 'agy-primary',
    adapter: 'acp-login',
    owner: 'host',
    config: { env: { HOME: '/tmp/fake-agy-primary' }, preset: 'antigravity' },
  };
  const stop = logins.opened(connector, loginView.view);

  const s = await openSession('quota-model-and-login', {
    logins: ['agy-primary'],
    agentLogins: { open: logins, owner: () => 'host' },
  });

  // Single-model _meta.quota.model_usage overrides the configured model for that turn.
  await s.session.sendMessage('t1', 'spend and count tokens quota-model');
  await until(() => s.chatActions.some((one) => one.type === 'chat/turnComplete' && one.turnId === 't1'));
  const t1 = s.session.allTurns().find((one) => one.id === 't1');
  expect(t1?.usage).toMatchObject({
    model: 'gemini-2.5-pro',
    inputTokens: 1000,
    outputTokens: 400,
    _meta: {
      'ahpd.context': { used: 4200, size: 200000, free: 195800 },
      'ahpd.connectors': ['agy-primary'],
    },
  });

  // Multi-model _meta.quota.model_usage selects the primary model (largest token count).
  await s.session.sendMessage('t2', 'spend and count tokens multi-model');
  await until(() => s.chatActions.some((one) => one.type === 'chat/turnComplete' && one.turnId === 't2'));
  const t2 = s.session.allTurns().find((one) => one.id === 't2');
  expect(t2?.usage).toMatchObject({
    model: 'gemini-2.5-pro',
    _meta: {
      'ahpd.connectors': ['agy-primary'],
    },
  });

  stop();
});

it('clamps free context at zero and extracts primary model from _meta.quota shapes', () => {
  expect(contextOf(210000, 200000)).toEqual({ used: 210000, size: 200000, free: 0 });
  expect(quotaModelOf(undefined)).toBeUndefined();
  expect(quotaModelOf({ quota: { model_usage: [{ model: 'unknown', token_count: { totalTokens: 50 } }] } })).toBeUndefined();
  expect(quotaModelOf({
    quota: {
      model_usage: [
        { model: 'gpt-5-mini', token_count: { totalTokens: 200 } },
        { model: 'gpt-5.4', token_count: { totalTokens: 9000 } },
      ],
    },
  })).toBe('gpt-5.4');
});
