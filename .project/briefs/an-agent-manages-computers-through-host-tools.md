---
title: An agent manages computers through host tools
created: 2026-12-03
refs:
  - git://af6f59fd1 - the commit of this repository the facts were checked at
  - "[code://packages/computer/src/provider.ts#L560-L600](../../packages/computer/src/provider.ts#L560-L600) - `computerMethods`: `x-ahpd/computers/create`, `start`, `stop`, `restart` and `remove`, served to a client"
  - "[code://packages/computer/src/plugin.ts#L1781-L1784](../../packages/computer/src/plugin.ts#L1781-L1784) - the `computer:` resource provider and the methods, registered"
  - "[code://packages/computer/src/tools.ts#L79-L96](../../packages/computer/src/tools.ts#L79-L96) - `request_disposable_computer`, an agent's own machine, with `advancedPermission: true`"
  - "[code://packages/computer/src/tools.ts#L142-L153](../../packages/computer/src/tools.ts#L142-L153) - `release_computer`, with `advancedPermission: true`"
  - "[code://packages/computer/src/tools.ts#L176-L190](../../packages/computer/src/tools.ts#L176-L190) - `run_in_computer`, with `advancedPermission: true`"
  - "[code://packages/sdk/src/tools/session.ts#L815](../../packages/sdk/src/tools/session.ts#L815) - a sessionless host tool, the kind `/mcp` serves to a caller with no session"
  - https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/devContainerAgentHostService.ts - VS Code's dev container host, which a client drives and no agent tool reaches
---

# An agent manages computers through host tools

Softov wants an agent to make, list, use and remove computers on a host through host tools, as a person does through a client. The reviewer that builds and checks plans works through the host's MCP tools. On 2026-12-03 it could not make a computer to reproduce a failure of a shared machine, nor list the machines a host runs. Softov's words: "you can create computer onto this host if you have tools. If no tools, you could notate the brief to have tools to manage computers."

## What others do

VS Code's agent host starts a dev container from the client: the window asks, and its dev container host builds and enters it. No agent tool in VS Code makes, lists or removes a container.

## What ahpd has today

- A client manages a computer through five methods: `x-ahpd/computers/create`, `start`, `stop`, `restart` and `remove`, with the grants `computer:put` and `computer:delete`, in [`code://packages/computer/src/provider.ts`](../../packages/computer/src/provider.ts#L560-L600).
- A computer is also a `computer:` resource, written to make one and deleted to remove it, in [`code://packages/computer/src/plugin.ts`](../../packages/computer/src/plugin.ts#L1781-L1784).
- An agent has three tools, each about its own session's machine: `request_disposable_computer`, `release_computer` and `run_in_computer`, in [`code://packages/computer/src/tools.ts`](../../packages/computer/src/tools.ts#L79-L190).
- Each of the three declares `advancedPermission: true`, so a host offers it only with `advancedTools` on. The dev daemon of 2026-12-03 has it off.
- No tool lists a host's computers, reads one's state or log, or removes one that is not the caller's own session's.
- No computer tool is sessionless, so `/mcp` serves none to a caller with no session, such as the reviewer's MCP client.

## Who writes

- `packages/computer/src/tools.ts`: the computer plugin's tools, written by plans in the `container` and `plugin` domains. The change adds tools beside the three and does not change them.
- `packages/computer/src/provider.ts`: the methods the new tools would call. The change reuses them and does not change their grants.
- The read census in `packages/sdk/test/users-read-census.test.ts`, when a tool reads `options.users`.

## The change

- The computer plugin offers host tools that list a host's computers and read one's state and sessions.
- Its host tools also make one from a manifest, start, stop and remove one, and run a command in one.
- Each tool asks the grant the matching method asks: `computer:put` to make, start or stop, `computer:delete` to remove, and a read grant to list.
- A person reaches the computers they own, their team's and the host's, as `usable` in `tools.ts` already decides for the three tools.
- The tools are sessionless, so `/mcp` serves them to a caller with no session.
- The computer plugin's own option turns its tools on, such as `plugins: [{ "name": "@ahpd/computer", "options": { "tools": true } }]`, off by default, on Softov's answer of 2026-12-03 ("Computer plugin option"). The option names what it turns on, and no other plugin's tool rides on it.
- That option replaces the daemon key `advancedTools`, the flag `--advanced-tools` and the mark `HostTool.advancedPermission`, which only the computer plugin's three tools carry today.

## Open points

1. Whether listing and reading a computer need the plugin's `tools` option too, or only making and removing one.
2. Which read grant lists computers: `computer:get`, or the `computer:list` the scheme would derive.
3. Whether a tool reads a machine's own log, which the runtime does not keep today.
4. Whether `advancedTools` is read for one release as the old name of the plugin option, or goes at once.
