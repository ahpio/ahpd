import { createHash } from 'node:crypto';
import type { BoundTool, RecordCollection, StoredRecord } from '@ahpd/sdk';
import { evalExpression, matchInput, parseDurationMs, renderTemplate, writeVar } from './expr.js';
import type { EvalScope } from './expr.js';
import type { FlowStore } from './store.js';
import type { AskOption, FlowDefinition, FlowOptions, FlowRunState } from './types.js';

export interface FlowStepTrace {
  node: string;
  type: string;
  detail?: string;
}

export interface FlowExecutionContext {
  /** Unique run key (chat URI or conversation session URI). */
  runId: string;
  /** Bound tools available to `call` nodes (plus messaging tools when running in a conversation). */
  tools: readonly BoundTool[];
  /** Deliver an outbound text/choices/media/template prompt from `say` or `ask`. */
  say(payload: {
    text?: string;
    choices?: { key: string; label: string; description?: string }[];
    button?: string;
    media?: { kind: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string };
    template?: { name: string; language?: string; values?: Record<string, string> | string[] };
  }): Promise<void>;
  /** Handoff hook (calls `conversation_handoff` or records handoff). */
  handoff(target: { team?: string; person?: string; bot?: string; note?: string }): Promise<void>;
  /** Persist contact vars back to `@ahpd/messaging` when a `contact.*` var is set. */
  setContactVars?(vars: Record<string, unknown>): Promise<void>;
  /** Optional schedule hook for `ask.timeout` and `wait` nodes. */
  schedule?(delayMs: number, onDue: () => Promise<void>): () => void;
  /** Optional liveness check run before a delayed timer resumes (returns false if handed off). */
  isActive?(): Promise<boolean>;
  /** Optional trace callback (for chat transcript execution logs). */
  onStep?(trace: FlowStepTrace): void;
}

export interface FlowEngine {
  /** Start or resume a flow run with one inbound message or automation event payload. */
  step(params: {
    flowId: string;
    input?: { text: string; choiceKey?: string; choiceLabel?: string };
    event?: Record<string, unknown>;
    contactVars?: Record<string, unknown>;
    /** If a saved paused run's `updatedAt` is older than this ISO timestamp, reset and start from `entry`. */
    resetIfBefore?: string;
    ctx: FlowExecutionContext;
  }): Promise<{ state: FlowRunState; traces: FlowStepTrace[] }>;
  /** Clear saved state for a run id (e.g. when a conversation closes). */
  reset(runId: string): Promise<void>;
  /** Cancel all pending wait/timeout timers. */
  close(): void;
}

const withTimeout = async <T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => { reject(new Error(`${label} timed out after ${timeoutMs}ms`)); }, timeoutMs);
      }),
    ]);
  }
  finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

