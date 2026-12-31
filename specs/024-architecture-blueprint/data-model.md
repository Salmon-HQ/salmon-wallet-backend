# Data model: Architecture blueprint, version 1

Three things: the blueprint (input, written by a person or an agent), the generated page (output, written only by the generator), and the findings the check prints. The folder guides (`src/**/AGENTS.md`) are hand-written prose that no check reads, so they have no model here.

## Blueprint: `architecture.yaml` (repository root)

One YAML mapping with exactly five keys. Order inside the file is meaningful: areas, outside folders, rules and every list render and report in the order written.

```text
version: 1
files:    roots[], extensions[], skip: { folders[], endings[] }
areas:    <name>: { path, purpose }
outside:  - { path, reason }
rules:    - id, kind, label, statement, fix, exceptionsNote, exceptions[]
            kind imports: flow?[area | [area,...]], bans?[{ from, to[] }]   (at least one of flow, bans)
            kind text:    match[pattern], unless?[pattern]
            kind custom:  finder
pattern:  { pattern, matches, doesNotMatch }
```

Version 1 holds only the fields this repository uses (FR-003a).

| Key       | Type                 | Meaning                                                                                                                                     |
| --------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `version` | number, `1`          | Format version; the check refuses any other value (FR-002).                                                                                 |
| `files`   | mapping              | The files every rule reads (FR-003).                                                                                                        |
| `areas`   | mapping, name → area | Named folders the rules talk about; here, the layers (FR-003). May be empty at shape level (a blueprint with only `text` rules names none). |
| `outside` | list of folders      | Every other folder directly under a root, each with why it is no area (FR-008).                                                             |
| `rules`   | list of rules        | Each with its kind, its printed text, its data and its exception list (FR-003a, FR-004).                                                    |

### Compatibility

- A key the format does not have is refused, at every level, because a misspelt optional key would otherwise be ignored and change the verdict silently.
- Adding an optional field later does not change `version`: a blueprint that does not use it means the same as before. This is how a repository of packages gets its fields (research.md R8).
- `version` changes only when an existing field changes meaning, because only then can an old file be read wrongly.
- The shape of an exception entry is defined by the rule kind (`<file> -> <file>` for `imports`, `<file>` for `text`, `<METHOD> <path>` for the route finders), so a later kind may define its own.

### Files (`files`)

| Field          | Type                   | Rule                                                                                                                                                                                                   |
| -------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `roots`        | non-empty list of text | Repository-relative folders walked; each must be a folder and a clean path (see below).                                                                                                                |
| `extensions`   | non-empty list of text | Each starts with `.` and holds no `/`. A file is read when its name ends with one of these; a relative `require` resolves with them, in order (`<request>`, `<request><ext>`, `<request>/index<ext>`). |
| `skip.folders` | list of text           | Folder names never entered, at any depth; each a single path segment (no `/`, not empty, `.` or `..`).                                                                                                 |
| `skip.endings` | list of text           | Each starts with `.` and holds no `/`. A file whose name ends with one of these is not read, even with a matching extension.                                                                           |

The same scope applies to every rule, and the generated page shows it, so a change to what the rules read shows in the page's diff.

A clean path (`files.roots[<n>]`, `areas.<name>.path`, `outside[<n>].path`) is relative (no leading `/`), has no `..` segment, no leading `./`, no trailing `/`, and equals its normalised form (`path.posix.normalize`), because a path the rules compare as text must be written one way only.

Text the page renders on one line (`purpose`, `reason`, `label`, `statement`, `fix`, `exceptionsNote`, each exception entry) holds no line break, because a line break would break the page's table or list.

### Area (`areas.<name>`)

| Field     | Type | Rule                                                                                              |
| --------- | ---- | ------------------------------------------------------------------------------------------------- |
| `path`    | text | Clean repository-relative folder holding at least one file the rules read; no two areas share it. |
| `purpose` | text | What the area is for, in one phrase; rendered on the page.                                        |

