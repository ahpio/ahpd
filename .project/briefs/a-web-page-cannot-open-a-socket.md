---
title: A web page cannot open a socket
created: 2026-10-31
refs:
  - git://da2af9b01 - the commit of ahpd the facts were checked at
  - git://9f04a0193e28 - the commit of VS Code the facts were checked at
  - git://f51fbcb - the commit of ahpw the facts were checked at
  - git://999769418 - beorn's fork refuses a handshake whose `Origin` this host does not serve, before the token
  - git://e4e77eedc - beorn's fork drops `access-control-allow-origin` from the plain answers of the WebSocket port
  - git://4b6e73552 - beorn's fork stops a start that has no token, token file or users file, on loopback too
  - "[code://packages/sdk/src/listen.ts#L166-L201](../../packages/sdk/src/listen.ts#L166-L201) - `doorOf`, which admits every upgrade when there is no token and never reads `Origin`"
  - "[code://packages/sdk/src/listen.ts#L245-L259](../../packages/sdk/src/listen.ts#L245-L259) - `PLAIN_HEADERS`, which sends `access-control-allow-origin: *` on the 401 and the 426"
  - "[code://packages/sdk/src/listen.ts#L301-L311](../../packages/sdk/src/listen.ts#L301-L311) - the Bun branch, where the upgrade is decided on a `Request`"
  - "[code://packages/sdk/src/listen.ts#L401-L408](../../packages/sdk/src/listen.ts#L401-L408) - the Deno branch, where the upgrade is decided on a `Request`"
  - "[code://packages/sdk/src/listen.ts#L487-L501](../../packages/sdk/src/listen.ts#L487-L501) - the Node branch: `verifyClient` decides the upgrade"
  - "[code://packages/sdk/src/listen.ts#L545-L551](../../packages/sdk/src/listen.ts#L545-L551) - the Node branch's socket listeners, with no `error` listener"
  - "[code://packages/sdk/src/listen.ts#L809-L814](../../packages/sdk/src/listen.ts#L809-L814) - `NodeRequest`, whose headers name `origin`"
  - "[code://packages/sdk/src/types/listen.ts#L217](../../packages/sdk/src/types/listen.ts#L217) - `DoorOptions`, which picks the token, `identify`, `root` and `join`"
  - "[code://packages/sdk/src/types/listen.ts#L245](../../packages/sdk/src/types/listen.ts#L245) - `Door`, which takes a URL and an authorization and nothing else"
  - "[code://packages/server/src/commands/options.ts#L1684-L1728](../../packages/server/src/commands/options.ts#L1684-L1728) - `secret`, which decides when the daemon runs with no token"
  - "[code://packages/server/src/commands/options.ts#L627](../../packages/server/src/commands/options.ts#L627) - the default port, 9187"
  - "[code://packages/server/src/commands/options.ts#L667-L670](../../packages/server/src/commands/options.ts#L667-L670) - `withoutConnectionToken`, which accepts any connection on any bind"
  - "[code://packages/server/src/commands/options.ts#L686-L691](../../packages/server/src/commands/options.ts#L686-L691) - `origins`, the extra origins a deployment names with `--origin`"
  - "[code://packages/server/src/commands/configure.ts#L489-L526](../../packages/server/src/commands/configure.ts#L489-L526) - `ahpd configure`, whose default answer writes a token file"
  - "[code://packages/server/src/commands/configure.ts#L740-L749](../../packages/server/src/commands/configure.ts#L740-L749) - `offerConfigure`, which asks only when there is no configuration file and a terminal"
  - "[code://packages/server/src/commands/run.ts#L142-L158](../../packages/server/src/commands/run.ts#L142-L158) - `apiOrigins`, the allow list of the HTTP API"
  - "[code://packages/server/src/commands/run.ts#L329](../../packages/server/src/commands/run.ts#L329) - every start calls `secret`, a `--stdio` start too"
  - "[code://packages/server/src/commands/run.ts#L799-L811](../../packages/server/src/commands/run.ts#L799-L811) - the `DoorOptions` the daemon builds, with no token when `secret` gives none"
  - "[code://packages/server/src/commands/run.ts#L2287-L2297](../../packages/server/src/commands/run.ts#L2287-L2297) - the daemon's `listen` call, which spreads that door and passes no origins"
  - "[code://packages/server/src/http.ts#L92-L101](../../packages/server/src/http.ts#L92-L101) - `foreign` and `originRefusal`: the `Origin` check of the HTTP API"
  - "[code://packages/server/src/http.ts#L112-L130](../../packages/server/src/http.ts#L112-L130) - `apiHandler`, which answers a foreign request under `/api` with 403"
  - "[code://packages/sdk/src/host/gate.ts#L26-L27](../../packages/sdk/src/host/gate.ts#L26-L27) - `heldToGrants`: a connection on a host with no user directory is held to no grant"
  - "[code://packages/sdk/src/host/admission.ts#L364-L375](../../packages/sdk/src/host/admission.ts#L364-L375) - `admit`, which passes every command on a host with no user directory"
  - "[code://packages/sdk/src/host/gate.ts#L50-L131](../../packages/sdk/src/host/gate.ts#L50-L131) - `NEEDS`, with `resourceWrite`, `createSession` and `createTerminal`"
  - "[code://packages/computer/src/plugin.ts#L1925](../../packages/computer/src/plugin.ts#L1925) - a nested host started with `--stdio`"
  - "[code://packages/server/src/commands/join.ts#L222](../../packages/server/src/commands/join.ts#L222) - `ahpd join` starts its host with `--stdio`"
  - "[code://docs/sdk/AUTHENTICATION.md#L34](../../docs/sdk/AUTHENTICATION.md#L34) - the docs say loopback with no token needs no secret"
  - "[code://docs/server/CONNECT.md#L43](../../docs/server/CONNECT.md#L43) - the docs tell VS Code that a loopback host with no token needs no token"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostServerMain.ts#L127-L166 - VS Code's agent host makes a random token when none is given
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostServerMain.ts#L328-L329 - the server checks a token only when there is one
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/webSocketTransport.ts#L190-L208 - `verifyClient` checks the `tkn` query and reads no `Origin`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/webSocketTransport.ts#L83 - an `error` listener on each socket
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/browser/webSocketClientTransport.ts#L178-L180 - VS Code opens its socket with the window's `WebSocket`
  - https://github.com/microsoft/agent-host-protocol/blob/1ef06429/docs/specification/transport.md#L40-L42 - AHP puts access to the endpoint in the transport handshake
  - https://www.rfc-editor.org/rfc/rfc6455#section-10.2 - RFC 6455 Origin Considerations, checked 2026-10-31
  - https://fetch.spec.whatwg.org/#origin-header - Fetch appends `Origin` to every request whose mode is `websocket`, checked 2026-10-31
  - https://developer.chrome.com/blog/local-network-access - Chrome's Local Network Access, which replaces Private Network Access and does not gate WebSockets yet, checked 2026-10-31
  - npm://ws@8.21.3 - the WebSocket server of the Node branch, which hands `origin` to `verifyClient`
  - file:///github/ahpw/cli/proxy.ts - `ahpw serve`, which checks `Origin` itself and forwards none
  - file:///github/ahpw/vite.config.ts - the ahpw dev server, whose socket proxy forwards the browser's `Origin`
  - file:///github/ahpw/src/bridges/socket.ts - `socketUrl`, the page's socket on the host that served it
