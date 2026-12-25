# Vault

Keep credentials out of `config.json`. A plugin option names a secret, and the daemon reads the value from the vault.

```bash
printenv STRIPE_KEY | ahpd vault set host:stripe
ahpd plugin config orders apiKey '{"$secret":"host:stripe"}'
ahpd restart
```

| Command | Does |
| --- | --- |
| `ahpd vault set <name>` | Store the value read from standard input |
| `ahpd vault list` | Show each name and whether it is set. Never a value |
| `ahpd vault delete <name>` | Remove it |
| `ahpd vault bind <label> <secret>` | Allow `vault exec <label>` to inject `<secret>` |
| `ahpd vault unbind <label> <secret>` | Revoke `<secret>` from `<label>`'s binding |
| `ahpd vault bindings [--name <label>]` | List secret bindings. Never a value |
| `ahpd vault exec <label> [--env K=<secret> ...] [--clear-env] -- <program> [args...]` | Start `<program>` directly (no shell, no daemon) with bound secrets in its environment only |

`vault set` reads standard input only. A value on the command line would land in `ps` and your shell history.

## Names

| Name | Who may write it |
| --- | --- |
| `host:<name>` | `config:write` |
| `team:<team>/<name>` | `team:write` and a member of that team |
| `user:<id>/<name>` | That person |

The deployment's connection token may write any name.

## In config.json

```json
{
  "plugins": [
    { "name": "@ahpd/orders", "options": { "apiKey": { "$secret": "host:stripe" } } }
  ]
}
```

If the name is not set, the plugin is skipped and the log says which name. `ahpd vault list` shows it as not set.

## Running a program with vault secrets

Supervisors (`systemd`, `launchd`, `process-compose`) and scripts can start a program while `ahpd` is stopped without writing secrets into service files:

```bash
ahpd vault bind service:web host:db_url
ahpd vault exec service:web --env DB_URL=host:db_url --env API_KEY=host:service/web/API_KEY -- /usr/bin/node /srv/web/server.js
```

- `vault exec` is CLI-only (never served over HTTP `/api`), spawns `<program>` directly with no shell, injects resolved values only into the child's environment, forwards termination signals, and exits with the child's exit code.
- **Implied own row secrets:** Any label written as `<list>:<row>` (such as `service:web`) or `<list>:<instance>/<id>` (such as `deploy:staging/web`) automatically allows `host:<list>/<row>/<VAR>` with a single `<VAR>` segment (no `/`), requiring no entry in `vault.bindings.json`. Host record subjects (`connector`, `agent`, `tunnel`) are excluded because the host stores their secrets under `host:<subject>/<id>/<field>`; those still require an explicit `ahpd vault bind <label> <secret>` line and are not listed as implied. Every other secret (such as a shared `host:db_url`) also requires an explicit `ahpd vault bind <label> <secret>` line. `ahpd vault bindings` shows implied own secrets beside explicit bindings (marked `(implied)` in text output and under `implied` in JSON).
- **Bindings file:** Explicit bindings live in `~/.config/ahpd/vault.bindings.json` (mode `0600`). `vault exec <label>` refuses any secret that is neither implied for `<label>` nor listed in `<label>`'s binding, and refuses any secret missing from the vault.
- **Offline vault plugins:** When `config.json` enables a plugin whose manifest declares `"contracts": { "ports": ["vault"] }`, `vault exec` loads **only** that plugin in-process (nothing else from `config.json`) to read secrets, then closes its handles before spawning `<program>`. The plugin's manifest must explicitly declare `"offlineVault": true`; otherwise `vault exec` refuses with an error and never falls back silently to `vault.json`. When no vault plugin is enabled, `vault exec` reads `~/.config/ahpd/vault.json`. Because an offline vault plugin's code runs on every service start as the service's OS user, install only vault plugins you trust to execute under that account.
- Pass `--clear-env` to start from a clean environment instead of inheriting `process.env` (use an absolute path to `<program>` since `PATH` is cleared).
- Because `vault exec` stays running as a thin wrapper around the child process, a `systemd` `Type=notify` unit needs `NotifyAccess=all` (or `Type=simple`). Cross-user services that cannot read the vault should use native supervisor secret delivery (such as `systemd`'s `LoadCredential=`).

::: warning Not encrypted
The vault is `~/.config/ahpd/vault.json`, plain JSON, mode 0600. Keep it out of repositories, synced folders and container images.
:::
