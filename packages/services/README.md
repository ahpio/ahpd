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
- Units deliver secrets via `ahpd vault exec service:<name> --env VAR=<ref> ... -- <argv>` without storing secret values in unit files.

## Grants

| Grant | Allows | Runs code |
| --- | --- | --- |
| `service:get` | List services, read state, provenance, health | no |
| `service:logs` | Read bounded service logs (max 1000 lines) | no |
| `service:control` | `start`, `stop`, `restart`, `reload`, `apply`, `enable`, `disable` | no |
| `service:configure` | Change `restart`, `schedule`, `dependsOn`, `http` health checks, `memory`, `stop`, signal `reload`, `settings.values`, allowlisted `plainEnv`, and values of existing `env` keys | no |
| `service:command` | Change `exec`, `cwd`, `user`, `exec` health/reload, `actions`, `settings.schema`, `settings.deliver.file`, `deploy`, and adding new `env` names | yes |
| `service:action` | Run declared row actions | declared commands only |