"At least one file the rules read" catches a path that names nothing the check judges: a trailing slash, a leading `./`, a skipped folder, a folder outside every root. A trailing slash also leaves the real folder uncovered, so it gives a second finding (`outside`); the fixture for this row uses a folder whose only file is skipped, which gives exactly one.

Membership: a file belongs to every area whose `path` holds it (the path itself, or the path followed by `/`). A nested area therefore adds rules to its files and never removes the parent's. An area's place in the request flow is data of an `imports` rule, not of the area.

### Outside (each item of `outside`)

| Field    | Type | Rule                                                                                                            |
| -------- | ---- | --------------------------------------------------------------------------------------------------------------- |
| `path`   | text | A clean folder path directly under a root; must exist; not inside an area (nor equal to one); not listed twice. |
| `reason` | text | Why the folder is no area, in one line; rendered on the page.                                                   |

Coverage: a folder directly under a root is covered when it equals or sits inside an area's path, or equals an `outside` path. A root that itself equals or sits inside an area's path is covered whole. A folder whose name is in `files.skip.folders` is exempt, because the rules never read it; files directly under a root need nothing.

### Rule (each item of `rules`)

Common fields, every kind, all required:

| Field            | Type         | Rule                                                                                                                        |
| ---------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `id`             | text         | Unique among the rules; names the rule in blueprint findings and on the page.                                               |
| `kind`           | text         | `imports`, `text` or `custom`.                                                                                              |
| `label`          | text         | Non-empty and unique among the rules; the prefix of each finding (`layers:`) and the rule's name in the clean summary line. |
| `statement`      | text         | The rule in plain language, rendered on the page.                                                                           |
| `fix`            | text         | The second line of a new finding.                                                                                           |
| `exceptionsNote` | text         | What an entry of the list is, rendered above it.                                                                            |
| `exceptions`     | list of text | The frozen list; unique entries; may be empty.                                                                              |

`kind: imports` adds at least one of these two, each non-empty when present:

