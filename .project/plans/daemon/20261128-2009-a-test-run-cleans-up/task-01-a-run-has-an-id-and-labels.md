---
title: A run has an id and labels
status: todo
depends: []
layer: "tools, computer"
refs:
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the setup"
---

## Objective

Every process a run starts carries its id, and every Docker object a test makes carries its label.

## Files

- `UPDATE: tools/test-tmpdir.ts` - sets `AHPD_TEST_RUN` to a new id.
- `UPDATE: packages/computer/src/environments.ts:255-260` - adds the run label when `AHPD_TEST_RUN` is set.
- `UPDATE: packages/computer/test/computer-git-fetch.test.ts` - its containers carry the label.

## Steps

1. Set `AHPD_TEST_RUN` in `globalSetup` before any worker starts.
2. Add `--label ahpd.test-run=<id>` to each container and volume while the variable exists.
3. Write a test that a machine made in a run carries the label.

## Validation

- A computer test reads the label on its container.
- The computer suite passes.

## Resume

