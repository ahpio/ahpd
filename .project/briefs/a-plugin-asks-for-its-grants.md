---
title: A plugin asks for its grants, and a person allows them in the client
created: 2026-11-14
refs:
  - git://5d00af072 - the commit of ahpd the facts were checked at, on 2026-12-03
  - git://9b15ce74a - the commit the first version of this brief was checked at
  - plans/host/20261129-0131-a-manifest-declares-its-grants/implemented.md - built the manifest's `grants` and `callerGrants`, and the install's consent
  - "[code://packages/server/src/plugins.ts#L557-L567](../../packages/server/src/plugins.ts#L557-L567) - the manifest the loader reads holds `grants` and `callerGrants`"
  - "[code://packages/server/src/plugins.ts#L877-L893](../../packages/server/src/plugins.ts#L877-L893) - `manifestFields`, the manifest a client is sent: `callerGrants`, and no `grants`"
  - "[code://packages/server/src/plugins.ts#L1696-L1703](../../packages/server/src/plugins.ts#L1696-L1703) - the grants the manifest asks for and the entry does not hold, said as one line of text"
  - "[code://packages/server/src/pluginschannel.ts#L276-L336](../../packages/server/src/pluginschannel.ts#L276-L336) - a plugin row: its `spec` with the entry's `grants`, its `manifest`, its alerts"
  - "[code://packages/server/src/pluginschannel.ts#L451-L902](../../packages/server/src/pluginschannel.ts#L451-L902) - the plugins channel's methods. None of them writes grants"
  - "[code://packages/server/src/install.ts#L865-L880](../../packages/server/src/install.ts#L865-L880) - the install prints what a manifest asks for, and writes it only on `--grant` or a yes"
  - "[code://packages/sdk/src/host/root.ts#L59-L64](../../packages/sdk/src/host/root.ts#L59-L64) - `AdvertisedGrant`, one subject of the root's `ahpd.grants`: words for the subject, names for its operations"
  - "[code://packages/webhook/package.json#L77](../../packages/webhook/package.json#L77) - the webhook manifest asks for six grants"
  - "[code://docs/plugins/WEBHOOKS.md#L323](../../docs/plugins/WEBHOOKS.md#L323) - the webhook entry in the docs, with four grants that differ from the manifest's"
  - "[code://docs/plugins/PLUGINS.md#L2073](../../docs/plugins/PLUGINS.md#L2073) - a plugin entry with `grants`, and the paragraph after it: none is the default"
  - "[code://packages/server/src/rootconfig.ts#L30-L38](../../packages/server/src/rootconfig.ts#L30-L38) - `DAEMON_KEYS`, the keys a client may edit, and why the others are left out"
  - "[code://packages/server/src/commands/options.ts#L1077](../../packages/server/src/commands/options.ts#L1077) - `configSchema`, every key the daemon takes"
  - file:///github/ahpw/src/resources/plugins/PermissionsList.tsx - ahpw's plugin page draws the entry's `grants` and the manifest's `callerGrants`, uncommitted on 2026-12-03
---

# A plugin asks for its grants, and a person allows them in the client

Softov's goal: a person who has never seen a JSON file can install a plugin and use it.
The manifest now says which grants a plugin asks for, and `ahpd plugin install --grant` writes them.
A client still cannot see that list, and cannot write it.
On 2026-12-03 the webhook plugin page in ahpw showed the gap only as the text of an alert.

## What ahpd has now

- A manifest declares `grants`, what the plugin's own connection asks for. It also declares `callerGrants`, what a role must hold to use what the plugin serves.
- An entry in `config.json` holds the `grants` a person consented to. A manifest never grants itself.
- `ahpd plugin install` prints both lists, and writes `grants` into the entry only with `--grant` or a yes at a terminal. A served install asks nothing and writes no grants.
- On a host with no users directory, an entry with no `grants` gets the manifest's list. An entry that names `grants` is held to its own list on any host.
- A loaded plugin whose entry lacks a grant its manifest asks for still runs. The loader adds one alert: "its manifest asks for session:create, ..., which its entry does not grant; run ahpd plugin install --grant ...".
- A plugin row carries `spec`, with the entry's `grants`, and `manifest`. `withoutSpecSecrets` keeps `grants`.
- The row's `manifest` comes from `manifestFields`. It carries `callerGrants` and leaves out `grants`, so a client sees what the plugin asks for only inside the alert's text.
- The plugins channel can enable, disable, install, remove, write, configure, apply, reload and update a plugin. No method of it writes `grants`.
- The root's `ahpd.grants` names each subject with a title and a description, and each operation by its name only. It has no words for one operation, such as "Send messages in your sessions".
- The webhook manifest asks for `session:create`, `session:write`, `session:state`, `chat:create`, `chat:turns` and `chat:send`. `WEBHOOKS.md` shows an entry with `session:read`, `session:create`, `session:write` and `chat:create`.

## What ahpw has now

- The plugin page's *Features* tab draws *Permissions*: the entry's `grants` and the manifest's `callerGrants`, by subject, with the subject's title from `ahpd.grants`.
- It cannot draw what the plugin asks for, or which of those the entry lacks, because the row does not carry them.
- It has no button to grant, because no method writes them.

