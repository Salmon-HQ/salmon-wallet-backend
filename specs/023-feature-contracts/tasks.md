---
description: 'Task list for spec 023, feature contracts and generated flow diagrams'
---

# Tasks: Feature contracts and generated flow diagrams

**Input**: `specs/023-feature-contracts/` (spec.md, plan.md, research.md, data-model.md, quickstart.md, contracts/)

**Tests**: required. The repository rule is test-first: for every rule of the check, the fixture test that fails is written before the code that makes it pass (fixture style: `scripts/check-architecture.test.mjs`, temp repositories built from an object of files).

**Execution**: one fresh agent at a time, in this clone, on branch `feat/023-feature-contracts`. No `git worktree`, no branch switch, no commit: the supervisor verifies and commits after every phase. No task here is parallel (one writer), so no task carries `[P]`.

## Conventions for every task

- Node 24 first: `export PATH="$HOME/Library/Application Support/Herd/config/nvm/versions/node/v24.21.0/bin:$PATH"`.
- Read only the headings named in your phase, plus the files the task names.
- Finding format, everywhere in `scripts/check-contracts.mjs`: `<feature id> <field>: <what disagrees>\n  <how to fix>` (contracts/cli.md "Finding format (FR-011)").
- **Phase gate** (G), run at the end of every phase from Phase 2 on; every command must exit 0:

  ```bash
  node --test scripts/check-architecture.test.mjs && npm run -s check:architecture \
    && node --test scripts/check-contracts.test.mjs \
    && npm run -s lint:check && npm run -s check:dead-code && npm run -s check:duplication \
    && npx prettier --check scripts specs/023-feature-contracts
  ```

  `check:dead-code` and `check:duplication` are in G because the pre-commit hook runs them on the supervisor's commit. jscpd scans `scripts/` and does not skip `*.test.mjs`: share fixture code through a helper inside the test file instead of copying blocks from `check-architecture.test.mjs`.

## Phase 1: Foundational, shared helpers in `check-architecture.mjs`

**Purpose**: expose the resolver and list logic the new check reuses (R2), with no change in what `check:architecture` reports.

**Read**: research.md "R2. What is reused from `scripts/check-architecture.mjs`"; plan.md "Source Code (repository root)" and "Risks" (the bullet on exporting).

- [x] T001 Save today's output for comparison (`npm run -s check:architecture > "$TMPDIR/arch-before.txt"`), then in `scripts/check-architecture.mjs` extract `routeTable(root, chains)` returning `{ key, file, statement }` per route (`file` repository-relative with `/`, `statement` the text of the matched `router.<method>(…)` call, used later to find `powerupGate(`), and make `codeRoutes` return the sorted unique `key`s of `routeTable`. Done when: `node --test scripts/check-architecture.test.mjs` passes its 7 tests and `npm run -s check:architecture | diff - "$TMPDIR/arch-before.txt"` prints nothing.
- [x] T002 In `scripts/check-architecture.mjs` export `routeTable`, `resolveModule` and `againstList`, give `againstList` a fifth parameter `listFile` (default `'scripts/check-architecture.mjs'`) used in its "Delete it from the list in …" message, and export a predicate `opensBareClient(source)` (`CLIENT` matches and `WRAPPED` does not) that `directClients` now uses. Done when: the two commands of T001 pass again and `npm run -s lint:check && npm run -s check:dead-code && npm run -s check:duplication` exit 0.

**Checkpoint**: supervisor commits Phase 1.

## Phase 2: User Story 1, loading and identity (Priority: P1)

**Goal**: contracts are found, parsed, refused when malformed or holding a secret, and tied to their AGENTS.md id.

**Read**: plan.md "Check order inside `check(root, chains, lists)`" steps 1-3; data-model.md "Feature contract" (rows `id`, `kind`, required/optional keys), "Outside system" (row `settings`), "Validation that applies to the whole file"; research.md "R1", "R6" (the FR-003 sentence), "R13"; contracts/cli.md "Exported functions" and "Finding format (FR-011)".

