# `@ahpd/whatsapp`

WhatsApp Business Cloud API plugin for `ahpd`:

- **Connector adapter (`whatsapp`)** with vault-backed `token`, `appSecret`, `verifyToken`, and 26 MCP-ready connector actions (`send_message`, `send_file`, `send_template`, `send_interactive_buttons`, `send_interactive_list`, `send_interactive_cta_url`, `send_location`, `send_contact`, `send_reaction`, `mark_message_as_read`, `read_messages`, `upload_media`, `get_media_url`, `download_media`, `list_message_templates`, `create_message_template`, `edit_message_template`, `delete_message_template`, `list_phone_numbers`, `get_phone_number`, `get_business_profile`, `update_business_profile`, `set_profile_picture`, `create_group`, `get_group_invite_link`, `simulate_inbound`).
- **Webhook route (`/plugins/whatsapp`)** with timing-safe `GET` verification, fail-closed `X-Hub-Signature-256` HMAC-SHA256 verification, multi-number routing by `metadata.phone_number_id`, and BSUID-first parsing.
- **Messaging platform driver** contributed into `@ahpd/messaging` via the SDK `messaging.platform` slot.
- **Local `simulate: true` mode** so you can validate flows, inbox, takeover, and MCP actions locally without live Meta credentials.