---

# A web page cannot open a socket

Softov wants to close a security gap on the daemon's WebSocket port.
When ahpd runs with no connection token, `doorOf` admits every WebSocket upgrade and never reads the `Origin` header.
So any web page that the person opens can open a socket to a local ahpd and drive its sessions.
The `Origin` check exists only on the HTTP API.
The goal is that a socket from a page of another site is refused at the handshake, and that ahpd's own clients still connect.
A start with no token on loopback also stops, unless the person asks for an open host by name.

## What others do

### The standards

- RFC 6455 section 10.2: a server that takes input only from some sites SHOULD verify the `Origin` field.
  It SHOULD answer an unacceptable origin with 403 Forbidden.
- The same section says the `Origin` field protects against a script in a trusted browser.
  It does not stop a client that is not a browser.
- The Fetch standard appends `Origin` to every request whose mode is `websocket`. A browser page cannot leave it out.
- The WebSocket handshake has no CORS check. The page gets the socket when the server answers 101.
- Chrome's Local Network Access asks the person before a site reaches the local machine, from Chrome 142. It replaces Private Network Access.
- Local Network Access does not gate WebSocket connections yet, so Chrome does not block a page's socket to loopback today.

### beorn's fork

beorn found the gap and measured it on a host with no token.
A page of another site opened the socket, read `file:///etc/hostname` with `resourceRead`, and wrote a file with `resourceWrite`.
His fix has three commits.

