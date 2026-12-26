/**
 * The tools an agent schedules a host tool call with: schedule one, list them,
 * cancel one.
 *
 * This host's own, beside `schedule_wakeup`. A scheduled call is an automation
 * that calls one tool at a time or on a cron schedule, as the person behind
 * the turn, with no session. The schedule itself is a write, so the backend
 * asks the person as it asks for any write tool, and the question shows the
 * tool and its input. When the call runs, the permission rules are read again
 * and it waits for the owner's answer where they ask.
 */
import { CALL_WAIT_DEFAULT, CALL_WAIT_MAX } from '../automations/calls.js';
import { optional, required } from '../utils/toolinput.js';
import type { HostTool, ToolCall } from '../types/host.js';
import type { Grant } from '../types/users.js';

/** The scheduled calls a tool reaches, or the refusal of a call with no session. */
const reach = (at: ToolCall, tool: string, grant: Grant): NonNullable<ToolCall['scheduledCalls']> => {
  if (at.scheduledCalls === undefined) throw new Error(`${tool} needs a session on a host that keeps automations`);
  if (!at.may(grant)) throw new Error(at.refusal(grant));
  return at.scheduledCalls;
};

export const scheduledCallTools = (): HostTool[] => [
  {
    definition: {
      name: 'schedule_tool_call',
      title: 'Schedule a Tool Call',
      description: 'Run one host tool later, with a fixed input, as the person you work for. '
        + 'Give `at`, an ISO 8601 time, for one run, or `cron`, a five-field cron expression with an optional `timeZone`, for a run that repeats. '
        + 'The call runs with no session. When it runs, the permission rules are read again: a rule that refuses the tool fails the call, '
        + 'and where they ask, the owner is notified and the call waits `wait` seconds for an answer, 1800 by default and 86400 at most. '
        + '`wait: 0` fails the call at once where it would ask. The owner is notified of the outcome. '
        + 'A connector action names the connector by the alias this session binds, as it does here.',
      inputSchema: {
        type: 'object',
        properties: {
          tool: { type: 'string', description: 'The host tool to call, by the name this session is offered it.' },
          input: { type: 'object', description: 'The input the tool is called with, as the tool\'s own schema says.' },
          at: { type: 'string', description: 'When to run it once, an ISO 8601 time in the future, such as 2026-12-31T09:00:00Z.' },
          cron: { type: 'string', description: 'A five-field cron expression, for a call that repeats. Give at or cron, not both.' },
          timeZone: { type: 'string', description: 'The IANA zone the cron expression is read in. UTC when absent.' },
          wait: { type: 'integer', minimum: 0, maximum: CALL_WAIT_MAX, description: `Seconds a run waits for the owner's answer where the rules ask: ${String(CALL_WAIT_DEFAULT)} by default, ${String(CALL_WAIT_MAX)} at most, 0 fails at once.` },
          title: { type: 'string', description: 'What a person reads for this scheduled call.' },
        },
        required: ['tool', 'input'],
      },
      annotations: { title: 'Schedule a Tool Call', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    run: (input, at) => {
      const tool = 'schedule_tool_call';
      const calls = reach(at, tool, 'automation:create' as Grant);
      const given = input.input;
      if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new Error(`Invalid ${tool} input: input must be an object.`);
      const wait = input.wait;
      if (wait !== undefined && typeof wait !== 'number') throw new Error(`Invalid ${tool} input: wait must be a number of seconds.`);
      const atTime = optional(input.at, 'at', tool);
      const cron = optional(input.cron, 'cron', tool);
      const timeZone = optional(input.timeZone, 'timeZone', tool);
      const title = optional(input.title, 'title', tool);
      const made = calls.schedule({
        tool: required(input.tool, 'tool', tool),
        input: given as Record<string, unknown>,
        ...(atTime === undefined ? {} : { at: atTime }),
        ...(cron === undefined ? {} : { cron }),
        ...(timeZone === undefined ? {} : { timeZone }),
        ...(wait === undefined ? {} : { wait }),
        ...(title === undefined ? {} : { title }),
      });
      return made.next === undefined
        ? `Scheduled as ${made.automation}.`
        : `Scheduled as ${made.automation}, next run at ${made.next}.`;
    },
  },
  {
    definition: {
      name: 'list_scheduled_tool_calls',
      title: 'List Scheduled Tool Calls',
      description: 'The tool calls the person you work for has scheduled: each automation, its title, its tool, its wait, its next run and the status of its last run.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { title: 'List Scheduled Tool Calls', readOnlyHint: true },
    },
    run: (_input, at) => {
      const rows = reach(at, 'list_scheduled_tool_calls', 'automation:list' as Grant).list();
      if (rows.length === 0) return 'No tool call is scheduled.';
      return rows.map((one) => [one.automation, one.title, one.tool, `wait ${String(one.wait)}s`, one.next ?? 'no next run', one.last ?? 'not run yet'].join('\t')).join('\n');
    },
  },
  {
    definition: {
      name: 'cancel_scheduled_tool_call',
      title: 'Cancel a Scheduled Tool Call',
      description: 'Remove one scheduled tool call of the person you work for, by the automation `list_scheduled_tool_calls` names. A run that waits for an answer ends with no call.',
      inputSchema: {
        type: 'object',
        properties: { automation: { type: 'string', description: 'The automation, as ahp-automation:/call-<id>.' } },
        required: ['automation'],
      },
      annotations: { title: 'Cancel a Scheduled Tool Call', readOnlyHint: false, destructiveHint: true },
    },
    run: (input, at) => {
      const tool = 'cancel_scheduled_tool_call';
      const automation = required(input.automation, 'automation', tool);
      return reach(at, tool, 'automation:remove' as Grant).cancel(automation)
        ? `Cancelled ${automation}.`
        : `${automation} is not a scheduled tool call of yours.`;
    },
  },
];
