---
title: The probe reads initialize
status: todo
depends: [task-01-the-row-declares-its-usage-read.md]
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/adapter.ts#L38-L58](../../../../packages/agent-acp/src/adapter.ts#L38-L58) - `probePreset`, a spawn for `initialize` with a bound"
  - "[code://packages/agent-acp/src/connection.ts#L230](../../../../packages/agent-acp/src/connection.ts#L230) - `connectAcp`, the spawn and the close"
  - "[code://packages/agent-acp/src/plugin.ts#L540-L582](../../../../packages/agent-acp/src/plugin.ts#L540-L582) - the row's rule for what reaches a record"
  - "[code://packages/agent-acp/src/agent.ts#L208-L231](../../../../packages/agent-acp/src/agent.ts#L208-L231) - the probe"
---

## Objective

The probe of a record that runs its row's own command spawns that program once, with the row's arguments, and asks `initialize`.
It keeps what the answer says per program, and closes the process.

## Files

- `UPDATE: packages/agent-acp/src/types.ts` - `AcpOptions.rowArgs`, the row's own arguments.
- `UPDATE: packages/agent-acp/src/plugin.ts` - a record carries `rowArgs` only when `rowId` is set.
- `CREATE: packages/agent-acp/src/initialize.ts` - `readInitialize`, `aboutOf` and the shared run.
- `UPDATE: packages/agent-acp/src/facts.ts` - the kept initialize answer.
- `UPDATE: packages/agent-acp/src/agent.ts` - the probe runs the read beside the others.
- `CREATE: packages/agent-acp/test/agent-acp-initialize-read.test.ts` - the read's cases.

## Steps

1. Add `rowArgs?: string[]` to `AcpOptions`, the row's own arguments, set only for a record that runs the row's command.
2. Set `rowArgs` in `optionsOfRecord` from `row.args` when `rowId` is set.
3. Define `AgentAbout` in `initialize.ts`: protocol version, agent, capabilities, and methods.
4. Write `aboutOf(answer)`, which keeps only the fields of the plan's *Answers*.
5. Remove control characters in `aboutOf`, and cut names to 200 and descriptions to 500 characters.
6. Keep at most 16 methods, each `{ id, name, type, description? }`, never `args` or `env`.
7. Write `readInitialize(program, args, env)` over `connectAcp` with `base` the session's environment and no `log`.
8. Race `initialize` against `VERIFY_READ_MS`, then close the connection whatever it answered.
9. Share one read per program and arguments while it runs.
10. Keep the answer with `noteAbout(program, about)`; keep the old answer for a read that failed.
11. Run the read in the probe beside the others, only when `rowArgs` is set and the program is found.
12. Write the cases in *Validation*, with a scripted fake server, never `agy`.

## Validation

- `packages/agent-acp/test/agent-acp-initialize-read.test.ts` holds these cases:
  - a probe spawns the program once with the row's arguments, sends `initialize` only, and the process is gone afterwards;
  - the kept answer holds agy's shape from the plan's *What agy sends*, and no `_meta`;
  - a record whose `args` differ from the row's still runs the row's arguments;
  - a record that runs another command spawns nothing;
  - two probes at once of records on one program spawn it once;
  - a server that never answers is closed at the limit, and the old answer stays;
  - a terminal method's `env` values and `args` are not in the kept answer;
  - a name holding markup and control characters is kept as plain text, cut to its limit;
  - what the server writes on stderr never reaches the record's `log`.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

