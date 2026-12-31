# Implementation Plan: Architecture blueprint, version 1

**Branch**: `feat/024-architecture-blueprint` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/024-architecture-blueprint/spec.md`

## Summary

Every structural rule, the file scope and every frozen list move out of `scripts/check-architecture.mjs` into one YAML file at the repository root, `architecture.yaml` (keys `version`, `files`, `areas`, `outside`, `rules`). Rules are a list of kinds `imports`, `text` and `custom`. The check keeps one finder per kind plus the two route finders, reaches the same findings as today, and compares a page rendered from the blueprint, `docs/ARCHITECTURE-RULES.md`, with the committed one; `npm run generate:architecture` writes it. The contract check reads the outbound patterns from the same blueprint. Hand-written prose points to the page instead of restating the layer order; the three false statements are corrected. Findings, counts (15/7/0/1) and exit status stay identical; the clean summary line changes as FR-006 allows.

## Technical Context

**Language/Version**: JavaScript, ESM scripts (`.mjs`) on Node 24 (`.nvmrc`).

**Primary Dependencies**: js-yaml (installed), Node stdlib. No new dependency (research.md R2).

**Storage**: `architecture.yaml` (input), `docs/ARCHITECTURE-RULES.md` (generated, committed).

**Testing**: `node:test` fixture suites `scripts/check-architecture.test.mjs` (every tree from a fixture blueprint) and `scripts/check-contracts.test.mjs` (a fixture blueprint, two new tests).

**Target Platform**: pre-commit hook and GitHub Actions (job `checks`, step "Architecture rules").

**Performance Goals**: check plus page comparison under 5 s (SC-006); today 0.134 s (research.md, run 1).

**Constraints**: no new finding on the current tree (FR-006, FR-017); deterministic page (FR-010); root `AGENTS.md` + `CLAUDE.md` at most 8,766 words (run 7); public repository, so nothing that describes an exploitable weakness and no secret value.

**Scale/Scope**: 7 areas, 6 outside folders, 4 rules, 6 patterns, 23 exception entries, 174 files read; 33 nested folder guides, 3 of which change (runs 5, 6, 8, 9).

No item is left as NEEDS CLARIFICATION: every choice is settled in [research.md](./research.md).

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

`.specify/memory/constitution.md` is the unfilled spec-kit template; the gates come from root `AGENTS.md`, as in spec 023. All pass before and after design.

| Gate (AGENTS.md)                                                          | After design                                                                      |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Dependencies: existing code, stdlib, installed dependency, then a new one | js-yaml only; dependency-cruiser not adopted (R2)                                 |
| Tooling conventions: `scripts/check-<topic>.mjs`, lists only shrink       | Same script and step; `generate:architecture` mirrors `generate:contracts`        |
| Duplication ceiling only goes down (`check:duplication`)                  | Shared helpers exist once (R12)                                                   |
| Tests at the nearest layer                                                | One fixture per FR-008 case; freshness, determinism, `--write`                    |
| Format enforced (`format:check`)                                          | Blueprint Prettier-clean (run 10); the page joins `.prettierignore`               |
| Secrets never in the repo; public repository                              | The blueprint holds paths, patterns and rule text the script already publishes    |
| Public contracts unchanged                                                | No `.js` file under `src/` changes; three nested guides only                      |
| Maintenance trigger "Change what CI checks"                               | The architecture step also checks the page; its comment names `architecture.yaml` |

Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/024-architecture-blueprint/
├── plan.md              # This file
├── research.md          # decisions R1-R15 and the runs behind every number
├── data-model.md        # format, validation table, the full blueprint, page sections, finding shapes
├── quickstart.md        # baseline and proof commands per story
└── contracts/cli.md     # commands, exports, contract-check changes
```

### Source code (repository root)

