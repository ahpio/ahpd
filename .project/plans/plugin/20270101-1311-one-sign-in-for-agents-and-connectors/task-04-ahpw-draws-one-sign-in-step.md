---
title: ahpw draws an agent's sign-in with the connectors' step
status: todo
depends: [02]
layer: "ahpw"
refs:
  - file:///github/ahpw/src/resources/connectors/SignInStep.tsx - the step to reuse
---

## Objective

The agent page shows the connectors' sign-in step, and it reads the state again after a reload.

## Files

- `UPDATE: /github/ahpw/src/resources/agents/Page.tsx` - draw the step in place of the box.
- `DELETE: /github/ahpw/src/resources/agents/SignIn.tsx` - the second way.
- `UPDATE: /github/ahpw/src/bridges/agents.ts` - the calls for the new commands.

## Steps

1. Read the step's props and the agents bridge.
2. Call `signin` on load when the row says a sign-in waits.
3. Draw the step and remove the box.
4. Update the tests and the strings.

## Validation

- `npx vitest run` in ahpw passes.
- An F5 shows the same code by hand.

## Resume