- [x] T003 [US1] Create `scripts/check-contracts.test.mjs` with a `repo(files = {}, contracts = …)` helper that writes one minimal valid repository into a temp folder and is reused by every later phase. It holds: `AGENTS.md` with `## API contracts`, one bullet ``- `thing-feature` — … [flow](docs/features/thing-feature.md)``, then a line `Internal contracts`; `src/index.js` mounting `src/routes/shared/thing-router.js` under `/v1` and one `app.use('/v1/solana-:env/nft', txRateLimit)`; the router declaring `router.get('/thing/:id', …)` and requiring a controller, which requires a service and a resource under `src/resources/`; the service calling `providerCall('alpha', …)` and reading `process.env.ALPHA_URL`; `src/infrastructure/providers/profiles.js` exporting `PROVIDER_NAMES: ['alpha', 'beta']`; `src/constants/networks.js` exporting `[{ id: 'solana-mainnet' }]`; `src/network-capabilities/network-capabilities-main.js` exporting `{ sections: { transactions: {} }, powerups: {} }`; `src/middlewares/error-handler.js` holding `'server_error'`; `docs/openapi.yaml` with `/v1/thing/{thingId}`; `serverless.yml` with a `functions:` block holding one non-scheduled function; and `src/routes/shared/thing-feature.contract.yaml`, a full contract for that route with every required key of data-model.md. Tests call `check(root, [], { uncovered: [] })`. Write failing tests for: the valid repo has no finding; invalid YAML; a YAML list instead of a mapping; an unknown top-level key; a missing required key; a string holding `://` (FR-003); a 32-character token-shaped value with a digit (SC-006); a lower-case setting name; `id` different from the file stem; two contracts with one id; an id with no bullet in AGENTS.md "API contracts"; a bullet without the `docs/features/<id>.md` link; an AGENTS.md link to `docs/features/other.md` with no contract. Each assertion matches the feature id, the field and the fix line. Done when: `node --test scripts/check-contracts.test.mjs` exits non-zero because `scripts/check-contracts.mjs` does not exist yet.
- [x] T004 [US1] Create `scripts/check-contracts.mjs` with a header comment in the style of `check-architecture.mjs` (what it judges, how to fix, usage), `loadContracts(root)` (discovery with `readdirSync(…, { recursive: true })` under `src/`, sorted by path) and `check(root, chains, lists = {})` running steps 1-3 of plan.md (a contract that fails step 1 is not judged further). No CLI block yet. Done when: the T003 tests pass and G passes.

**Checkpoint**: supervisor commits Phase 2.

## Phase 3: User Story 1, trigger, placement and the file chain (Priority: P1)

**Goal**: FR-005 bullets 1 and 2: the trigger exists in code and in `docs/openapi.yaml` (or `serverless.yml` for a job), and every listed file exists and requires the next.

**Read**: plan.md "Check order …" steps 4-5; data-model.md "Feature contract" rows `trigger`, `files`, `resource`, `cache`, `onFailure`; research.md "R1", "R9"; contracts/cli.md "Finding format (FR-011)" (trigger and files examples).

- [x] T005 [US1] In `scripts/check-contracts.test.mjs` add failing tests: a trigger that is no route; a route with no path of the same shape in `docs/openapi.yaml`; a contract whose folder is not the folder of `files[0]`, and a `files[0]` that does not declare the trigger; a listed file that does not exist; `files[i]` not requiring `files[i+1]` directly; `resource` outside `src/resources/` or required by no listed file; `cache.file` required by no listed file; `onFailure[].path[0]` not in `files`, and a path file not requiring the next; a job contract whose function is missing from `functions:`, whose `schedule.rate` differs, or whose `handler` module is not `files[0]`; a `serverless.yml` with a `!Sub` tag outside `functions:` still loads. Done when: `node --test scripts/check-contracts.test.mjs` fails only on these new tests.
- [x] T006 [US1] In `scripts/check-contracts.mjs` implement steps 4-5 using `routeTable`, `documentedRoutes` and `resolveModule` imported from `./check-architecture.mjs` (shape compare as `check-architecture` does) and the `functions:` slice of `serverless.yml` (R9). Done when: G passes.

**Checkpoint**: supervisor commits Phase 3.

## Phase 4: User Story 1, providers reached (Priority: P1)

**Goal**: FR-005 bullet 3, FR-006 and FR-007: every provider profile the feature's code can reach is declared, directly or through `uses`, with the setting names the code reads.

**Read**: plan.md "Check order …" steps 6-7 and "Risks" (first bullet); data-model.md "Outside system", "Relationships", "State of an `outsideSystems` entry reached through another feature"; research.md "R3", "R4", "R5", "R6", "R10"; contracts/cli.md "Finding format (FR-011)" (outsideSystems examples).