```text
architecture.yaml                   # new: the blueprint (full content in data-model.md)
scripts/check-architecture.mjs      # changed: rule data out; loader, finders, renderer, freshness, --write
scripts/check-architecture.test.mjs # changed: fixture blueprints
scripts/check-contracts.mjs         # changed: imports the moved helpers; patterns from the blueprint
scripts/check-contracts.test.mjs    # changed: a fixture blueprint in repo(), two new tests
docs/ARCHITECTURE-RULES.md          # new, generated, committed
docs/ARCHITECTURE.md                # "Main flow" order replaced by a pointer
src/network-capabilities/AGENTS.md  # five stage files, which differ
src/utils/AGENTS.md                 # lists bitcoin-address.js and solana-address.js
src/constants/AGENTS.md             # the cross-layer sentence points to the page
package.json                        # "generate:architecture": "node scripts/check-architecture.mjs --write"
.prettierignore                     # docs/ARCHITECTURE-RULES.md
.github/workflows/ci.yml            # comment of step "Architecture rules" names architecture.yaml
README.md                           # one scripts line; the check line names architecture.yaml; the page in "Documentation"
AGENTS.md                           # "Repo shape" and "Tooling" point to the blueprint and the page
```

No new script or module: one new data file and one generated page; everything else is an edit.

## Module layout: `scripts/check-architecture.mjs`

Format, field rules and validation cases: [data-model.md](./data-model.md). Exports and contract-check changes: [contracts/cli.md](./contracts/cli.md). In file order:

| Function                                                                                 | Role                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `finding(id, field, what, fix)`, `isMapping(value)`, `isText(value)`                     | moved from the contract check, unchanged                                                                                                                                                                        |
| `readYaml(root, file)`                                                                   | `{ data }` or `{ error }` (first line of the js-yaml message); extracted from `loadContracts`                                                                                                                   |
| `generatedFindings(root, rendered, command, source)`                                     | `rendered` is a `Map` from file to text; the missing and differs branches of the contract check's `generatedFindings(root, rendered)`; `source` is the whole verb phrase (contracts/cli.md describes the split) |
| `blueprintShape(data)` → findings                                                        | the shape rows of the validation table; pure, no file system; built on `isMapping`, `isText` and `finding` so it adds no duplicated block (`check:duplication` must not rise)                                   |
| `sourceFiles(root, files)` → paths                                                       | today's walk, with roots, extensions and skips from `files`; repository-relative, sorted                                                                                                                        |
| `blueprintTree(root, blueprint)` → findings                                              | the tree rows: roots are folders; each area path is a folder holding at least one file of `sourceFiles`; each `outside` path is a folder directly under a root and inside no area; coverage                     |
| `loadBlueprint(root, { tree = true } = {})` → `{ blueprint, errors }`                    | missing file, `readYaml`, `blueprintShape`, then `blueprintTree` when shape is clean and `tree` is true                                                                                                         |
| `areasOf(areas, file)` → names                                                           | every area whose path equals or holds the file                                                                                                                                                                  |
| `bansOf(rule)` → bans                                                                    | derived from `flow` (each area of a step: `to` = every area of the earlier steps), then the written `bans`                                                                                                      |
| `textTest(rule)` → `(text) => boolean`                                                   | `match.some(test) && !unless.some(test)`, each pattern compiled once; replaces `opensBareClient`                                                                                                                |
| `resolveModule(from, request, extensions)`                                               | today's resolution with the extensions passed in                                                                                                                                                                |
| `FINDERS = { imports, text }`, `(root, files, rule, blueprint)` → items                  | `imports`: relative `require(...)` calls in the raw text, as `layerEdges` reads them; an edge when any area of the target is banned for any area of the file. `text`: files `textTest` accepts                  |
| `CUSTOM = { undocumentedRoutes, pathsWithNoRoute }`, `(root, chains, blueprint)` → items | today's comparison of `codeRoutes` and `documentedRoutes` by `shape`; `routeTable` gets `files.extensions`                                                                                                      |
| `againstList(found, known, label, fix, listFile)`                                        | today's body; `listFile` required                                                                                                                                                                               |
| `routeTable`, `documentedRoutes`, `shape`                                                | unchanged except `routeTable`'s `extensions` argument                                                                                                                                                           |
| `check(root, chains, loaded = loadBlueprint(root))` → findings                           | blueprint errors → return them; else per rule in blueprint order: its finder's items through `againstList(items, rule.exceptions, rule.label, rule.fix, 'architecture.yaml')`                                   |
| `summaryLine(blueprint)`                                                                 | `architecture: no new finding (<count> <label>, … and <count> <label> entries left to fix)`                                                                                                                     |
| `renderRules(blueprint)`                                                                 | the page of data-model.md, one string ending in a newline                                                                                                                                                       |
| `freshness(root, blueprint)`                                                             | `generatedFindings(root, new Map([[PAGE, renderRules(blueprint)]]), 'npm run generate:architecture', 'architecture.yaml renders')`, `PAGE = 'docs/ARCHITECTURE-RULES.md'`                                       |
| CLI                                                                                      | load; invalid → print, exit 1 (also with `--write`). `--write`: write the page, exit 0. Else `check`, then `freshness`; clean → `summaryLine`                                                                   |

