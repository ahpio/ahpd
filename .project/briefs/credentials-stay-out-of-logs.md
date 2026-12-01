---
title: Credentials stay out of logs
created: 2026-12-01
refs:
  - git://da2af9b01 - ahpd main when the facts were checked, release 0.16.0 and later merges
  - git://9f04a0193e28 - VS Code main when the facts were checked
  - "git://b06e940e9f35 - VS Code: `authenticate` forwards the ID token, which the host keeps, replays and redacts"
  - "git://89e9ae9d4b66 - VS Code: the traffic log redacts any `password` field"
  - "git://4b0f053e952d - VS Code: the traffic log redacts forwarded Git credentials and agent data"
  - "git://c6388ccc - AHP #631, the optional `idToken` on `authenticate`, on AHP main and in no release yet"
  - "[code://packages/server/src/wire.ts#L104-L130](../../packages/server/src/wire.ts#L104-L130) - the capture's replacer: `token` on `authenticate`, no `idToken`, no `password`"
  - "[code://packages/sdk/src/host/handshake.ts#L915-L935](../../packages/sdk/src/host/handshake.ts#L915-L935) - `authenticate` reads `token`, `target` and `accountId`"
  - "[code://packages/sdk/src/host/handshake.ts#L1101-L1108](../../packages/sdk/src/host/handshake.ts#L1101-L1108) - the credential kept on the connection"
  - "[code://packages/sdk/src/types/host.ts#L2181-L2190](../../packages/sdk/src/types/host.ts#L2181-L2190) - `Credential`, with no `idToken`"
  - "[briefs/a-client-forwards-git-and-agents-into-computers-when-turned-on.md](a-client-forwards-git-and-agents-into-computers-when-turned-on.md) - the forwarding redaction, which goes in the same replacer"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L432-L440 - `token` and `idToken` redacted on `authenticate`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L450-L462 - `authorization` and any `password` string redacted
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/protocol/common/commands.ts#L1557-L1565 - `idToken` on `AuthenticateParams`
  - "https://github.com/microsoft/agent-host-protocol/blob/c6388ccc/docs/specification/authentication.md#L175-L195 - ID tokens: client-supplied account information, not a credential"
---

# Credentials stay out of logs

Softov wants no credential in ahpd's traffic capture.
A 1.148 window sends an `idToken` on `authenticate` for a Microsoft account, and ahpd's capture writes it in clear.
VS Code's log also redacts any `password` field.
The same brief makes `authenticate` accept the `idToken` and keep it with the token.

## What others do

- AHP main adds an optional `idToken` to `authenticate`, the OpenID Connect ID token issued with the access token (AHP #631, `c6388ccc`).
- AHP says the ID token is account information, not a credential, and a host must not use it to authorize access.
- AHP #631 is in no release yet: AHP's newest tags are 1.1.0.
- VS Code main at `9f04a0193e28` sends `idToken` for a Microsoft session (`b06e940e9f35`).
- VS Code's host keeps it with the accepted credential and replays it, and drops it wherever the access token is sealed.
- VS Code's traffic log redacts `token` and `idToken` on `authenticate`.
- VS Code's traffic log redacts `authorization` and any field named `password` that holds a string, in any object (`89e9ae9d4b66`).
- It also redacts forwarded Git credentials, Git configuration and agent data (`4b0f053e952d`), and Assisted permissions feedback.

## What ahpd has today

- The capture's replacer redacts `token` on `authenticate`, an `authorization` string, channel payloads, certificates, the shell authentication answer and canvas sources ([`code://packages/server/src/wire.ts#L104-L130`](../../packages/server/src/wire.ts#L104-L130)).
- It redacts no `idToken` and no `password`.
- `authenticate` reads `token`, `target` and `accountId`, and ignores any other field ([`code://packages/sdk/src/host/handshake.ts#L915-L935`](../../packages/sdk/src/host/handshake.ts#L915-L935)).
- The credential kept on the connection has the token, resource, scopes, target, `accountId` and expiry ([`code://packages/sdk/src/host/handshake.ts#L1101-L1108`](../../packages/sdk/src/host/handshake.ts#L1101-L1108), [`code://packages/sdk/src/types/host.ts#L2181-L2190`](../../packages/sdk/src/types/host.ts#L2181-L2190)).
- A search for `idToken` and `id_token` in `packages` finds nothing.
- ahpd installs `@microsoft/agent-host-protocol` `^1.1.0`, which has no `idToken`.

## Who writes

- `packages/server/src/wire.ts`: no branch changes it.
  [a-client-forwards-git-and-agents-into-computers-when-turned-on.md](a-client-forwards-git-and-agents-into-computers-when-turned-on.md) puts the forwarding redaction in the same replacer.
- `packages/sdk/src/host/handshake.ts`: `beorn/main` changes 18 lines, among them the revocation branch of `authenticate`.
- `packages/sdk/src/host/handshake.ts`: the planned `claude/20261128-2009-an-mcp-sign-in-follows-its-token`, `claude/20261130-2040-a-renewed-token-is-not-said-expired` and `claude/20261201-0359-a-token-reaches-a-server-that-did-not-ask` change the `authenticate` handler.
  A change that adds `idToken` there must merge with them.

## The change

- The capture redacts `idToken` beside `token` on `authenticate`.
- The capture redacts every field named `password` that holds a string, in any object.
- `authenticate` accepts an optional `idToken`, refused when it is there and empty, as `accountId` is.
- The `idToken` is kept with the token on the connection, and nothing in ahpd reads it as a credential.

## Open points

- Not checked: whether a 1.148 window sends an `idToken` to ahpd, which depends on the resource ahpd advertises.
- Not checked: what VS Code's host means by replaying the ID token, and whether ahpd has a place where it applies.