## Answers

| Question | Answer | Date |
| --- | --- | --- |
| The manifest key | `grants`, as beorn's fork has it. The 2026-11-14 answer, `asks`, was replaced by [host/20261129-0131](../plans/host/20261129-0131-a-manifest-declares-its-grants/plan.md) | 2026-11-29 |
| Where to start | The plugin grants, before the other settings | 2026-11-14 |
| One "Allow" or one for each grant | One "Allow" for every grant the plugin asks for | 2026-11-14 |
| What the plan covers | Plugin grants only. The feature keys wait for a later plan | 2026-11-14 |
| An agent of a plugin that cannot work | Not offered. A plugin that lacks a grant it asks for shows an alarm and does not run. Not built: the webhook runs with the alert | 2026-11-14 |

## The change

1. **The row says what the plugin asks for.** `manifestFields` sends the manifest's `grants`, as it sends `callerGrants`. beorn's fork, git://33683afcd, puts them in `PluginManifest` too.
2. **The row says what is missing.** A row lists the grants its entry lacks, such as `ungranted: string[]`, beside the alert. A client then needs no copy of `holds`.
3. **A person allows them in the client.** A method `x-ahpd/plugins/grant` takes `{ id }`. It writes the manifest's grants into the entry and reloads the plugin. It answers `{ id, grants, restart }`.
4. **Only a person who may install can allow.** The method needs `plugin:install`. A grant widens what the plugin's code may do, as an install does.
5. **A client shows the request.** ahpw draws "Asks for" on the plugin page and marks each grant the entry lacks. One "Allow" lists every grant before it writes.

## Open points

- Whether "Allow" writes only the missing grants, or the whole list the manifest asks for. The install writes only what the entry does not hold yet.
- Whether a person can take a grant back from the client, with a method that removes grants from the entry.
- Plain words for one operation need a field in `ahpd.grants`, or in the subject's `describe`. Until then a client shows the subject's title and the operation's name.
- Whether a plugin that lacks a grant should stop running, as the 2026-11-14 answer says, or keep running with the alert, as it does now.
- `WEBHOOKS.md` disagrees with the webhook manifest, and needs the manifest's six grants.
- How other projects ask for permissions, such as browser extensions, is not researched yet.

## Who writes

- Another session has uncommitted changes in this checkout, among them `docs/plugins/PLUGINS.md`. This brief touches no file it changed.
- ahpw's *Permissions* section reads `spec.grants` and `manifest.callerGrants` today. Change 1 adds a field and breaks nothing there.

## Other settings only the file can hold

The daemon takes 69 top-level keys. A client may edit 23 of them, which `DAEMON_KEYS` names. The other 46 are in the file only. They fall in three groups.

### Who may reach the host, left out of a client on purpose

`rootconfig.ts` says why: "a form that could change them would be a form that could take the door off its hinges".

`users`, `connectionToken`, `connectionTokenFile`, `withoutConnectionToken`, `resource`, `origins`, `tunnelHosts`, `issuer`, `issuerVerify`, `requireIssuer`, `tokensPerPerson`.

### Features a person turns on, with no control in a client

| Key | What it turns on |
| --- | --- |
| `plugins[].grants` | What a plugin may do, this brief |
| `policies` | Whether the policies about agents, models and computers are enforced. [the-policy-check-is-a-server-setting.md](the-policy-check-is-a-server-setting.md) is about it |
| `mcpTools` | What `/mcp` serves to a person's MCP client. The default, `none`, answers 404 |
| `automations`, `unownedAutomations` | Where automations are kept, and what an automation with no owner wakes on |
| `sessions`, `usage` | Where a session's settings go, and how a turn is written down |
| `worktreesRoot` | Where session worktrees go |
| `service` | The service that holds the daemon |
| `shellEnv`, `terminalAutoApproveDefaults`, `commandParser` | The shells' environment, and how their commands are approved |
| `managedSettingsPermissions`, `managedSettingsSandbox`, `eligibleForAutoApproval`, `managedRules` | The rules every session is held to. VS Code keeps these in managed settings, which an administrator writes |
| `sleepAfterMinutes`, `sessionResidencyLimit` | How long a session stays loaded, and how many at most |

### Tuning, which a person does not need

`zshFolder`, `pluginEntryOutside`, `iconLimitBytes`, `iconTimeoutMs`, `readyTimeoutMs`, `stopWaitMs`, `rootConfigWrite`, `daemonRecord`, `onPath`, `clientToolTimeoutMs`, `clientToolCallDisconnectTimeoutMs`, `deltaWindowMs`, `attachmentFetchLimitBytes`, `toolResultResourceLimitBytes`, `logLevel`, `logTime`, `nodeRestart`.

### Not counted here

- The fields of a plugin's own options, which the plugins channel writes.
- Files a person writes beside the configuration, such as a bot's `bot.md` or an agent preset in `agents/`. Their fields that no client form shows are a survey of their own.
