# `@ahpd/deploy`

Versioned service deployments, persistent release history, and rollback for an `ahpd` host.

`@ahpd/deploy` is completely independent of `@ahpd/services` (`@ahpd/services` never imports `@ahpd/deploy`). It attaches `<kind>/deploy` onto loaded service kinds via `registerOperation`, attaches read-only live `deployed` and `deploying` fields onto `service://` rows via `registerListFields`, keeps persistent `deployments` (`x-ahpd-deployments://`) and `releases` (`x-ahpd-releases://`) instance lists keyed `<service>/<id>`, and triggers service restarts after switching the `current` symlink.

## Live Fields on `service://` Rows

Because `@ahpd/services` opts into `acceptsFields: true` on `x-ahpd-services://`, `@ahpd/deploy` attaches two read-only live fields onto matching service rows (both omitted when absent):

- `deployed`: `{ releaseId, version, sha, strategy, deployedAt, deploymentId }` — the current release on disk. `deployedAt` and `deploymentId` reflect the most recent finished deployment that switched that release to current (including rollbacks), falling back to `release.createdAt` and `release.deploymentId` if no matching deployment row exists.
- `deploying`: `{ deploymentId, versionAsked, step, startedAt, rollbackOf? }` — the in-progress deployment or rollback, streamed live to `x-ahpd-services://` subscribers as steps change.

Anyone holding `service:get` for a service row sees `deployed` and `deploying`. Deployer identity (`whoAsked`) is intentionally omitted from both objects and remains behind `deployment:get` on `deployment://` rows.

## Security Model & Authority

