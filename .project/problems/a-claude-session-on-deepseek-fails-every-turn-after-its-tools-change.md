---
title: A Claude session on DeepSeek fails every turn after its tools change
status: open
date: 2026-12-02
severity: major
refs:
  - "[code://packages/agent-claude/src/session/clienttools.ts#L618-L641](../../packages/agent-claude/src/session/clienttools.ts#L618-L641) - `rebindForClientTools`, which hands a live CLI a new set of MCP servers"
  - "[code://packages/agent-claude/src/session/servers.ts#L868](../../packages/agent-claude/src/session/servers.ts#L868) - the other `setMcpServers` call on a live CLI"
  - npm://@anthropic-ai/claude-agent-sdk@^0.3.325 - its CLI 2.1.325 wrote the `tool_definition` block
  - file:///home/softov/.claude/projects/-github-ahpd-worktrees-host-20261202-0142-agent-merge-counts-the-checks-that-matter/444f5c0f-432f-4fed-8f37-161af1f0084d.jsonl - the CLI transcript of the failed session
---

## Symptom

Session `ahp-session:/444f5c0f-432f-4fed-8f37-161af1f0084d` ran on `claude-deepseek-build`, with `ANTHROPIC_BASE_URL` set to `https://api.deepseek.com/anthropic` and model `deepseek-flash`.
It built plan `host/20261202-0142-agent-merge-counts-the-checks-that-matter` over two turns without an error.
The third turn, sent at 04:57 UTC on 2026-12-02, failed at once:

```
API Error: 422 Failed to deserialize the JSON body into the target type: messages[21].content: unknown variant `tool_definition`, expected `tool_reference`
```

A `continue` sent next failed with the same error. Every later turn of the session fails the same way.

## Cause

Between the second and the third turn, the session's tools changed: `mcp__host__add_artifact_or_reference` became available, and ahpw's client tools `listCommands` and `runCommand` were added as deferred.
The CLI announced them in the next request as a system message with a `tool_addition` block, which holds a `tool_definition` with the full tool schema.
DeepSeek's Anthropic endpoint knows the `tool_reference` block but not `tool_definition`, so it refuses the whole request with 422.
The block stays in the session's history, so every later request carries it again.
The request for `continue` also said "ToolSearch is no longer available", but still sent the `tool_definition` block.

Unknown: which of the two `setMcpServers` calls in *refs* made the change, and whether a CLI started with the new set writes the block too.

## Impact

A builder session on `claude-deepseek` or `claude-deepseek-build` stops for good when a client with client tools opens it, or when a host tool appears mid-session.
Its work in the folder stays, but its context is lost: the user starts a new session and briefs it again.
Any Claude preset on an Anthropic-compatible endpoint that lacks `tool_definition` is likely hit the same way.

## Workaround

Start a new session on the same folder.
Resuming the failed one replays the same history, so it fails too.

## Fix

Candidates, none chosen:

1. On a non-Anthropic base URL, keep a running CLI's MCP servers fixed, and apply a change when a new CLI starts.
2. Find a CLI setting that announces added tools without `tool_definition`, such as turning tool search off, and set it in the DeepSeek presets.
3. Report the missing `tool_definition` variant to DeepSeek.
