# Example flows (proposed structure)

A proposal to agree on before the engine changes: these files use the structure `@ahpd/flow` should accept, which follows Controllr's `messenger_flow` schema (v4).
Today's engine rejects some of these fields.

| Flow | What it does |
|---|---|
| [identify.yaml](identify.yaml) | Entry flow. Knows the contact already, finds them by phone, or asks for a CPF/CNPJ. Sends them to `clients` or `visitors`. |
| [visitors.yaml](visitors.yaml) | Not a client: sign up, sales, finance, AI, or back. |
| [clients.yaml](clients.yaml) | An identified client: invoice, finance, support ticket, AI, a person. |
| [support.yaml](support.yaml) | A sub-flow `clients` calls and returns from: opens a ticket. |

## Variables

| Prefix | Lives on | Kept |
|---|---|---|
| `contact.*` | the messaging Contact | always; every flow and bot sees it |
| `conversation.*` | this conversation | while the conversation lasts |
| `run.*` (or no prefix) | this run of the flow | until the run ends |
| `input` | the message being answered | this step |

The host seeds `contact.name`, `contact.phone` and every var the Contact already has, such as `contact.crm.clientId`.

## Tools

A `tool` node runs a host tool by name: a plugin tool, an MCP server's tool or a connector action, the list `/mcp` offers the conversation's owner.
A tool answers JSON. The flow keeps what it needs with `as` (the whole answer) and then `set` (the fields to keep on the contact).
The tool does not need to know about flows or contacts, so any MCP tool works.

These examples assume a CRM connector that offers:

| Tool | Params | Answer |
|---|---|---|
| `crm_client_find` | `phone` or `document` | `{ "found": true, "client": { "id": "123", "name": "Maria", "document": "52998224725" } }` or `{ "found": false }` |
| `crm_invoices_open` | `clientId` | `{ "count": 2, "oldest": { "due": "10/12/2026", "amount": "99,90", "pix": "000201...", "barcode": "2379..." } }` |
| `crm_ticket_open` | `clientId`, `text` | `{ "protocol": "2026122100042" }` |
| `crm_lead_create` | `name`, `phone`, `email`, `document` | `{ "id": "L-981" }` |

## Node types

| Type | Fields | Does |
|---|---|---|
| `say` | `text` or `media` or `template`, `next` | Sends, then continues. No `next` ends the run. |
| `ask` | `text`, `options[]`, `menu`, `button`, `var`, `attempts`, `on_invalid`, `on_max`, `timeout`, `next` | Sends, waits for the answer, picks the first option that matches. |
| `router` | `branches[]` of `when`/`else` and `next` | Picks a branch on vars. Sends nothing. |
| `set` | `vars[]` of `{ var, value }`, `next` | Sets vars. A `value` is a template. An empty value clears the var. |
| `tool` | `tool`, `params`, `as`, `timeout`, `on_error`, `next` | Runs a tool. |
| `flow` | `flow`, `node`, `return`, `next` | Goes to another flow, at its `entry` or at `node`. With `return: true`, comes back to `next` when that flow ends. |
| `handoff` | `team` or `person` or `bot`, `text`, `note` | Hands the conversation over and ends the run. |
| `wait` | `after`, `next` | Pauses for a duration. |
| `end` | `result` | Ends the run, or returns to the calling flow. |

Any node may carry `tags`: labels added to the contact when the run reaches it (`-label` removes one).

## Options

```yaml
- key: finance           # sent as the button or list row id
  label: Financeiro      # shown; an option with no label is a silent matcher
  description: ...       # list rows only
  match:                 # typed text: the option matches if any matcher hits
    - { type: contains, values: ["financeiro", "boleto"] }
  var: run.choice        # on a match, keep the (normalized) answer here
  when: run.invoices.count > 0   # the option is shown and matched only when true
  next: invoice
```

A tapped button or list row always matches its own `key`, and typing the option's number or label matches too, so `match` is only for typed words.
`menu` says how an `ask` draws its options (labelled options whose `when` holds):

| `menu` | Renders |
|---|---|
| `auto` (default) | up to 3 as reply buttons, up to 10 as a list, more as numbered text |
| `buttons` | reply buttons; more than 3 options is a validation error |
| `list` | a list of up to 10 rows, opened by a button that says `button` (default "Ver opções", at most 20 characters) |
| `none` | plain text; the options appear where the text says `{{OPTIONS}}`, or not at all |

A channel that has no buttons or lists renders `buttons` and `list` as numbered text.
Matcher types: `any`, `exact`, `contains`, `prefix` (with `values`), `regex` (with `pattern`), and the validators `br_document`, `date`, `email`, `phone`, which match valid input only and keep its normalized form.

`attempts` (default 3) counts each time the ask is asked: when the run reaches it and each re-ask after an answer that matches nothing. One more is `on_max`. A menu pick resets the count; a capture (an option with `var`) keeps it, so an ask that loops through a lookup stays bounded. A re-ask sends `on_invalid.text` (else the question again) with the options.

A tool runs as whom the conversation acts for: the owner of its connector, else the flow's `owner`.
