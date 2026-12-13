---
title: An agent's env refuses null for a key variable, which its description says unsets it
status: open
date: 2026-12-13
severity: minor
refs:
  - "[code://packages/agent-claude/src/options.ts#L479-L489](../../packages/agent-claude/src/options.ts#L479-L489) - `env`, whose description says null unsets a variable"
  - "[code://packages/sdk/src/agents/channel.ts#L712-L716](../../packages/sdk/src/agents/channel.ts#L712-L716) - `secretFields`, which adds `env.<name>` for each of an engine's `keyVariables`"
  - "[code://packages/sdk/src/channels/owners.ts#L620-L622](../../packages/sdk/src/channels/owners.ts#L620-L622) - the secret check, which refuses any value that is not a string"
---

## Symptom

Found on 2026-12-13 on 0.17.0-rc.1, putting the DeepSeek Claude agents from the old machine.

`x-ahpd/agents/put` with `config.env.ANTHROPIC_AUTH_TOKEN: null` answers:

```
An agent's env.ANTHROPIC_AUTH_TOKEN is a secret, so it is sent as a string
```

The records held that `null` so that the CLI runs with no auth token from the host's base, and with the `ANTHROPIC_API_KEY` the record names.

## Cause

The Claude engine names `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` in its `keyVariables`, so `secretFields` makes `env.ANTHROPIC_AUTH_TOKEN` a secret field.
The secret check takes a string, an empty string, a `$secret` and a `fromEnv`.
It reads `null` as a value that is not a string and refuses it.
The `env` schema says "null unsets one", so the check and the description disagree for the two key variables.

## Impact

A Claude record cannot unset `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY`.
On a daemon whose environment holds one of them, a record that points the CLI at another endpoint also sends that token there.
The daemon of 2026-12-13 holds neither, so the DeepSeek records work without the `null`.

## Workaround

Leave the variable out of the record, on a daemon whose environment does not hold it.

## Fix

Candidates, none chosen:

1. The secret check keeps a `null` as it is for a field whose schema allows `null`, and takes out the secret the field held.
2. The `env` description names the key variables as ones that cannot be unset.
