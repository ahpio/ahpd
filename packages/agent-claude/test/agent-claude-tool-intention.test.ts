import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { Bag } from '@ahpd/sdk';

/*
 * Why a call runs, and what a run of calls did, as Claude says them.
 *
 * A `Bash` or `Monitor` call's `description` is the model's own sentence on
 * what the call does: it goes on the call as AHP's `intention`, beside VS
 * Code's line. With `toolUseSummaries` on, the CLI writes a line after a run
 * of calls, drawn as a notice. With `agentProgressSummaries` on, the SDK fills
 * a subagent's progress line.
 */

const sdk = vi.hoisted(() => {
  interface Feed { held: Record<string, unknown>[]; wake: (() => void) | undefined }
  const fresh = (): Feed => ({ held: [], wake: undefined });
  const state = {
    /** The feed the next query reads, and the one `push` writes to. */
    feed: fresh(),
    /** The options the last query was built with. */
    options: undefined as Record<string, unknown> | undefined,
    reset() { state.feed = fresh(); state.options = undefined; },
    push(...frames: Record<string, unknown>[]) {
      const feed = state.feed;
      feed.held.push(...frames);
      feed.wake?.();
      feed.wake = undefined;
    },
    /** One feed's next frame, once one is queued. */
    async next(feed: Feed): Promise<Record<string, unknown>> {
      while (feed.held.length === 0) await new Promise<void>((resolve) => { feed.wake = resolve; });
      return feed.held.shift() as Record<string, unknown>;
    },
  };
  return state;
});

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  query: ({ prompt, options }: { prompt: unknown; options: Record<string, unknown> }) => {
    sdk.options = options;
    // The CLI reads every prompt it is handed, which is when a turn's prompt leaves the queue.
    if (typeof prompt === 'object' && prompt !== null && Symbol.asyncIterator in prompt) {
      void (async () => { for await (const _ of prompt as AsyncIterable<unknown>) { /* read */ } })();
    }
    const feed = sdk.feed;
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) yield await sdk.next(feed);
      },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async () => {},
      setMcpServers: async () => {},
      initializationResult: async () => ({}),
      mcpServerStatus: async () => [],
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      streamInput: async () => {},
      close: () => {},
    };
  },
}));

const { createSession } = await import('../src/session.js');

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

/** Replay frames through a real session and collect what it emitted. */
/** The chat's state after the last replay, as a client that subscribes reads it. */
let state: () => Bag = () => ({});

async function replay(frames: Record<string, unknown>[], preset?: Record<string, unknown>): Promise<Bag[]> {
  sdk.reset();
  const main: Bag[] = [];
  const session = createSession({
    uri: 'ahp-session:/intention',
    chatUri: 'ahp-chat:/intention',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-intention-')),
    emit: (_channel, action) => { main.push(action as Bag); },
    ...(preset === undefined ? {} : { preset }),
  });
  state = () => session.chatState() as Bag;
  // The turn the frames answer.
  session.sendMessage('t1', 'go');
  await settle();
  sdk.push(...frames);
  await settle();
  return main;
}

afterEach(() => { vi.unstubAllEnvs(); });

const { getClaudeIntention } = await import('../src/input.js');

