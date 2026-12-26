---
title: Specs and docs
status: done
depends: [task-02-scheduled-calls-wait-on-the-list.md, task-03-a-plugin-call-asks-its-owner.md, task-04-push-tells-each-item-once.md]
layer: "docs"
refs:
  - "[code://docs/plugins/PLUGINS.md](../../../../docs/plugins/PLUGINS.md) - events and actions with no session"
---

## Objective

The specs and the docs say what the list is, who sees it, and what the setting does now.

## Files

- `UPDATE: .project/specs/host-tools.md` - the list, and the setting's `ask`.
- `UPDATE: .project/specs/automations.md` - a scheduled call waits on the list.
- `UPDATE: .project/specs/push-notifications.md` - one notice per item.
- `UPDATE: .project/specs/people-roles-and-grants.md` - `approval:answer`.
- `UPDATE: docs/sdk/HOST.md` - the setting.
- `UPDATE: docs/sdk/AUTOMATIONS.md` - the alias and the list.
- `UPDATE: docs/plugins/PLUGINS.md` - the `approval` event and the waiting plugin call.
- `UPDATE: docs/server/MCP.md` - `/mcp` runs and is audited.
- `UPDATE: docs/sdk/USERS.md` - `approval:answer` in the built-in roles.
- `UPDATE: packages/flow/README.md` - a tool node's `wait`.

## Steps

1. Correct each spec in place.
2. Correct each doc in place.
3. Write `implemented.md` and close the plan.

## Validation

- `node .agents/skills/do-spec/scripts/lint-prose.mjs` passes on the files written.
- `pnpm build` builds the docs.

## Resume

Done 2026-12-26.
`docs/sdk/USERS.md` was corrected in task 01, with the grant.
