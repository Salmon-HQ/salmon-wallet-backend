# Research: Architecture blueprint, version 1

Every number below comes from a command run on branch `feat/024-architecture-blueprint` at commit 019e7c3, with Node 24.21.0. The runs are listed at the end, numbered; a decision cites them as "run N".

## R1. Where the blueprint lives and what it is called

- **Decision**: one file, `architecture.yaml`, at the repository root.
- **Rationale**: one blueprint per repository (spec, Assumptions), so it belongs beside `package.json` and `serverless.yml`, where a reader looks for repository-wide declarations; the name matches the command that reads it (`check:architecture`). The file is not under `src/`, so it is never one of the files the rules read.
- **Alternatives considered**: `docs/architecture.yaml`: rejected, `docs/` holds pages for readers, and the generated page sits there. `src/architecture.contract.yaml`: rejected, the contract check walks `src/**/*.contract.yaml` and would judge it as a feature contract.

## R2. Engine: the repository's own finder, with engine-neutral rule data

- **Decision**: version 1 keeps the check's own finders (a text walk plus relative `require` resolution). The rule data names areas and patterns; it holds no expression tied to one engine.
- **Rationale**: one prototype engine reading this format reproduces this repository's lists (run 12: 174 files, `layers` 15 found / 15 listed, `outbound` 7 / 7, 0 blueprint findings). On the frontend (run 13: 8 roots, 1409 files, `backendCalls` 2 / 2, `networkCalls` 2 / 2, 0 blueprint findings) the prototype needed more than version 1 holds: three optional fields (`modules`, a ban on a bare module; `exceptEndings`, a ban that skips files by ending; `allowedIn`, folders where a text rule does not judge), roots with a `*` segment, and a finder that reads `import` statements and ignores comments (its package table reports 3 imports written inside comments, and 0 once comments are removed). That is SC-008; the frontend's own spec adds them under the compatibility rule (R9). dependency-cruiser was measured in an earlier prototype and is not adopted: a new dependency for a result the existing finder already gives here (AGENTS.md "Dependencies").
- **Alternatives considered**: dependency-cruiser now: rejected for version 1. A regex per ban in the blueprint: rejected, it ties the data to a text engine.

## R3. Schema shape and names

- **Decision**: five top-level keys, `version`, `files`, `areas`, `outside`, `rules`. `rules` is a list of rules with a `kind` each: `imports`, `text`, `custom`. `outside` is a list of `{ path, reason }`. The exception list's description is `exceptionsNote`; a text rule's escape patterns are `unless`. Full schema and file in [data-model.md](./data-model.md).
- **Rationale**: FR-003a asks for rules as data of a known kind, so a second rule of an existing kind is a blueprint edit only; a list keeps the order the check reports in. The names say one thing each: `files` is the scope, `text` is what a text rule reads, `unless` reads as the sentence it is. `outside` as a list of items with a `path` field cannot be mistaken for `areas`, which is keyed by name. Areas carry only `path` and `purpose`; their order in the flow is the rule's data.
- **Alternatives considered**: a `layers` mapping with a `step` per layer: rejected, the order shown and the bans applied could disagree (FR-003b). One key per rule id: rejected, the script would have to know the ids.

## R4. Bans derived from the flow; membership in every area

- **Decision**: an `imports` rule's `flow` is an ordered list whose items are an area or a list of side-by-side areas. Every area of a step bans every area of the earlier steps, and may require any later step. `bans` holds only the extra ones. A file belongs to every area whose path holds it; a ban applies when any area of the file is its `from`, and a target is banned when any of its areas is in `to`.
- **Rationale**: FR-003b. Run 9: the flow `[routes, controllers, services, [repositories, infrastructure]]` plus the three written bans give 22 pairs, set-equal to today's `FORBIDDEN`, area by area. Membership in every area means a nested area can only add bans, never lift a parent's: adding `src/services/solana` as an area leaves its files under every `services` ban. Run 9 shows every-area membership gives each of the 174 files exactly today's layer.
- **Alternatives considered**: writing all 22 pairs: rejected, the flow line on the page would be decoration.

## R5. Patterns: one string each, tested one by one, with examples