- [x] T007 [US1] In `scripts/check-contracts.test.mjs` add failing tests: a file two `require`s below the service calls `providerCall('beta', …)` and the contract does not declare `beta` (message names the feature, the file and `beta`); a file with a non-literal `providerCall(profile, …)` and a profile-name literal counts that profile; a non-literal `providerCall` with no profile-name literal is a finding; a `providerCall` in a router or controller reachable only through `src/routes/` or `src/controllers/` is not followed; a profile not in `PROVIDER_NAMES`; a setting not read by the file calling that profile nor by its direct requires (and passes when read in a direct require); `profile: none` with a `file` that is not a reached bare client (uses `opensBareClient`); an entry `through: other-feature` while a contract `other-feature` exists; `uses: [other-feature]` stops the walk at that contract's files and counts its outside systems as declared; a `uses` id with no contract. Done when: only these new tests fail.
- [x] T008 [US1] In `scripts/check-contracts.mjs` implement steps 6-7: the transitive `require` walk inside `src/` from every listed file (R4 boundaries), profiles per file (R3), reached bare clients (R5), settings (R6), `through`/`uses` (R10). Put the R4 ceiling in a `ponytail:` comment (file-level walk; upgrade path: follow only the names a file destructures). Done when: G passes.

**Checkpoint**: supervisor commits Phase 4.

## Phase 5: User Story 1, errors, networks, availability, stage switch, limits, transaction (Priority: P1)

**Goal**: the rest of FR-005: every remaining checked field is judged against its source of truth (FR-004: referenced, never copied).

**Read**: plan.md "Check order …" step 8; data-model.md "Feature contract" rows `networks`, `availability`, `stageSwitch`, `errors`, `onFailure`, `limits`, `transaction`; research.md "R7", "R8".

- [x] T009 [US1] In `scripts/check-contracts.test.mjs` add failing tests: an error code that is no string literal in a listed or reached file nor in `src/middlewares/error-handler.js` (and a code only in the error handler passes); an `onFailure[].errors` code missing from `errors`; a network id not in `src/constants/networks.js`, and an empty `networks`; `not-region-gated` while the route statement or its router file has `powerupGate(`; `{ capability: x }` without `powerupGate('x')` on the route, or without a row `x` in `DEFAULT_TABLE.capabilities` of a fixture `src/availability/availability-table.js`; `{ section: x }` missing from one stage file; `{ powerup: x }` in no stage's `powerups`; `rateLimit: global` for a trigger under a `txRateLimit` mount, and `tx` for one outside it; `transaction: none` while the walk reaches `src/services/solana/powerups/unsigned-transaction-builder.js`; `{ registry: x }` with no `POWERUPS.x` or empty `programIds` in a fixture `src/services/solana/powerups/registry.js`. Done when: only these new tests fail.
- [x] T010 [US1] In `scripts/check-contracts.mjs` implement step 8. Require `availability-table.js` and `registry.js` only when a contract names a capability or a registry entry. Normalize the `txRateLimit` mount paths (`/v1/solana-:env/nft`) to the trigger's `{param}` form before the prefix compare. Done when: G passes.

**Checkpoint**: supervisor commits Phase 5.

## Phase 6: User Story 3, the uncovered list (Priority: P2)

**Goal**: FR-008: every route and scheduled function has a contract or an entry in a list that only shrinks.

**Independent test**: a new route with neither fails; a listed trigger that gains a contract fails until its entry is deleted.

**Read**: plan.md "Check order …" step 9; data-model.md "Uncovered list"; research.md "R9" (job keys); contracts/cli.md "Finding format (FR-011)" (uncovered examples).

- [x] T011 [US3] In `scripts/check-contracts.test.mjs` add failing tests: a second route with no contract and no entry gives `uncovered trigger: GET …` with the "needs the owner's agreement" fix; an entry whose route has a contract, and an entry whose route no longer exists, give `is fixed. Delete it from the list in scripts/check-contracts.mjs`; a scheduled function is keyed `job <functionName>` and judged both ways; a function with no `schedule` event is ignored. Done when: only these new tests fail.
- [x] T012 [US3] In `scripts/check-contracts.mjs` implement step 9 with `againstList(found, UNCOVERED_TRIGGERS, 'uncovered trigger', fix, 'scripts/check-contracts.mjs')` and export `UNCOVERED_TRIGGERS` with the 26 entries of data-model.md "Uncovered list". Done when: G passes, and this prints `true`: `node --input-type=module -e "import {routeTable} from './scripts/check-architecture.mjs'; import {UNCOVERED_TRIGGERS as U} from './scripts/check-contracts.mjs'; import {createRequire} from 'node:module'; const {BLOCKCHAINS}=createRequire(import.meta.url)('./src/constants/blockchains.js'); const r=[...new Set(routeTable('.',BLOCKCHAINS).map(x=>x.key))].filter(k=>k!=='GET /v1/solana-{env}/account/{address}/transactions'); console.log(r.every(k=>U.includes(k)) && U.filter(k=>!k.startsWith('job ')).length===r.length && U.length===26)"`.

