# Implementation Plan: Feature contracts and generated flow diagrams

**Branch**: `feat/023-feature-contracts` | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/023-feature-contracts/spec.md`

## Summary

Each API feature gets one YAML contract next to the file that declares its trigger. One script, `scripts/check-contracts.mjs`, judges every contract against the code without running it, and renders one Markdown page with a Mermaid `flowchart` per contract plus an index under `docs/features/`. The check reuses the route resolver and require resolver of `scripts/check-architecture.mjs` (three helpers exported, one extracted), follows `require` from the contract's files to find every `providerCall` profile the feature can reach, and fails on any piece that disagrees, on an undeclared profile, on a trigger with neither contract nor uncovered-list entry, and on a generated file that differs from what it would write. The first contract is Solana transaction history (`solana-transaction-enrichment`); the worked example is [`contracts/solana-transaction-enrichment.contract.yaml`](./contracts/solana-transaction-enrichment.contract.yaml). No API behaviour changes.

## Technical Context

**Language/Version**: JavaScript, ESM script (`.mjs`) on Node 24 (`.nvmrc`, `package.json#engines`), same as the other `scripts/check-*.mjs`.

**Primary Dependencies**: js-yaml 5.5.0 (installed, `import { load } from 'js-yaml'`), Node stdlib (`node:fs`, `node:path`, `node:module`, `node:test`). No new dependency.

**Storage**: files in the repository: `src/**/<id>.contract.yaml` (input), `docs/features/*.md` (generated, committed).

**Testing**: `node:test` fixture suite `scripts/check-contracts.test.mjs`, temp repositories built from an object of files, as `scripts/check-architecture.test.mjs` does.

**Target Platform**: developer machines (pre-commit hook) and GitHub Actions `ubuntu-latest` (CI job `checks`).

**Project Type**: repository tooling for an Express/Serverless web service.

**Performance Goals**: check plus in-memory generation under 5 s (SC-005). Reference: `check:architecture` runs in 0.13 s and the prototype require walk over 67 files in 0.03 s (research.md, run 6).

**Constraints**: static reading only, never runs feature code (the check requires only data modules: `blockchains.js`, `networks.js`, `profiles.js`, the stage files, and lazily `availability-table.js` / `registry.js` when a contract names a capability or a registry entry); byte-deterministic output; no secret value in any contract or page; no API change (FR-016).

**Scale/Scope**: 1 contract now; 23 routes and 4 scheduled functions in total (research.md, run 2), so 26 uncovered entries at start.

No item is left as NEEDS CLARIFICATION: each was settled from the code in [research.md](./research.md).

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

`.specify/memory/constitution.md` is the unfilled spec-kit template (placeholders only), so it defines no gate. The repository's rules live in `AGENTS.md`, which says it is the canonical rule source; the gates below are taken from it.