Every finder returns a sorted array of strings, sorted as today (`layerEdges` sorts whole edge strings), so the findings come out in today's order. Validation is plain checks per key, as the contract check's `shapeFindings` does; it cannot import those (the contract check imports this script). The script holds no area name, rule id, label, pattern, list entry or file scope; what stays is where the route finders read routes from (`src/index.js`, `src/routes/<chain>/index.js`, `src/constants/blockchains.js`, `docs/openapi.yaml`, the `/v1/<chain>-{env}` prefix) and the relative-`require` expression of the `imports` finder, because those say how code is read, not what a rule allows (quickstart.md lists the grep).

## Contract check changes

Exact list in [contracts/cli.md](./contracts/cli.md). In short: it imports the moved helpers and deletes its copies, keeping its own `stripComments`; `loadContracts` goes through `readYaml`; `repoOf` loads the blueprint at shape level only, throws on a finding, requires a rule with id `outbound` and `kind: text`, and stores `textTest(rule)`; `contextOf` takes `repo` and carries it to `systemFindings` and `page`; a constant `EXTENSIONS = ['.js']` feeds `resolveModule` and `routeTable`; its `generatedFindings` wraps the shared one so every message stays byte-identical.

## Prose edits (word budget)

- Root `AGENTS.md` "Repo shape": "Main flow:" and its five bullets (lines 38-44) become "Layers, their order and what each may not require: `docs/ARCHITECTURE-RULES.md`, generated from `architecture.yaml`." "Tooling", architecture bullet (line 137): the three rule descriptions and "in `scripts/check-architecture.mjs`" give way to "The rules and the lists of places that break them today are in `architecture.yaml` (page: `docs/ARCHITECTURE-RULES.md`, rebuilt by `npm run generate:architecture`, never edited by hand)", keeping the first sentence and "A list only shrinks: …". Measured (run 7): 37 → 13 and 107 → 68 words, root `AGENTS.md` 8,705 → 8,642.
- `docs/ARCHITECTURE.md` "Big picture": "Main flow:", the arrow line and the "That is:" bullets become the same pointer; the per-chain mount loop and plug-points stay.
- `src/network-capabilities/AGENTS.md`: five stage files `{develop,local,main,prod,staging}`, "The five stage files differ", "update every stage file" (run 5).
- `src/utils/AGENTS.md` "Current contents": the two helpers, one line each, from their header comments (run 6).
- `src/constants/AGENTS.md` lines 20-22: the reason stays, with a pointer to the page for the rule. `src/analytics/AGENTS.md` stays (its `outside` entry agrees).
- `README.md`: `npm run generate:architecture # rewrite docs/ARCHITECTURE-RULES.md from architecture.yaml`, and a "Documentation" bullet for `docs/ARCHITECTURE-RULES.md`, as spec 023 added `docs/features/`. `ci.yml` step comment: "(rules and lists in architecture.yaml)" instead of the script path.

## Test-first order

A step that writes tests ends red; the next step writes the code and ends green. Commands are in [quickstart.md](./quickstart.md).

