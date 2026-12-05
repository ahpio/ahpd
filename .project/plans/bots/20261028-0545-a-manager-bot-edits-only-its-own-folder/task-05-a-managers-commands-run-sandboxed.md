---
title: A manager's commands run in the sandbox
status: todo
depends:
  - task-02-the-host-holds-a-session-to-a-folder.md
layer: "packages/sdk, packages/bot"
refs:
  - "[code://packages/sdk/src/types/sandbox.ts#L1-L59](../../../../packages/sdk/src/types/sandbox.ts#L1-L59) - the sandbox switch for each chat and its paths"
  - "[code://packages/sdk/src/sandbox.ts#L39-L46](../../../../packages/sdk/src/sandbox.ts#L39-L46) - `resolveFileSystemPaths`, where a chat's paths are resolved"
  - "[code://packages/bot/src/chat.ts#L1422-L1436](../../../../packages/bot/src/chat.ts#L1422-L1436) - `placeSession`"
---

## Objective

Every chat of a session with a folder limit runs its commands in the chat sandbox, with that folder as its one read-write path. A host that cannot run the sandbox refuses the talk with a sentence.

## Files

- `UPDATE: packages/sdk/src/sandbox.ts:39-46` - a session's folder limit as the one read-write path, laid over the root settings.
- `UPDATE: packages/sdk/src/host/lifecycle.ts` - turn the sandbox on for each chat of a limited session, and refuse a start where it cannot run.
- `CREATE: packages/sdk/test/session-folder-sandbox.test.ts` - the cases of the sandbox for a limited session.

## Steps

1. Read how a chat's `sandboxEnabled` and the root `sandbox` paths reach a backend.
2. Set the sandbox on for every chat of a session with `writesOnlyIn`, whatever a client sets.
3. Make the limit folder the one read-write path, and keep the root's read-only and denied paths.
4. Refuse the session's start with a sentence where the sandbox runtime is not there.

## Validation

- `packages/sdk/test/session-folder-sandbox.test.ts`: a limited session's chat runs sandboxed with the folder as its read-write path.
- Cases: a client's `off` does not turn it off, and a host with no sandbox runtime refuses the start.
- A case checks that another session keeps its own sandbox setting.
- `node tools/test-run.mjs packages/sdk` passes.
- By hand: a manager bot's `touch ../x` fails and `touch ./x` works.

## Resume
