---
title: Collections and applications
covers:
  - packages/sdk/src/collections/**
  - packages/sdk/src/apps/**
refs:
  - "[code://packages/sdk/src/collections/definition.ts](../../packages/sdk/src/collections/definition.ts) - the definition format and its checks"
  - "[code://packages/sdk/src/collections/collections.ts](../../packages/sdk/src/collections/collections.ts) - the manager, the managed kind and the list of definitions"
  - "[code://packages/sdk/src/apps/apps.ts](../../packages/sdk/src/apps/apps.ts) - the application descriptor and the list of applications"
  - "[code://packages/server/src/commands/run.ts](../../packages/server/src/commands/run.ts) - where the daemon creates both and folds a change into the running host"
  - file:///github/ahp-review/briefs/dynamic-kinds/proposal-declarative-lists.md - the proposal the collections follow
  - file:///github/ahp-review/briefs/dynamic-kinds/proposal-applications.md - the proposal the applications follow
---

A collection is a list and its kinds written as JSON, and the daemon serves it as ordinary lists over rows it keeps itself.
An application is a composition of views, resources and operations, written as JSON, that names resources and owns none.
The two share no type.
A person, a plugin or an agent with the grant writes either one, and neither needs `plugin:install`.
An update sends the whole definition again, and it may not change the name.

## Scenarios

### A definition makes lists while the daemon runs

WHEN a caller holding `collection:put` creates a row of `x-ahpd-collections://` with a name, a title and lists
AND its form is typed, so a client draws a field for each part but a kind's `schema` and an effect's `values`
THEN the host makes the document from those fields and keeps it under `collections` in its record store
AND each list of the document is served as channel `x-ahpd-col-<definition>-<list>` with no restart
AND the grant subject `col-<definition>-<list>` lists `get`, `put` and `delete`.

### The host gives the names

WHEN a definition would take a list name, a channel, a scheme or a plugin channel that something else holds
THEN the daemon refuses it and names what holds it
AND a plugin that registers a list whose name starts with `col-` is refused.

### Rows are kept by the host

WHEN a caller creates, updates or removes a row of a definition's list
THEN the row is a record under `collection-rows/<definition>/<kind>`
AND the host applies the schema defaults at create
AND a kind with `storage.timestamps` gets `createdAt` and `updatedAt`.

### An operation has an effect and no code

WHEN a kind declares an operation with effect `update` or `remove`
THEN the operation sets the named fields, or removes the row, under the list's own `put` or `delete` grant
AND `when` offers it only on a row that meets the condition.

### A kind can say its remove is an archive

WHEN a kind sets `removeWords`
THEN its remove is drawn with that label, question and note, in English as given
AND a collection's remove reads Archive.

### An operation with its own parameters starts from their defaults

WHEN an operation's input schema says `x-prefill: false`
THEN a client does not start its form from the row's fields of the same names.

### A client hears that what the host offers moved

WHEN the host takes a new fold, such as a collection made or archived
THEN `x-ahpd-channels` sends `x-ahpd-channels/changed` with a higher revision
AND every connection may subscribe, and a client reads the host's offers again when it sees the revision move.

### A collection, a list, a kind or an application can carry an emoji

WHEN a definition, a list, a kind or an application sets `emoji`
THEN the host refuses it unless it is exactly one emoji, such as ✅, 👩‍💻 or 🇧🇷
AND a client draws it before `icon`, and draws `icon` when it does not draw emoji.

WHEN a list of a definition sets no `emoji` or `icon`
THEN it takes the definition's.

### A condition tests fields and joins tests

WHEN `when` is one test of a field
THEN it has exactly one of `equals`, `notEquals`, `in`, `notIn`, `exists`, `gt`, `gte`, `lt` or `lte`
AND the number tests need a number field.

WHEN `when` holds `all`, `any` or `not`
THEN it joins tests: all must hold, at least one must hold, or the test is flipped
AND they nest to a depth of four, with at most sixteen tests.

WHEN a condition names a field the kind lacks, or mixes operators
THEN the definition is refused.

### An operation says how it asks and where it shows

WHEN an operation sets `confirmation`
THEN the text only changes the question

WHEN it sets `ask` to false
THEN it runs at once with no question

WHEN it sets `tone` to danger
THEN its button is red among the page's actions

WHEN it sets `danger` to true
THEN it shows in the danger zone
AND `danger` absent falls back to `confirmation`, for kinds written before the flag.

### A change must keep the rows readable

WHEN a definition changes while rows exist
THEN the change may add a field and may not remove a field, change its type, remove a kind or remove a list
AND a new required field needs a default.

### Archive keeps, purge deletes

WHEN a caller removes a row of `x-ahpd-collections://`
THEN the definition is archived, its lists are no longer served and its rows stay
AND `restore` serves it again
AND `purge`, under `collection:purge`, deletes the definition and every row.

### A definition is read again at a start

WHEN the daemon starts
THEN it serves each kept definition that still passes its checks
AND it logs a definition that no longer does and does not serve it.

### A list can have no shortcut

WHEN a list declares `display.placement` as `hidden`
THEN the host serves and grants it as any other list
AND a client mounts no shortcut for it.

### An application names and owns nothing

WHEN a caller holding `app:put` creates a row of `x-ahpd-apps://` with a valid `descriptor`
THEN the daemon keeps it under `apps`
AND it does not check that the channels its views name exist
AND it opens nothing: each read and each operation is checked on the resource with the caller's grants.

## Known gaps

- `display.groupBy`, `open.kind: "link"`, views other than `list`, `detail`, `form` and `page`, and served `ui://` pages are not built.
- Relations between lists, `range` and `uri` filters and paging stay as the list types leave them.
- A row's `owner` is a field. A per-row read check is not built.
- A definition cannot yet be shared with a team or a person by anything but the list's grants.
