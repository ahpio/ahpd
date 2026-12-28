---
title: A session serves its connectors as MCP Apps - deferred
date: 2026-12-28
---

Part 2 needs each backend's MCP client, and the switch of one tool needs a client or the protocol.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| `serverTools` and `serverResources` of the backends' servers, forwarded into each backend's MCP client | Each backend holds its own MCP client: Claude Agent SDK, ACP and pi | A plan for each backend |
| A tool call with a View carries `contributor` and `_meta.ui` | Only a backend's server ships a UI resource | The same plans |
| `resultMetadata` kept across a restart, so a restored App card has its View | The deferred item of the small wire items plan | [deferred.md](../20261124-0923-the-small-wire-items-of-ahp-1-1-0/deferred.md) |
| `logging` and `sampling` on a channel | The brief leaves them open for Part 2 | Unplanned |
| A switch for one tool of a connector | VS Code draws none for a host's server, and AHP has no message for it | Unplanned: a client that sends it, or a protocol change |
| `notifications/tools/list_changed` on a connector's channel | A connector's actions change only with its adapter, so `listChanged` is not advertised | Unplanned |