- `git://999769418`: each of the three branches of `listen` reads `Origin` before the token. It answers an `Origin` not in the list with 403 and `@gate/ws-foreign-origin: this host does not answer a web page at <origin>`.
  - A handshake with no `Origin` passes to the token check, so a program is not changed.
  - `ListenOptions` gets `origins`, a list or a function read per request, because the port is known only after the bind.
  - With no `origins`, the list is the loopback names at the bound port, `http` and `https`.
  - The daemon passes `apiOrigins` at the bound port: the loopback names, the origin of `resource`, and each `--origin`.
- `git://e4e77eedc`: `PLAIN_HEADERS` keeps only `content-type`. The plain 401, 426 and 403 no longer send `access-control-allow-origin: *`, so a page of another site cannot read the status to find a local host.
- `git://4b6e73552`: `secret` stops a start that has no token and no users file, on loopback too, under `@gate/ahpd-network-auth`.
  - The words: "Network startup requires --connection-token, --connection-token-file, or a nonempty --users file. For local development, explicitly pass --without-connection-token."
  - A `--stdio` start is not checked.
  - A users file with no users stops the start too.
  - A users file alone is enough on any bind.

### VS Code's agent host

- The standalone server makes a random token when none is given, with the comment "secure by default". `--without-connection-token` turns it off.
- `verifyClient` checks the `tkn` query parameter and answers 403 for a bad token. It reads no `Origin`, and the file has no `Origin` check.
- With no token, the server sets no `verifyClient` and admits every upgrade.
- Each socket has an `error` listener, which closes the transport.
- So VS Code protects its socket with a token by default, not with an `Origin` check.

### The AHP spec

- Access to the endpoint is a transport concern. A server SHOULD gate it in the transport handshake, for example in the WebSocket upgrade request.
- The spec names no `Origin` rule.

## What ahpd has today

### When there is no token

