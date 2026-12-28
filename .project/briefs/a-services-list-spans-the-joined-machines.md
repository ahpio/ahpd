---
title: A services list spans the joined machines
created: 2026-12-28
refs:
  - git://e4d502eb0 - ahpd main when the facts were checked
  - git://2d9c4e08c - the last commit that holds briefs/the-host-keeps-a-machines-services.md, whose open point 11 this brief carries
  - "[code://packages/services/src/plugin.ts#L157-L162](../../packages/services/src/plugin.ts#L157-L162) - the `service` list, with `instances: false`"
  - "[code://packages/sdk/src/nodes.ts#L92](../../packages/sdk/src/nodes.ts#L92) - `Nodes.list` answers only each node's `id`"
  - "[code://packages/server/src/commands/nodes.ts#L104-L157](../../packages/server/src/commands/nodes.ts#L104-L157) - `node list`, `add` and `rm`"
  - "[briefs/a-client-lists-the-joined-nodes.md](a-client-lists-the-joined-nodes.md) - a client lists the nodes that joined"
---

# A services list spans the joined machines

Each ahpd host keeps the services of its own machine.
A person who runs several machines wants one list of every machine's services, from the hub.

## What others do

Not researched for this brief.

## What ahpd has today

- **The `service` list has no instances.** A row is one service of this machine.
- **A node joins a hub with `ahpd join`.** The hub opens sessions on it, and `node list` answers only each node's id.
- **The hub does not read a node's lists**, so it cannot show a node's services.
- **[a-client-lists-the-joined-nodes.md](a-client-lists-the-joined-nodes.md)** is about listing the nodes themselves.

## Who writes

- **`@ahpd/services`**, the SDK's lists and nodes, and `ahpd join`.

## The change

- The hub reads a joined node's services, and the list shows each machine as an instance.

## Open points

1. **Whether one list across machines is wanted,** or a client opens each host on its own.
2. **How the hub reads a node's lists.** Through the joined connection, or a node serving its lists to the hub.
3. **Grants.** Whose grants decide what a person on the hub may do on a node's services.
