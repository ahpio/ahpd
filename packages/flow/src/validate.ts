import type { FlowDefinition, FlowNode } from './types.js';

const VALID_TYPES = new Set(['say', 'ask', 'router', 'set', 'call', 'flow', 'handoff', 'agent', 'wait', 'end']);

export interface FlowValidationResult {
  ok: boolean;
  errors: string[];
}

/** Validate a `FlowDefinition`, naming the offending node on every error. */
export const validateFlow = (raw: unknown): FlowValidationResult => {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['Flow must be an object'] };
  }
  const flow = raw as Partial<FlowDefinition>;
  if (typeof flow.id !== 'string' || !/^[a-z0-9][a-z0-9-_]{0,63}$/i.test(flow.id)) {
    errors.push('Flow requires a valid slug `id`');
  }
  if (typeof flow.nodes !== 'object' || flow.nodes === null || Array.isArray(flow.nodes)) {
    errors.push('Flow requires a `nodes` map');
    return { ok: false, errors };
  }
  const nodeIds = new Set(Object.keys(flow.nodes));
  if (typeof flow.entry !== 'string' || !nodeIds.has(flow.entry)) {
    errors.push(`Flow entry node ${JSON.stringify(flow.entry)} does not exist in nodes`);
  }

  const checkTarget = (from: string, field: string, target: unknown): void => {
    if (target === undefined) return;
    if (typeof target !== 'string' || !nodeIds.has(target)) {
      errors.push(`Node ${from}: ${field} points to unknown node ${JSON.stringify(target)}`);
    }
  };

  for (const [id, rawNode] of Object.entries(flow.nodes)) {
    if (typeof rawNode !== 'object' || rawNode === null || Array.isArray(rawNode)) {
      errors.push(`Node ${id}: must be an object`);
      continue;
    }
    const node = rawNode as FlowNode;
    if (!VALID_TYPES.has(node.type)) {
      errors.push(`Node ${id}: unknown type ${JSON.stringify((rawNode as Record<string, unknown>)['type'])}`);
      continue;
    }
    if (node.type === 'say') {
      if (!node.text && !node.media && !node.template) {
        errors.push(`Node ${id}: say node requires text, media, or template`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'ask') {
      if (typeof node.text !== 'string' || node.text === '') {
        errors.push(`Node ${id}: ask node requires text`);
      }
      const options = node.options ?? node.choices;
      if ((options === undefined || options.length === 0) && node.next === undefined) {
        errors.push(`Node ${id}: ask node requires options/choices or a next node`);
      }
      for (const opt of options ?? []) {
        if (!opt.key || !opt.label) errors.push(`Node ${id}: ask option requires key and label`);
        checkTarget(id, `options[${opt.key}].next`, opt.next);
      }
      checkTarget(id, 'next', node.next);
      checkTarget(id, 'on_invalid.next', node.on_invalid?.next);
      checkTarget(id, 'on_max.next', node.on_max?.next);
      checkTarget(id, 'timeout.next', node.timeout?.next);
    }
    else if (node.type === 'router') {
      if (!Array.isArray(node.branches) || node.branches.length === 0) {
        errors.push(`Node ${id}: router node requires at least one branch`);
      }
      for (let i = 0; i < (node.branches ?? []).length; i++) {
        const b = node.branches[i]!;
        if (!b.else && !b.when) errors.push(`Node ${id}: router branch ${i} requires when or else: true`);
        checkTarget(id, `branches[${i}].next`, b.next);
      }
    }
    else if (node.type === 'set') {
      if (typeof node.vars !== 'object' || node.vars === null) {
        errors.push(`Node ${id}: set node requires vars object`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'call') {
      if (typeof node.tool !== 'string' || node.tool.trim() === '') {
        errors.push(`Node ${id}: call node requires tool name`);
      }
      checkTarget(id, 'next', node.next);
      checkTarget(id, 'on_error', node.on_error);
    }
    else if (node.type === 'flow') {
      if (typeof node.target !== 'string' || node.target.trim() === '') {
        errors.push(`Node ${id}: flow node requires target flow id`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'agent') {
      if (!node.bot && !node.prompt) {
        errors.push(`Node ${id}: agent node requires bot or prompt`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'wait') {
      if (typeof node.after !== 'string' || node.after.trim() === '') {
        errors.push(`Node ${id}: wait node requires after duration`);
      }
      checkTarget(id, 'next', node.next);
    }
  }

  return { ok: errors.length === 0, errors };
};
