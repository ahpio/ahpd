import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { CALL_KEY, CALL_WAIT_DEFAULT, CALL_WAIT_MAX, callOf, isCallWait } from '../automations/calls.js';
import { parseCron } from '../automations/cron.js';
import { ONE_TIME_TRIGGER } from '../types/automations-next.js';
import { actionToolName, sessionlessConnectorIds } from '../connectors/actions.js';
import { bindingTarget } from '../connectors/bindings.js';
import { filePersonRules, personOf } from '../access/personrules.js';
import { matchesPermissionRule } from '../access/permissionrules.js';
import { asksByEffect, asksForTool, permissionRulesOf } from './permissions.js';
import { bag, reason } from '../utils/values.js';
import { isRecordSlug } from '../resources/records.js';
import type { ScheduledCall } from '../automations/calls.js';
import type { PermissionRequest } from '../access/permissionrules.js';
import type { AutomationEntry, StartSession } from '../types/automations.js';
import type { ToolCaller } from '../types/host.js';
import type { Owner } from '../types/usage.js';
import type { Principal } from '../types/users.js';
import type { HostContext } from './context.js';
import type { WaitAnswer } from './approvals.js';

/*
 * A scheduled tool call, as this host runs one.
 *
 * The call is an automation whose definition holds `_meta.ahpd.call`, so the
 * automation store keeps it on disk, fires it by its one-time or cron trigger,
 * catches it up after a restart, lists it and removes it. A run of it starts
 * no session. The host calls the tool as the automation's owner, through the
 * same sessionless door a flow or `/mcp` uses, so the tool's own checks run:
 * a connector action checks the owner's right to read the connector again.
 *
 * Every run goes through `sessionlessTools(...).run`, the normal path of a
 * call with no session, with `via: 'automation'`, so a connector action's
 * audit record names the run as an automation's.
 */

/** What a person or an agent asks to schedule. */
export interface ScheduleAsked {
  /** The host tool to call. */
  tool: string;
  /** Its input. */
  input: Record<string, unknown>;
  /** One time, as an ISO 8601 instant. */
  at?: string;
  /** A five-field cron expression, for a call that repeats. */
  cron?: string;
  /** The zone a cron expression is read in; UTC when absent. */
  timeZone?: string;
  /** How long a run waits for the owner's answer, in seconds. */
  wait?: number;
  /** What a client prints for the automation. */
  title?: string;
}

/** One scheduled call, as a listing answers it. */
export interface ScheduledCallRow {
  /** The automation's resource, which a cancel names. */
  automation: string;
  /** What a client prints for it. */
  title: string;
  /** The tool and how long a run waits. */
  tool: string;
  wait: number;
  /** When it runs next, when the store says. */
  next?: string;
  /** The last run's status, when it ran. */
  last?: string;
}

/** What a tool call in one chat may do with scheduled calls. */
export interface ScheduledCallsAt {
  /** Schedule one call as the person behind the turn. Answers the automation and when it runs. */
  schedule(asked: ScheduleAsked): { automation: string; next?: string };
  /** The scheduled calls of the person behind the turn. */
  list(): ScheduledCallRow[];
  /** Remove one of their scheduled calls. Answers whether it was theirs and was there. */
  cancel(automation: string): boolean;
}

export interface ScheduledCalls {
  /** The scheduled calls a tool call in this chat reaches, for the owner `who` answers. */
  at(session: string, chat: string, who: () => Owner | undefined): ScheduledCallsAt;
  /** Start one run of a scheduled call: what `beginAutomation` hands over. Answers no session. */
  begin(automation: string, call: ScheduledCall, wanted: StartSession): Promise<string>;
  /**
   * What is wrong with a call a client writes into a definition itself, with
   * no session, for the owner the automation runs as, or nothing.
   */
  written(owner: Owner | undefined, call: ScheduledCall): string | undefined;
  /** Answer a run that waits for its owner. Answers whether a waiting run of `by`'s took it. */
  answer(run: string, by: Owner | undefined, allow: boolean): boolean;
  /** A run a client cancelled: a wait on it ends with no call. */
  cancelled(run: string): void;
}

/** The tools that schedule, list and cancel, which a scheduled call never calls. */
const SCHEDULING_TOOLS = new Set(['schedule_tool_call', 'cancel_scheduled_tool_call', 'list_scheduled_tool_calls']);

/** The most of a failure an event and a note keep. */
const ERROR_LIMIT = 500;

