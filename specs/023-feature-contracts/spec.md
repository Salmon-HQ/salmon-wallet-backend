# Feature Specification: Feature contracts and generated flow diagrams

**Feature Branch**: `feat/023-feature-contracts`

**Created**: 2026-12-10

**Status**: Draft

**Input**: User description: "Feature contracts and generated flow diagrams. Every feature of the API is described by one small declaration file kept next to its code, with the same fields for every feature. A check compares each declaration with the code and fails the build when they disagree, and a generator turns the declarations into flow diagrams (Mermaid) and a readable page per feature. The documentation of how each feature works is therefore produced from the same source as the code and cannot be maintained separately. The first feature covered is Solana transaction history; the others follow one by one."

## Why

Partners, and the agents they work through, ask how a feature works: which provider it calls, where it is offered, what happens when the provider fails. Today the answer is written by hand in five places that nothing cross-checks (the frontend Powerup manifests, the backend Powerup registry, the availability table, `docs/openapi.yaml`, the company knowledge base), plus the prose of AGENTS.md "API contracts", so an answer can be confidently wrong.

Rule agreed with the owner: an agent may **write** a contract; only a machine (CI) **judges** whether it matches the code.

Prior art in this repository, which the contract follows rather than replaces: the Powerup registry (`POWERUPS`, asserted at build time), the provider profiles (`PROFILES`), the availability table, the per-stage network capabilities, and `scripts/check-architecture.mjs` (rules with lists that only shrink, failure messages that say how to fix).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A verified answer about transaction history (Priority: P1)

A partner (or their agent) opens the generated page for Solana transaction history and reads, without opening code: the trigger, the networks it answers on, the files a request passes through in order, every outside system with the name of the setting its address or credential comes from, what is cached and for how long, what happens when the provider fails, the closed set of error codes, and the limits. Every fact on the page that a machine checked is marked as checked; the rest is marked as reviewed by a person.

**Why this priority**: it is the whole value of the feature on one feature; everything else scales it.

**Independent Test**: with only the history contract, the check and the generator in place, CI passes on the current code, and the generated page answers the three partner questions (provider, where offered, provider failure) from its own text.

**Acceptance Scenarios**:

1. **Given** the history contract and the current code, **When** CI runs, **Then** the contract check passes and the committed page and diagram equal what the generator produces.
2. **Given** a change that makes the history flow call a provider the contract does not declare, **When** CI runs, **Then** the check fails, names the feature, the file and the undeclared provider, and says how to fix (declare it, or remove the call).
3. **Given** a contract that names a file, an error code, a provider profile, an environment setting or a route that the code does not have, **When** CI runs, **Then** the check fails naming the missing piece.
4. **Given** the history page, **When** a reader looks for what happens when Triton fails, **Then** the page states both outcomes: a refusal of the provider layer (request budget spent, shared rate limit exhausted, circuit open) answers 503 with its code, and any other failure of the enriched read falls back to unclassified reads on the same Triton endpoint.

---

### User Story 2 - Documentation that cannot drift (Priority: P1)

A developer changes a contract (or the code and then the contract) and forgets to regenerate. CI fails and says which generated file is stale and the one command that rebuilds it. Nobody edits a generated page by hand: a hand edit is overwritten and fails CI the same way.

**Why this priority**: without it the generated pages become a sixth hand-written copy, which is the problem being solved.

**Independent Test**: edit one field of the history contract without regenerating; CI fails on staleness. Run the generate command; CI passes. Edit the generated page by hand; CI fails.

**Acceptance Scenarios**:

1. **Given** a contract edit without regeneration, **When** CI runs, **Then** it fails naming the stale file and the command to run.
2. **Given** two runs of the generator on the same contracts, **When** their output is compared, **Then** it is byte-identical (no dates, no machine paths, stable ordering).

---

### User Story 3 - Adding the next feature, one at a time (Priority: P2)