- **Decision**: a pattern is `{ pattern, matches, doesNotMatch }`, three YAML strings. Shape validation checks each is a string, compiles, matches its `matches` example and not its `doesNotMatch` one. A `text` rule's predicate is `match.some(test) && !unless.some(test)`; patterns are never joined.
- **Rationale**: FR-008. A non-string or an expression that silently matches nothing would make the rule pass for the wrong reason; the examples catch both and tell a reader what each line is for. Run 9: the four `match` patterns joined with `|` equal today's `CLIENT` expression, the two `unless` ones equal `WRAPPED`, all examples hold, and the per-pattern predicate equals `opensBareClient` on all 174 files (0 differ). Plain YAML scalars need no escaping; run 10 shows the file unchanged by Prettier.
- **Alternatives considered**: one joined alternation: rejected, a bad item breaks the whole expression and the error cannot name it.

## R6. Folders outside the areas, and coverage

- **Decision**: `outside` lists every folder directly under a root that is not covered by an area, each with a one-line reason. A folder directly under a root is covered when it equals or sits inside an area's path, or equals an `outside` path; a root that equals or sits inside an area's path is covered whole; skipped folder names are exempt. An uncovered folder is a finding; so is an `outside` path that is not a folder (the owner chose to fail on a stale entry), is not directly under a root, or sits inside an area. An area's path must hold at least one file the rules read.
- **Rationale**: FR-008. Without coverage a new folder under `src/` silently escapes every `imports` rule; without the stale check the list drifts from the tree. An `outside` path inside an area would claim a folder the area's rules still judge. An area path that holds no file of the scope (a trailing slash, a leading `./`, a skipped folder) is a rule that judges nothing; run 9 shows a trailing slash caught. Run 11: `src` holds 14 folders; `__tests__` is skipped and the other 13 are covered by 7 areas and 6 outside entries (run 9, tree level: no finding).
- **Alternatives considered**: listing `src/__tests__` under `outside`: rejected, a later `src/__mocks__` would need a reason for a folder no rule reads.

## R7. Rule identity, the custom finders, and the summary line

- **Decision**: every rule has a unique `id` and a printed `label`. A `custom` rule names a `finder` from a table in the script (`undocumentedRoutes`, `pathsWithNoRoute`). The clean summary line lists every rule by its label with its exception count, in blueprint order: `architecture: no new finding (15 layers, 7 outbound, 0 undocumented route and 1 documented path with no route entries left to fix)`.
- **Rationale**: the script holds one finder per kind plus the two custom finders (FR-005); everything printed comes from the blueprint, with no per-rule field for the summary. Run 15: nothing in the three repositories reads that line (only spec documents quote it, and each check script prints its own), so FR-006 allows the change. Run 9 builds the line from the blueprint.
- **Alternatives considered**: an optional per-rule word for the line, to keep today's text: rejected, a field that exists only to reproduce one sentence.

## R8. Fields the backend does not use stay out of version 1

- **Decision**: version 1 holds only the fields this repository uses (FR-003a). `modules`, `exceptEndings`, a per-ban `fix`, `allowedIn` and `*` roots are not part of it, and the check refuses them as unknown keys (or, for `*`, as a root that is not a folder).
- **Rationale**: a field no blueprint here uses would be code and tests that nothing exercises in this repository (YAGNI), and the compatibility rule (R9) lets the frontend's spec add each one later without a new version. Refusing them, rather than reading and ignoring them, keeps a blueprint from claiming a rule the check does not apply (run 9: all five refused).
- **Alternatives considered**: implementing them now for the frontend: rejected, the frontend's spec owns its engine and can add them with the tests that need them.

## R9. Compatibility

- **Decision**: unknown keys are refused at every level. Adding an optional field later keeps `version: 1`; `version` changes only when an existing field changes meaning. An exception entry's shape belongs to its rule kind.
- **Rationale**: refusing unknown keys turns a misspelt key into a finding (run 9, mutation "a misspelt key"). An optional field an old file lacks cannot be misread, so it needs no new version.

## R10. Comments and the imports finder

- **Decision**: version 1 reads the raw text, as today: the `imports` finder reads relative `require(...)` calls without removing comments, and the `text` finder reads the text as written. `stripComments` and `STRING_OR_COMMENT` stay in the contract check.
- **Rationale**: today a cross-layer `require` inside a comment is a finding, and FR-006 keeps today's behaviour. The contract check's stripper is not safe to reuse here: in 4 files of `src` it takes the `//` of a regex literal ending in an escaped slash (`/^ipfs:\/\//`) for a comment and removes the code after it on that line (run 17). On today's tree the choice changes nothing: `src` holds 1 commented `require`, within one area (run 16), and the prototype gives 15 edges with or without stripping (run 12).
- **Known ceiling**: an ESM `import` is invisible to the finder, and a commented cross-layer `require` is a finding; this repository is CommonJS. Which statements the finder reads is the finder's choice, not the format's (data-model.md), so a later finder can change both without a new format version.

