# `@ahpd/services`

Manage supervised services on an `ahpd` host through the `service` list (`x-ahpd-services://`), neutral records, row-narrowed grants, drift alerts, a mode `0600` JSONL change log, row actions, and supervisor kinds.

## Configuration

Enable `@ahpd/services` in `config.json`:

```json
{
  "plugins": [
    {
      "name": "@ahpd/services",
      "options": {
        "allowedUsers": ["your-os-user"],
        "remoteCommands": false,
        "plainEnv": ["NODE_ENV", "PORT"]
      }
    }
  ]
}
```

### Opting in to `systemd --user` and macOS `launchd`

> **Security notice:** Both `systemd --user` units and macOS `launchd` LaunchAgents (`~/Library/LaunchAgents`) run as `ahpd`'s own OS user. Any service started under that user can read `vault.json`, users token files, and the daemon connection token in `ahpd`'s configuration directory.

Because of that trust boundary, both kinds refuse to create, start, adopt, or run actions on services until the file-only (`readOnly: true`) `allowedUsers` option in `config.json` explicitly names `ahpd`'s own OS user (stopping an already-running service remains allowed). Until then, existing prefixed units/plists are listed read-only. Explicit `user` fields are refused by name on both user-session kinds.

### Running apps as dedicated OS users (`systemd-system`, opt-in)

