---
title: A connector is created or updated with a required field empty
status: open
date: 2027-01-01
severity: minor
blocks: []
refs:
  - "[code://packages/activepieces/src/mapping.ts](../../packages/activepieces/src/mapping.ts) - only Check names the empty required fields"
---

## Symptom

Found by hand on an Activepieces GitHub connector.
Create and Update save it with a required field empty.
The failure shows later, as the provider's own error.

## Cause

Only `check` refuses an empty required field, and it names each one.

## Impact

A person sees a provider error, not the field to fill.

## Workaround

Press Check after saving.

## Fix

- Refuse an empty required field in create and update, with the same message as check.
