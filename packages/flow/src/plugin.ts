import { join } from 'node:path';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import { reason, Status } from '@ahpd/sdk';
import type { Agent, Bag, HostTool, PluginHost, Session } from '@ahpd/sdk';
import { createFlowEngine } from './engine.js';
import type { FlowExecutionContext } from './engine.js';
import { createFlowStore, flowKind, flowListDeclaration } from './store.js';
import type { FlowOptions } from './types.js';

export const name = 'flow';
export const title = 'Flow';
export const FLOW_PROVIDER = 'flow';
export const defaults: FlowOptions = {
  maxSteps: 32,
  defaultCallTimeoutMs: 30_000,
};

export function apply(host: PluginHost, rawOptions: Record<string, unknown> = {}): void {
  const options: FlowOptions = {
    ...defaults,
    ...(typeof rawOptions['maxSteps'] === 'number' ? { maxSteps: rawOptions['maxSteps'] } : {}),
    ...(typeof rawOptions['defaultCallTimeoutMs'] === 'number' ? { defaultCallTimeoutMs: rawOptions['defaultCallTimeoutMs'] } : {}),
  };

  const flowsDir = join(host.configDir, 'flows');

  const store = createFlowStore(host, flowsDir);
  const runs = host.records('flow-runs');
  const engine = createFlowEngine(store, runs, options);

  // Register `flow` list & kind (`x-ahpd-flows://`)
  host.registerList(flowListDeclaration());
  const kindHandle = host.registerKind(flowKind(store, (id) => { kindHandle.changed(undefined, id); }));

  const scheduleTimer = (delayMs: number, onDue: () => Promise<void>): (() => void) => {
    const timer = setTimeout(() => {
      onDue().catch((error: unknown) => {
        host.log.warn(`flow timer failed: ${reason(error)}`);
      });
    }, delayMs);
    return () => { clearTimeout(timer); };
  };

  // Register the model-less `flow` agent provider (works in automations, guided chats, and subchats)
  const agent: Agent<Promise<Session>> = {
    provider: FLOW_PROVIDER,
    displayName: 'Flow',
    description: 'Deterministic flow engine: runs YAML/JSON node graphs over host, connector, and Activepieces tools with no LLM.',
    schema: () => ({
      properties: {
        flow: { type: 'string', title: 'Flow', description: 'Flow id or flow://<id> to execute.' },
      },
    }),
    defaults: () => ({}),
    list: async () => [],
    find: async () => undefined,
    transcript: async () => undefined,
    create: async (start) => {
      const flowSetting = typeof start.settings['flow'] === 'string' ? start.settings['flow'] : '';
      const turns: Bag[] = [];
      let modified = new Date().toISOString();

      return {
        uri: start.uri,
        chatUri: start.chatUri,
        models: () => [],
        agentId: () => flowSetting || 'flow',
        customizations: () => [],
        allTurns: () => turns,
        status: () => Status.Idle,
        activity: () => undefined,
        title: () => (flowSetting ? `Flow: ${flowSetting}` : 'Flow'),
        modifiedAt: () => modified,
        workingDirectories: () => [],
        sessionState: () => ({
          provider: FLOW_PROVIDER,
          title: flowSetting ? `Flow: ${flowSetting}` : 'Flow',
          status: Status.Idle,
          lifecycle: 'ready',
          defaultChat: start.chatUri,
          chats: [{ resource: start.chatUri, title: flowSetting || 'Flow' }],
          workingDirectories: [],
          customizations: [],
          config: { schema: start.schema(), values: start.settings },
        }),
        chatState: () => ({ resource: start.chatUri, title: flowSetting || 'Flow', status: Status.Idle, modifiedAt: modified, turns }),

        sendMessage: async (turnId, text, from) => {
          const startedAt = new Date().toISOString();
          modified = startedAt;
          const parts: Bag[] = [];
          const outputs: string[] = [];

          const flowId = flowSetting || (typeof from?._meta?.['flow'] === 'string' ? from._meta['flow'] : '');
          if (flowId === '') {
            const msg = 'No flow configured on this session (set config.flow to flow://<id>).';
            const part = { id: `${turnId}:err`, kind: 'markdown', content: msg };
            parts.push(part);
            start.emit('chat', { type: 'chat/responsePart', turnId, part });
            start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
            turns.push({ id: turnId, startedAt, duration: 0, message: { text, origin: from?.origin ?? { kind: 'user' } }, responseParts: parts, state: 'complete' });
            return;
          }

          let eventObj: Record<string, unknown> = {};
          try {
            const maybeJson = JSON.parse(text);
            if (typeof maybeJson === 'object' && maybeJson !== null && !Array.isArray(maybeJson)) {
              eventObj = maybeJson as Record<string, unknown>;
            }
          }
          catch { /* plain text input */ }

          const boundTools = start.tools ?? [];
          const ctx: FlowExecutionContext = {
            runId: start.chatUri,
            tools: boundTools,
            say: async (payload) => {
              const replyTool = boundTools.find((one) => one.definition.name === 'message_reply');
              if (replyTool?.run !== undefined && payload.template === undefined) {
                await replyTool.run({
                  ...(payload.text !== undefined ? { text: payload.text } : {}),
                  ...(payload.choices !== undefined ? { choices: payload.choices } : {}),
                  ...(payload.button !== undefined ? { button: payload.button } : {}),
                  ...(payload.media !== undefined ? { media: payload.media } : {}),
                });
              }
              const line = payload.text ?? (payload.template ? `[template: ${payload.template.name}]` : `[media: ${payload.media?.kind}]`);
              const opts = payload.choices ? `\n${payload.choices.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}` : '';
              outputs.push(`${line}${opts}`);
            },
            handoff: async (target) => {
              const handoffTool = boundTools.find((one) => one.definition.name === 'conversation_handoff');
              if (handoffTool?.run !== undefined) {
                await handoffTool.run(target as Record<string, unknown>);
              }
              outputs.push(`[handoff: ${target.team ?? target.person ?? target.bot ?? 'waiting'}]`);
            },
            setContactVars: async (vars) => {
              const contactTool = boundTools.find((one) => one.definition.name === 'contact_set');
              if (contactTool?.run !== undefined) {
                await contactTool.run({ vars });
              }
            },
            schedule: scheduleTimer,
          };

          const { state } = await engine.step({
            flowId,
            input: { text },
            event: eventObj,
            ctx,
          });

          const content = outputs.join('\n\n') || (state.done && state.result !== undefined ? JSON.stringify(state.result) : 'Done.');
          const part = { id: `${turnId}:out`, kind: 'markdown', content };
          parts.push(part);
          start.emit('chat', { type: 'chat/responsePart', turnId, part });
          start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
          turns.push({
            id: turnId,
            startedAt,
            duration: 0,
            message: { text, origin: from?.origin ?? { kind: 'user' } },
            responseParts: parts,
            state: 'complete',
          });
        },
        changeModel: () => {},
        changeAgent: () => {},
        abort: () => {},
        setDraft: () => {},
        confirm: () => false,
        answer: () => false,
        settings: () => start.settings,
        setCustomizationEnabled: async () => false,
        startMcpServer: async () => false,
        stopMcpServer: async () => false,
        close: () => {},
      };
    },
  };
  host.registerAgent(agent);

  // Opt-in `flow_run` tool so other agents can execute a flow programmatically
  const flowRunTool: HostTool = {
    definition: {
      name: 'flow_run',
      title: 'Run Flow',
      description: 'Execute a deterministic flow by id with an optional input payload and return its output and final state.',
      inputSchema: {
        type: 'object',
        properties: {
          flow: { type: 'string', description: 'Flow id or flow://<id>.' },
          input: { type: 'string', description: 'Optional text input.' },
          event: { type: 'object', description: 'Optional event data exposed as {{event.*}}.' },
          runId: { type: 'string', description: 'Optional run id to resume a paused flow.' },
        },
        required: ['flow'],
      },
      annotations: { title: 'Run Flow', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    sessionless: true,
    run: async (input) => {
      const flowId = String(input['flow'] ?? '').trim();
      if (flowId === '') throw new Error('flow_run requires a flow id');
      const runId = typeof input['runId'] === 'string' && input['runId'] !== '' ? input['runId'] : `tool-${Date.now()}`;
      const messages: unknown[] = [];
      const { state, traces } = await engine.step({
        flowId,
        ...(typeof input['input'] === 'string' ? { input: { text: input['input'] } } : {}),
        ...(typeof input['event'] === 'object' && input['event'] !== null ? { event: input['event'] as Record<string, unknown> } : {}),
        ctx: {
          runId,
          tools: [],
          say: async (payload) => { messages.push(payload); },
          handoff: async (target) => { messages.push({ handoff: target }); },
          schedule: scheduleTimer,
        },
      });
      return JSON.stringify({ runId, done: state.done, waiting: state.waiting, result: state.result, messages, traces });
    },
  };
  host.registerTool(flowRunTool);

  // Listen to host `conversation_message` events so `flow:<id>` participants automatically answer conversations!
  let pluginConn: ReturnType<PluginHost['connect']> | undefined;
  let pluginConnReady: Promise<ReturnType<PluginHost['connect']>> | undefined;
  const conn = async (): Promise<ReturnType<PluginHost['connect']>> => {
    if (pluginConnReady !== undefined) return await pluginConnReady;
    pluginConnReady = (async () => {
      const peer = host.connect();
      await peer.request('initialize', {
        clientId: 'flow',
        protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
      });
      pluginConn = peer;
      return peer;
    })();
    return await pluginConnReady;
  };

  host.on('conversation_message', (event) => {
    // Ignore messages posted by any flow or bot responder (prevent loops)
    if (event.participant?.startsWith('flow:') === true || event.participant?.startsWith('bot:') === true) return;
    // Ignore outbound messages mirrored by messaging bridge
    const msgMeta = typeof event.meta?.['ahpd.messaging'] === 'object' && event.meta['ahpd.messaging'] !== null
      ? event.meta['ahpd.messaging'] as Record<string, unknown>
      : undefined;
    if (msgMeta?.['direction'] === 'outbound') return;

    host.conversationParticipants(event.session).then(async (participants) => {
      if (participants === undefined) return;
      for (const p of participants) {
        if (!p.id.startsWith('flow:')) continue;
        const runId = `${event.session}::${p.id}`;
        const speaks = p.speaks ?? 'always';
        if (speaks === 'observe') {
          // Clear any paused ask/wait state or pending timer once this flow is observing (handed off).
          await engine.reset(runId);
          continue;
        }
        const flowId = p.id.slice('flow:'.length);
        if (speaks === 'mention' && !event.text.includes(`@${flowId}`)) continue;
        if (speaks === 'reply' && event.replyTo === undefined) continue;
        if (speaks === 'mention-or-reply' && !event.text.includes(`@${flowId}`) && event.replyTo === undefined) continue;

        const choiceKey = typeof msgMeta?.['choiceKey'] === 'string' ? msgMeta['choiceKey'] : undefined;
        const choiceLabel = typeof msgMeta?.['choiceLabel'] === 'string' ? msgMeta['choiceLabel'] : undefined;
        const responderChangedAt = typeof msgMeta?.['responderChangedAt'] === 'string' ? msgMeta['responderChangedAt'] : undefined;
        const contactVars = typeof msgMeta?.['contactVars'] === 'object' && msgMeta['contactVars'] !== null
          ? { ...(msgMeta['contactVars'] as Record<string, unknown>) }
          : {};
        if (typeof msgMeta?.['contactName'] === 'string') contactVars['name'] = msgMeta['contactName'];
        const isBridged = msgMeta !== undefined;

        const ctx: FlowExecutionContext = {
          runId,
          tools: [],
          say: async (payload) => {
            if (isBridged && payload.template !== undefined) {
              const client = await conn();
              await client.request('x-ahpd/messaging/send-template', {
                session: event.session,
                name: payload.template.name,
                language: payload.template.language ?? 'en_US',
                ...(payload.template.values === undefined ? {} : { values: payload.template.values }),
              });
              return;
            }
            const rendered = payload.choices && payload.choices.length > 0
              ? `${payload.text ?? ''}\n${payload.choices.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`
              : (payload.text ?? `[${payload.media?.kind ?? 'message'}]`);
            await host.conversationPost(event.session, p.id, rendered, payload.choices
              ? {
                meta: {
                  'ahpd.flow': {
                    text: payload.text ?? '',
                    choices: payload.choices,
                    ...(payload.button === undefined ? {} : { button: payload.button }),
                  },
                },
              }
              : undefined);
          },
          handoff: async (target) => {
            if (isBridged) {
              const client = await conn();
              if (target.person !== undefined) {
                await client.request('x-ahpd/messaging/assign', { session: event.session, assignee: target.person });
              }
              else if (target.bot !== undefined) {
                const slug = target.bot.replace(/^bot:\/\/|^bot:/, '').trim();
                await client.request('x-ahpd/messaging/release', {
                  session: event.session,
                  target: 'bot',
                  responder: `bot://${slug}`,
                });
              }
              else {
                await client.request('x-ahpd/messaging/release', {
                  session: event.session,
                  target: 'waiting',
                  ...(target.team === undefined ? {} : { team: target.team }),
                });
              }
            }
            else {
              await host.conversationSetParticipant(event.session, p.id, { speaks: 'observe' });
            }
          },
          ...(isBridged ? {
            setContactVars: async (vars: Record<string, unknown>) => {
              const client = await conn();
              await client.request('x-ahpd/messaging/contactSet', {
                session: event.session,
                vars,
              });
            },
          } : {}),
          isActive: async () => {
            const latest = await host.conversationParticipants(event.session);
            const me = latest?.find((one) => one.id === p.id);
            return me !== undefined && (me.speaks ?? 'always') !== 'observe';
          },
          schedule: scheduleTimer,
        };

        await engine.step({
          flowId,
          input: {
            text: event.text,
            ...(choiceKey === undefined ? {} : { choiceKey }),
            ...(choiceLabel === undefined ? {} : { choiceLabel }),
          },
          contactVars,
          ...(responderChangedAt === undefined ? {} : { resetIfBefore: responderChangedAt }),
          ctx,
        });
      }
    }).catch((error: unknown) => {
      host.problem(`flow: failed on conversation ${event.session}: ${reason(error)}`);
    });
  });

  host.registerClose(() => {
    engine.close();
    pluginConn?.close();
    pluginConn = undefined;
  });
}