| Gate (AGENTS.md)                                                                                                                                                        | Before design                           | After design                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependencies: existing code, stdlib, installed dependency, only then a new package ("Dependencies")                                                                     | Pass: js-yaml is installed; nothing new | Pass: no schema library, no glob or Mermaid package; reuse of `check-architecture.mjs` helpers                                                                                                                                                    |
| Tooling conventions: `scripts/check-<topic>.mjs`, list that only shrinks, messages that say how to fix, fixtures run before the check in CI ("Tooling", `ci.yml:66-74`) | Pass                                    | Pass: `check-contracts.mjs`, `UNCOVERED_TRIGGERS` via `againstList`, finding format in [contracts/cli.md](./contracts/cli.md)                                                                                                                     |
| Duplication ceiling only goes down (`check:duplication`)                                                                                                                | Pass                                    | Pass: resolver and list logic imported, not copied                                                                                                                                                                                                |
| Dead code: no export no other file names (`check:dead-code`)                                                                                                            | Pass                                    | Pass: each new export of `check-architecture.mjs` is imported by `check-contracts.mjs`; the new script is a knip entry by `scripts/*.{js,mjs}` (`knip.json`)                                                                                      |
| Format enforced (`format:check`)                                                                                                                                        | Pass                                    | Pass with a deliberate exclusion: `docs/features/` joins `.prettierignore`, as `docs/openapi.yaml` already is (R11)                                                                                                                               |
| Secrets never in the repo ("Secrets")                                                                                                                                   | Pass                                    | Pass: FR-003 refusal on every string; settings are names only                                                                                                                                                                                     |
| Public contracts unchanged ("Domain rules")                                                                                                                             | Pass                                    | Pass: no file under `src/` changes except the new YAML                                                                                                                                                                                            |
| Testing: new behaviour with tests at the nearest layer ("Testing rules")                                                                                                | Pass                                    | Pass: one fixture per FR-005/006/007/008/010 rule and FR-003 (SC-002, SC-003, SC-006)                                                                                                                                                             |
| Maintenance trigger "Change what CI checks"                                                                                                                             | Applies                                 | The SOT pages `03-dev/Backend Hosting and Deployment.md` and `03-dev/Repository Settings Runbook.md` (sibling knowledge-base repository) get one line for the new CI step; that edit is outside this repository and is listed as a follow-up task |
| Maintenance trigger "Rename or add a CI job"                                                                                                                            | Does not apply                          | A step is added to the existing job `checks`; no required-check name changes                                                                                                                                                                      |

No violation; Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/023-feature-contracts/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1-R15 and the runs behind every number
├── data-model.md        # Phase 1: contract schema, uncovered list, page and index
├── quickstart.md        # Phase 1: how to prove each user story
├── contracts/
│   ├── solana-transaction-enrichment.contract.yaml   # the first contract, worked example
│   └── cli.md                                        # commands, exports, finding format
└── tasks.md             # Phase 2 (/speckit-tasks), not created here
```

### Source Code (repository root)

```text
scripts/
├── check-architecture.mjs        # changed: export resolveModule, againstList (+ list-file parameter),
│                                 #   opensBareClient; extract routeTable (codeRoutes keeps its output)
├── check-architecture.test.mjs   # unchanged; must still pass
├── check-contracts.mjs           # new: load, check, render, CLI (--write)
└── check-contracts.test.mjs      # new: node:test fixtures

src/routes/solana/
└── solana-transaction-enrichment.contract.yaml   # new: first contract

docs/features/                    # new, generated, committed
├── README.md                     # index
└── solana-transaction-enrichment.md

package.json                      # scripts: check:contracts, generate:contracts
.github/workflows/ci.yml          # job checks: step "Feature contracts" after "Architecture rules"
.githooks/pre-commit              # npm run -s check:contracts after check:architecture
.prettierignore                   # docs/features/
README.md                         # two lines in the scripts block, one under Documentation
AGENTS.md                         # Tooling: one bullet; API contracts: history bullet cut + link (FR-015)
```

**Structure Decision**: one script file holds the check and the generator, because FR-010 makes the check render every page in memory (R13). Shared logic stays in `check-architecture.mjs` and is imported (R2). Contracts sit under `src/`, next to the route that declares each trigger (R1).

## Design

### Check order inside `check(root, chains, lists)`

1. Load: every `src/**/*.contract.yaml`; YAML error, non-mapping, unknown key, missing required key → finding; stop judging that contract.
2. FR-003 scan of every string; settings names shape.
3. Identity: id = file stem, unique, in the AGENTS.md "API contracts" bullet list (lines starting ``- `<id>` `` between `## API contracts` and "Internal contracts"); the bullet links `docs/features/<id>.md`; every `docs/features/*.md` link in AGENTS.md has a contract.
4. Trigger and placement (R1, R9): `routeTable` + `documentedRoutes` (shape compare, as `check-architecture` does), or the `functions:` slice of `serverless.yml`.
5. Files: existence; direct `require` adjacency over `files` and each `onFailure[].path`; `resource` and `cache.file` required by a listed file.
6. Walk (R4) → reached files, their profiles (R3), their bare clients (R5), their string literals.
7. Outside systems: profile in `PROVIDER_NAMES` or `none` + reached bare-client `file`; settings read (R6); every reached profile declared or covered by `uses`; `through` pending vs existing (R10); `uses` ids exist.
8. Errors (R8), networks, availability, stage switch, rate-limit tier, transaction (R7).
9. Uncovered list (FR-008) with `againstList(found, UNCOVERED_TRIGGERS, 'uncovered trigger', fix, 'scripts/check-contracts.mjs')`.
10. Generated files (FR-010): `render()` versus `docs/features/` on disk: differing, missing and orphan files.