## R11. Judging and freshness are two steps

- **Decision**: `check(root, chains, loaded)` returns the blueprint findings if any, else the rule findings. `freshness(root, blueprint)` compares the page rendered in memory with the committed one. The CLI runs `check`, then `freshness` when the blueprint is valid. `--write` needs only a valid blueprint.
- **Rationale**: the "identical findings" proof and the fixtures compare rule findings only, so a page difference cannot hide in them. A page must be writable while code findings exist, or a contributor who changes a rule and fixes code in one change cannot regenerate.

## R12. Shared helpers stay in the architecture check

- **Decision**: `finding`, `isMapping`, `isText`, a new `readYaml(root, file)` (the `try { load } catch` of `loadContracts`) and `generatedFindings(root, rendered, command, source)` (the missing and differs branches of the contract check's `generatedFindings(root, rendered)`, whose `rendered` is a `Map` from file to text) live in `scripts/check-architecture.mjs`; the contract check imports them and passes its own wording.
- **Rationale**: fewer files than a `scripts/lib/` module. The contract check already imports from the architecture check, never the reverse, so no import cycle. One copy keeps `check:duplication` at or under its ceiling.
- **Alternatives considered**: `scripts/lib/yaml-check.mjs`: rejected, one more file for a few small functions.

## R13. How the contract check gets the client patterns

- **Decision**: the contract check loads the blueprint of the tree it judges, at shape level only: `repoOf(root, chains)` calls `loadBlueprint(root, { tree: false })`, throws when it has findings, requires a rule with id `outbound` and `kind: text` (a clear message otherwise), and stores `textTest(rule)` on `repo`; `contextOf` carries it to its two readers. Its fixtures write a small `architecture.yaml` with `areas: {}`, `outside: []` and one `text` rule holding the three patterns they exercise.
- **Rationale**: the contract fixtures judge fixture code against fixture data, and shape level means they need no folders for the blueprint's sake. Run 14: those fixtures use only `fetch(` and `require('axios')` among the client patterns. The one coupling is the rule id `outbound`, which the contract check names.
- **Alternatives considered**: tree level in the contract check: rejected, every contract fixture would need the coverage lists. Building the predicate at module load: rejected, a read at import time.

## R14. The generated page and where freshness runs

- **Decision**: `docs/ARCHITECTURE-RULES.md`, rendered by `renderRules(blueprint)` from the blueprint alone, listed in `.prettierignore` as `docs/features/` is. Freshness runs inside `check:architecture`, so the CI step "Architecture rules" and the pre-commit hook line stay as they are.
- **Rationale**: FR-010 to FR-013. Rendering from data alone gives no date or machine path. The hook judges the working tree: a page regenerated but not staged passes the hook and is caught by CI.
- **Alternatives considered**: a generated block inside `docs/ARCHITECTURE.md`: rejected by FR-011. A second script or CI step: rejected by FR-013.

## R15. Proving "no behaviour change" and what protects the scripts

- **Decision**: three saved runs before the change and the same three after, compared with `diff`: the CLI output and exit status (the summary line is expected to change, nothing else); every raw finding with every exception list empty (23 items, run 2); the contract check CLI. Commands in [quickstart.md](./quickstart.md). What protects `scripts/`: the two fixture suites (run first in their CI steps), `lint:check`, `check:duplication` and knip's unused-file pass; `check:cycles` and the unused-export pass do not read `scripts/`.

## Runs

1. `time npm run -s check:architecture`: `architecture: no new finding (15 layer, 7 outbound and 0 undocumented-route entries left to fix)`, exit 0, 0.134 s total.
2. Today's `check(root, BLOCKCHAINS, { layerDebt: [], clients: [], undocumented: [], elsewhere: [] })`: 23 findings (15 `layers`, 7 `outbound`, 1 `documented path with no route`).
3. `node --test scripts/check-architecture.test.mjs`: 7 tests. `node --test scripts/check-contracts.test.mjs`: 88 tests. All pass.
4. `npm run -s check:contracts`: `contracts: no finding (19 contracts, 4 uncovered triggers left)`.
5. `ls src/network-capabilities` and `md5 -q src/network-capabilities/*.js | sort -u | wc -l`: five stage files (develop, local, main, prod, staging), 5 distinct; the guide says "The four stage files are **byte-identical today**" (line 14).
6. `sed -n 3,6p src/utils/*.js` and `grep -n Empty src/utils/AGENTS.md`: `bitcoin-address.js` and `solana-address.js` hold address checks for request parameters; the guide says "Empty (only this file)" (line 10).
7. `wc -w AGENTS.md CLAUDE.md`: 8,705 + 61 = 8,766. Planned texts measured with `wc -w`: the "Main flow" block of root `AGENTS.md` (lines 38-44) goes from 37 words to 13, the "Tooling" architecture bullet (line 137) from 107 to 68, so root `AGENTS.md` becomes 8,642.
8. `find src -name AGENTS.md | wc -l`: 33 nested guides; `src/constants/AGENTS.md` lines 20-22 restate a layer rule; `src/analytics/AGENTS.md` says the folder is outside the layering, which stays true.
9. `node v3/prove.mjs <repo> data-model.md --mutations` (session scratchpad): 21 checks pass, 0 fail: shape and tree level give no finding; `match` joined equals `CLIENT`, `unless` joined equals `WRAPPED`; labels and fix messages equal the script's four, in order; derived plus written bans 22 pairs equal `FORBIDDEN`; the four lists equal (15/7/0/1, same order); `files` equals the script walk's literals; the walk gives the same 174 files; every-area membership gives each file today's layer (0 differ); the `imports` finder, reading relative requires in raw text, gives the same 15 edges as `layerEdges()` in the same order, equal to the `layers` list; the per-pattern predicate equals `opensBareClient` on 174 files, and the `text` finder gives the same 7 files as `directClients()` in the same order, equal to the `outbound` list; `modules`, `exceptEndings`, a ban `fix`, `allowedIn`, an empty `flow`, empty `bans` and a `*` root are refused (7); the summary line is built. Mutations caught 10 of 10: one `match` pattern removed, one `unless` pattern removed, `__mocks__` removed from the skipped folders, a fix text changed, a label changed, a nested area added, a `kind` changed, a misspelt key, an area path with a trailing slash, an `outside` path inside an area.
10. `npx prettier --stdin-filepath architecture.yaml` on the blueprint block: output equals input.
11. `ls -p src`: 14 folders (`__tests__`, `analytics`, `availability`, `constants`, `controllers`, `infrastructure`, `jobs`, `middlewares`, `network-capabilities`, `repositories`, `resources`, `routes`, `services`, `utils`) and 2 root files.
12. `node v3/engine.mjs <backend> v3/backend.yaml` (prototype), with and without `--strip-comments`: 1 root, 174 files, 0 blueprint findings, `layers` 15 found / 15 listed / 0 new / 0 fixed, `outbound` 7 / 7 / 0 / 0.
13. `node v3/engine.mjs <frontend> v3/frontend.yaml`: 8 roots, 1409 files, 0 blueprint findings, `backendCalls` 2 / 2 / 0 / 0, `networkCalls` 2 / 2 / 0 / 0, `ownership` 3 new; with `--strip-comments`, `ownership` 0.
14. `grep -c` of `scripts/check-contracts.test.mjs`: `fetch(` on 19 lines, `require('axios')` on 2, `new Connection` / `createUmi` / `createBudgetedConnection` on 0.
15. `grep -rln "no new finding"` over the three repositories (no `node_modules`, no `.git`): spec documents and the two `scripts/check-architecture.mjs` files (each prints its own line); no CI file, hook or script reads it.
16. `grep -rnE "^\s*(//|\*|/\*).*require\(" src` without tests and specs: 1 line, `src/services/multichain/balance-providers/index.js:21`, a services file naming a services file.
17. `node v3/strip-audit.mjs <repo>` (session scratchpad), the contract check's `STRING_OR_COMMENT` applied to the 174 files: in 4 files (`src/analytics/handler.js`, `src/resources/solana/content-urls.js`, `src/services/shared/scam-service.js`, `src/services/solana/token-catalog-service.js`) a regex literal ending in an escaped slash is read as the start of a `//` comment, removing the code after it on that line.
