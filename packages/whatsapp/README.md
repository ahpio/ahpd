# `@ahpd/whatsapp`

WhatsApp Business Cloud API plugin for `ahpd`:

- **Connector adapter (`whatsapp`)** with vault-backed `token`, `appSecret`, `verifyToken`, and 12 MCP-ready connector actions (`send_message`, `send_file`, `send_template`, `react`, `read_messages`, `profile_get`, `profile_set`, `profile_picture_set`, `template_list`, `group_create`, `group_invite_link`, `simulate_inbound`).
- **Webhook route (`/plugins/whatsapp`)** with timing-safe `GET` verification, fail-closed `X-Hub-Signature-256` HMAC-SHA256 verification, multi-number routing by `metadata.phone_number_id`, and BSUID-first parsing.
- **Messaging platform driver** contributed into `@ahpd/messaging` via the SDK `messaging.platform` slot.
- **Local `simulate: true` mode** so you can validate flows, inbox, takeover, and MCP actions locally without live Meta credentials.