export function createFlowEngine(
  store: FlowStore,
  runs: RecordCollection,
  options: FlowOptions = {},
): FlowEngine {
  const maxSteps = options.maxSteps ?? 32;
  const defaultCallTimeoutMs = options.defaultCallTimeoutMs ?? 30_000;
  const timers = new Map<string, () => void>();
  const locks = new Map<string, Promise<unknown>>();

  const clearTimer = (runId: string): void => {
    const cancel = timers.get(runId);
    if (cancel !== undefined) {
      cancel();
      timers.delete(runId);
    }
  };

  const runSlug = (runId: string): string =>
    `run-${createHash('sha256').update(runId, 'utf8').digest('hex').slice(0, 24)}`;

  const loadState = async (runId: string, flowId: string, resetIfBefore?: string): Promise<FlowRunState> => {
    const row = await runs.get(runSlug(runId));
    const parsed = (row as StoredRecord | undefined)?.['data'] as FlowRunState | undefined;
    const stale = parsed !== undefined && resetIfBefore !== undefined && parsed.updatedAt < resetIfBefore;
    if (parsed !== undefined && !parsed.done && !stale) return parsed;
    return {
      id: runId,
      flowId,
      attempts: 0,
      runVars: {},
      conversationVars: {},
      contactVars: {},
      stack: [],
      done: false,
      updatedAt: new Date().toISOString(),
    };
  };

  const saveState = async (state: FlowRunState): Promise<void> => {
    state.updatedAt = new Date().toISOString();
    await runs.put({ id: runSlug(state.id), data: state });
  };

  const matchAskOption = (optionsList: readonly AskOption[], input: { text: string; choiceKey?: string }): AskOption | undefined => {
    // 1. Key-first matching (button_reply / list_reply)
    if (input.choiceKey !== undefined) {
      const byKey = optionsList.find((o) => o.key === input.choiceKey);
      if (byKey !== undefined) return byKey;
    }
    // 2. Explicit matchers on options
    for (const opt of optionsList) {
      for (const m of opt.match ?? []) {
        if (matchInput(m.kind, input, m.value).matched) return opt;
      }
    }
    // 3. Exact label, key, or 1-based index match
    const trimmed = input.text.trim().toLowerCase();
    for (let i = 0; i < optionsList.length; i++) {
      const opt = optionsList[i]!;
      if (trimmed === String(i + 1) || trimmed === opt.key.toLowerCase() || trimmed === opt.label.toLowerCase()) {
        return opt;
      }
    }
    return undefined;
  };

  const runSerialized = async <T>(runId: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(runId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(runId, next.catch(() => {}));
    try { return await next; }
    finally {
      if (locks.get(runId) === next) locks.delete(runId);
    }
  };

  const executeWalk = async (
    state: FlowRunState,
    initialFlow: FlowDefinition,
    input: { text: string; choiceKey?: string; choiceLabel?: string } | undefined,
    event: Record<string, unknown>,
    ctx: FlowExecutionContext,
  ): Promise<{ state: FlowRunState; traces: FlowStepTrace[] }> => {
    clearTimer(state.id);
    const traces: FlowStepTrace[] = [];
    const scope: EvalScope = {
      run: state.runVars,
      conversation: state.conversationVars,
      contact: state.contactVars,
      event,
      ...(input === undefined ? {} : { input }),
    };

    const trace = (node: string, type: string, detail?: string): void => {
      const entry: FlowStepTrace = { node, type, ...(detail === undefined ? {} : { detail }) };
      traces.push(entry);
      ctx.onStep?.(entry);
    };

    let flow: FlowDefinition = initialFlow;
    if (state.flowId !== flow.id) {
      const loaded = await store.get(state.flowId);
      if (loaded !== undefined) flow = loaded;
    }

    // Resume a paused `ask` node with the newly arrived input
    if (state.waiting === 'ask' && state.currentNode !== undefined && input !== undefined) {
      const askNode = flow.nodes[state.currentNode];
      if (askNode?.type === 'ask') {
        state.waiting = undefined;
        let resolvedNext: string | undefined;

        const askOptions = askNode.options ?? askNode.choices;
        if (askOptions && askOptions.length > 0) {
          const picked = matchAskOption(askOptions, input);
          if (picked !== undefined) {
            state.attempts = 0;
            resolvedNext = picked.next;
            trace(state.currentNode, 'ask:matched', picked.key);
          }
        }
        else if (askNode.capture !== undefined) {
          const matched = matchInput(askNode.capture.match, input, askNode.capture.value);
          if (matched.matched) {
            state.attempts = 0;
            const written = writeVar(askNode.capture.var, matched.captured, scope);
            if (written.layer === 'contact' && ctx.setContactVars !== undefined) {
              await ctx.setContactVars({ [written.key]: matched.captured });
            }
            resolvedNext = askNode.next;
            trace(state.currentNode, 'ask:captured', `${askNode.capture.var}=${matched.captured}`);
          }
        }
        else {
          state.attempts = 0;
          resolvedNext = askNode.next;
        }

        if (resolvedNext !== undefined) {
          state.currentNode = resolvedNext;
        }
        else {
          // Invalid answer -> increment attempts, check on_max, else stay paused on ask
          state.attempts += 1;
          const maxAttempts = askNode.attempts ?? 3;
          if (state.attempts >= maxAttempts && askNode.on_max !== undefined) {
            state.attempts = 0;
            if (askNode.on_max.text) {
              await ctx.say({ text: String(renderTemplate(askNode.on_max.text, scope)) });
            }
            state.currentNode = askNode.on_max.next;
            trace(state.currentNode, 'ask:on_max');
          }
          else {
            const invalidText = askNode.on_invalid?.text ?? 'Please choose a valid option.';
            await ctx.say({ text: String(renderTemplate(invalidText, scope)) });
            if (askNode.on_invalid?.next !== undefined) {
              state.currentNode = askNode.on_invalid.next;
            }
            else {
              state.waiting = 'ask';
              await saveState(state);
              return { state, traces };
            }
          }
        }
      }
    }

    if (state.currentNode === undefined) {
      state.currentNode = flow.entry;
    }

    let steps = 0;
    while (state.currentNode !== undefined && steps < maxSteps) {
      steps++;
      const nodeId: string = state.currentNode;
      const node: FlowDefinition['nodes'][string] | undefined = flow.nodes[nodeId];
      if (node === undefined) {
        throw new Error(`Flow ${flow.id}: unknown node ${nodeId}`);
      }

      if (node.type === 'say') {
        trace(nodeId, 'say');
        await ctx.say({
          ...(node.text !== undefined ? { text: String(renderTemplate(node.text, scope)) } : {}),
          ...(node.media !== undefined ? {
            media: {
              kind: node.media.kind,
              uri: String(renderTemplate(node.media.uri, scope)),
              ...(node.media.caption !== undefined ? { caption: String(renderTemplate(node.media.caption, scope)) } : {}),
              ...(node.media.filename !== undefined ? { filename: String(renderTemplate(node.media.filename, scope)) } : {}),
            },
          } : {}),
          ...(node.template !== undefined ? {
            template: {
              name: node.template.name,
              ...(node.template.language === undefined ? {} : { language: node.template.language }),
              ...(node.template.values === undefined ? {} : { values: renderTemplate(node.template.values, scope) as Record<string, string> | string[] }),
            },
          } : {}),
        });
        state.currentNode = node.next;
        continue;
      }

      if (node.type === 'ask') {
        trace(nodeId, 'ask');
        const text = String(renderTemplate(node.text, scope));
        const askOptions = node.options ?? node.choices;
        await ctx.say({
          text,
          ...(askOptions && askOptions.length > 0 ? {
            choices: askOptions.map((o) => ({
              key: o.key,
              label: String(renderTemplate(o.label, scope)),
              ...(o.description === undefined ? {} : { description: String(renderTemplate(o.description, scope)) }),
            })),
          } : {}),
          ...(node.button === undefined ? {} : { button: node.button }),
        });
        state.waiting = 'ask';
        await saveState(state);

        if (node.timeout !== undefined && ctx.schedule !== undefined) {
          const timeoutNext = node.timeout.next;
          const delayMs = parseDurationMs(node.timeout.after, 1_800_000);
          const cancel = ctx.schedule(delayMs, async () => {
            await runSerialized(state.id, async () => {
              if (ctx.isActive !== undefined && !(await ctx.isActive())) return;
              const latest = await loadState(state.id, flow.id);
              if (latest.done || latest.waiting !== 'ask' || latest.currentNode !== nodeId) return;
              latest.waiting = undefined;
              latest.currentNode = timeoutNext;
              await executeWalk(latest, flow, undefined, event, ctx);
            });
          });
          timers.set(state.id, cancel);
        }
        return { state, traces };
      }

      if (node.type === 'router') {
        let target: string | undefined;
        for (const branch of node.branches) {
          if (branch.else === true) { target = branch.next; break; }
          if (branch.when !== undefined && evalExpression(branch.when, scope)) { target = branch.next; break; }
        }
        trace(nodeId, 'router', target ?? 'none');
        state.currentNode = target;
        continue;
      }

      if (node.type === 'set') {
        const contactUpdates: Record<string, unknown> = {};
        for (const [varPath, rawVal] of Object.entries(node.vars)) {
          const val = renderTemplate(rawVal, scope);
          const written = writeVar(varPath, val, scope);
          if (written.layer === 'contact') contactUpdates[written.key] = val;
        }
        if (Object.keys(contactUpdates).length > 0 && ctx.setContactVars !== undefined) {
          await ctx.setContactVars(contactUpdates);
        }
        trace(nodeId, 'set');
        state.currentNode = node.next;
        continue;
      }

      if (node.type === 'call') {
        const tool = ctx.tools.find((one) => one.definition.name === node.tool);
        const renderedInput = (renderTemplate(node.input ?? {}, scope) ?? {}) as Record<string, unknown>;
        const deadlineMs = node.timeout !== undefined ? parseDurationMs(node.timeout, defaultCallTimeoutMs) : defaultCallTimeoutMs;
        if (tool === undefined || tool.run === undefined) {
          trace(nodeId, 'call:missing', node.tool);
          if (node.on_error !== undefined) {
            writeVar('run.lastError', `Tool ${node.tool} is not available`, scope);
            state.currentNode = node.on_error;
            continue;
          }
          throw new Error(`Flow ${flow.id} node ${nodeId}: tool ${node.tool} is not available`);
        }
        try {
          const rawAnswer = await withTimeout(Promise.resolve(tool.run(renderedInput)), deadlineMs, `call ${node.tool}`);
          let parsed: unknown = rawAnswer;
          if (typeof rawAnswer === 'string') {
            try { parsed = JSON.parse(rawAnswer); }
            catch { parsed = rawAnswer; }
          }
          if (node.as !== undefined) {
            const written = writeVar(node.as, parsed, scope);
            if (written.layer === 'contact' && ctx.setContactVars !== undefined) {
              await ctx.setContactVars({ [written.key]: parsed });
            }
          }
          trace(nodeId, 'call:ok', node.tool);
          state.currentNode = node.next;
        }
        catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          trace(nodeId, 'call:error', `${node.tool}: ${errMsg}`);
          writeVar('run.lastError', errMsg, scope);
          if (node.on_error !== undefined) {
            state.currentNode = node.on_error;
          }
          else {
            throw error;
          }
        }
        continue;
      }

      if (node.type === 'flow') {
        const sub = await store.get(node.target);
        if (sub === undefined) throw new Error(`Flow ${flow.id} node ${nodeId}: target flow ${node.target} not found`);
        if (node.return === true && node.next !== undefined) {
          state.stack.push({ flowId: flow.id, nextNode: node.next });
        }
        flow = sub;
        state.flowId = sub.id;
        state.currentNode = sub.entry;
        trace(nodeId, 'flow', sub.id);
        continue;
      }

      if (node.type === 'handoff') {
        if (node.say !== undefined) {
          await ctx.say({ text: String(renderTemplate(node.say, scope)) });
        }
        await ctx.handoff({
          ...(node.team === undefined ? {} : { team: node.team }),
          ...(node.person === undefined ? {} : { person: node.person }),
          ...(node.bot === undefined ? {} : { bot: node.bot }),
          ...(node.note === undefined ? {} : { note: String(renderTemplate(node.note, scope)) }),
        });
        trace(nodeId, 'handoff', node.team ?? node.person ?? node.bot ?? 'waiting');
        state.done = true;
        state.currentNode = undefined;
        await saveState(state);
        return { state, traces };
      }

      if (node.type === 'agent') {
        if (node.bot !== undefined && node.prompt === undefined) {
          await ctx.handoff({
            bot: node.bot,
            ...(node.note === undefined ? {} : { note: String(renderTemplate(node.note, scope)) }),
          });
          trace(nodeId, 'agent:handoff', node.bot);
          state.done = true;
          state.currentNode = undefined;
          await saveState(state);
          return { state, traces };
        }
        // Single-shot question via `send_message` / tool if available, or store prompt output
        const promptText = String(renderTemplate(node.prompt ?? '', scope));
        if (node.as !== undefined) {
          writeVar(node.as, promptText, scope);
        }
        trace(nodeId, 'agent:prompt');
        state.currentNode = node.next;
        continue;
      }

      if (node.type === 'wait') {
        const delayMs = parseDurationMs(node.after, 1000);
        const nextNode = node.next;
        trace(nodeId, 'wait', node.after);
        state.waiting = 'wait';
        await saveState(state);
        if (ctx.schedule !== undefined) {
          const cancel = ctx.schedule(delayMs, async () => {
            await runSerialized(state.id, async () => {
              if (ctx.isActive !== undefined && !(await ctx.isActive())) return;
              const latest = await loadState(state.id, flow.id);
              if (latest.done || latest.waiting !== 'wait' || latest.currentNode !== nodeId) return;
              latest.waiting = undefined;
              latest.currentNode = nextNode;
              await executeWalk(latest, flow, undefined, event, ctx);
            });
          });
          timers.set(state.id, cancel);
        }
        return { state, traces };
      }

      if (node.type === 'end') {
        const result = node.result === undefined ? undefined : renderTemplate(node.result, scope);
        trace(nodeId, 'end');
        if (state.stack.length > 0) {
          const frame = state.stack.pop()!;
          const parent = await store.get(frame.flowId);
          if (parent !== undefined) {
            flow = parent;
            state.flowId = parent.id;
            state.currentNode = frame.nextNode;
            continue;
          }
        }
        state.done = true;
        state.result = result;
        state.currentNode = undefined;
        await saveState(state);
        return { state, traces };
      }
    }

    if (steps >= maxSteps) {
      throw new Error(`Flow ${flow.id} exceeded maximum step budget (${maxSteps})`);
    }

    // Reached a node with no `next` -> pop stack or end cleanly
    if (state.stack.length > 0) {
      const frame = state.stack.pop()!;
      const parent = await store.get(frame.flowId);
      if (parent !== undefined) {
        state.flowId = parent.id;
        state.currentNode = frame.nextNode;
        return await executeWalk(state, parent, undefined, event, ctx);
      }
    }
    state.done = true;
    await saveState(state);
    return { state, traces };
  };

  return {
    step: ({ flowId, input, event, contactVars, resetIfBefore, ctx }) => runSerialized(ctx.runId, async () => {
      const flow = await store.get(flowId);
      if (flow === undefined) throw new Error(`Flow ${flowId} not found`);
      const state = await loadState(ctx.runId, flow.id, resetIfBefore);
      if (contactVars !== undefined) {
        state.contactVars = { ...state.contactVars, ...contactVars };
      }
      return await executeWalk(state, flow, input, event ?? {}, ctx);
    }),

    reset: async (runId) => {
      clearTimer(runId);
      await runs.remove(runSlug(runId));
    },

    close: () => {
      for (const cancel of timers.values()) cancel();
      timers.clear();
    },
  };
}
