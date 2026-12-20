# `@ahpd/flow`

Deterministic flow engine for `ahpd`:

- Model-less `flow` agent provider (works both as a conversation responder via `flow:<id>` participants and as an automation workflow runner).
- Flows stored as YAML or JSON under `<configDir>/flows/<id>.yaml` and exposed on `x-ahpd-flows://`.
- Node set: `say`, `ask`, `router`, `set`, `call`, `flow`, `handoff`, `agent`, `wait`, `end`.
- Safe non-JS expression evaluator, `{{path}}` templates across `run`/`conversation`/`contact`/`event`, and built-in matchers (`br_document`, `email`, `phone`, `date`, `regex`, `key`).