- **Plugin connection grants:** `@ahpd/deploy`'s own plugin connection holds `operation:invoke`, `service:get`, and `service:control`. After the host authorizes the caller's `service:deploy` or `service:rollback` grant, `@ahpd/deploy` restarts **only the target service row** as `plugin:deploy`. The `deployments` list records the human or bot caller (`whoAsked`), while the service change log records `plugin:deploy` as the restart actor.
- **File-only `allowedUsers` opt-in:** Deploy and rollback steps run as `ahpd`'s own OS user (which can read `vault.json`, user token files, and the connection token). Both `deploy` and `rollback` are refused until `allowedUsers` (`readOnly: true`, file-only in `config.json`) explicitly names `ahpd`'s own OS user.
- **No command overrides at deploy time:** `<kind>/deploy` accepts only `{ "version": "<ref-or-version>" }`. What code runs (`repo`, `source`, `build`, `beforeSwitch`, `check`) comes strictly from the service row's `deploy` declaration (which `@ahpd/services` gates behind `service:command` and file-only `remoteCommands: true`).
- **Row-narrowed rollback:** Both `deployments` and `releases` are instance lists with one host-owned instance per service (`<service>/<id>`). `service:rollback:web/*` authorizes rollback only for `web`'s releases and refuses `webadmin/*`.
- **Cross-subject visibility:** Reading rows in `deployments` or `releases` requires both the list grant (`deployment:get` / `release:get`) and `service:get` on that row's service.
- **Isolated steps & secrets:** Every step runs with `shell: false` in its own detached process group, with an empty environment containing only `passEnv` entries plus non-secret deploy metadata. Step `{ "$secret": "<ref>" }` entries run through `ahpd vault exec service:<name>`, which enforces `vault.bindings.json` and that service's own secrets. Step output is scrubbed and written only to mode-`0600` `deploy.log` (never returned in RPC responses).
- **HTTPS-only artifacts & safe `untar`:** `artifact.allowedSources` and `deploy.source` never allow `http:` or `file:`. SHA-256 verification is mandatory, and archive extraction refuses absolute paths, `..` traversal, symlinks, hardlinks, and special files.
- **OCI `image` strategy (opt-in, rootless by default, zero unit edits):**
  - Default `strategies` stays `["git", "artifact"]`; root must explicitly add `"image"` to `strategies` and list fully-qualified `registry/path` prefixes in `image.allowedImages` (short names like `nginx` or `acme/web` are refused).
  - **Rootful daemon refusal & consistent daemon endpoint (beside `allowedUsers`):** Container operations through a rootful Docker/Podman daemon can escalate to host root. At the start of every deploy and rollback, `@ahpd/deploy` resolves the daemon endpoint once (for Docker: `DOCKER_HOST` if set, otherwise `docker context inspect` using the user's normal config; for Podman: `CONTAINER_HOST` if set, since `REGISTRY_AUTH_FILE` only redirects registry auth and does not change Podman's connection) and passes that endpoint explicitly to every runtime call (`info`, `login`, `pull`, `inspect`, `tag`, and `rm`). It then checks `info` on that exact daemon and refuses rootful daemons unless file-only `image.allowRootfulDaemon: true` (`readOnly: true`) is set in `config.json`. Rootless Docker and Podman work without that opt-in.
  - **Isolated per-deploy credentials:** Every pull uses a fresh mode-`0700` temporary `DOCKER_CONFIG` and `REGISTRY_AUTH_FILE` directory deleted in `finally` — `~/.docker/config.json` is never inherited. Private registry logins come only from `deploy.auth` (`username` + `{ "$secret": "<ref>" }` password via `ahpd vault exec service:<name>` feeding `--password-stdin`) and target only `deploy.image`'s registry.
  - **Local tags under `remoteCommands: false`:** On switch, `@ahpd/deploy` pins the pulled digest (`RepoDigests`) to local tags `ahpd-deploy/<service>:<releaseId>` and `ahpd-deploy/<service>:current`, swaps `current`, and calls `<kind>/restart` using only `service:control`. Unit files are never edited, so `remoteCommands: false` stays intact. Configure the service unit once to run `ahpd-deploy/<service>:current` (for example with `--pull=never`), and ensure the service unit reaches the **same daemon** (the same `DOCKER_HOST` or Docker context in the unit's environment), or `ahpd-deploy/<service>:current` will not be found.
  - **Steps, prune, and offline rollback:** `deploy.build` is refused on `image` (images are pre-built). `beforeSwitch` and `check.exec` receive `AHPD_IMAGE` and `AHPD_IMAGE_DIGEST` env vars and replace exact `{image}` argv tokens with `<repo>@sha256:<64-hex>`. `prune` untags stale `ahpd-deploy/<service>:<releaseId>` tags beyond `keep` (never `current`, `previous`, or `pinned`). `rollback` checks that the digest exists locally and never contacts a registry.

## Folder Layout

```text
<stateDir>/deploy/
  deployments.json        # mode 0600, outlives release folders
  releases.json           # mode 0600, pruned rows stay with pruned: true
  <service>/
    objects/              # bare git object stores (one per repo)
    releases/<id>/        # unpacked release directories / git worktrees
    current -> releases/<id>
    deploy.log            # mode 0600, scrubbed step logs
    deploy.lock           # exclusive lock refusing concurrent runs
```

## Options

| Option | Marker | Default | Description |
| --- | --- | --- | --- |
| `allowedUsers` | `readOnly` (file-only) | `[]` | OS users allowed to run deploy and rollback steps. Must name `ahpd`'s OS user. |
| `stateDir` | `rootOnly` | `<configDir>` | Base directory for `deploy/` stores and per-service folders. |
| `strategies` | `rootOnly` | `["git", "artifact"]` | Enabled fetch strategies (`"git"`, `"artifact"`, `"image"`). |
| `kinds` | `rootOnly` | `["systemd", "launchd", "process-compose"]` | Service kinds to attach `<kind>/deploy` and live fields onto. Add `"systemd-system"` here when using `@ahpd/services`'s opt-in `systemd-system` kind. |
| `passEnv` | `rootOnly` | `["PATH", "HOME", "LANG", "LC_ALL", "TZ"]` | Host environment variables passed to deploy steps. |
| `git.allowedRepos` | `rootOnly` | `[]` | Allowed git repository URLs or prefixes (empty refuses all). |
| `artifact.allowedSources` | `rootOnly` | `[]` | Allowed HTTPS URL prefixes for artifacts (empty refuses all; never `http:` or `file:`). |
| `image.runtime` | `rootOnly` | `"docker"` | Container runtime CLI on `PATH` (`"docker"` or `"podman"`). |
| `image.binary` | `readOnly` (file-only) | unset | Optional absolute path to the `docker` or `podman` executable. |
| `image.allowedImages` | `rootOnly` | `[]` | Allowed fully-qualified `registry/path` prefixes matched by path segment (short names refused; empty refuses all). |
| `image.allowRootfulDaemon` | `readOnly` (file-only) | `false` | Allow pulling or rolling back through a rootful Docker/Podman daemon. Rootless daemons work without this opt-in. |
| `tools.read` | `rootOnly` | `"on"` | Mode for `deploy_list` and `deploy_releases` (`"on"`, `"optIn"`, `"off"`). |
| `tools.write` | `rootOnly` | `"optIn"` | Mode for `deploy_run`, `deploy_rollback`, and `deploy_pin` (`"optIn"`, `"off"`; never `"on"`). |
| `keep` | `plugin:options` | `3` | Latest releases kept on disk per service (besides `current`, `previous`, and `pinned`). |
| `timeouts` | `plugin:options` | `5m`/`10m`/`5m`/`1m` | Timeouts for `fetch`, `build`, `beforeSwitch`, and `check`. |
| `machine` | `plugin:options` | Host name | Machine label recorded on deployment rows. |