| Field  | Type                                           | Rule                                                                                                                                                                                                          |
| ------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flow` | list; each item an area name or a list of them | The request order. Every area of a step may not require any area of an earlier step (derived bans, FR-003b); it may require a later step unless a written ban forbids it. Each name is an area, at most once. |
| `bans` | list of `{ from, to }`                         | Bans beyond the flow: a file with area `from` may not require a file with any area in `to` (a non-empty list of area names, never `from` itself).                                                             |

A ban applies to a file when any of its areas is `from`; a target is banned when any of its areas is in `to`. Item format: `<file> -> <required file>`, repository-relative with `/`.

Which statements the `imports` finder reads is the finder's choice, not the format's. In version 1 it reads `require(...)` calls with a relative path, in the raw text, as the check does today, so a commented cross-layer `require` is a finding (research.md R10). A later finder may read `import` statements or ignore comments with the same blueprint.

`kind: text` adds:

| Field    | Type                       | Rule                                                             |
| -------- | -------------------------- | ---------------------------------------------------------------- |
| `match`  | non-empty list of patterns | A file breaks the rule when its text matches any one of them ... |
| `unless` | list of patterns           | ... and none of these.                                           |

The text is read as written, comments included, as the check does today. Item format: `<file>`.

`kind: custom` adds `finder` (text): the name of a finder written in the script. Version 1 has two, `undocumentedRoutes` and `pathsWithNoRoute`. Item format for both: `<METHOD> <path>` with `{param}` segments.

Every finder returns a sorted array of item strings, sorted as today (whole strings, so `imports` items sort by the whole edge).

### Pattern

A mapping of exactly three strings:

| Field          | Rule                                                                |
| -------------- | ------------------------------------------------------------------- |
| `pattern`      | A JavaScript regular expression; must be a YAML string and compile. |
| `matches`      | One non-empty example text the pattern must match.                  |
| `doesNotMatch` | One non-empty example text the pattern must not match.              |

Each pattern is compiled and tested on its own; a list is tested with `some()`, never joined into one expression.

### Validation (FR-008)

Two levels. **Shape** reads only the data (no file system); a rule whose `kind` is unknown is checked no further, so it gives one finding. **Tree** reads folders and the file scope, and runs only when shape gave no finding. The architecture check runs both; the contract check runs shape only (contracts/cli.md). Every finding is gathered before any code is judged; any finding stops the check there. Message shape: `architecture.yaml <field>: <what>\n  <fix>`, through the shared `finding` helper.

| Level | Case                                                                                                                                                    | Field named                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| —     | File missing; not valid YAML                                                                                                                            | `file`                                   |
| shape | Not a mapping; top-level key unknown or missing                                                                                                         | `file` / the key                         |
| shape | `version` other than `1`                                                                                                                                | `version`                                |
| shape | `files` key unknown or missing; `roots` or `extensions` not a non-empty list of text; `skip.folders` or `skip.endings` not a list of text               | `files.<field>`                          |
| shape | A root not a clean path; an extension or skipped ending that does not start with `.` or holds a `/`; a skipped folder that is not a single path segment | `files.<field>[<n>]`                     |
| shape | Area not a mapping of exactly `path` and `purpose` text; two areas on one path                                                                          | `areas.<name>`                           |
| shape | An area's `path` not a clean path; its `purpose` holds a line break                                                                                     | `areas.<name>.path` / `.purpose`         |
| shape | Outside item not a mapping of exactly `path` and `reason` text; a path listed twice or equal to an area's path                                          | `outside[<n>]`                           |
| shape | An outside `path` not a clean path; its `reason` holds a line break                                                                                     | `outside[<n>].path` / `.reason`          |
| shape | `rules` empty; rule not a mapping; `id` duplicated; `kind` unknown; a common or kind field missing; a key the kind does not have                        | `rules.<id>` / `rules[<n>]`              |
| shape | `label`, `statement`, `fix` or `exceptionsNote` not text, or holding a line break; `label` empty or repeated by another rule                            | `rules.<id>.<field>`                     |
| shape | `exceptions` not a list of text, a duplicated entry, or an entry holding a line break                                                                   | `rules.<id>.exceptions`                  |
| shape | `imports` with neither `flow` nor `bans`; `flow` or `bans` present and empty; a `flow` name not an area or there twice                                  | `rules.<id>.flow` / `.bans`              |
| shape | A ban not a mapping of exactly `from` and `to`; `from` or a `to` entry not an area; `to` empty; `from` inside its own `to`                              | `rules.<id>.bans[<n>]`                   |
| shape | `match` empty; `unless` not a list                                                                                                                      | `rules.<id>.match` / `.unless`           |
| shape | A pattern not a mapping of three strings; an empty example; does not compile; an example does not hold                                                  | `rules.<id>.match[<n>]` / `.unless[<n>]` |
| shape | `finder` not a finder of the script                                                                                                                     | `rules.<id>.finder`                      |
| tree  | A root that is not a folder                                                                                                                             | `files.roots`                            |
| tree  | An area's `path` not a folder, or holding no file the rules read                                                                                        | `areas.<name>.path`                      |
| tree  | An `outside` path not a folder (a stale entry), not directly under a root, or inside an area                                                            | `outside[<n>]`                           |
| tree  | A folder directly under a root that is not covered                                                                                                      | `outside`                                |

The fixture suite has one test per FR-008 case, and each test names the row it exercises.

### Full blueprint (the file version 1 commits)

Proven by `v3/prove.mjs` (research.md, run 9), which reads this block: shape and tree give no finding; `match` and `unless` joined equal today's two expressions; labels, fix messages and the four lists equal the script's, in order; derived plus written bans equal `FORBIDDEN`; the walk from `files` equals today's; every-area membership gives each file today's layer; the finders' sorted output equals the lists in the same order. Run 10: Prettier-clean with the repository configuration.

Texts moved verbatim from `scripts/check-architecture.mjs`: the four `fix` messages, the four `label`s, the `layers` and `outbound` statements (header comment, rules 1 and 2), and the `exceptionsNote` of the two route rules (the doc comments of `KNOWN_UNDOCUMENTED_ROUTES` and `SERVED_ELSEWHERE`). New texts: the two route statements (the two halves of rule 3 of the header comment, each made a sentence), the `exceptionsNote` of `layers` and `outbound`, every `purpose` (root `AGENTS.md` "Main flow" with the verb made singular; `infrastructure` from "Placement rules", `constants` from `src/constants/AGENTS.md`), every `outside` reason (from each folder's guide), every pattern example, and the comments.

```yaml
# The repository's structural rules. npm run check:architecture judges the
# code against this file, and docs/ARCHITECTURE-RULES.md is generated from it
# (npm run generate:architecture). An exception list only shrinks: adding an
# entry needs the owner's agreement in the pull request.
version: 1

