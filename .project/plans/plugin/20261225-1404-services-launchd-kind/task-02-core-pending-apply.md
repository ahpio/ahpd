---
title: Project saved-vs-applied state in services core
status: done
depends:
  - task-01-systemd-cwd-specifiers.md
layer: "services core"
refs:
  - "[code://packages/services/src/core/types.ts#L150-L240](../../../../packages/services/src/core/types.ts#L150-L240) - ServiceRecord and ServiceAdapterRow types"
  - "[code://packages/services/src/core/schema.ts#L170-L220](../../../../packages/services/src/core/schema.ts#L170-L220) - SERVICE_RECORD_SCHEMA live fields"
  - "[code://packages/services/src/core/register.ts#L60-L310](../../../../packages/services/src/core/register.ts#L60-L310) - toListRow, enrichLive, and apply operation"
  - "[code://packages/services/src/core/tools.ts#L110-L170](../../../../packages/services/src/core/tools.ts#L110-L170) - service_list and service_get output"
---

## Objective

Expose `appliedVersion` and `pendingApply` live read-only fields kind-agnostically in `src/core/` so any `apply-and-restart` or `recreate` kind shows saved-versus-applied state without implicit restarts.

## Files

- `UPDATE: packages/services/src/core/types.ts` - add optional `appliedVersion` and `pendingApply` live fields to `ServiceRecord` and `appliedRevision` / `pendingApply` to `ServiceAdapterRow`.
- `UPDATE: packages/services/src/core/schema.ts` - declare `appliedVersion` and `pendingApply` as `x-ahpd-live: true` in `SERVICE_RECORD_SCHEMA`.
- `UPDATE: packages/services/src/core/register.ts` - strip new live fields on input, project them in `toListRow` and `enrichLive`, and tune `apply` offer predicate per Open Question 2.
- `UPDATE: packages/services/src/core/tools.ts` - include `pendingApply` and `appliedVersion` in `service_list` and `service_get` responses.

## Steps

1. Add `appliedVersion` and `pendingApply` live fields to `ServiceRecord`, `ServiceAdapterRow`, and `SERVICE_RECORD_SCHEMA`.
2. Project `appliedVersion` and `pendingApply` in `toListRow`, `enrichLive`, and `stripLiveFields` in `packages/services/src/core/register.ts`.
3. Update `apply` offer rules in `register.ts` per Open Question 2 and surface `pendingApply` in `service_list` and `service_get`.
4. Confirm `src/core/` still contains zero references to any supervisor kind name.

## Validation

- Run `vitest run packages/services/test/services-core.test.ts`.
- Run `tsc -p packages/services`.

## Resume

Done.
Added `appliedVersion` and `pendingApply` live fields to `src/core/`, gated `apply` on loaded rows for non-`apply` kinds (Decision 2B), and added `ServiceKindAdapter.validateRecord`.