**Checkpoint**: supervisor commits Phase 6.

## Phase 7: User Story 2 and 4, generated pages, index and staleness (Priority: P1)

**Goal**: FR-009, FR-010, FR-012 and the index (US4): one page per contract with a Mermaid flowchart and checked/reviewer marks, one index, byte-deterministic, and the check fails on any committed file that differs.

**Read**: plan.md "What the page marks as checked and as reviewed by a person (FR-012)" and "Check order …" step 10; data-model.md "Generated page" and "Feature index"; research.md "R11", "R12", "R15"; contracts/cli.md "Commands" and "Finding format (FR-011)" (generated examples).

- [x] T013 [US2] In `scripts/check-contracts.test.mjs` make `repo()` write the output of `render(root, chains)` into the fixture after its files, then add failing tests: `render` twice gives byte-identical output that contains no date and not the temp root path; the page has the sections of data-model.md "Generated page" in order, a fenced `mermaid` block starting `flowchart TD`, a facts table whose `Checked by` column says `check` or `reviewer` as in plan.md (FR-012), and the "What the check cannot judge" list; the index `docs/features/README.md` has one row per contract sorted by id; a stale page (contract field changed) and a hand-edited page each give `generated: docs/features/<id>.md differs from its contract.` with `npm run generate:contracts`; a missing page is a finding; `docs/features/old-feature.md` with no contract gives `has no contract behind it`. Done when: only these new tests fail.
- [x] T014 [US2] In `scripts/check-contracts.mjs` implement `render(root, chains)` (page, Mermaid per R12, index) and step 10, and add the CLI block (as in `check-architecture.mjs`): no flag prints findings and exits 1, or prints `contracts: no finding (<n> contract(s), <m> uncovered triggers left)`; `--write` writes every rendered file, deletes any other file under `docs/features/`, and writes nothing while a finding other than `generated:` remains. Done when: G passes.

**Checkpoint**: supervisor commits Phase 7.

## Phase 7b: Format version and owner (owner decision of 2026-12-10)

- [x] T014b [US1] In `scripts/check-contracts.test.mjs` add failing tests (missing `version`, unknown `version`, missing or empty `owner`), add `version: 1` and `owner` to the fixture's default contract, then in `scripts/check-contracts.mjs` make both required: the check refuses a version other than `1` naming the known versions, and an empty owner; the page shows `owner` in its Facts table marked `reviewer` and the index gains an `Owner` column. Update data-model.md "Feature contract" with the two rows. Done when: G passes.

## Phase 8: User Story 1, the history contract lands (Priority: P1) MVP

**Goal**: FR-013 and FR-015 on the real repository: `npm run check:contracts` passes and the history page answers the three partner questions.

**Independent test**: quickstart.md "US1" and "US2" steps pass by hand, then everything is reverted.

**Read**: spec.md "FR-013", "FR-015"; plan.md "Plug-in points" rows `package.json`, `.prettierignore`, `AGENTS.md "API contracts"`; data-model.md "Generated page" (expected diagram); quickstart.md "US1", "US2", "US4".

