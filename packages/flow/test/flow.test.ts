import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { memoryRecords } from '@ahpd/sdk';
import type { BoundTool, PluginHost } from '@ahpd/sdk';
import {
  createFlowEngine, createFlowStore, evalExpression,
  isValidBrDocument, matchInput, renderTemplate, validateFlow,
} from '../src/index.js';
import type { FlowDefinition } from '../src/index.js';

const minimalHost = (): PluginHost => ({
  parseYaml: (s: string) => JSON.parse(s),
  stringifyYaml: (v: unknown) => JSON.stringify(v, null, 2),
  problem: () => {},
}) as unknown as PluginHost;

it('evaluates safe expressions, templates, and Brazilian CPF/CNPJ matchers without JS eval', () => {
  const scope = {
    run: { total: 150, status: 'open' },
    conversation: { retries: 1 },
    contact: { name: 'Maria', tags: ['vip', 'cliente'], client: 'client://acme' },
    event: { source: 'schedule' },
  };
  expect(evalExpression('contact.client exists and run.total >= 100', scope)).toBe(true);
  expect(evalExpression('contact.tags contains "vip" and not (run.status == "closed")', scope)).toBe(true);
  expect(evalExpression('contact.missing exists or run.total < 50', scope)).toBe(false);
  expect(renderTemplate('Oi {{contact.name}}, total {{run.total}}', scope)).toBe('Oi Maria, total 150');

  // Valid CPF (52998224725) and invalid CPF
  expect(isValidBrDocument('529.982.247-25')).toBe(true);
  expect(isValidBrDocument('111.111.111-11')).toBe(false);
  expect(isValidBrDocument('529.982.247-26')).toBe(false);
  expect(matchInput('email', { text: 'Maria@Example.com' })).toEqual({ matched: true, captured: 'maria@example.com' });
});

it('validates flow graphs and reports offending nodes', () => {
  const bad = validateFlow({
    id: 'broken',
    entry: 'start',
    nodes: {
      start: { type: 'say', text: 'hi', next: 'ghost' },
    },
  });
  expect(bad.ok).toBe(false);
  expect(bad.errors[0]).toContain('Node start');
  expect(bad.errors[0]).toContain('ghost');

  const emptyAsk = validateFlow({
    id: 'empty-ask',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Pick one' },
    },
  });
  expect(emptyAsk.ok).toBe(false);
  expect(emptyAsk.errors[0]).toContain('options/choices or a next node');
});

it('accepts choices as an alias for options on ask nodes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-choices-'));
  const store = createFlowStore(minimalHost(), dir);
  await store.save({
    id: 'welcome-choices',
    entry: 'menu',
    nodes: {
      menu: {
        type: 'ask',
        text: 'Oi {{contact.name}}!',
        choices: [
          { key: 'human', label: 'Atendente', next: 'done' },
        ],
      },
      done: { type: 'say', text: 'Transferindo...', next: 'end' },
      end: { type: 'end' },
    },
  });
  const runs = await memoryRecords().collection('flow-runs');
  const engine = createFlowEngine(store, runs);
  const sent: unknown[] = [];
  const ctx = {
    runId: 'chat://choices-1',
    tools: [],
    say: async (payload: unknown) => { sent.push(payload); },
    handoff: async () => {},
  };
  await engine.step({ flowId: 'welcome-choices', input: { text: 'oi' }, contactVars: { name: 'Ana' }, ctx });
  expect(sent[0]).toMatchObject({ text: 'Oi Ana!', choices: [{ key: 'human', label: 'Atendente' }] });
  const r2 = await engine.step({ flowId: 'welcome-choices', input: { text: 'Atendente' }, contactVars: { name: 'Ana' }, ctx });
  expect(r2.state.done).toBe(true);
  expect(sent[1]).toMatchObject({ text: 'Transferindo...' });
  engine.close();
});

