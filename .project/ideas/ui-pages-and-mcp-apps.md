---
title: A served page with a ui:// address could be the same thing as an MCP App
created: 2027-01-01
refs:
  - "[code://packages/sdk/src/apps/apps.ts](../../packages/sdk/src/apps/apps.ts) - `checkApp`, which takes a `page` source only as a `ui://` address"
  - file:///github/ahp-review/briefs/dynamic-kinds/proposal-applications.md - section 6b says what this idea asks of the contract
---

An application view can name a page by a `ui://` address.
The MCP Apps extension also names the screen of a tool by a `ui://` address.
Softov intends the two to collapse into one mechanism, or to merge.

Until that is designed, the page source stays a bare `ui://` address with no meaning of its own, and ahpw draws a placeholder.
No page format is written for applications that MCP Apps would then replace.

See the plan `20270101-1730-collections-and-applications`.