1. **Baseline** (green): save the CLI output and exit, the 23 raw findings, the contract CLI output and the word count (quickstart step 0).
2. **Move the shared helpers** (refactor, green): `finding`, `isMapping`, `isText`, `readYaml` and the split `generatedFindings` into the architecture check; the contract check imports them. Proof: the contract suite unmodified and green (88 tests); contract CLI equals the baseline.
3. **Failing tests** (ends red).
   1. Architecture suite: `repo(files, blueprint = BLUEPRINT)` writes the fixture `architecture.yaml` with `dump`, writes a placeholder `.js` file into each area folder (an area must hold one file the rules read) and creates each `outside` folder. Port the seven tests with their assertions, calling the new `check` (the fixed-entry one asserts `architecture.yaml`).
   2. One test per FR-008 case: missing file; invalid YAML; unknown version; an area path that is not a folder; an area path holding no file of the scope (a folder whose only file is skipped: a trailing slash also leaves the real folder uncovered, so it gives two findings); a duplicated exception entry; a pattern that does not compile; a pattern that is not text; a pattern whose example fails; a folder under the root in neither areas nor outside; a stale `outside` entry; an unknown key (a misspelt key). Each gives exactly one `architecture.yaml <field>:` finding from `loadBlueprint`; one test in 3.5 asserts that `check` returns the blueprint findings alone, so no code finding follows them.
   3. The format rules FR-008 does not list: `flow` or `bans` empty; an imports rule with neither; an `outside` path not directly under a root; an `outside` path inside an area; a skipped folder and a root inside an area give no finding.
   4. Every other row of the validation table (data-model.md), in one table-driven test: one array of cases, one loop.
   5. The clean line from `summaryLine` (moved here from step 5, because step 4's proof already shows the new line).
   6. FR-005: a blueprint whose areas are `alpha` and `beta` (flow `[alpha, beta]`) gives a finding for `beta` requiring `alpha` under its own label, and none for `alpha` requiring `beta`.
   7. A written ban adds a finding; a blueprint finding makes `check` return it alone; a nested area inside `services` keeps every `services` ban for its files; a cross-layer `require` inside a comment is a finding, as today.
   8. A second `imports` rule and a second `text` rule report their own items under their own labels, with no script change.
   9. Contract suite: the fixture blueprint in `repo()` and the two new tests (contracts/cli.md).
4. **Loader, finders, check, and the contract switch** (ends green), in three parts: (a) `blueprintShape`, `sourceFiles`, `blueprintTree`, `loadBlueprint`, `CUSTOM` and `summaryLine`, so every validation test and the `summaryLine` test pass; (b) `areasOf`, `bansOf`, `textTest`, `FINDERS`, the new `check`, so the architecture suite passes; (c) `repoOf` and `contextOf` in the contract check. The real `architecture.yaml` from data-model.md lands before (a). Delete the seven constants and four inline messages. Proof: both suites green; quickstart Story 1 `diff`s show only the summary line; the FR-005 grep shows only the accepted remainder.
5. **Page tests** (ends red): two renders equal; a missing, a stale and a hand-edited page are each one `generated:` finding naming the file and `npm run generate:architecture`; `check` returns no page finding; `--write` writes while a code finding exists and refuses on a blueprint finding; a rule with one exception renders it; each statement is on the page.
6. **Page code** (ends green): `renderRules`, `freshness`, the CLI, the npm script, `.prettierignore`; generate and commit the page.
7. **Prose**: the edits above; `wc -w AGENTS.md CLAUDE.md` total at most 8,766.
8. **Full gate** (quickstart.md), including `check:duplication`, which keeps printing `362 duplicated lines, at the ceiling` (it fails above the ceiling and also below it, asking to lower it).

## Interpretations of the spec

- **FR-005**: the route finders' inputs and the relative-`require` expression stay in the script, because they say how code is read, not what a rule allows.
- **FR-008 "an area whose path is not a folder the rules cover"**: a path that is not a folder, or holds no file of the scope.
- **"Side layers"** (FR-009): areas a rule constrains with written bans but that sit in no flow step (`resources`, `constants`).
- **SC-007**: the page states what an area may not require and that any other area may be required, which is how the rule is enforced.

## Known ceilings

- The `imports` finder reads relative `require(...)` calls in the raw text, as today: an ESM `import` is invisible to it, and a cross-layer `require` inside a comment is a finding (R10).
- The `text` rule reads text as written, comments included, as today.
- The `text` rule judges a whole file, so a file with one wrapped call and one bare call passes (the existing ponytail note moves with the finder).

## Risks

- **The contract check throws on a malformed blueprint**: `check:architecture` runs first in CI and in the hook and names the field; the contract check fails loudly with the same text, never passes silently.
- **Hook versus CI**: the hook judges the working tree, so a regenerated page left unstaged passes the hook; CI fails on it.
- **Lambda bundle** gains `architecture.yaml` (`serverless.yml` has no `package` patterns): a few kilobytes of public rule text, as the contracts did in spec 023.

## Complexity Tracking

No constitution or AGENTS.md violation to justify.