To run one or more VPS apps as their own dedicated non-root OS users (for example `svc-web`, `svc-worker`) with `LoadCredential=` secret delivery, opt into the `systemd-system` kind (off by default; existing `systemd` `--user` units do not change at all). Requires systemd >= 247 (supported on Ubuntu 22.04's systemd 249 and newer).

#### 1. Install the narrow root-owned helper

`ahpd` itself stays an unprivileged OS user. All privileged mutations go through one self-contained file (`bin/ahpd-systemd-helper.cjs`) that imports only `node:` built-ins, uses a fixed root-owned interpreter shebang (`#!/usr/bin/node`, never `env node`), and refuses to run if its own script, `process.execPath`, `/etc/ahpd/systemd-helper.conf`, or any parent directory above them is writable by any user other than `root`, or if `NODE_OPTIONS` / `NODE_PATH` is set.

Install a system root-owned Node binary at `/usr/bin/node` (do **not** use an `nvm` Node under a user's home directory), then copy and lock down the helper:

```bash
sudo mkdir -p /usr/local/libexec /etc/ahpd
sudo cp /path/to/@ahpd/services/bin/ahpd-systemd-helper.cjs /usr/local/libexec/ahpd-systemd-helper
sudo chown root:root /usr/local/libexec/ahpd-systemd-helper
sudo chmod 0755 /usr/local/libexec/ahpd-systemd-helper
```

#### 2. Write the root-owned helper policy (`/etc/ahpd/systemd-helper.conf`)

```json
{
  "unitDir": "/etc/systemd/system",
  "credentialsDir": "/var/lib/ahpd/credentials",
  "prefix": "ahpd-sys-",
  "allowedUsers": ["svc-web", "svc-worker"]
}
```

```bash
sudo chown root:root /etc/ahpd/systemd-helper.conf
sudo chmod 0644 /etc/ahpd/systemd-helper.conf
```

The helper enforces strict allowlist validation on every `.service` and `.timer` unit before writing:

- **Sections and directives:** Only the sections and keys `@ahpd/services` itself renders are allowed (`[Unit]`: `Description`, `After`, `Wants`, `Requires`, `BindsTo`, and `StartLimitBurst` on services; `[Service]`: `Type`, `User`, `WorkingDirectory`, `Environment`, `LoadCredential`, `ExecStart`, `ExecReload`, `Restart`, `RestartSec`, `KillSignal`, `TimeoutStopSec`, `MemoryHigh`, `MemoryMax`; `[Timer]`: `Unit`, `OnCalendar`, `OnUnitActiveSec`, `Persistent`; `[Install]`: `WantedBy`). Any unlisted section or key (including `Group=`, `Alias=`, `Also=`, `RequiredBy=`, `Conflicts=`, `OnFailure=`, `OnSuccess=`, `PropagatesStopTo=`, `Upholds=`, `PermissionsStartOnly=`, `AmbientCapabilities=`, `SupplementaryGroups=`, etc.) is refused.
- **Pinned values:** `User=` must be a strict lowercase POSIX username in `allowedUsers` with UID != `0` (systemd uses the user's primary group because `Group=` is refused); `ExecStart=`/`ExecReload=` refuse `+`/`!` privileged prefixes; `[Unit]` `After`/`Wants`/`Requires`/`BindsTo` may only reference `<prefix>*.service`, `network.target`, or `network-online.target`; `[Install] WantedBy=` is pinned to `multi-user.target` (services) or `timers.target` (timers); `[Timer] Unit=` is pinned to `<prefix><name>.service`; `LoadCredential=` paths are confined to `<credentialsDir>/<service>/<VAR>`.
- **Filesystem and symlink safety:** Before writing or deleting, the helper verifies that `unitDir`, `credentialsDir`, and every parent folder above them are root-owned and not group/other writable. `<credentialsDir>/<name>` is checked with `lstat` and must be a real root-owned directory with mode `0700`. Temp files are created exclusively (`wx`), and the helper never writes or deletes through a symlink (including each entry removed by `prune-creds` and `remove-unit`).
- **Fixed child `PATH`:** Every child process (`systemctl`, `id`) runs with `PATH=/usr/sbin:/usr/bin:/sbin:/bin`, ignoring any caller-supplied `PATH`.

#### 3. Add the single `sudoers` line

Use `sudo visudo -f /etc/sudoers.d/ahpd-services` to allow `ahpd`'s OS user to run **only** that exact helper path:

```text
ahpd ALL=(root) NOPASSWD: /usr/local/libexec/ahpd-systemd-helper *
```

Verify the setup before starting `ahpd`:

```bash
sudo -u ahpd sudo -n /usr/local/libexec/ahpd-systemd-helper check
```

#### 4. Enable `systemd-system` in `config.json`

```json
{
  "plugins": [
    {
      "name": "@ahpd/services",
      "options": {
        "kinds": ["systemd", "systemd-system"],
        "allowedUsers": ["svc-web", "svc-worker"],
        "remoteCommands": false,
        "systemdSystem": {
          "unitDir": "/etc/systemd/system",
          "credentialsDir": "/var/lib/ahpd/credentials",
          "prefix": "ahpd-sys-",
          "helperPath": "/usr/local/libexec/ahpd-systemd-helper"
        }
      }
    }
  ]
}
```

All `systemdSystem.*` paths/prefix and `allowedUsers` are `readOnly: true` (file-only). Every `systemd-system` row requires an explicit non-root `user` listed in `allowedUsers`. `exec` row actions, `exec` health probes, and `settings.deliver.file` are refused on `systemd-system` rows (`http` actions and `http` health probes work).

#### 5. Reading secrets (`LoadCredential=`) and logs (`journalctl`)

- **Secrets (`LoadCredential=`):** On `systemd-system` units, secrets are written via helper `stdin` (never argv or logs) to root-only persistent files `<credentialsDir>/<service>/<VAR>` (directory `0700`, files `0600`, `root:root`) so `boot: true` units start after a reboot without `ahpd`. Secrets are written only after verifying own-row (`host:service/<name>/*`) or explicit `vaultBindingAllows` (re-checked on `start`/`restart`), and deleted when the secret or service is removed. Your app reads each secret natively from `$CREDENTIALS_DIRECTORY/<VAR>` (no environment-variable wrapper).
- **System logs (`journalctl -u`):** Reading system unit logs runs `journalctl -u <prefix><name>.service` directly without `sudo`. That requires adding `ahpd`'s OS user to the `systemd-journal` (or `adm`) group. **Warning:** membership in `systemd-journal` or `adm` lets `ahpd` read **every system log on the machine**, not just its own services, so `ahpd` never adds this group automatically. Without it, logs report as unavailable with a clear message while everything else keeps working.
- **Using `@ahpd/deploy` with `systemd-system`:** `@ahpd/deploy` defaults `kinds` to `["systemd", "launchd", "process-compose"]`. To attach `<kind>/deploy` and live `deployed`/`deploying` fields onto `systemd-system` rows, add `"systemd-system"` to `@ahpd/deploy`'s `kinds` option in `config.json`:

```json
{
  "name": "@ahpd/deploy",
  "options": {
    "kinds": ["systemd", "systemd-system", "launchd", "process-compose"]
  }
}
```

### Opt-in `process-compose` kind (Unix socket only)

To manage processes supervised by `process-compose` on a VPS or local machine, opt into the `process-compose` kind (off by default unless `"process-compose"` is listed in `kinds`). Requires **`process-compose` >= `1.124.0`** (`--token-file` arrived in `v1.94.0`, cron in `v1.87.0`, and `v1.124.0` fixed the first `project update` restarting every process). Older versions are refused by name and put the kind into watch-only mode.

```json
{
  "plugins": [
    {
      "name": "@ahpd/services",
      "options": {
        "kinds": ["process-compose"],
        "allowedUsers": ["your-os-user"],
        "remoteCommands": false,
        "processCompose": {
          "file": "/home/ahpd/.config/ahpd/services/process-compose.yaml",
          "baseFiles": ["/srv/ops/base-compose.yaml"],
          "socket": "/run/user/1000/process-compose.sock",
          "tokenFile": "/home/ahpd/.config/ahpd/services/pc-token",
          "binary": "/usr/local/bin/process-compose"
        }
      }
    }
  ]
}
```

- **Unix socket only (never TCP):** `ahpd` talks to `process-compose` strictly over a Unix domain socket (`--use-uds --unix-socket <path>`); TCP/HTTP URLs are refused. Set the socket permissions to `0600` and optionally pass `--token-file` (mode `0600`, at least 20 characters; sent via `X-PC-Token-Key`).
- **Start `process-compose` with absolute `-f` paths:** `ahpd` checks `GET /project/state` `fileNames` against the resolved `baseFiles + file` list. Start `process-compose` with absolute `-f` paths (for example `process-compose --use-uds --unix-socket /run/user/1000/process-compose.sock --token-file /home/ahpd/.config/ahpd/services/pc-token -f /srv/ops/base-compose.yaml -f /home/ahpd/.config/ahpd/services/process-compose.yaml`), or the `fileNames` check will mismatch and put the kind into watch-only mode.
- **All five options are `readOnly: true` (file-only):** `file`, `baseFiles`, `socket`, `tokenFile`, and `binary` can only be changed in `config.json`.
- **Single writable file (`0600`) + read-only `baseFiles`:** Processes declared only in `baseFiles` appear as `provenance: "inherited"` (read-only, naming which base file to edit). `ahpd` only writes `file` (mode `0600`, comment-preserving YAML). Note that any edits made to `baseFiles` since `process-compose` started are picked up — and those processes restarted — when a brand-new row is registered via `project update`.
- **Safe `pendingApply` and per-row `POST /process`:** Saving writes `file` (`0600`) and marks running rows `pendingApply: true` without interrupting them. `apply` and `restart` update **only their own row** via `POST /process` (with `restart` skipping `/process/restart` when `POST /process` already restarted the row). Starting a brand-new row uses `project update` only after verifying `GET /project/state` `fileNames` matches `baseFiles + file` (a mismatch refuses and makes the kind watch-only) and refusing while any sibling row in `file` has `pendingApply`, unaccepted drift, or has never been started. **Start each new service before creating the next:** if two or more new rows are saved before either is started, each blocks the other from starting until one is removed.
- **Same trust boundary as `launchd` and `systemd --user`:** Processes run as `ahpd`'s own OS user, so file-only `allowedUsers` must name `ahpd`'s OS user before creating, starting, adopting, applying, or running actions (explicit `user` fields are refused by name). Secrets use `ahpd vault exec service:<name>`. Unsupported fields (`user`, `boot`, `memory`, `reload`, `type: "notify"`, `health.startup`, `schedule.interval`, `schedule.runOnStart`) are refused by name. `@ahpd/deploy` already includes `"process-compose"` in its default `kinds`.

### Saving vs applying on `launchd` (`pendingApply`)

Editing a service never restarts a running program implicitly:

- On `systemd` (`editTakesEffect: "apply"`), saving writes the unit file and runs `systemctl --user daemon-reload`.
- On `launchd` (`editTakesEffect: "apply-and-restart"`), applying a plist requires `launchctl bootout` + `bootstrap`. Saving writes the `.plist` and marks a loaded agent `pendingApply: true` (showing saved `version` alongside loaded `appliedVersion`). Run `apply` or `restart` explicitly under `service:control` to reload it. `apply` is offered only on loaded agents so it never starts a stopped service; stopped agents offer `start`, which bootstraps the saved plist.
- `launchd` writes stdout and stderr to one combined `<launchd.logDir>/<name>.log` file (default `<configDir>/services/logs/<name>.log`) and refuses unsupported fields by name (`dependsOn`, `memory`, `schedule.timezone`, cron ranges/steps/lists, custom `stop.signal`, `type: "notify"`, and `reload.argv`).

### Disk-first workflow while `remoteCommands` is off

`remoteCommands` is `readOnly: true` and defaults to `false`. While it is `false`, all command-changing writes (`exec`, `cwd`, `user`, `actions`, `settings.schema`, `settings.deliver.file`, `deploy`, and adding new undeclared `env` names) are refused for every caller, including root.

To create or change a service command with `remoteCommands: false`:

1. Write or edit `<prefix><name>.service` in `systemd.unitDir` (default prefix `ahpd-`) or `<labelPrefix><name>.plist` in `launchd.agentDir` (default prefix `dev.ahpd.svc.`).
2. A new prefixed unit/plist with no sidecar appears as `provenance: "owned"` with a drift alert (`services-drift:<name>`).
3. Run the row's `accept` operation with the exact drifted revision (`ifVersion`) under `service:command` (which does not require `remoteCommands: true`) to adopt it and write its sidecar.

Alternatively, set `"remoteCommands": true` in `config.json` and restart `ahpd`.

### Root-only plugin options (`rootOnly: true`)

`plainEnv`, `changeLog`, `systemd.prefix`, `systemd.unitDir`, `launchd.labelPrefix`, `launchd.agentDir`, and `launchd.logDir` are marked `rootOnly: true`: only the deployment connection token or local CLI may change them (`machine`, `kinds`, and `checkEvery` stay editable by `plugin:options`).

## Secrets

- **Own secrets (`env`):** Send plaintext values; the host stores them under `host:service/<name>/env.<VAR>` before the plugin runs and passes `{ "$secret": "..." }` to the kind. Deleting a service deletes its own secrets. Because `configure` replaces the whole `env` map when `env` is sent, send the full `env` map with kept secrets as `""`.
- **Shared secrets:** Bind explicitly with `ahpd vault bind service:<name> host:<secret>`, then reference `{ "$secret": "host:<secret>" }` in `env`.
- **Plain environment variables (`plainEnv`):** Allowed only for variable names listed in the plugin's `plainEnv` option. Naming the same variable in both `env` and `plainEnv` is refused.
- Own-user units (`systemd`, `launchd`) deliver secrets via `ahpd vault exec service:<name> --env VAR=<ref> ... -- <argv>` without storing secret values in unit files.
- Cross-user `systemd-system` units deliver secrets via plain `LoadCredential=<VAR>:<credentialsDir>/<name>/<VAR>` files (`0700`/`0600` `root:root`) read by the app from `$CREDENTIALS_DIRECTORY/<VAR>`.

## Grants

| Grant | Allows | Runs code |
| --- | --- | --- |
| `service:get` | List services, read state, provenance, health | no |
| `service:logs` | Read bounded service logs (max 1000 lines) | no |
| `service:control` | `start`, `stop`, `restart`, `reload`, `apply`, `enable`, `disable` | no |
| `service:configure` | Change `restart`, `schedule`, `dependsOn`, `http` health checks, `memory`, `stop`, signal `reload`, `settings.values`, allowlisted `plainEnv`, and values of existing `env` keys | no |
| `service:command` | Change `exec`, `cwd`, `user`, `exec` health/reload, `actions`, `settings.schema`, `settings.deliver.file`, `deploy`, and adding new `env` names | yes |
| `service:action` | Run declared row actions | declared commands only |