- [x] T015 [US1] Add `"check:contracts": "node scripts/check-contracts.mjs"` and `"generate:contracts": "node scripts/check-contracts.mjs --write"` after `check:architecture` in `package.json`, and add `docs/features/` with a comment (generated by `npm run generate:contracts`; the check owns the bytes) to `.prettierignore`. Done when: `npm run -s check:contracts` runs (it may still report findings) and `npx prettier --check package.json .prettierignore` exits 0.
- [x] T016 [US1] Create `src/routes/solana/solana-transaction-enrichment.contract.yaml` from `specs/023-feature-contracts/contracts/solana-transaction-enrichment.contract.yaml` without its three leading comment lines. Done when: `npx prettier --check src/routes/solana/solana-transaction-enrichment.contract.yaml` exits 0 and `npm run -s check:contracts` reports no finding other than `generated:` and the AGENTS.md link (fix any other finding in the contract only if the code proves the contract wrong; otherwise stop and report).
- [x] T017 [US1] In `AGENTS.md` "API contracts", cut the `solana-transaction-enrichment` bullet (FR-015): remove only the facts the contract carries (provider routing "Triton only", the `-32601` fallback sentence with `TRITON_HISTORY_METHOD_MISSING` and "there is no second provider"), keep response shape, `_source` enum, memo rule, spam rule, parser and v1 rules, hydration fields, the `@solana/web3.js` pin and the local-validator line, and add a link to `docs/features/solana-transaction-enrichment.md`. Done when: `npm run -s check:contracts` reports only `generated:` findings and `npx prettier --check AGENTS.md` exits 0.
- [x] T018 [US1] Run `npm run generate:contracts` to create `docs/features/README.md` and `docs/features/solana-transaction-enrichment.md`. Read the page against the code: it names Triton One, the public cluster, CoinGecko and NFT metadata hosts via other features, the three networks, "not region-gated" marked `check`, stage switch `transactions`, and both failure outcomes (SC-001). Done when: `npm run -s check:contracts` prints `contracts: no finding (1 contract, 26 uncovered triggers left)`, and `npm run -s generate:contracts && git diff --exit-code docs/features` exits 0 after the files are staged (`git add docs/features` first, no commit).
- [x] T019 [US1] Run quickstart.md "US1" steps 3-4 and "US2" steps 1-3 (each mutation fails the check with the expected message), reverting each mutation. Done when: `git status --short src docs/features` shows only the new contract and the staged generated files, and G plus `npm run -s check:contracts` pass.

**Checkpoint**: supervisor commits Phase 8.

## Phase 9: Polish, wiring the check into CI, the hook and the docs

**Purpose**: FR-005 (CI and pre-commit) and FR-014 (README, AGENTS.md "Tooling").

**Read**: plan.md "Plug-in points" rows `.github/workflows/ci.yml`, `.githooks/pre-commit`, `README.md`, `AGENTS.md "Tooling"`; research.md "R14".

- [x] T020 In `.github/workflows/ci.yml`, job `checks`, add a step "Feature contracts" right after "Architecture rules", with a two-line comment in that step's style, running `node --test scripts/check-contracts.test.mjs` then `npm run check:contracts`. Done when: `node -e "const y=require('js-yaml').load(require('fs').readFileSync('.github/workflows/ci.yml','utf8')); const s=y.jobs.checks.steps.map(x=>x.name); const i=s.indexOf('Architecture rules'); console.log(s[i+1]==='Feature contracts')"` prints `true` and `npx prettier --check .github/workflows/ci.yml` exits 0.
- [x] T021 In `.githooks/pre-commit` add `npm run -s check:contracts` after `npm run -s check:architecture`. Done when: `sh -n .githooks/pre-commit` exits 0 and `tail -1 .githooks/pre-commit` prints that line.
- [x] T022 In `README.md` add `npm run check:contracts` and `npm run generate:contracts` lines after `check:architecture` in the scripts block, and `docs/features/` (generated flow pages, one per feature contract) under "Documentation". Done when: `grep -c 'check:contracts\|generate:contracts\|docs/features' README.md` prints at least 3 and `npx prettier --check README.md` exits 0.
- [x] T023 In `AGENTS.md` "Tooling" add one bullet after the Architecture bullet (what a contract is, where it lives, the two commands, that the uncovered list only shrinks, that generated pages are never edited by hand), and in the "Local hooks" bullet change "the five checks" to "the six checks". Done when: `grep -n 'check:contracts' AGENTS.md` shows the new bullet, `grep -c 'six checks' AGENTS.md` prints 1, and `npm run -s check:contracts && npm run -s check:hidden-unicode && npx prettier --check AGENTS.md` exits 0.

**Checkpoint**: supervisor commits Phase 9.

## Phase 10: Final gate and SC-005

**Read**: quickstart.md "Run the gate"; spec.md "SC-005", "SC-007", "FR-016".

- [x] T024 Run the full local gate: `npm run lint:check && npm run test:unit && npm run check:dead-code && npm run check:cycles && npm run check:duplication && npm run check:hidden-unicode && npm run format:check && node --test scripts/check-architecture.test.mjs && npm run check:architecture && node --test scripts/check-contracts.test.mjs && npm run check:contracts`. Done when: it exits 0 and `git diff --name-only c043206 -- src` lists only `src/routes/solana/solana-transaction-enrichment.contract.yaml` (FR-016, SC-007).
- [x] T025 Measure SC-005: `time npm run -s check:contracts` and `time npm run -s generate:contracts`. Done when: the sum of the two `real` times is under 5 s; report both numbers to the supervisor (they go in no file).

