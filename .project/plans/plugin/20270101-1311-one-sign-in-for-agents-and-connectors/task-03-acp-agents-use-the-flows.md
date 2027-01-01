---
title: Codex and Antigravity sign in through the flows
status: done
depends: [02]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/devicelogin.ts](../../../../packages/agent-acp/src/devicelogin.ts) - the ACP client that Codex's flow absorbs"
---

## Objective

Codex signs in by ACP `authenticate` with no terminal, as a device flow.
Antigravity signs in by a pasted code, its terminal program wrapped as a code flow.

## Files

- `UPDATE: packages/agent-acp/src/agent.ts` - answer `signIn` from the row.
- `UPDATE: packages/agent-acp/src/presets.ts` - the rows name their flow.
- `CREATE: packages/agent-acp/src/signin.ts` - the two flows.
- `CREATE: packages/agent-acp/test/agent-acp-sign-in.test.ts` - both flows against scripted servers.

## Steps

1. Start a connection that advertises URL elicitation and keep it for the session.
2. Answer `start` with the page and the code from the elicitation.
3. Settle when `authenticate` answers, and close the connection when it expires.
4. Wrap `agy acp --login` as a code flow: `start` answers the printed link, `finish` types the code.
5. Test both against the scripted servers.

## Validation

- `npx vitest run packages/agent-acp` passes.
- Codex signs in live, by hand, with Softov.

## Resume

Codex is done: `acpSigner` in `packages/agent-acp/src/signin.ts`, wired as `signer` on the agent.
Antigravity is done too: `agy acp --login` prints its link over pipes, so `programSigner` runs it with its input held open and no terminal.
