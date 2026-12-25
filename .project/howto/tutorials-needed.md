---
title: Tutorials to write, and the MCP servers they use
created: 2026-12-25
refs:
  - "[code://docs/server/MCP.md](../../docs/server/MCP.md) - ahpd as an MCP server"
  - "[code://docs/plugins/activepieces.md](../../docs/plugins/activepieces.md) - Activepieces pieces as connectors and tools"
  - https://registry.modelcontextprotocol.io - the official MCP registry
---

# Tutorials to write

The how-to files in this folder start a session.
A tutorial goes further: it connects one service end to end, so the session can read from it and answer in it.
Each tutorial needs the same five parts.

| Part | What it shows |
| --- | --- |
| Start | The event that starts or continues a session, from a how-to in this folder |
| Read | The tool the agent reads the service with: an MCP server, an Activepieces piece, or a CLI |
| Answer | How the agent posts back: a reply, a comment, a status |
| Secrets | Where each token goes: the vault, a connector, or a bot's binding |
| Limits | What ahpd cannot do yet for that service |

## The tutorials

| Service | Start | Read and answer with | Status in ahpd |
| --- | --- | --- | --- |
| Slack | Webhook, `slack` scheme | Slack MCP server | Start works. Answer needs a tool |
| Discord | Webhook from a relay bot | Discord MCP server | No signature scheme for Discord's Ed25519 interactions |
| Telegram | Webhook, `header` scheme with `x-telegram-bot-api-secret-token` | Telegram MCP server, or a `@ahpd/messaging` platform | Not tested |
| Notion | Webhook from a Notion automation | Notion MCP server | Not tested |
| GitHub | Webhook, `github` scheme | GitHub MCP server, `gh` | Works. See the GitHub how-tos |
| GitLab | Webhook, `header` scheme | GitLab MCP server, `glab` | Works for pipelines |
| Linear | Webhook, `hmac` scheme on `linear-signature` | Linear MCP server, Activepieces Linear piece | Not tested |
| Jira | Jira Automation, `bearer` scheme | Atlassian MCP server, Activepieces Jira Cloud piece | Works |
| Gmail | Apps Script, `bearer` scheme | Google Workspace MCP server | Works with the script |
| Google Calendar | Apps Script, or a push channel with the `header` scheme | Google Workspace MCP server | Works with the script |
| Google Drive | Drive push channel, `header` scheme | Google Workspace MCP server | Not tested |
| Google Docs | Drive push channel on the file | Google Workspace MCP server | Not tested |
| Google Sheets | Apps Script `onEdit`, `bearer` scheme | Google Workspace MCP server | Not tested |
| Cloudflare | Email Workers, Workers and alerts, `bearer` scheme | Cloudflare MCP servers | Not tested |
| Microsoft 365 | Graph subscription, `graph` scheme | A Microsoft 365 MCP server | Works for the start |
| Stripe | Webhook, `stripe` scheme | Stripe MCP server | Works for the start |
| Sentry | Webhook from an internal integration | Sentry MCP server | Not tested. Sentry signs with `sentry-hook-signature`, an `hmac` |
| WhatsApp | `@ahpd/whatsapp` and `@ahpd/messaging` | The messaging tools | Works. Has its own docs |

A row marked "Not tested" names the closest scheme from [WEBHOOKS.md](../../docs/plugins/WEBHOOKS.md).
Check the sender's header and encoding before the tutorial is written.

## The top 35 MCP servers

These links were written from memory on 2026-12-25 and were not opened.
Check each one before a tutorial or a page uses it.
"Official" means the service's own company publishes the server.

| # | Server | Kind | Link |
| --- | --- | --- | --- |
| 1 | GitHub | Official | https://github.com/github/github-mcp-server |
| 2 | GitLab | Official | https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/mcp_server/ |
| 3 | Atlassian (Jira, Confluence) | Official | https://github.com/atlassian/atlassian-mcp-server |
| 4 | Linear | Official | https://linear.app/docs/mcp |
| 5 | Notion | Official | https://github.com/makenotion/notion-mcp-server |
| 6 | Slack | Official | https://docs.slack.dev/ai/mcp-server/ |
| 7 | Slack, older reference server | Archived reference | https://github.com/modelcontextprotocol/servers-archived/tree/main/src/slack |
| 8 | Google Workspace (Gmail, Calendar, Drive, Docs, Sheets) | Community | https://github.com/taylorwilsdon/google_workspace_mcp |
| 9 | Google Drive, older reference server | Archived reference | https://github.com/modelcontextprotocol/servers-archived/tree/main/src/gdrive |
| 10 | Discord | Community | https://github.com/v-3/discordmcp |
| 11 | Telegram | Community | https://github.com/chigwell/telegram-mcp |
| 12 | Cloudflare | Official | https://github.com/cloudflare/mcp-server-cloudflare |
| 13 | Sentry | Official | https://github.com/getsentry/sentry-mcp |
| 14 | Stripe | Official | https://github.com/stripe/agent-toolkit |
| 15 | Figma | Official | https://help.figma.com/hc/en-us/articles/32132100833559 |
| 16 | Asana | Official | https://developers.asana.com/docs/using-asanas-mcp-server |
| 17 | Microsoft (Azure and more) | Official | https://github.com/microsoft/mcp |
| 18 | Microsoft Learn docs | Official | https://learn.microsoft.com/api/mcp |
| 19 | AWS | Official | https://github.com/awslabs/mcp |
| 20 | Vercel | Official | https://vercel.com/docs/mcp/vercel-mcp |
| 21 | Supabase | Official | https://github.com/supabase-community/supabase-mcp |
| 22 | Neon | Official | https://github.com/neondatabase/mcp-server-neon |
| 23 | MongoDB | Official | https://github.com/mongodb-js/mongodb-mcp-server |
| 24 | Redis | Official | https://github.com/redis/mcp-redis |
| 25 | Google MCP Toolbox for Databases | Official | https://github.com/googleapis/genai-toolbox |
| 26 | Grafana | Official | https://github.com/grafana/mcp-grafana |
| 27 | PagerDuty | Official | https://github.com/PagerDuty/pagerduty-mcp-server |
| 28 | HashiCorp Terraform | Official | https://github.com/hashicorp/terraform-mcp-server |
| 29 | Kubernetes | Community | https://github.com/containers/kubernetes-mcp-server |
| 30 | Playwright | Official | https://github.com/microsoft/playwright-mcp |
| 31 | Chrome DevTools | Official | https://github.com/ChromeDevTools/chrome-devtools-mcp |
| 32 | Context7 (library docs) | Official | https://github.com/upstash/context7 |
| 33 | Brave Search | Official | https://github.com/brave/brave-search-mcp-server |
| 34 | Firecrawl | Official | https://github.com/firecrawl/firecrawl-mcp-server |
| 35 | Reference servers (filesystem, fetch, git, memory, time) | Official reference | https://github.com/modelcontextprotocol/servers |

Places to find more:

- The official registry: https://registry.modelcontextprotocol.io
- The Docker MCP catalog: https://hub.docker.com/mcp
- Zapier MCP, which reaches many apps through one server: https://zapier.com/mcp

## What each tutorial must check in ahpd

- How the MCP server is added to a session or a bot, and where its token is kept in the vault.
- Whether the service has an Activepieces piece that works without OAuth2, since the plugin has no OAuth2 yet.
- Which webhook scheme the service's signature fits, or which scheme is missing, such as Discord's Ed25519.