/** Whether a string is an ISO 8601 instant `Date` reads. */
const instantOf = (value: string): number | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return undefined;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : at;
};

export function createScheduledCalls(ctx: HostContext): ScheduledCalls {
  const { options, log, fire, principalFor } = ctx;
  const personRules = options.users === undefined || options.personPermissionsDir === undefined
    ? undefined
    : filePersonRules(options.personPermissionsDir);
  const now = (): number => (options.now?.() ?? new Date()).getTime();

  /** Who a run calls the tool as: the host itself, or the owner's principal. */
  const callerOf = (owner: Owner | undefined): ToolCaller | string => {
    if (options.users === undefined || owner === undefined || owner.startsWith('root:')) return { root: true };
    const principal = principalFor(owner);
    if (principal === undefined) return `${owner.slice(owner.indexOf(':') + 1)} has to sign in once before a call of theirs may run`;
    if (principal.standing?.() === false) return `${principal.id} may no longer act on this host`;
    return { principal };
  };

  /** Whether `rule` names the host tool `tool`, as `Mcp(host/<tool>)`, `host/<tool>` or `<tool>`. */
  const names = (rule: string, tool: string): boolean => {
    const context = { homeDirectory: homedir() };
    const asMcp: PermissionRequest = { kind: 'mcp', toolName: tool, mcpServerName: 'host', mcpToolName: tool };
    const asHost: PermissionRequest = { kind: undefined, toolName: `host/${tool}` };
    return matchesPermissionRule(rule, asMcp, context) || matchesPermissionRule(rule, asHost, context);
  };

  /**
   * What the permission rules say about one call now, with no session.
   *
   * The owner's own rules and the host's, as a session's question reads them
   * less the session's. A deny refuses. The operator's ask-every-time rule, a
   * destructive action, an ask rule and the owner's own ask rules ask. An allow rule, or the host's
   * Allow All, runs the call. A call no rule names asks: the person approved
   * the schedule, but nothing said the call may run with nobody there.
   */
  const decide = (owner: Owner | undefined, principal: Principal | undefined, tool: string, destructive: boolean): 'allow' | 'ask' | 'deny' => {
    const said = asking(owner, principal, tool, destructive);
    return said === 'allow' || said === 'deny' ? said : 'ask';
  };

  /**
   * The same reading, with why it asks: an `ask` rule or the operator's
   * ask-every-time rule, which a person's Always cannot answer for good, or
   * no rule at all, which an allow rule of the owner's answers. A destructive
   * connector action asks every time, as a session's call of it does, unless
   * the operator names it `true`.
   */
  const asking = (owner: Owner | undefined, principal: Principal | undefined, tool: string, destructive: boolean): 'allow' | 'deny' | 'ruled' | 'unnamed' => {
    const person = options.users === undefined ? undefined : personOf(owner);
    const rules = permissionRulesOf(person === undefined ? undefined : personRules?.read(person), ctx.rootConfig.permissions);
    if (rules.deny.some((rule) => names(rule, tool))) return 'deny';
    if (options.managedRules !== 'handed' && asksForTool(options.eligibleForAutoApproval, `host/${tool}`)) return 'ruled';
    if (options.managedRules !== 'handed' && asksByEffect(options.eligibleForAutoApproval, `host/${tool}`, destructive)) return 'ruled';
    if (rules.ask.some((rule) => names(rule, tool))) return 'ruled';
    if ((principal?.askRules ?? []).some((rule) => names(rule, tool))) return 'ruled';
    if (rules.allow.some((rule) => names(rule, tool))) return 'allow';
    const locked = options.managedSettingsPermissions?.disableBypassPermissionsMode === 'disable';
    if (!locked && ctx.rootConfig.globalAutoApproveEnabled === true) return 'allow';
    return 'unnamed';
  };

  /** Say where a run's call stands, on the run and as an event. */
  const tell = (automation: string, run: string, tool: string, owner: Owner | undefined, state: 'asking' | 'completed' | 'failed', extra: { until?: string; error?: string } = {}): void => {
    options.automations?.note?.(run, { [`ahpd.${CALL_KEY}`]: { state, ...extra } });
    void fire({ type: 'scheduled_call', automation, run, tool, ...(owner === undefined ? {} : { owner }), state, ...extra });
  };

  /** Whether a run is still going, so a late answer or a cancel calls nothing. */
  const going = (run: string): boolean => {
    const status = String(options.automations?.runOf(run)?.lifecycle.status ?? '');
    return status === 'pending' || status === 'running';
  };

  /** End a run as failed, saying why. */
  const fail = (automation: string, run: string, tool: string, owner: Owner | undefined, error: string): void => {
    const message = error.slice(0, ERROR_LIMIT);
    options.automations?.settle?.(run, { status: 'failed', error: { errorType: 'scheduledCall', message } });
    tell(automation, run, tool, owner, 'failed', { error: message });
    log.warn(`scheduled call ${automation} (${tool}) failed: ${message}`);
  };

  /**
   * Wait for the owner's answer on the host's list, no longer than `seconds`.
   *
   * Always is offered where no rule asked and the owner keeps rules of their
   * own: it writes `Mcp(host/<tool>)` to their allow rules, so this run and
   * every other waiting run that rule now allows go, and the next run does
   * not ask.
   */
  const ask = (automation: string, run: string, call: ScheduledCall, owner: Owner | undefined, principal: Principal | undefined, destructive: boolean): Promise<WaitAnswer> => {
    const { tool } = call;
    const person = options.users === undefined ? undefined : personOf(owner);
    const always = person === undefined || personRules === undefined || asking(owner, principal, tool, destructive) !== 'unnamed'
      ? undefined
      : () => { personRules.grant(person, [`Mcp(host/${tool})`]); };
    const connector = typeof call.input['connector'] === 'string' ? call.input['connector'] : undefined;
    return ctx.approvals.wait({
      source: 'scheduled',
      tool,
      automation,
      run,
      ...(owner === undefined ? {} : { owner }),
      ...(connector === undefined ? {} : { connector }),
      input: JSON.stringify(call.input),
      seconds: call.wait,
      ...(always === undefined ? {} : { always }),
      allowed: () => asking(owner, principal, tool, destructive) === 'allow',
    }).answer;
  };

  /** The words a wait that ran out says, by its length. */
  const waited = (seconds: number): string =>
    (seconds % 3600 === 0 ? `${String(seconds / 3600)} hours` : seconds % 60 === 0 ? `${String(seconds / 60)} minutes` : `${String(seconds)} seconds`);

  /** One run: the checks, the ask when the rules ask, the call and its outcome. */
  const execute = async (automation: string, run: string, call: ScheduledCall, owner: Owner | undefined): Promise<void> => {
    const { tool } = call;
    try {
      const caller = callerOf(owner);
      if (typeof caller === 'string') { fail(automation, run, tool, owner, caller); return; }
      const offered = (answered: boolean) => ctx.sessionlessTools({ ...caller, via: 'automation', ...(answered ? { answered: true } : {}) })
        .find((one) => one.definition.name === tool);
      // Asked now, as the call would be offered with no session: a grant or a
      // connector the owner lost since the schedule leaves the tool out.
      const first = offered(false);
      if (first?.run === undefined) {
        fail(automation, run, tool, owner, `${tool} is not a tool its owner may run with no session now`);
        return;
      }
      const destructive = first.effects?.destructive === true;
      const decision = decide(owner, caller.principal, tool, destructive);
      if (decision === 'deny') { fail(automation, run, tool, owner, `A permission rule refuses ${tool}`); return; }
      let answered = false;
      if (decision === 'ask') {
        if (call.wait === 0) {
          fail(automation, run, tool, owner, `${tool} needs its owner's answer, and this call waits for none`);
          return;
        }
        const until = new Date(now() + call.wait * 1000).toISOString();
        tell(automation, run, tool, owner, 'asking', { until });
        const answer = await ask(automation, run, call, owner, caller.principal, destructive);
        if (answer === 'cancelled' || !going(run)) return;
        if (answer === 'late') { fail(automation, run, tool, owner, `Nobody answered ${tool} in ${waited(call.wait)}`); return; }
        if (answer === 'deny') { fail(automation, run, tool, owner, `The owner refused ${tool}`); return; }
        answered = true;
      }
      // Read again after the wait, which can be a day long.
      const bound = offered(answered);
      if (bound?.run === undefined) {
        fail(automation, run, tool, owner, `${tool} is not a tool its owner may run with no session now`);
        return;
      }
      await bound.run({ ...call.input });
      options.automations?.settle?.(run, { status: 'completed' });
      tell(automation, run, tool, owner, 'completed');
    }
    catch (error) {
      if (going(run)) fail(automation, run, tool, owner, reason(error));
    }
  };

  /** The adapter and the action whose tool `tool` is, when it is one. */
  const actionOfTool = (tool: string): { adapter: string; action: string } | undefined => {
    for (const adapter of Object.values(options.adapters ?? {})) {
      const found = adapter.capabilities.find((one) => one.type === 'action' && actionToolName(adapter.name, one.name) === tool);
      if (found !== undefined) return { adapter: adapter.name, action: found.name };
    }
    return undefined;
  };
  const adapterOfTool = (tool: string): string | undefined => actionOfTool(tool)?.adapter;

  /**
   * The checks every scheduled call gets, from `schedule_tool_call` or from a
   * definition a client writes: not a scheduling tool, an owner who may act
   * now, and a tool that owner is offered with no session. Answers the caller
   * a run would be, or throws why not.
   */
  const sessionlessCaller = (owner: Owner | undefined, tool: string, absent: string): ToolCaller => {
    if (SCHEDULING_TOOLS.has(tool)) throw new Error(`${tool} cannot be scheduled`);
    const caller = callerOf(owner);
    if (typeof caller === 'string') throw new Error(caller);
    if (ctx.sessionlessTools(caller).every((one) => one.definition.name !== tool)) throw new Error(absent);
    return caller;
  };

  /**
   * A connector action written with no session names its connector by id, as
   * a call with no session does, and the owner runs that action on it now.
   * The id is what keeps the call on that connector and no other one, as the
   * alias `pinnedInput` reads does for `schedule_tool_call`.
   */
  const refuseUnpinned = (caller: ToolCaller, tool: string, input: Record<string, unknown>): void => {
    const found = actionOfTool(tool);
    if (found === undefined || options.connectors === undefined) return;
    const ids = sessionlessConnectorIds(options.connectors, caller, found.adapter, found.action);
    const asked = input['connector'];
    if (typeof asked !== 'string') {
      throw new Error(`A scheduled ${tool} names connector, the id of one of: ${ids.join(', ') || 'none'}`);
    }
    if (!ids.includes(asked)) throw new Error(`${asked} is not a ${found.adapter} connector its owner may run ${tool} on`);
  };

  /**
   * The input a connector action runs with when nobody's session is there.
   *
   * A session names a connector by the alias it binds, and a call with no
   * session names it by its id. The alias is read now, from the session that
   * schedules the call, so the call keeps the connector the session had and
   * no other one.
   */
  const pinnedInput = (session: string, tool: string, input: Record<string, unknown>): Record<string, unknown> => {
    const adapter = adapterOfTool(tool);
    if (adapter === undefined) return input;
    const bindings = ctx.sessionBindings(session);
    const aliases = Object.entries(bindings)
      .filter(([alias, value]) => isRecordSlug(alias) && bindingTarget(value)?.adapter === adapter)
      .map(([alias]) => alias);
    const asked = typeof input['connector'] === 'string' ? input['connector'] : undefined;
    if (asked === undefined && aliases.length !== 1) {
      throw new Error(aliases.length === 0
        ? `This session binds no ${adapter} connector, so ${tool} cannot be scheduled.`
        : `${tool} needs connector, one of ${aliases.join(', ')}.`);
    }
    const alias = asked ?? aliases[0] as string;
    const target = bindingTarget(bindings[alias]);
    if (target?.adapter !== adapter) throw new Error(`${alias} is not a ${adapter} connector this session binds.`);
    return { ...input, connector: target.id };
  };

  /** The owner an automation entry names. */
  const ownerOfEntry = (entry: AutomationEntry): Owner | undefined => {
    const held = entry._meta?.['ahpd.owner'];
    return typeof held === 'string' ? held as Owner : undefined;
  };

  const rowOf = (entry: AutomationEntry, call: ScheduledCall): ScheduledCallRow => {
    const last = bag(entry.runs[0])['status'] ?? bag(bag(entry.runs[0])['lifecycle'])['status'];
    return {
      automation: entry.resource,
      title: String(entry.definition.title ?? ''),
      tool: call.tool,
      wait: call.wait,
      ...(typeof entry.nextRunAt === 'string' ? { next: entry.nextRunAt } : {}),
      ...(typeof last === 'string' ? { last } : {}),
    };
  };

  /** End the wait of a run, when it waits on the list. */
  const withdrawRun = (run: string): void => {
    const item = ctx.approvals.ofRun(run);
    if (item !== undefined) ctx.approvals.withdraw(item.id);
  };

  const at = (session: string, chat: string, who: () => Owner | undefined): ScheduledCallsAt => ({
    schedule: (asked) => {
      const store = options.automations;
      if (store === undefined) throw new Error('This host keeps no automations, so it cannot schedule a call');
      const owner = who();
      const { tool } = asked;
      if (SCHEDULING_TOOLS.has(tool)) throw new Error(`${tool} cannot be scheduled`);
      // The session has the tool now, so scheduling it gives nobody more reach.
      const bound = ctx.boundTools(session, chat).find((one) => one.definition.name === tool && one.run !== undefined);
      if (bound === undefined) throw new Error(`${tool} is not a host tool this chat has`);
      sessionlessCaller(owner, tool, `${tool} runs only inside a session, so it cannot be scheduled`);
      const wait = asked.wait ?? CALL_WAIT_DEFAULT;
      if (!isCallWait(wait)) throw new Error(`wait is whole seconds from 0 to ${String(CALL_WAIT_MAX)} (24 hours)`);
      if ((asked.at === undefined) === (asked.cron === undefined)) throw new Error('Give either at, one time, or cron, a schedule');
      let trigger: Record<string, unknown>;
      if (asked.at !== undefined) {
        const when = instantOf(asked.at);
        if (when === undefined) throw new Error(`at is an ISO 8601 time, such as 2026-12-31T09:00:00Z: ${asked.at}`);
        if (when <= now()) throw new Error(`at is in the past: ${asked.at}`);
        trigger = { id: 'call', kind: ONE_TIME_TRIGGER, runAt: new Date(when).toISOString() };
      }
      else {
        const expression = String(asked.cron);
        try { parseCron(expression); }
        catch (error) { throw new Error(`cron is not a schedule this host reads: ${reason(error)}`); }
        trigger = { id: 'call', kind: 'schedule', schedule: { expression, ...(asked.timeZone === undefined ? {} : { timeZone: asked.timeZone }) } };
      }
      const input = pinnedInput(session, tool, asked.input);
      const resource = `ahp-automation:/call-${randomUUID()}`;
      const title = asked.title ?? `Call ${tool}`;
      const made = store.create(resource, {
        title,
        enabled: true,
        message: { text: `Run the host tool ${tool}.` },
        triggers: [trigger],
        _meta: { ahpd: { [CALL_KEY]: { tool, input, wait } } },
      }, owner);
      return { automation: made.resource, ...(typeof made.nextRunAt === 'string' ? { next: made.nextRunAt } : {}) };
    },
    list: () => {
      const owner = who();
      return (options.automations?.list() ?? []).flatMap((entry) => {
        const call = callOf(entry.definition);
        return call === undefined || ownerOfEntry(entry) !== owner ? [] : [rowOf(entry, call)];
      });
    },
    cancel: (automation) => {
      const store = options.automations;
      const entry = store?.get(automation);
      if (store === undefined || entry === undefined || callOf(entry.definition) === undefined || ownerOfEntry(entry) !== who()) return false;
      for (const one of entry.runs) {
        const run = String(bag(one)['resource'] ?? '');
        withdrawRun(run);
        if (going(run)) store.settle?.(run, { status: 'cancelled' });
      }
      return store.remove(automation);
    },
  });

  return {
    at,
    written: (owner, call) => {
      try {
        const caller = sessionlessCaller(owner, call.tool, `${call.tool} is not a tool its owner may run with no session, so it cannot be scheduled`);
        refuseUnpinned(caller, call.tool, call.input);
        return undefined;
      }
      catch (error) {
        return reason(error);
      }
    },
    begin: async (automation, call, wanted) => {
      const run = String(bag(wanted.origin)['run'] ?? '');
      if (run === '') throw new Error(`${automation} started a call with no run`);
      wanted.running?.();
      void execute(automation, run, call, wanted.owner);
      // No session: the store keeps none for this run.
      return '';
    },
    answer: (run, by, allow) => {
      const item = ctx.approvals.ofRun(run);
      if (item === undefined) return false;
      // Only the call's owner answers it; a host with no users has one person.
      if (options.users !== undefined && item.owner !== by) return false;
      return ctx.approvals.settle(item.id, { root: true }, { approved: allow }) === true;
    },
    cancelled: (run) => { withdrawRun(run); },
  };
}
