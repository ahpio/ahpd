---
title: A terminal ends its whole tree
status: todo
depends: []
layer: sdk, server
refs:
  - "[code://packages/sdk/src/machines/terminals.ts#L945-L964](../../../../packages/sdk/src/machines/terminals.ts#L945-L964) - `close`, which kills the group on pipes and only the shell under a pty"
  - "[code://packages/sdk/src/types/terminals.ts#L263-L271](../../../../packages/sdk/src/types/terminals.ts#L263-L271) - `Pty`, the port a pseudoterminal is handed in through"
  - "[code://packages/server/src/pty.ts](../../../../packages/server/src/pty.ts) - the Bun pseudoterminal, and `node-pty` on Node, both of which know their pid"
  - "[code://packages/agent-acp/src/install.ts#L39-L48](../../../../packages/agent-acp/src/install.ts#L39-L48) - `endTree`, what the install's limit does today"
---

## Objective

A host terminal can be ended with every process in its group, at once, under a pty as on pipes. The install's limit uses it, so the limit still ends the whole process tree once the line runs in a terminal.

## Files

- `UPDATE: packages/sdk/src/types/terminals.ts:263-271` - `Pty` gains an optional `pid`; `Terminal` gains an optional `end()`.
- `UPDATE: packages/sdk/src/machines/terminals.ts:945-964` - the store's terminal answers `end()`: the group by the pty's pid, else as `close` does on pipes, and `taskkill /T /F` on Windows.
- `UPDATE: packages/server/src/pty.ts` - the Bun pseudoterminal says its pid.
- `UPDATE: packages/sdk/test/pty.test.ts` - the cases below.

## Steps

1. Add `readonly pid?: number` to `Pty`, with a note that `node-pty` and Bun both have one.
2. Add `end?(): void` to `Terminal`: end the process and its group with `SIGKILL`, and let go.
3. Answer `end` in the store's terminal: under a pty with a pid, kill `-pid`; on Windows, end the tree by pid; else run `close`.
4. Make the Bun pseudoterminal answer `pid` from its subprocess.
5. Add a case that runs `sh -c 'sleep 300 & sleep 300'` on pipes and under a pty, calls `end`, and finds both sleeps gone.

## Validation

- `node tools/test-run.mjs packages/sdk/test/pty.test.ts` passes, the pty case skipped where no pty loads.
- `pnpm typecheck` passes.

## Resume