/** One assistant message carrying one call. */
const call = (id: string, name: string, input: Record<string, unknown>): Record<string, unknown> => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id: `msg_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});

/** The actions the chat received about one call. */
const about = (main: Bag[], id: string): Bag[] => main.filter((one) => one.toolCallId === id);

it('reads the intention of a shell call from its description', () => {
  expect(getClaudeIntention('Bash', { command: 'uptime', description: ' Check build host uptime ' })).toBe('Check build host uptime');
  expect(getClaudeIntention('Monitor', { description: 'Watch the deploy log' })).toBe('Watch the deploy log');
});

it('reads no intention where the description is no sentence about the call', () => {
  expect(getClaudeIntention('Bash', { command: 'uptime' })).toBeUndefined();
  expect(getClaudeIntention('Bash', { command: 'uptime', description: '  ' })).toBeUndefined();
  // A worker's description is its row's line already.
  expect(getClaudeIntention('Agent', { description: 'Find the bug', prompt: 'x' })).toBeUndefined();
  // An MCP tool's description is a value it acts on.
  expect(getClaudeIntention('mcp__tracker__create_issue', { description: 'The body of the issue' })).toBeUndefined();
});

it('puts a Bash call\'s description on the call and its ready, and keeps the command line', async () => {
  const main = await replay([call('b1', 'Bash', { command: 'df -h /', description: 'Check disk space' })]);
  const ready = about(main, 'b1').find((one) => one.type === 'chat/toolCallReady');
  expect(ready).toMatchObject({ intention: 'Check disk space', toolInput: 'df -h /' });
  expect(JSON.stringify(ready?.invocationMessage)).toContain('df -h /');
  // The snapshot says it too, for a client that subscribes after the ready.
  const parts = ((state().activeTurn as Bag).responseParts as Bag[]).filter((one) => one.kind === 'toolCall');
  expect((parts[0]?.toolCall as Bag).intention).toBe('Check disk space');
});

it('says no intention for a Bash call that gave no description', async () => {
  const main = await replay([call('b2', 'Bash', { command: 'ls' })]);
  const ready = about(main, 'b2').find((one) => one.type === 'chat/toolCallReady');
  expect(ready).toBeDefined();
  expect(ready).not.toHaveProperty('intention');
});

it('draws a tool use summary as a notice that names the calls it covers', async () => {
  const main = await replay([
    call('c1', 'Bash', { command: 'uptime', description: 'Check uptime' }),
    { type: 'tool_use_summary', summary: 'The build host is up and has room.', preceding_tool_use_ids: ['c1'], uuid: 'u1', session_id: 'cli-1' },
  ]);
  const notices = main
    .filter((one) => one.type === 'chat/responsePart')
    .map((one) => one.part as Bag)
    .filter((one) => one.kind === 'systemNotification');
  expect(notices).toEqual([{
    kind: 'systemNotification',
    content: 'The build host is up and has room.',
    _meta: { kind: 'toolUseSummary', toolCallIds: ['c1'] },
  }]);
});

it('draws nothing for an empty tool use summary', async () => {
  const main = await replay([{ type: 'tool_use_summary', summary: ' ', preceding_tool_use_ids: [], uuid: 'u2', session_id: 'cli-1' }]);
  expect(main.filter((one) => one.type === 'chat/responsePart')).toEqual([]);
});

it('asks the CLI for tool use summaries only when the record turns them on', async () => {
  vi.stubEnv('CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES', undefined);
  await replay([]);
  expect((sdk.options?.env as Bag | undefined)?.CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES).toBeUndefined();
  await replay([], { toolUseSummaries: true });
  expect(sdk.options?.env).toMatchObject({ CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: '1' });
});

it('keeps both switches when the record turns off the task tools too', async () => {
  vi.stubEnv('CLAUDE_CODE_ENABLE_TASKS', undefined);
  await replay([], { toolUseSummaries: true, enableTasks: false });
  expect(sdk.options?.env).toMatchObject({ CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: '1', CLAUDE_CODE_ENABLE_TASKS: '0' });
});

it('keeps a value the record\'s env gives for the summaries variable', async () => {
  await replay([], { toolUseSummaries: true, env: { CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: '0' } });
  expect(sdk.options?.env).toMatchObject({ CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES: '0' });
});

it('asks the SDK for subagent progress summaries only when the record turns them on', async () => {
  await replay([]);
  expect(sdk.options?.agentProgressSummaries).toBeUndefined();
  await replay([], { agentProgressSummaries: true });
  expect(sdk.options?.agentProgressSummaries).toBe(true);
});