## Dependencies and execution order

- Phases run in order, 1 to 10, one agent at a time; each starts from the previous phase's commit.
- Phase 1 blocks everything (exports the check imports). Phases 2-5 build the check rule by rule; Phase 6 (US3) needs only Phase 3 (routes and jobs); Phase 7 (US2, US4) needs the walk of Phase 4 for the diagram edges. Phase 8 needs Phases 2-7, because the real repository passes only when every rule, the uncovered list and the generated output exist together. Phase 9 needs Phase 8 (CI and the hook would fail on a repository without the contract).
- Inside a phase: the test task first, and it must fail for the stated reason before the implementation task starts.

## Implementation strategy

MVP is Phase 8: after it, history has a checked contract and a generated page. Phases 9-10 make it binding in CI and the hook. The next feature's contract is a later change of its own (US3, SC-004) and has no task here.

## Follow-up outside this repository (supervisor)

- SOT knowledge base: `03-dev/Backend Hosting and Deployment.md` and `03-dev/Repository Settings Runbook.md` get one line each for the new CI step "Feature contracts" in job `checks` (AGENTS.md "Maintenance triggers", "Change what CI checks"). Not a task here.

## Phase 11: fixes from the two reviews of cfb2a5b

Each fix is test-first: a fixture test that fails, then the code. Gate G plus `npm run -s check:contracts` at the end.

- [x] R01 `kind` accepts only `http` or `job`; any other value is a finding and the contract is judged no further.
- [x] R02 An error code counts only where the code produces it (an assignment or an object property value), never in a comment or on the right of a comparison. The test that used an array literal is changed with it.
- [x] R03 Comments are removed from a source before `REQUIRE`, `LITERAL_CALL`, `DYNAMIC_CALL` and `ENV` read it.
- [x] R04 A provider profile written as a template literal without interpolation is read like a quoted one.
- [x] R05 From a controller on the path, the walk follows the `require`s whose bound name appears in the handler the route's statement names (`controller.<handler>`); a service only another handler uses stays out. The test that fixed "controllers are not walked" is changed with it.
- [x] R06 `not-region-gated` reads only the route's own statement and the router's `router.use(… powerupGate(…))`, so an open route in a router that gates another route passes.
- [x] R07 `serverless.yml` is loaded whole with a js-yaml schema that takes any `!Tag` as opaque; the hand-cut `functions:` slice and its duplicated try/catch go away. Tests: `!Sub` outside and `!Ref` inside `functions:` both load.
- [x] R08 `looksSecret` also refuses a host with a path (`host.tld/…`) and a token-shaped run of 20 or more characters with a digit. The real contract and the fixtures still pass.
- [x] R09 Types and nested keys: `summary`, `owner`, `trigger` strings; `networks`, `files`, `errors`, `outsideSystems`, `onFailure`, `uses`, `settings` arrays of the right item type; `cache` and `limits` an object or `none`; known keys only inside `cache`, `outsideSystems[]`, `onFailure[]`, `errors[]`. A contract that fails any of these is not rendered, so `--write` never writes `null`, `undefined` or `[object Object]`.
- [x] R10 AGENTS.md links to `docs/features/` are read only inside the "API contracts" section.
- [x] R11 The stale-page finding says the page differs from what the contracts and the code render; a contract with a shape error does not also report its trigger as uncovered or its page as orphaned.
- [x] R12 The CLI entry test compares real paths (`realpathSync(process.argv[1])`), in `check-contracts.mjs` and `check-architecture.mjs`.
- [x] R13 The test file removes every temp repository it creates.
- [x] R14 `render` loses the unused `_chains` parameter and does not load and validate the contracts a second time when `check` already did; `--write` renders once.
- [x] R15 In the page's "Outside systems" table and in the diagram, a system is "reached from" the file that calls its profile (`budgeted-connection.js` for the public cluster), not from a file that only requires that file.
- [x] R16 The history contract lists `429 too_many_requests` (the global rate limit in enforce mode, `src/middlewares/rate-limit.js`); the rule for where an error code may be produced covers the rate-limit middleware of a route under the global or `tx` tier.
- [x] R17 `.gitattributes` gets `docs/features/** text eol=lf`.
- [x] R18 spec.md says what "not region-gated" is checked against (the route is not behind `powerupGate`), in the edge case and in FR-005; data-model.md and contracts/cli.md follow every change above; `docs/features/` is regenerated.