# The files every rule reads: each file under a root whose name ends with an
# extension, except inside a skipped folder or with a skipped ending.
files:
  roots: [src]
  extensions: [.js]
  skip:
    folders: [__tests__, __mocks__]
    endings: [.spec.js]

# Named folders the rules talk about. A file belongs to every area whose
# folder holds it.
areas:
  routes:
    path: src/routes
    purpose: wires paths and middlewares
  controllers:
    path: src/controllers
    purpose: translates HTTP input/output
  services:
    path: src/services
    purpose: owns business flow and orchestration
  repositories:
    path: src/repositories
    purpose: talks to data sources or external providers
  infrastructure:
    path: src/infrastructure
    purpose: holds the shared technical clients for data sources and external providers
  resources:
    path: src/resources
    purpose: shapes public API payloads
  constants:
    path: src/constants
    purpose: holds shared static data

# Every other folder directly under a root, with the reason it is no area.
# The check fails on a folder that is in neither list, and on an entry here
# whose folder is gone.
outside:
  - path: src/analytics
    reason: the analytics ingest, a Lambda function of its own beside the API
  - path: src/availability
    reason: decides per request where a capability is offered; used by middlewares and controllers
  - path: src/jobs
    reason: scheduled functions, entry points of their own beside the API
  - path: src/middlewares
    reason: run before controllers on the routes that mount them
  - path: src/network-capabilities
    reason: one configuration file per stage, read by a service
  - path: src/utils
    reason: small helpers several folders use

