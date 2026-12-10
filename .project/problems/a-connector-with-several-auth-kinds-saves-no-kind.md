---
title: A connector of a piece with several auth kinds can be saved with no kind
status: open
date: 2026-11-30
severity: major
blocks: []
refs:
  - "[code://packages/activepieces/src/mapping.ts#L216-L230](../../packages/activepieces/src/mapping.ts#L216-L230) - `schemaOf` makes `type` required, with an `allOf` of `if`/`then` per kind and no `default`"
  - "[code://packages/activepieces/src/mapping.ts#L246](../../packages/activepieces/src/mapping.ts#L246) - `authOf` sends `{ type: undefined }` when the config names no kind"
  - "[code://packages/activepieces/src/engine.ts#L613](../../packages/activepieces/src/engine.ts#L613) - the engine answers that value with `No piece auth found for auth value`"
  - file:///github/scena/packages/scena/src/ui/forms/SchemaForm.tsx - lines 524-530 show the first option of a required enum that holds no value
  - npm://@cofold/sdk@0.2.0 - `validateSchema` checks only the `allOf` branches of a schema that has one, so the top-level `required` is not checked
  - git://0e7b0e2f9 - the change that added auth kinds and `schemaOf`
  - git://be97dc8e3 - main when the problem was read
---

## Symptom

Found on 2026-11-30 with `@activepieces/piece-github@0.11.0`, which offers a GitHub App and a Personal Access Token.

1. Create an `ap-github` connector in ahpw.
2. Leave *Connection* at the option it shows, "GitHub App", and fill the App fields.
3. Save.

The connector row says `No piece auth found for auth value`, and the record in `connectors/ap-github.json` has no `type` field.
Picking "GitHub App" again changes nothing, because the picker already shows it.
A pick of "Personal Access Token" saves `type` and the check passes.

## Cause

Three gaps meet:

| Where | What |
|---|---|
| scena `SchemaForm` | A required enum with no value shows its first option, with no placeholder. The option looks picked, but the form holds no value. |
| cofold `validateSchema` | A schema with `allOf` is checked against its branches only. The put accepts a config without the required `type`. The `if`/`then` in each branch is not checked either. |
| `authOf` | A config with no kind gives `{ type: undefined }`. The engine finds no auth of that kind. |

The credentials are not the cause.
On 2026-11-30 the piece's own GitHub App `validate`, and the engine's `validate` request with `type: 'CUSTOM_AUTH'`, both accepted the saved App ID, installation ID and key.

## Impact

A person cannot set up the first auth kind of a piece that offers several, unless they pick another kind and then pick back.
The message names no field, so the person reads it as refused credentials.
Each piece with two or more offered kinds is affected.

## Workaround

- In the *json* tab, add `"type": "CUSTOM_AUTH"` (or the kind wanted) and save.
- Or pick another *Connection* option, pick the wanted one again, and save.

## Fix

Candidates in this repository, none chosen:

- `schemaOf` gives `type` a `default` of the first kind, and `authOf` reads a missing kind as that default. The form, the record and the check then agree.
- `schemaOf` drops the `allOf`, so that cofold checks the top-level `required`. The put then refuses a config with no kind, but the person still cannot pick the option that shows.
- `authOf` returns an error that names the missing *Connection* field, in place of the engine's message.

Candidates in other projects, for reference only:

- scena shows a placeholder for a required enum that holds no value.
- cofold checks a schema's own keywords beside its `allOf`, and checks `if`/`then` or refuses them.