### What the page marks as checked and as reviewed by a person (FR-012)

Checked: trigger, placement, networks, availability, stage switch, file existence and adjacency, resource, cache file, outside systems and their settings, "no undeclared profile", error codes exist, rate-limit tier, transaction, `uses`/`through`. Reviewed by a person: the order of `files` as a description of the flow, `summary`, `providerChoice`, every `when`/`outcome`, the status of each error pair and that the set is closed, cache `what`/`where`/`ttlSeconds`, page sizes and paging, and the reach of the walk (R4 ceiling, R5 list).

### Plug-in points

| Where                                    | Change                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `package.json`                           | `"check:contracts": "node scripts/check-contracts.mjs"`, `"generate:contracts": "node scripts/check-contracts.mjs --write"`                                                                                                                                                                                                                |
| `.github/workflows/ci.yml`, job `checks` | step "Feature contracts": `node --test scripts/check-contracts.test.mjs` then `npm run check:contracts`, with a two-line comment in the style of the "Architecture rules" step                                                                                                                                                             |
| `.githooks/pre-commit`                   | `npm run -s check:contracts` after `check:architecture` (it fits: SC-005); the hook's comment and AGENTS.md "Local hooks" bullet say "five checks", which becomes six                                                                                                                                                                      |
| `.prettierignore`                        | `docs/features/` with a comment: generated by `npm run generate:contracts`, the check owns the bytes                                                                                                                                                                                                                                       |
| `README.md`                              | `npm run check:contracts` and `npm run generate:contracts` lines in the scripts block; `docs/features/` under Documentation                                                                                                                                                                                                                |
| `AGENTS.md` "Tooling"                    | one bullet: what a contract is, where it lives, the two commands, that the uncovered list only shrinks, that generated pages are never edited by hand                                                                                                                                                                                      |
| `AGENTS.md` "API contracts"              | the `solana-transaction-enrichment` bullet keeps response shape, `_source` enum, memo rule, spam rule, parser and v1 rules, the `@solana/web3.js` pin; provider routing, the `-32601` fallback, catalog hydration source, cache, errors and limits leave the prose for a link to `docs/features/solana-transaction-enrichment.md` (FR-015) |

### Risks

- **File-level walk over-approximates** (R4): a provider added to burn or transfer code would fail history. Accepted; the message says which file reached it, and the fix is `uses` once the NFT feature has a contract. Marked with a `ponytail:` comment.
- **Prettier and generated Markdown**: solved by `.prettierignore` (R11). Contract YAML is not ignored and the worked example already passes `prettier --check`.
- **`serverless.yml` slicing** relies on `functions:` being a top-level block without CloudFormation tags; a tag added there makes the load fail with a finding that names the file, not a silent pass.
- **Exporting from `check-architecture.mjs`** changes its surface; `check-architecture.test.mjs` must still pass unchanged, which proves `codeRoutes` kept its output.
- **Lambda bundle** gains the contract YAML (no `package.patterns` in `serverless.yml`); a few kilobytes, no secret.
- **SOT pages** describing CI are in another repository; the follow-up is listed, nothing checks it (AGENTS.md maintenance table).

## Complexity Tracking

No constitution or AGENTS.md violation to justify.