it('walks a multi-turn chatbot flow: router -> ask (choices + retries) -> capture CPF -> tool call -> subflow -> handoff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-test-'));
  const store = createFlowStore(minimalHost(), dir);

  const subflow: FlowDefinition = {
    id: 'invoice-send',
    entry: 'lookup',
    nodes: {
      lookup: {
        type: 'call',
        tool: 'billing_invoice',
        input: { doc: '{{contact.doc}}' },
        as: 'invoice',
        next: 'reply_invoice',
        on_error: 'err',
      },
      reply_invoice: {
        type: 'say',
        text: 'Invoice {{invoice.code}} ready for {{contact.name}}!',
        next: 'done',
      },
      err: {
        type: 'say',
        text: 'Could not fetch invoice: {{run.lastError}}',
        next: 'done',
      },
      done: { type: 'end', result: { delivered: true } },
    },
  };

  const mainFlow: FlowDefinition = {
    id: 'support-welcome',
    title: 'Support Welcome',
    entry: 'menu',
    nodes: {
      menu: {
        type: 'ask',
        text: 'Oi {{contact.name}}! Como podemos ajudar?',
        options: [
          { key: 'billing', label: 'Segunda via', next: 'ask_doc' },
          { key: 'human', label: 'Falar com alguem', next: 'to_team' },
        ],
        attempts: 2,
        on_invalid: { text: 'Escolha 1 ou 2.' },
        on_max: { text: 'Transferindo...', next: 'to_team' },
      },
      ask_doc: {
        type: 'ask',
        text: 'Digite seu CPF:',
        capture: { match: 'br_document', var: 'contact.doc' },
        next: 'run_invoice',
      },
      run_invoice: {
        type: 'flow',
        target: 'invoice-send',
        return: true,
        next: 'after_invoice',
      },
      after_invoice: {
        type: 'say',
        text: 'Algo mais? Encerrando.',
        next: 'finish',
      },
      to_team: {
        type: 'handoff',
        team: 'team:support',
        say: 'Um atendente vai continuar por aqui.',
      },
      finish: { type: 'end', result: { ok: true } },
    },
  };

  await store.save(subflow);
  await store.save(mainFlow);

  const records = memoryRecords();
  const runs = await records.collection('flow-runs');
  const engine = createFlowEngine(store, runs);

  const sent: unknown[] = [];
  const savedContactVars: Record<string, unknown>[] = [];
  const invoiceTool: BoundTool = {
    definition: { name: 'billing_invoice', description: 'Lookup invoice', inputSchema: { type: 'object' } },
    run: async (input) => JSON.stringify({ code: `INV-${String(input['doc']).slice(0, 4)}` }),
  };
  const ctx = {
    runId: 'conv-1',
    tools: [invoiceTool],
    say: async (p: unknown) => { sent.push(p); },
    handoff: async (t: unknown) => { sent.push({ handoff: t }); },
    setContactVars: async (v: Record<string, unknown>) => { savedContactVars.push(v); },
  };

  // Turn 1: greeting -> menu choices sent, paused on `ask`
  const t1 = await engine.step({ flowId: 'support-welcome', input: { text: 'oi' }, contactVars: { name: 'Maria' }, ctx });
  expect(t1.state.waiting).toBe('ask');
  expect(sent[0]).toMatchObject({ text: 'Oi Maria! Como podemos ajudar?', choices: [{ key: 'billing', label: 'Segunda via' }, { key: 'human', label: 'Falar com alguem' }] });

  // Turn 2: invalid text -> on_invalid message, still waiting on `ask`
  const t2 = await engine.step({ flowId: 'support-welcome', input: { text: 'banana' }, ctx });
  expect(t2.state.waiting).toBe('ask');
  expect(sent[1]).toEqual({ text: 'Escolha 1 ou 2.' });

  // Turn 3: button tap (`choiceKey: 'billing'`) -> asks for CPF
  const t3 = await engine.step({ flowId: 'support-welcome', input: { text: 'Segunda via', choiceKey: 'billing' }, ctx });
  expect(t3.state.waiting).toBe('ask');
  expect(sent[2]).toEqual({ text: 'Digite seu CPF:' });

  // Turn 4: valid CPF -> persists contact.doc -> calls subflow -> calls billing_invoice tool -> returns to parent -> finishes!
  const t4 = await engine.step({ flowId: 'support-welcome', input: { text: '529.982.247-25' }, ctx });
  expect(t4.state.done).toBe(true);
  expect(savedContactVars).toEqual([{ doc: '52998224725' }]);
  expect(sent[3]).toEqual({ text: 'Invoice INV-5299 ready for Maria!' });
  expect(sent[4]).toEqual({ text: 'Algo mais? Encerrando.' });
});

it('resets a stale paused ask run when resetIfBefore is newer than the run, and skips timers when isActive returns false', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-reentry-'));
  const store = createFlowStore(minimalHost(), dir);
  await store.save({
    id: 'intake',
    entry: 'step1',
    nodes: {
      step1: {
        type: 'ask',
        text: 'Step 1: what is your email?',
        capture: { match: 'email', var: 'contact.email' },
        timeout: { after: '1s', next: 'timed_out' },
        next: 'step2',
      },
      step2: {
        type: 'ask',
        text: 'Step 2: choose one',
        options: [{ key: 'a', label: 'A', next: 'done' }],
      },
      timed_out: { type: 'say', text: 'Timed out!', next: 'done' },
      done: { type: 'end' },
    },
  });

  const runs = await memoryRecords().collection('flow-runs');
  const engine = createFlowEngine(store, runs);
  const sent: unknown[] = [];
  let active = true;
  let scheduledCallback: (() => Promise<void>) | undefined;
  const ctx = {
    runId: 'conv-reentry',
    tools: [],
    say: async (p: unknown) => { sent.push(p); },
    handoff: async () => {},
    isActive: async () => active,
    schedule: (_ms: number, onDue: () => Promise<void>) => {
      scheduledCallback = onDue;
      return () => { scheduledCallback = undefined; };
    },
  };

  // Start flow -> pauses on step1, advance to step2
  await engine.step({ flowId: 'intake', input: { text: 'hi' }, ctx });
  expect(sent[0]).toEqual({ text: 'Step 1: what is your email?' });
  const r2 = await engine.step({ flowId: 'intake', input: { text: 'ana@example.com' }, ctx });
  expect(r2.state.currentNode).toBe('step2');
  expect(sent[1]).toMatchObject({ text: 'Step 2: choose one' });

  // Simulate handoff to another responder at a timestamp AFTER r2.state.updatedAt:
  // a delayed timer firing while inactive must NOT post anything.
  active = false;
  if (scheduledCallback !== undefined) await scheduledCallback();
  expect(sent).toHaveLength(2);

  // Now re-enter the same flow with resetIfBefore newer than r2.state.updatedAt -> restarts cleanly from step1!
  active = true;
  const future = new Date(Date.parse(r2.state.updatedAt) + 1000).toISOString();
  const r3 = await engine.step({ flowId: 'intake', input: { text: 'back again' }, resetIfBefore: future, ctx });
  expect(r3.state.currentNode).toBe('step1');
  expect(sent[2]).toEqual({ text: 'Step 1: what is your email?' });
  engine.close();
});
