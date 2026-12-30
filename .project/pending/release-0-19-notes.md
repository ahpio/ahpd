---
title: Draft notes for ahpd 0.19
---

# Draft notes for ahpd 0.19

The rc commit moves everything under *The notes* to `docs/updates/v0_19.md`, with `title: ahpd 0.19` and the date in its front matter, and dates the section. Drafted on 2026-12-27 from #795 to #823 against `v0.18.0`. #825, #826, #829, #831 and #834 were added on 2026-12-28. [release.md](release.md#0-19-0) has what the rc needs first.

## The notes

> ## The good stuff
>
> ahpd manages the services of the machine it runs on and deploys them, and configuration over HTTP and WebSocket follows one set of rules.
>
> - [Services](#services): `@ahpd/services`, with systemd, launchd, systemd-system and process-compose kinds.
> - [Deploy](#deploy): `@ahpd/deploy`, with git, artifact and image strategies, releases and rollback.
> - [Config](#config): one writer and one read view for HTTP and WebSocket, three key classes, masked URL credentials, and the `people` switch.
> - [Vault](#vault): `ahpd vault exec` starts a program with its secrets while the daemon is stopped.
> - [Messaging](#messaging): `@ahpd/instagram`, Instagram direct messages, comments, media and insights in the same inbox as WhatsApp, and each WhatsApp and Instagram connector shows its account.
> - [Actions and approvals](#actions-and-approvals): one list of what waits for a person, action effects, an audit of action calls, scheduled tool calls and redirect sign-in.
> - [Connectors](#connectors): switches in a session, accounts a model can tell apart, and an `ahpd connector` command for each operation.
> - [Plugins and SDK](#plugins-and-sdk): verified relays and `dlg_` delegations, runtime kinds that outlive the host, operations for each row, grants narrowed to rows, secrets on list rows, `readOnly` and `rootOnly` options, and `registerListFields`.

### 0.19.0 - unreleased

#### Upgrading

- On a host with people, a plugin that acts for a person must prove it. A bot gets a standing delegation, `bot:<slug>` with only `session:create`, each time its owner saves it, so it can open its private session as its owner. A bot made before 0.19 cannot wake on its own until its owner saves it once. Deleting a bot deletes it. A machine gets a `vault:read` delegation for `computer:<id>` when its owner makes or starts it, if it reads a `user:` or `team:` secret, and loses it when it goes. See [A bot's private session](../plugins/BOTS.md#a-bot-s-private-session).
- On a host with people, a bot owned by a team or a project cannot wake into its private session, and a machine made for a session nobody is present for, such as an automation run, cannot read `user:` or `team:` secrets. Both wait for a later release.
- A plugin author whose plugin names `ahpd.actsFor` when it creates a session or relays `x-ahpd/invokeOperation` on a host with people: pass the short-lived proof the host handed you under `ahpd.actsForProof`, or a `dlg_` id under `ahpd.delegation`. A bare `ahpd.actsFor` is refused with `-32009`. `host.secret` for a `user:` or `team:` secret needs `proof` or `delegationId` in its work too. See [A plugin is a client of its own host](../plugins/PLUGINS.md#a-plugin-is-a-client-of-its-own-host).
- `"users": "<path>"` in `config.json` is deprecated. Write `"people": { "enabled": true, "file": "<path>" }` instead; `ahpd configure` and `ahpd doctor` rewrite it for you. The old key still works, but a file with both `users` and `people` does not load. `ahpd config set users` is refused and names `people`. `--users <file>` still works. See [Users](../server/USERS.md#turn-it-on).
- `withoutConnectionToken: true` with people on is now refused at start, in `ahpd config set`, and over HTTP and WebSocket. If your file has both, remove `withoutConnectionToken` and use `connectionTokenFile`, or add a person first.
- Remote config writes follow three key classes:
  - `connectionToken`, `connectionTokenFile` and `withoutConnectionToken` are refused over HTTP and WebSocket for everyone, root included. Remote reads leave them out.
  - `people`, `mcpServers`, `paths`, `wire`, `host`, `port`, `httpApi`, `modelApi`, `routes`, `rootOwner`, `shellEnv`, the policy and guardrail keys, and the other root-only keys change only with the deployment token, the local CLI or the file. A person who held `config:write` or `config:change` and changed these over HTTP or WebSocket is now refused. Use the deployment token or `ahpd config set` on the machine.

  See [Set a key from the terminal](../server/CONFIGURE.md#set-a-key-from-the-terminal).
- `GET /config` needs `config:read` where it needed `config:write`, and returns the same view as WebSocket root state. It masks `mcpServers` env and headers and `shellEnv` values as `<set>`. It replaces the user and password in the URLs of `pluginMarketplaces`, `mcpServers.<name>.url` and `issuer` with `<set>`, root included. A client that writes such a value back as it read it keeps the stored credentials. A `<set>@` URL on another host, port or scheme is refused. Local `ahpd config` still prints everything.
- A plugin author with a `class: 'runtime'` kind: `start(row, process)` and `stop(row)` are gone. Give `state(row)`, and `states(rows, instance)` if you can read many rows at once. Handle `start` and `stop` in `invoke`, and return when the command finishes. The host no longer stops running rows when it closes; set `stopOnClose: true` to keep that.
- A plugin author with an instance list whose kind has any instance owned by a person or a team: a `create` from a caller other than root now needs `rowKey(input)` on the kind. Without it the create is refused.
- A plugin author whose kind marks schema fields `secret: true` on a list: the host now moves those values into the vault before `invoke` runs, and the kind gets `{ "$secret": "<name>" }`. A `{ "$secret" }` or `{ "fromEnv" }` reference in a field that is not a secret is refused.
- A plugin author whose kind reports `origin.row` on a process: give the full row key, `<instance>/<id>` on a list with instances and `<id>` otherwise. A malformed key logs a warning, and only an unnarrowed `<list>:get` grant sees the process.
- `users_changed` also fires when something outside the daemon edits `users.tokens.json` or `users.delegations.json`.
- A connector action called with no session, as a flow calls one, now asks its owner where a session would ask. It waits on the approvals list. `sessionlessActionAsks: "run"` in `config.json` keeps the 0.18 behaviour, and `refuse` refuses it.
- A connector action that says `effect: 'destructive'`, such as deleting a post, asks every time with Allow Once and Skip. A session's Allow All does not answer it. Root lets one run as any other tool by naming it `true` in `eligibleForAutoApproval`.
- WhatsApp's `files` option is `session` by default: `send_file`, `upload_media` and `download_media` reach only the calling session's attachments. Set `folders` or `any` to keep a wider reach.
- WhatsApp's `token`, `appSecret` and `verifyToken` move into the vault when a connector opens, and its record keeps `{ "$secret": "<name>" }`. A value that could not move reads as `<set>`.
- `simulate_inbound` of WhatsApp and Instagram runs only on a connector in `simulate` mode, and a live connector does not offer it.
- A connector's or an agent's view has two surfaces, `main` and `webhook`. WhatsApp's Webhook activity moved from `main` to `webhook`, and `main` now shows the account.
- Writing `_meta.ahpd.call` into an automation through `automation/createRequested` or `automation/updateRequested` needs `mcp:call`. Only the automation's owner may change the call.
- Every built-in role holds the new grants `audit:self` and `approval:answer`.
- A session's connectors are on by default: a new person's session gets the action tools of every connector its owner may read. Set `sessionDefault: "off"` on a connector to leave it off until someone switches it on.
- A connector operation id is now `connector/<verb>`, and `put` is split into `connector/create` and `connector/update`.
- `advancedTools` and `--advanced-tools` still turn the computer tools on in 0.19. The 0.18 notes said 0.19 would drop them; that moved to 0.20. Write the plugin option `tools` of `@ahpd/computer` instead.

#### Services

- `@ahpd/services` is new. It keeps the services of the machine in one list, `x-ahpd-services://`, with the same record for every supervisor. Each row shows its live status, health and drift. The plugin writes every change to a `changes.jsonl` change log with mode `0600`.
- Grants are split by risk: `service:get`, `service:logs`, `service:control`, `service:configure`, `service:command` and `service:action`. `service:command` changes what runs, so it is apart from the rest.
- `remoteCommands` is `false` by default and is set only in `config.json`. While it is `false`, nobody changes a command remotely, root included. You edit the unit file on disk, and an `accept` under `service:command` adopts the change.
- `allowedUsers` is set only in `config.json`. Until it names ahpd's own OS user, the plugin does not create, start or adopt services or run their actions. Stopping a service still works.
- A service's `env` holds secrets that go to the vault. `plainEnv` lists the names that may hold plain values. A program gets its secrets through `ahpd vault exec service:<name>`, so unit files hold no secret values.
- `systemd` runs `systemd --user` units and is the default on Linux. `launchd` runs LaunchAgents and is the default on macOS. A launchd edit sets `pendingApply` on a loaded service, and `apply` or `restart` loads it.
- `systemd-system` runs units as dedicated non-root OS users and is opt-in. It needs systemd 247 or later, a root-owned helper, `/etc/ahpd/systemd-helper.conf` and one `sudoers` line. Secrets reach the app as `LoadCredential=` files, read from `$CREDENTIALS_DIRECTORY`.
- `process-compose` is opt-in. It needs process-compose 1.124.0 or later and talks to it over a Unix socket only. An older version, or a running project whose files differ from `baseFiles` and `file`, puts the kind in watch-only mode. Start each new service before you create the next.
- Agent tools: `service_list`, `service_get`, `service_logs`, `service_control`, `service_actions` and `service_action` are on by default. `service_configure`, `service_set_command`, `service_create` and `service_remove` are opt-in. The `tools` option changes this and only root may set it.

#### Deploy

- `@ahpd/deploy` is new. It adds `<kind>/deploy` to the service kinds and keeps the history in two lists, `x-ahpd-deployments://` and `x-ahpd-releases://`, with one instance per service. It does rollback, pinning and pruning, and keeps `current`, `previous`, pinned releases and the `keep` newest.
- What a deploy runs comes from the service's `deploy` declaration, never from the call. The steps run without a shell and in their own process group. Their output goes to a `deploy.log` with mode `0600`. `allowedUsers` must name ahpd's OS user, as in `@ahpd/services`.
- The `git` and `artifact` strategies are on by default. `git.allowedRepos` and `artifact.allowedSources` refuse everything while they are empty. A repository path with `..`, `.` or encoded separators is refused. Artifacts are HTTPS only and need a SHA-256.
- The `image` strategy is opt-in: add `"image"` to `strategies` and list full `registry/path` prefixes in `image.allowedImages`. It tags each release locally as `ahpd-deploy/<service>:<releaseId>`, points `:current` at it and restarts the service, with no edit to the unit. It refuses a rootful Docker or Podman daemon unless `image.allowRootfulDaemon` is set in `config.json`. Every pull uses a fresh credentials folder. A rollback does not contact the registry.
- A service row shows `deployed` and `deploying`, read only and updated live while a deploy runs.
- Agent tools: `deploy_list` and `deploy_releases` are on by default. `deploy_run`, `deploy_rollback` and `deploy_pin` are opt-in.

#### Config

- `GET /config`, `POST /config/set`, `POST /config/unset` and WebSocket `root/configChanged` share one writer and one read view. A setting that applies live now applies live over HTTP too. Every key is `config:change`, `root-only` or `file-only`, and a key with no class is treated as `file-only`. See [Set a key from the terminal](../server/CONFIGURE.md#set-a-key-from-the-terminal).
- A client that is not root sees root-only keys and `rootOnly` plugin options as read only.
- WebSocket now refuses a `file-only` key. It used to send the key back as accepted and not save it.
- `people` turns the people directory on and off. `file` defaults to `users.json` beside `config.json`. With people on and nobody added, only the deployment token connects, and the start and `ahpd status` say so. Turning people off remotely returns a warning that everyone loses access at the next restart.
- `ahpd configure` asks "Manage people on this host?" before "Add a person now?".
- Root state carries `ahpd.people` with `enabled`, and with `empty` for root or a holder of `user:read`.
- The `mcpServers` description warns never to put a secret in `args`.

#### Vault

- `ahpd vault exec <label> [--env KEY=<secret> ...] [--clear-env] -- <program> [args...]` starts a program with secrets in its environment, never in its arguments. It needs no running daemon and no shell, and passes on the program's exit code. It is CLI only.
- `ahpd vault bind`, `unbind` and `bindings` say which secrets a label may read. They are kept in `vault.bindings.json` with mode `0600`, and work from the CLI and over HTTP.
- A label `<list>:<row>` may read its own `host:<list>/<row>/<VAR>` secrets with no binding. `ahpd vault bindings` lists them as implied. Connector, agent and tunnel secrets, and shared secrets, still need a binding.
- With a vault plugin enabled, `vault exec` loads only that plugin, and the plugin's manifest must set `offlineVault: true`. See [Running a program with vault secrets](../server/VAULT.md#running-a-program-with-vault-secrets).

#### Messaging

- `@ahpd/instagram` is new. An Instagram professional account is a connector, on Instagram Login, Facebook Login or Unified Login. Direct messages land in the messaging inbox beside WhatsApp, and a flow, a bot or a person answers them. Comments, mentions, media publishing, insights and live comments are actions. See [Instagram](../plugins/instagram.md).
- Instagram Login and Facebook Login have not been checked live against Meta yet; Unified Login has.
- A platform with a 24-hour window and no templates, such as Instagram, refuses `message_template` with `unsupported` and a reply outside the window with `window_closed`. A question with choices goes out as quick replies where the platform draws them.
- A reply the business sends from the vendor's own app comes back as an echo from `app:<platform>`. It can take the conversation from its flow or its bot.
- Each WhatsApp and Instagram connector shows an Account view on its `main` surface: the picture, the name and what Meta says of the account. The picture is served as a resource, `whatsapp-picture://` or `instagram-picture://`, up to 256 KiB, which any signed-in person may read.
- A view's `Image` takes a resource URI as well as an http(s) or `data:` URL, never `file:`. A client reads it with `resourceRead` and draws only a PNG, JPEG, GIF or WebP.
- The SDK exports four helpers for messaging plugins: a path kept inside a folder, a signature check, a store of seen ids and a call counter.
- A message in the inbox has a raw view: what its platform exchanged for it, such as Meta's webhook entry and its ids. `x-ahpd/messaging/raw` reads it for whoever may read the conversation. WhatsApp and Instagram hand the entry of each message, echo, reaction and status, and the answer to each send. The `raw` option of `@ahpd/messaging` says what is kept: `keep` (`all`, `incoming` or `off`), `maxBytes` (16 KiB, and a larger payload is kept cut) and `maxAgeDays`. No token or request header is kept. See [Messaging](../plugins/messaging.md).

#### Actions and approvals

- One list holds every call and question on the host that waits for a person. That is a session's confirmations and questions, and a flow's, a plugin's or a scheduled call that asks. `x-ahpd/approvals/list` and `x-ahpd/approvals/answer` serve it, and the first answer from anywhere wins. A person answers their own items with `approval:answer`; an item the host or a plugin owns is answered by a holder of `*:*`.
- Each approval notice names the connector as well as the tool, such as `Approval: send_message · @shop`. It is the connector's account, else its title, else its id. The `approval` event and the items of `x-ahpd/approvals/list` carry it as `connectorLabel`.
- A flow's call that asks waits silently, and the contact gets nothing until it is answered.
- A holder of `*:*` may watch the items the host or a plugin owns. Each person turns it on with `x-ahpd/push/settings` `{ "watch": true }`, and it is off by default. Their phones and browsers then get each such item's notice once, which says whose item it is: `Waiting for an answer (host).` or `(plugin <name>)`. The plugin checks `*:*` again at each notice. In ahpw the palette offers the switch to a person who may watch. See [Watching the host's approvals](../plugins/push.md#watching-the-host-s-approvals).
- An adapter's `action` capability may say `effect: 'read'`, `'write'` or `'destructive'`, which becomes the tool's hints.
- An adapter's `actions(connector)` says which actions one connector runs, and the host offers and runs only those.
- The host keeps an audit record of each connector action call. `x-ahpd/audit/list` reads every record under `audit:all`, and a person's own acts, their bots' and their scheduled calls' under `audit:self`.
- `schedule_tool_call` runs a tool at a time or on a cron schedule with no session, as the automation store's own kind. It runs, asks or fails by the owner's and the host's rules.
- An adapter's `signIn` may have `flow: 'redirect'`, the OAuth 2.0 authorization code flow with PKCE. `/plugins/connectors/callback` is always served, takes a state once within ten minutes, and refuses a browser signed in as another person. The host refreshes a redirect token before it expires.

#### Connectors

- A session lists each connector its owner may read in its `customizations`, as an MCP server with a switch. Only a connector that runs at least one action is listed. On binds the connector and offers its action tools; off takes them away, while the session runs too. A switch holds for the session, its folder or every session. Bots, webhooks and flows keep their own bindings. See [A session switches its connectors](../plugins/PLUGINS.md).
- `connectorSwitchNotes`, `false` by default, tells the agent in one line when a connector is switched on or off.
- A connector's path opens its settings file in a client. It is JSON in the shape `ahpd connector --from-file` takes, each secret as its `$secret` reference. Only a person who may read the connector reads it. A save of the file is the connector's `connector/update`, so only a person who may update the connector saves it. The file is the whole record, so a field deleted from it is cleared, and a required one is refused. A save refuses a secret's value, and a change of the id or the adapter. `connector/update` takes a `$secret` reference that both the person and the connector's owner may read in the vault. A host connector takes a `host:` secret alone. `--replace` makes an update clear what it is not sent. VS Code's Edit Configuration finds the connector in the file. A client such as VS Code lists a connector's tools over the session's `mcp://` channel and may call them. The channel says `notifications/tools/list_changed` when those tools move, such as on a plugin reload. A session that is not running serves them too. A call needs `mcp:call`, asks where the agent's call would ask, runs as the caller, and is audited with `via: channel`. `connectorCallNotes`, `false` by default, tells the agent the tool a person called. See [A client reads a connector and calls its tools](../plugins/PLUGINS.md#a-client-reads-a-connector-and-calls-its-tools).
- A connector's check may name its account: WhatsApp's is its number and verified name, Instagram's is `@username`. The account shows on the switch, and the model reads it in each action tool's `connector` choice, with the connector's title and state.
- `list_connectors` is a new read-only tool, offered to a session that binds a connector. It lists each one with its alias, title, adapter, account, state and tools.
- After a restart, a session that has not run lists the MCP servers it will be handed, the GitHub server among them, as stopped. Its backend's own list replaces them once it runs.
- `ahpd connector` has a command for each connector operation, at the terminal and under `/api/connector/`. `create` and `update` take `--from-file` with JSON or YAML, `--set KEY=VALUE` and `--secret FIELD`. `signin` is offered only for an adapter that signs in.
- Each connector row has its own Edit and Sign in operations. `x-ahpd/operationForm` answers one operation's form for its caller.

#### Agents

- A model in `@ahpd/agent-claude`'s list says `supportsVision`: the CLI's own models take an image, and a fetched model takes one when its endpoint says so.

#### Plugins and SDK

- `invoke`, `start` and `stop` of a list kind, and an operation added with `registerOperation`, get a `caller` as their last argument. It is a frozen `OperationCaller` with the owner, roles, memberships and `can`, and with the actor, subject, delegation and proof of a relay. A process records `startedBy`.
- Standing delegations live in `users.delegations.json` with mode `0600`. They have `dlg_` ids and are managed with `x-ahpd/delegations/list`, `add` and `remove`. What one allows is the intersection of its grants and the owner's current grants. See [A plugin is a client of its own host](../plugins/PLUGINS.md#a-plugin-is-a-client-of-its-own-host).
- A list kind is `data` or `runtime`. A runtime row shows a live `status`, the host offers `start` and `stop` under `controlGrant`, which is `<list>:put` by default, and a change of status raises `runtime_state_changed`. The host never starts a row by itself.
- `rowOperations(row)` gives a row operations of its own. Each needs its own `<list>:<operation>` grant.
- A grant on a plugin's list may be narrowed to rows, `<subject>:<operation>:<pattern>`, such as `service:control:web*`. The host enforces it on snapshots, live updates, reads, operations and processes. A token, role or delegation cannot widen it. See [Narrowing a grant to rows](../sdk/USERS.md#narrowing-a-grant-to-rows).
- A list kind's secrets are kept by the host: fields marked `secret: true`, or paths from `secretPaths(record)`. `mayReference` lets a row name a shared secret, and `host.vaultBindingAllows` reads the bindings of the plugin's own lists.
- An option marked `readOnly: true` in `optionsSchema` changes only in `config.json`. One marked `rootOnly: true` changes only with the deployment token or the local CLI. Both are checked on every write path, also for a disabled plugin. See [Marking a read-only option](../plugins/PLUGINS.md#marking-a-read-only-option) and [Marking a root-only option](../plugins/PLUGINS.md#marking-a-root-only-option).
- `registerListFields` adds read-only live fields to another plugin's list when that list sets `acceptsFields: true`. The contract key is `listFields`.
- Live list updates now filter each reader's rows the way snapshots do.

## Claims to check before the rc

- #829: VS Code drawing the connector switches on its MCP Servers page is read from its code, not seen live. See [connector-switch-checks.md](connector-switch-checks.md).
- VS Code listing a connector's tools over its `mcp://` channel is read from its code, not seen live. So is a save of its settings file. See [connector-mcp-channel-checks.md](connector-mcp-channel-checks.md).

- The rc commit raises each heading here by one level: `### 0.19.0` becomes `## 0.19.0`, and each `####` becomes `###`.
- #815: `GET /config` needed `config:write` in 0.18, as `declareConfig` at `v0.18.0` says (checked on 2026-12-27). That a non-root WebSocket write of `paths`, `port`, `host`, `httpApi`, `modelApi`, `routes`, `rootOwner`, `wire` and `mcpServers` worked in 0.18 is still not checked on a running 0.18.
- #798 and #808 are checked (2026-12-27). 0.18's `checkListKind` took `class: 'runtime'` with `start` and `stop`, so the runtime item is a change. `secret: true` was a schema keyword in 0.18, so the list secret item stands.
- The services and deploy items hold only once the two packages' placeholders and trusted publishers exist, as [release.md](release.md#0-19-0) says.
- The bot and computer delegations are built (#825), and the notes say them.