A contributor (usually an agent) adds the contract for the next feature by copying the shape of an existing one. The check tells them which routes and scheduled jobs still have no contract, from a list that only shrinks: adding a contract removes its entry, and a new route or job without a contract fails CI.

**Why this priority**: coverage grows one feature per change, as agreed; the shrinking list is how the repository already tracks such work.

**Independent Test**: add a contract for a second feature (one whose route is already in `docs/openapi.yaml`) and delete its entry from the uncovered list; CI passes. Add a new route without a contract and without an entry; CI fails.

**Acceptance Scenarios**:

1. **Given** a new route or scheduled job with no contract, **When** CI runs, **Then** the check fails and says to add a contract (adding to the uncovered list needs the owner's agreement, as in `check-architecture`).
2. **Given** a feature that has a contract and is still on the uncovered list, **When** CI runs, **Then** the check fails until the entry is deleted.

---

### User Story 4 - An index for agents and the knowledge base (Priority: P3)

An agent asked "which features call CoinGecko?" or "what is offered on devnet?" reads one generated index that lists every covered feature with its trigger, networks and outside systems, linking to each page.

**Why this priority**: useful once there are several contracts; with one it is a single row.

**Independent Test**: with one contract the index has one row whose facts equal the history page's.

### Edge Cases

- A feature not offered by country or platform (transaction history is not in the availability table): the contract says so explicitly, and the check confirms the route is not behind `powerupGate` (the region gate), neither in its own route statement nor through a `router.use` of its router, so "not region-gated" is a checked fact, not an omission. An open route in a router that gates another route stays not region-gated.
- A feature that is region-gated: the contract names its capability row and never copies countries or providers out of the table; the page links to the table as the source.
- A credential or URL field holding a value instead of a setting name (a token, a URL with a key in it): the check refuses it, whatever the field.
- A provider reached through another feature's code (history decorates tokens through the token catalog and the on-chain metadata reader): see FR-007.
- A step order that is wrong but whose pieces all exist: the check passes. This is the stated limit; the order is reviewed by a person in the pull request (FR-012).
- A feature whose path depends on the environment (history uses the enriched Triton path only where Triton hosts the network, otherwise bare reads against the public cluster): the contract states the condition and both paths.
- A feature that builds a transaction: its declared programs must equal the registry entry's, never a second list.
- A contract for a feature id the AGENTS.md "API contracts" list does not name, or the reverse: the check reports the mismatch so the two lists of ids stay one.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Each feature has exactly one contract file, kept in the same folder as the feature's entry code as a YAML file named `<id>.contract.yaml`, read with the installed js-yaml: a reader who does not program can read it, and the check reads it without running code. One contract describes one trigger.
- **FR-002**: Every contract carries the same required fields: `version` (the version of the contract format, `1` today, so the fields can change later without breaking older contracts; the check refuses a version it does not know), `owner` (the person who answers whether the page is still right), `id` (the feature's id from AGENTS.md "API contracts"), `kind` (`http` or `job`), `summary` (one plain sentence), `trigger` (method and path, or a schedule), `networks`, `availability` (the capability row in the availability table, or an explicit "not region-gated"), `stageSwitch` (where a stage turns it on or off, or none), `files` (the ordered chain a request passes through), `outsideSystems` (each with provider name, the setting names its address and credential come from, and its `providerCall` profile), `cache` (what, where, how long, or none), `onFailure` (what happens per failure, including any fallback), `errors` (the closed set of status and code pairs), `limits` (rate-limit tier, page sizes, timeouts), `transaction` (none, or the registry entry whose programs it builds with), `resource` (the file that shapes the response). Optional fields: `uses` (ids of other contracts whose outside systems this feature reaches, FR-007), `simulation`, `providerChoice`, `fallbackProvider`.
- **FR-003**: No contract holds a secret value. Setting fields accept only environment variable names (upper case, digits, underscores); the check refuses anything that looks like a URL, a token or a key in any field.
- **FR-004**: A contract references the existing sources of truth and never copies them: the availability table for country and platform, the provider profiles for rps, timeout, retry and breaker, the Powerup registry for programs and lookup tables, the per-stage network capabilities for the stage switch, `docs/openapi.yaml` for the request and response shape.
- **FR-005**: A check runs on every pull request in the CI `checks` job (the pull-request gate in `ci.yml`) and in the local pre-commit hook, and fails when, for any contract:
  - the trigger is not a route in `src/routes` and a path in `docs/openapi.yaml` (or, for a job, a function in `serverless.yml` with that handler and that schedule);
  - a file in `files` or `resource` does not exist, or a file in the chain does not reach the next one;
  - a provider profile in `outsideSystems` is not in the profile table, or a setting name is not read by the code of that system;
  - an error code is not produced (assigned, or the value of an object property; a comparison or a comment does not count) by the code the feature reaches, the error handler, or the rate-limit middleware of its tier;
  - a network is not one the repository declares, or a declared stage switch or availability row does not exist, or a route marked "not region-gated" is behind `powerupGate` (on its own statement or through a `router.use` of its router);
  - a declared transaction's programs differ from its registry entry;
  - the id is not in AGENTS.md "API contracts".
- **FR-006**: The check fails when the files a feature reaches call a provider profile its contract does not declare ("no undeclared provider").
- **FR-007**: Providers reached through another feature's code are declared by reference: the contract lists the other feature's contract id under `uses`, and the check and the generated page take that contract's outside systems from it. While the other feature has no contract yet, the reaching contract declares those providers in full, and the check fails once the other contract exists and the full declaration is still there. No reached provider is left undeclared.
- **FR-008**: Every route in `src/routes` and every scheduled function in `serverless.yml` either has a contract or is on a list of uncovered triggers kept in the check. The list only shrinks: an entry whose trigger now has a contract, or no longer exists, fails the check until it is deleted.
- **FR-009**: A generator turns each contract into one page per feature with a Mermaid flow diagram (request in, each file, each outside system, the cache, the failure branches, the response) and the contract's facts in plain words, plus one index of all covered features. The output is committed under `docs/features/` and is deterministic.
- **FR-010**: The check regenerates the output in memory and fails when a committed generated file differs or is missing, or when a file under `docs/features/` has no contract behind it, naming the file and the command that regenerates.
- **FR-011**: Every failure message names the feature, the field and the piece that disagrees, and says how to fix it (as `check-architecture` does).
- **FR-012**: Each generated page marks which facts the check verified and which it cannot (the order of steps in `files` and the wording of `onFailure` and `summary`), so a reader knows what was judged by a machine and what by the pull request's reviewer.
- **FR-013**: The first contract describes Solana transaction history (`solana-transaction-enrichment`) as the code stands:
  - trigger `GET /v1/solana-{env}/account/{address}/transactions`, on `solana-mainnet`, `solana-testnet` and `solana-devnet`, shown in the `transactions` section of every stage's network capabilities; not in the availability table;
  - files: account router → account controller → transaction service → provider resolver → Triton provider → Triton RPC parser; fallback through the budgeted connection; response through the transaction resource;
  - outside systems: Triton (`TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN`; profile `triton`), the public Solana cluster where Triton does not host the network (profile `solana-public`; its address is fixed in the code, so it has no setting), and, declared in full per FR-007 until those features have contracts, the token catalog (CoinGecko, `COINGECKO_API_URL`, `COINGECKO_API_KEY`; profile `coingecko`) and the hosts each NFT names for its off-chain metadata document, which the unclassified path reads through the NFT service outside `providerCall`;
  - cache: the first page only, in the memory of each running instance, 15 seconds, keyed by network, address, page size and spam flag;
  - on failure: a request budget spent, a Triton rate limit or an open Triton circuit answers 503 (`request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`); any other failure of the enriched read falls back to unclassified reads on the same endpoint, tagged `_source: 'rpc-standard'`; there is no second provider;
  - errors: 400 `bad_request` (address is not a Solana address), the three 503s above, 500 `server_error`;
  - limits: the global rate limit, page size 1–25 in effect (default 10; the Triton provider caps a page at 25), first page through Triton's single-call history method, deeper pages by signature cursor;
  - transaction: none (read-only).
- **FR-014**: The new check follows the repository's tooling conventions: a `scripts/check-<topic>.mjs` with exported pure functions and its `node:test` suite on fixture repositories, a `check:<topic>` npm script, a step in the CI `checks` job, a line in README and in AGENTS.md "Tooling", and a place in the pre-commit hook if it runs fast. The generator is an npm script beside it.
- **FR-015**: When a feature gets its contract, the prose bullet for the same id in AGENTS.md "API contracts" is cut to the behaviour the contract cannot hold (response shape, spam rule, parser rules) plus a link to the generated page; the facts the contract carries (provider, cache, fallback, errors, limits) leave the prose. This is applied one feature at a time, with each contract.
- **FR-016**: No change in API behaviour: no route, response, status code or provider call changes because of this feature.

### Key Entities

- **Feature contract**: one declaration per trigger, with the fields of FR-002; written by a person or an agent, judged by the check.
- **Uncovered list**: triggers that do not have a contract yet; only shrinks.
- **Generated page**: one per contract, plain words plus a Mermaid diagram; never edited by hand.
- **Feature index**: one generated table of every covered feature.
- **Existing sources of truth**: availability table, provider profiles, Powerup registry, network capabilities, `docs/openapi.yaml`, AGENTS.md contract ids; referenced, never copied.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: For transaction history, the three partner questions (which provider, where offered, what happens when it fails) are answered from the generated page alone, and every answer matches the code at the commit the page was generated from.
- **SC-002**: Each mismatch case in FR-005, FR-006, FR-008 and FR-010 has a fixture that makes the check fail with a message naming the piece and the fix; the current repository passes.
- **SC-003**: A stale or hand-edited generated file fails CI in 100% of fixture cases.
- **SC-004**: Adding the second feature's contract touches only its contract, the uncovered list, the generated output and its AGENTS.md bullet (FR-015), with no change to the check or the generator.
- **SC-005**: The check and generator together run in under 5 seconds on a developer machine, so they fit the pre-commit hook.
- **SC-006**: No secret value is present in any contract or generated file (a fixture with a token-shaped value fails the check).
- **SC-007**: The API's test suites pass unchanged.

## Assumptions

- The feature id is the one AGENTS.md "API contracts" already uses (`solana-transaction-enrichment` for history), so there is one vocabulary of ids.
- The check confirms that pieces exist and that no undeclared provider is called; it cannot confirm the declared order of steps or the truth of the plain-language sentences. Those are reviewed by a person in the pull request, and the page says so (FR-012).
- Provider calls are found by reading the code statically (the profile named in each `providerCall` and the profile `createBudgetedConnection` picks), following `require` from the contract's files; a provider chosen at runtime by a value the check cannot read is declared and flagged as human-reviewed.
- Mermaid is rendered by GitHub and Obsidian without new tooling; no new paid service and no new dependency are needed (js-yaml is installed).
- One contract describes one trigger. A feature id that AGENTS.md gives to several routes (`coingecko-market-data` has five) is settled with the first such contract; the proposal is a contract id per trigger plus a `feature` field carrying the AGENTS.md id.
- A network client reached outside `providerCall` is declared with `profile: none` and the file that opens it, and listed on the page; judging those files stays with `check-architecture`.
- Out of scope: frontend contracts, cross-checking the frontend Powerup manifests against the backend registry, and pulling the generated pages into the company knowledge base. Those are later specs in other repositories; the deterministic output under `docs/features/` is what they will read.