rules:
  - id: layers
    kind: imports
    label: layers
    statement: A file never requires a layer above its own, a resource or a constant never requires the flow, and a controller reaches data sources through a service.
    fix: A file never requires a layer above its own. Move the logic down, or pass the value in from the caller.
    # The order a request passes through. A step never requires an earlier
    # step, and may require a later one unless the bans below forbid it; areas
    # listed together are side by side and may require each other.
    flow: [routes, controllers, services, [repositories, infrastructure]]
    # Bans beyond the flow: a file in `from` never requires a file in `to`.
    bans:
      - from: controllers
        to: [repositories, infrastructure]
      - from: resources
        to: [routes, controllers, services, repositories, infrastructure]
      - from: constants
        to: [routes, controllers, services, repositories, infrastructure, resources]
    exceptionsNote: Requires that break the rule today.
    exceptions:
      - src/constants/networks.js -> src/infrastructure/triton-client.js
      - src/controllers/shared/info-controller.js -> src/repositories/data-source.js
      - src/controllers/solana/solana-account-controller.js -> src/infrastructure/cache/transaction-history-cache.js
      - src/controllers/solana/solana-skr-controller.js -> src/infrastructure/cache/cache-helper.js
      - src/repositories/solana/nft-metadata-repository.js -> src/services/shared/dapp-url-guard.js
      - src/repositories/solana/solana-nft-repository.js -> src/services/solana/providers/index.js
      - src/resources/bitcoin/bitcoin-transaction-resource.js -> src/services/shared/trustwallet-service.js
      - src/resources/shared/resource-includes.js -> src/services/shared/scam-service.js
      - src/resources/shared/resource-includes.js -> src/services/shared/trustwallet-service.js
      - src/resources/solana/helius-transaction-resource.js -> src/services/solana/nft-image-override-service.js
      - src/resources/solana/solana-nft-resource.js -> src/services/solana/nft-image-override-service.js
      - src/resources/solana/solana-nft-resource.js -> src/services/solana/nft-spam-detector.js
      - src/resources/solana/solana-swap-build-resource.js -> src/services/shared/coingecko-service.js
      - src/resources/solana/solana-swap-build-resource.js -> src/services/solana/solana-ft-service.js
      - src/resources/solana/solana-transaction-resource.js -> src/services/solana/nft-image-override-service.js

  # The contract check reads this rule by its id, so keep the id outbound.
  - id: outbound
    kind: text
    label: outbound
    statement: A file that opens a network client (axios, fetch, a Solana Connection, Umi) also goes through `providerCall` or `createBudgetedConnection`, which carry the budget, the breaker, the rate limit and the metrics.
    fix: This file opens a network client outside providerCall. Wrap the call in providerCall (src/infrastructure/providers/provider-client.js) with a profile from profiles.js.
    # A file breaks the rule when its text matches any pattern under `match`
    # and none under `unless`. Each pattern carries one text it matches and
    # one it does not, so a pattern that silently matches nothing fails.
    match:
      - pattern: require\(\s*['"]axios['"]\s*\)
        matches: const http = require('axios');
        doesNotMatch: const retry = require('axios-retry');
      - pattern: \bnew Connection\(
        matches: const connection = new Connection(url);
        doesNotMatch: const pool = new ConnectionPool(url);
      - pattern: \bcreateUmi\(
        matches: const umi = createUmi(url);
        doesNotMatch: const umi = recreateUmi(url);
      - pattern: \bfetch\(
        matches: const response = await fetch(url);
        doesNotMatch: prefetch(url);
    unless:
      - pattern: \bproviderCall\(
        matches: providerCall('rates', () => http.get(url));
        doesNotMatch: const call = providerCalls[name];
      - pattern: \bcreateBudgetedConnection\(
        matches: const connection = createBudgetedConnection(url);
        doesNotMatch: const connection = createConnection(url);
    exceptionsNote: Files that open a network client outside providerCall today.
    exceptions:
      - src/analytics/sink.js
      - src/jobs/handler.js
      - src/repositories/solana/nft-metadata-repository.js
      - src/services/shared/scam-service.js
      - src/services/shared/trustwallet-service.js
      - src/services/solana/burn-service.js
      - src/services/solana/nft-transfer-service.js

  # The two route rules compare src/routes with docs/openapi.yaml; their
  # finders are written in the script.
  - id: undocumentedRoutes
    kind: custom
    label: undocumented route
    statement: Every route in `src/routes` is a path in `docs/openapi.yaml`.
    fix: 'Add the path to docs/openapi.yaml: it is the public description the website publishes.'
    finder: undocumentedRoutes
    exceptionsNote: Routes with no path in docs/openapi.yaml yet.
    exceptions: []

  - id: pathsWithNoRoute
    kind: custom
    label: documented path with no route
    statement: Every path in `docs/openapi.yaml` is a route in `src/routes`.
    fix: docs/openapi.yaml describes a path src/routes does not serve. Remove it, or fix the path.
    finder: pathsWithNoRoute
    exceptionsNote: Paths in docs/openapi.yaml served by another Lambda function (the analytics ingest, `src/analytics/handler.js`), which `src/routes` does not mount.
    exceptions:
      - POST /v1/events
```

## Generated page: `docs/ARCHITECTURE-RULES.md`

Rendered by `renderRules(blueprint)` from the blueprint alone: no date, no machine path, no read of the tree, so the same blueprint gives the same bytes (FR-010). Listed in `.prettierignore`. Sections, in order:

1. `# Architecture rules`, then one sentence: the page is generated from `architecture.yaml` by `npm run generate:architecture`, never edited by hand, and `npm run check:architecture` fails when it differs.
2. `## Areas`: a table in blueprint order: name, folder (`path`), purpose; then one sentence: a file belongs to every area whose folder holds it.
3. `## Folders outside the areas`: a table in blueprint order: folder, reason; then one sentence: no `imports` rule applies inside them, and a new folder under a root must join one of the two tables unless its name is listed under skipped folders below.
4. `## Files the rules read`: one sentence (every rule reads each file under a root whose name ends with an extension, except inside a skipped folder or with a skipped ending), then four bullets: roots, extensions, skipped folders, skipped endings.
5. `## Rules`: one sentence (each list is checked both ways: a new item fails, and an entry the code no longer has fails until it is deleted; adding an entry needs the owner's agreement in the pull request), then one `### <label>` per rule in blueprint order with:
   - the statement, and "Fix:" with the fix message;
   - for `imports`: the flow line (`routes` → `controllers` → `services` → `repositories` / `infrastructure`) with "A step never requires an earlier step, and may require a later one unless the table below bans it."; the areas the rule constrains outside the flow (here `resources`, `constants`); a table, one row per area with a ban, of the areas it may not require (derived and written together); then "Any other area may be required.";
   - for `text`: the `match` patterns as a bullet list ("matches any of"), then the `unless` ones ("unless it also matches");
   - for `custom`: "Found by the script's `<finder>` finder.";
   - "Exceptions (<count>): <exceptionsNote>", then one bullet per entry in blueprint order, or "None.".

Exact markdown, part of the contract because the freshness check compares bytes:

- Tables: `| Area | Folder | Purpose |` (name and folder as code spans), `| Folder | Reason |` (folder as a code span), and for an `imports` rule `| Area | May not require |` (area as a code span, the banned areas as code spans joined with `, `), each with a `| --- |` separator row; rows in blueprint area order, the banned areas in blueprint area order too.
- The file scope, exactly: `- Roots: <roots>`, `- Extensions: <extensions>`, `- Skipped folders: <folders>`, `- Skipped endings: <endings>`, each list as code spans joined with `, ` in blueprint order, or `none` when empty.
- A `|` inside a table cell is written `\|`, so blueprint text never adds a column.
- Area names, folders, file paths, finders, commands and every pattern (its `pattern` string) are code spans; statements, fix messages, reasons, purposes and notes are written as they are in the blueprint.
- The flow line joins steps with `→` and side-by-side areas with `/`, each area a code span. Side areas are the areas named as a `from` of a written ban and in no flow step, in blueprint area order: "Side areas, outside the flow: `resources`, `constants`."
- One blank line between blocks, no trailing spaces, the file ends with one newline.

US2 scenario 3 and SC-007 are answered from the page alone: the `layers` table says `resources` may not require `services`, the heading names `architecture.yaml`, and the exceptions list names the resources that do so today.

## Findings (check output)

Contract in [contracts/cli.md](./contracts/cli.md).

| Source             | Shape                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New item of a rule | `<label>: <item>\n  <fix>` (unchanged)                                                                                                                                                                                                                                                                                          |
| Fixed entry        | `<label>: "<item>" is fixed. Delete it from the list in architecture.yaml.` (changed: names the blueprint, FR-006)                                                                                                                                                                                                              |
| Blueprint          | `architecture.yaml <field>: <what>\n  <fix>` (new, FR-008)                                                                                                                                                                                                                                                                      |
| Generated page     | `generated: docs/ARCHITECTURE-RULES.md is missing.` or `generated: docs/ARCHITECTURE-RULES.md differs from what architecture.yaml renders.`, each followed by `\n  Run npm run generate:architecture and commit the result.`; the second adds ` Never edit a generated page by hand.` (new, FR-012; the contract check's shape) |
