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

Every chat of a session with a folder limit starts with the chat sandbox on, with that folder as its one read-write path. The talk's owner may turn it off on a chat, as any other setting. A host with no sandbox runtime runs the talk unsandboxed and shows a warning in it.

## Files

- `UPDATE: packages/sdk/src/sandbox.ts:39-46` - a session's folder limit as the one read-write path, laid over the root settings.
- `UPDATE: packages/sdk/src/host/lifecycle.ts` - each chat of a limited session starts with `sandboxEnabled` on.
- `UPDATE: packages/sdk/src/host/sandbox.ts` - the warning where the runtime is not there.
- `CREATE: packages/sdk/test/session-folder-sandbox.test.ts` - the cases of the sandbox for a limited session.

## Steps

1. Read how a chat's `sandboxEnabled` and the root `sandbox` paths reach a backend.
2. Start each chat of a session with `writesOnlyIn` with `sandboxEnabled` on, as its own initial value.
3. Leave a chat's own `sandboxEnabled` to the talk's owner, as any other setting; set no floor for it.
4. Make the limit folder the one read-write path, and keep the root's read-only and denied paths.
5. Run the talk where the sandbox runtime is not there, with its file edits still held by task 02.
6. Read how the host tells a client about a chat's sandbox, and add a warning there that commands run unsandboxed.

## Validation

- `packages/sdk/test/session-folder-sandbox.test.ts`: a limited session's chat starts sandboxed, with the folder as its read-write path.
- Cases: the owner turns it off on one chat, and the other chats stay on.
- Cases: a host with no sandbox runtime starts the talk and shows the warning.
- A case checks that the host still refuses an edit outside the folder there.
- A case checks that another session keeps its own sandbox setting.
- `node tools/test-run.mjs packages/sdk` passes.
- By hand: a manager bot's `touch ../x` fails and `touch ./x` works.

## Resume