The daemon has no token in these cases, from `secret` in [`code://packages/server/src/commands/options.ts#L1684-L1728`](../../packages/server/src/commands/options.ts#L1684-L1728):

| Case | Bind | Source |
|---|---|---|
| `--without-connection-token` or `withoutConnectionToken: true` | any, `0.0.0.0` too | lines 1685-1690 |
| no token key in the flags or the configuration file | loopback only: `127.0.0.1`, `::1` or `localhost` | lines 1719-1727 |

- The code says why: "Loopback needs no secret - anything reaching it is already on this machine."
- Any other bind with no token key stops the start, a bind with a users file too ([`code://packages/server/src/commands/options.ts#L1722-L1726`](../../packages/server/src/commands/options.ts#L1722-L1726)).
- `secret` does not read the users file. A loopback host with a users file and no token has no token.
- Every start calls `secret`, a `--stdio` start too ([`code://packages/server/src/commands/run.ts#L329`](../../packages/server/src/commands/run.ts#L329)). A nested host and `ahpd join` start their host with `--stdio` ([`code://packages/computer/src/plugin.ts#L1925`](../../packages/computer/src/plugin.ts#L1925), [`code://packages/server/src/commands/join.ts#L222`](../../packages/server/src/commands/join.ts#L222)).
- The default port is 9187 ([`code://packages/server/src/commands/options.ts#L627`](../../packages/server/src/commands/options.ts#L627)), so a page knows where to look.
- `ahpd configure` writes a token file when the person presses Enter ([`code://packages/server/src/commands/configure.ts#L489-L526`](../../packages/server/src/commands/configure.ts#L489-L526)).
- `ahpd run` and `ahpd start` offer `ahpd configure` only when there is no configuration file and a terminal answers ([`code://packages/server/src/commands/configure.ts#L740-L749`](../../packages/server/src/commands/configure.ts#L740-L749)).
- So the guided setup has a token. A loopback host has no token when the configuration file has no token key, when the person declines the offer, or when no terminal answers.
- The docs call that case safe: "Loopback with no token needs no secret" ([`code://docs/sdk/AUTHENTICATION.md#L34`](../../docs/sdk/AUTHENTICATION.md#L34)). They also tell VS Code that such a host needs no token ([`code://docs/server/CONNECT.md#L43`](../../docs/server/CONNECT.md#L43)).
- The size of the gap: it is not the default of the guided setup.
  It is the default of the code on loopback, and the docs present it as safe.

### What a socket with no token can do

- The daemon builds `DoorOptions` with no `token` when `secret` gives none ([`code://packages/server/src/commands/run.ts#L799-L811`](../../packages/server/src/commands/run.ts#L799-L811)), and hands it to `listen` ([`code://packages/server/src/commands/run.ts#L2287-L2297`](../../packages/server/src/commands/run.ts#L2287-L2297)).
- With no token, `doorOf` answers `{ admitted: true }`, with a principal only when a directory knows a presented token ([`code://packages/sdk/src/listen.ts#L180-L185`](../../packages/sdk/src/listen.ts#L180-L185)).
- The socket is not root: `root` is set only on the deployment's own token with a user directory.
- With no user directory, `heldToGrants` is false, and `admit` passes every command ([`code://packages/sdk/src/host/gate.ts#L26-L27`](../../packages/sdk/src/host/gate.ts#L26-L27), [`code://packages/sdk/src/host/admission.ts#L364-L365`](../../packages/sdk/src/host/admission.ts#L364-L365)).
  These include `resourceWrite`, `createSession` and `createTerminal` ([`code://packages/sdk/src/host/gate.ts#L50-L131`](../../packages/sdk/src/host/gate.ts#L50-L131)).
- With a user directory, a socket that names nobody gets `-32007` "Sign in to use this host" on each gated command ([`code://packages/sdk/src/host/admission.ts#L373-L375`](../../packages/sdk/src/host/admission.ts#L373-L375)).

### Where the upgrade is decided

`listen` has three branches, and each one decides the upgrade before the socket exists:

| Branch | Where | `Origin` reachable |
|---|---|---|
| Bun | `fetch`, on a `Request` ([`code://packages/sdk/src/listen.ts#L301-L311`](../../packages/sdk/src/listen.ts#L301-L311)) | `request.headers.get('origin')` |
| Deno | the `Deno.serve` handler, on a `Request` ([`code://packages/sdk/src/listen.ts#L401-L408`](../../packages/sdk/src/listen.ts#L401-L408)) | `request.headers.get('origin')` |
| Node | `verifyClient` of `ws` ([`code://packages/sdk/src/listen.ts#L487-L501`](../../packages/sdk/src/listen.ts#L487-L501)) | `info.req.headers.origin` |

- Each branch reads `Origin` today only to record it on the client's row, after the door admits the upgrade.
- `NodeRequest` names `origin` among its headers ([`code://packages/sdk/src/listen.ts#L809-L814`](../../packages/sdk/src/listen.ts#L809-L814)).
- A `Door` takes a URL and an authorization and nothing else ([`code://packages/sdk/src/types/listen.ts#L245`](../../packages/sdk/src/types/listen.ts#L245)).
- The daemon's `listen` call passes no origins.
- `PLAIN_HEADERS` sends `access-control-allow-origin: *` on the plain 401 and 426, "so a page served from anywhere can test a token" ([`code://packages/sdk/src/listen.ts#L245-L259`](../../packages/sdk/src/listen.ts#L245-L259)).
- The daemon runs on Node: `main.ts` starts with `#!/usr/bin/env node`, and `engines` names only Node.
- Second hole on the same path: the Node branch puts no `error` listener on a socket ([`code://packages/sdk/src/listen.ts#L545-L551`](../../packages/sdk/src/listen.ts#L545-L551)).
  A standalone `ws` 8.21.3 server of that shape exits on one bad UTF-8 frame.

### The `Origin` check of the HTTP API

- `apiHandler` refuses a request under `/api` with 403 when `foreign` gives a reason ([`code://packages/server/src/http.ts#L112-L130`](../../packages/server/src/http.ts#L112-L130)).
- `foreign` checks `Host` against the authorities, then `Origin` against the origins ([`code://packages/server/src/http.ts#L92-L101`](../../packages/server/src/http.ts#L92-L101)).
- `originRefusal` passes a request with no `Origin`, as a caller outside a browser.
- `apiOrigins` makes the allow list ([`code://packages/server/src/commands/run.ts#L142-L158`](../../packages/server/src/commands/run.ts#L142-L158)):
  - `http://127.0.0.1`, `http://localhost` and `http://[::1]` at the bound port.
  - The bound address at the port, unless the bind is `0.0.0.0` or `::`.
  - The origin of `resource`, when the deployment names one.
  - Each entry of `origins`, from `--origin` or the configuration file ([`code://packages/server/src/commands/options.ts#L686-L691`](../../packages/server/src/commands/options.ts#L686-L691)).
- So the deployment sets the list, through `host`, `port`, `resource` and `origins`.

### The clients

| Client | How it opens the socket | `Origin` that ahpd sees |
|---|---|---|
| ahpc | the AHP client's `WebSocketTransport`, on Node's global `WebSocket` | none, on Node 24.19.0 |
| ahpw, served by the daemon under `/plugins/web/` | `socketUrl`, on the host that served the page | the daemon's own, such as `http://127.0.0.1:9187` |
| `ahpw serve` | the browser connects to ahpw, and ahpw dials the daemon | none: ahpw forwards only the handshake headers, and checks `Origin` itself |
| the ahpw dev server, port 5180 | its `/ahp` proxy | the browser's, such as `http://127.0.0.1:5180`: the proxy removes `Origin` on `/api` only |
| VS Code desktop | the window's `WebSocket` | one is sent, value not checked |
| ahpapp on Android | its React Native `WebSocket` | `http://<host>:<port>` of the socket URL, added when the app sets none |

## Who writes

- No worktree of `/github/ahpd` has uncommitted changes to `listen.ts`, `types/listen.ts`, `http.ts`, `options.ts`, `configure.ts` or `run.ts`.
- No local branch that is not merged into `origin/main` changes them.
- Four branches of `maycxc` from 2026-10-22 to 2026-11-01 change `run.ts`. None changes the door, `secret` or `apiOrigins`, and the plans of two of them are `built` on `main`.
- No open plan at `git://da2af9b01` plans an `Origin` check or a change to `secret`.
- Plan `host/20261128-2009-a-host-can-keep-a-silent-client` changed `listen.ts` and `options.ts`, and its `implemented.md` exists. The change does not touch its silent-client code.
- Plan `daemon/20261127-0707-a-stdio-host-leaves-out-its-listeners` is `active` and reads `FILE_ONLY` in `options.ts`, not `secret`. A `--stdio` start stays free of the token rule, so the change leaves that plan's host as it is.
- beorn's fork carries the fix in its own `listen.ts`, `types/listen.ts`, `options.ts` and `run.ts`. A port is written again in ahpd from his code, so his next merge of ahpd meets the same lines.

## The change

- The door refuses a WebSocket upgrade whose `Origin` is present and is not in the allow list, with 403, as RFC 6455 section 10.2 says.
- An upgrade with no `Origin` is admitted to the token check, as `originRefusal` does on the API.
- The allow list is the one `apiOrigins` makes for the daemon's own port, so `origins` and `resource` widen both the API and the socket.
- The check is in all three branches of `listen`, before the token is read, as in `git://999769418`.
- The plain 401, 426 and 403 of the WebSocket port carry no `access-control-allow-origin`, as in `git://e4e77eedc`.
- ahpw served from another origin connects only when that origin is named with `--origin`. The ahpw dev server at port 5180 and ahpapp on a `0.0.0.0` host reached by its address are such cases. The docs and the refusal say so.
- A start requires a token, a token file, a users file or `--without-connection-token`, on loopback too (Softov, 2026-12-01: "Require a token or the flag").
- A users file that names at least one person counts as a credential on a network bind, as in beorn's fork (defaulted, 2026-12-01).
  A users file that names nobody does not count.
- A `--stdio` start is not held to that rule, since it has no listener.
- The docs drop "Loopback with no token needs no secret", and `CONNECT.md` drops the loopback host with no token.

## Questions for the plan

- The plan must ask Softov whether the `Origin` check runs on every upgrade, or only on a host with no token.
- The plan must ask Softov whether `Origin: null`, which a `file://` page sends, is refused.
- The plan must ask Softov whether the proxy of the ahpw dev server removes `Origin`, so that it needs no `--origin`.

## Open points

- Not checked: the `Origin` value that VS Code desktop sends, such as `vscode-file://vscode-app`. If it is not in the list, VS Code desktop is refused, with a token or without.
- Not checked: the `Origin` that an app which embeds ahpw sends, where the page does not come from the host.
- Not checked: the `Origin` that ahpapp sends on iOS.
- Not checked: that the daemon process itself exits on a bad frame. The probe ran a standalone `ws` server, not ahpd.
- Not checked: which commands a socket that names nobody can still use on a host with a user directory.
- Not checked: which tests and scripts of ahpd start a loopback host with no token and no flag, and so stop after the change.
