# Research: Feature contracts and generated flow diagrams

Every decision below was taken by reading the code at the branch point (`3891cb8`). File and line references are the evidence; numbers come from runs recorded in [Runs](#runs).

## R1. Where the first contract lives and how the check finds it

- **Decision**: `src/routes/solana/solana-transaction-enrichment.contract.yaml`. The "entry code" of an HTTP feature is the file that declares its route; for a job it is the handler file under `src/jobs/`. The check discovers contracts with `readdirSync(path.join(root, 'src'), { recursive: true })` filtered by the suffix `.contract.yaml`, and enforces placement: the contract's folder is the folder of `files[0]`, and `files[0]` is the file that declares the trigger.
- **Rationale**: the history route is declared in `src/routes/solana/solana-account-router.js:25`. The controller (`src/controllers/solana/solana-account-controller.js:5-6,92`) and the router both serve two features (history and stakes), so neither file is "the history file"; the route folder is where the trigger is, and the trigger is what the check compares first. The service folder (`src/services/solana/`, 30 files) would hide the contract among unrelated services. `readdirSync` with `recursive` is stdlib on Node 24; no glob dependency.
- **Alternatives considered**: next to the controller (shared with stakes, so the folder says nothing more); next to the service (crowded, and a job's service is not its entry); a top-level `contracts/` folder (rejected by the owner: contracts live next to code).
- **Side effect**: serverless v4 packages the whole tree (`serverless.yml` has no `package.patterns`), so the YAML ships inside the Lambda zip. It is a few kilobytes and holds no secret (FR-003), so this is accepted rather than excluded.

## R2. What is reused from `scripts/check-architecture.mjs`

- **Decision**: the new check imports from `check-architecture.mjs` instead of reimplementing:
  - `codeRoutes`, `documentedRoutes` (already exported, lines 161 and 187) — trigger exists as a route and as an OpenAPI path.
  - `resolveModule` (line 101, today private) — **export it**; the require walk uses it.
  - `againstList` (line 109, today private) — **export it** with one extra parameter, the file name its "is fixed, delete it from the list in …" message names (today hard-coded to `scripts/check-architecture.mjs`, line 117).
  - The route resolver's per-route detail — **extract** `routeTable(root, chains)` returning `{ key, file, statement }` for every route; `codeRoutes` becomes `routeTable(...).map((r) => r.key)` (same output, same tests). The contract check needs the declaring file (placement, R1) and the statement text (is it behind `powerupGate`, R7).
  - The outbound regexes `CLIENT` / `WRAPPED` (lines 84-85) — **export** a predicate `opensBareClient(source)` used by `directClients` and by the contract check (R4).
- **Rationale**: jscpd runs on `scripts/` (`scripts/check-duplication.mjs:28-30`) with a ceiling that only goes down, so a copy would also fail `check:duplication`. `check-unused-exports` accepts the new exports because `check-contracts.mjs` names them.
- **Alternatives considered**: a shared `scripts/lib/` module (one more file for four functions; rejected), copying the resolver (duplication gate, two behaviours to keep equal).

## R3. How the provider profile of a file is found (FR-006)

- **Decision**: per file, the profiles it calls are
  1. every string literal first argument of `providerCall(` (regex `providerCall\(\s*['"]([\w-]+)['"]`), and
  2. when a `providerCall(` in that file takes a non-literal first argument, every string literal in that file that is a profile name (`PROVIDER_NAMES` from `src/infrastructure/providers/profiles.js:116`).
     A file with a non-literal `providerCall` and no profile-name literal is a finding ("cannot read which profile this file calls; write the profile as a literal"), never a silent pass.
- **Rationale**: rule 2 is exactly `createBudgetedConnection`: `src/services/solana/budgeted-connection.js:53` picks `tritonClient.isConfigured(environment) ? 'triton' : 'solana-public'` and line 57 calls `providerCall(profile, …)`. Rule 1 covers every other call site in `src/` (each passes a literal: `triton-provider.js:68-69`, `parser/triton-rpc.js:42-43`, `token-metadata-service.js:64-65`, `coingecko-service.js:113-114`, …). No special case for `createBudgetedConnection` is needed: a file that calls it requires `budgeted-connection.js`, which the walk reaches.
- **Alternatives considered**: a hand list of dynamic call sites (a second source of truth); running the code (spec: the check never runs code).

## R4. How far `require` is followed ("no undeclared provider")

- **Decision**: start from every file the contract lists (`files`, `resource`, `cache.file`, each `onFailure[].path`), follow relative `require` transitively inside `src/`, with two boundaries:
  - files under `src/routes/` and `src/controllers/` are read but not followed, because they serve several features (the account controller requires the stake service, `solana-account-controller.js:6`);
  - a file listed in the `files` of a contract named under `uses` is not entered; that contract's `outsideSystems` count as declared (FR-007).
    The reached set's profiles (R3) must each be declared in `outsideSystems` (directly or through `uses`).
- **Rationale**: a real run from the history service and resource reaches 67 files (Runs, run 1). The profiles found are `triton` (`triton-provider.js`, `parser/triton-rpc.js`, `token-metadata-service.js`), `solana-public` (`budgeted-connection.js`) and `coingecko` (`token-catalog-service.js` → `services/shared/coingecko-service.js`). The service reaches the token catalog and NFT metadata exactly as the spec says: `solana-transaction-service.js:19,26-27` → `providers/index.js`, `solana-ft-service.js`, `solana-rpc-enrichment.js`.
- **Known ceiling**: the walk is file-level, so it over-approximates. `solana-rpc-enrichment.js:20` requires `solana-nft-service.js` for `find` only, and that file requires the burn and transfer services, which history never calls. Today they add no profile (they open clients outside `providerCall`, R5). If one of them gains a profile, history fails until the NFT feature has a contract and history names it under `uses`. This is marked with a `ponytail:` comment in the script; the upgrade path is following only the names a file destructures.
- **Alternatives considered**: following only the listed files (misses the catalog's CoinGecko call, the exact case FR-007 exists for); following routes and controllers too (adds the stake feature's code to history).

## R5. Clients outside `providerCall` that a feature reaches

- **Decision**: the walk also lists reached files that open a network client without `providerCall` (the same predicate as rule 2 of `check-architecture`). They are not judged by FR-006 (they have no profile); the generated page lists them under "Reached code that calls out without a provider profile (not judged by the check)". A contract may declare such a system with `profile: none` and `file: <path>`; the check verifies that the file is one of those reached clients.
- **Rationale**: run 1 reaches five of them, all already on `KNOWN_DIRECT_CLIENTS` (`check-architecture.mjs:61-73`): `burn-service.js`, `nft-transfer-service.js`, `solana-address-service.js`, `address-lookup-table-service.js`, `repositories/solana/nft-metadata-repository.js`. The last one is a real outside system of history's bare-RPC fallback: `solana-rpc-enrichment.js:63` → `solana-nft-service.find` (line 166-170) → `nft-metadata-hydrator.js:56` → `nft-metadata-repository.js:28` (axios, off-chain metadata at whatever address the NFT names). The history contract declares it.
- **Alternatives considered**: requiring every reached bare client to be declared (would force burn and transfer services into the history contract, which is false).

## R6. How setting names are checked (FR-003, FR-005)

- **Decision**: a setting is checked when `process.env.NAME` or `process.env['NAME']` appears in a reached file that calls the system's profile, or in a file that file requires directly. For `profile: none`, in the declared `file` or its direct requires. Every setting must match `^[A-Z][A-Z0-9_]*$`. Every string in the contract is refused when it contains `://` or a run of 32+ characters of `[A-Za-z0-9_+=-]` that contains a digit.
- **Rationale**: Triton's three settings are read in `src/infrastructure/triton-client.js:34-36`, required directly by `parser/triton-rpc.js:24`, which calls `providerCall('triton'`; CoinGecko's in `coingecko-service.js:34,110`, the same file that calls `providerCall('coingecko'`. Run 3 confirms both. The public cluster has no setting: its address is fixed in `src/constants/networks.js:21-22` (the `SOLANA_PUBLIC_RPC_URL_<ENV>` setting at line 36 is the address published to clients, not the one the backend reads), so the contract lists `settings: []`.
- **Alternatives considered**: "read anywhere in the reached set" (cannot tell which system a setting belongs to); a hand map setting→system (second source of truth).

## R7. Availability, stage switch, networks, rate-limit tier, transaction

- **Availability**: `not-region-gated` is verified by the route's statement and its router file containing no `powerupGate(` (gated routes: `solana-ft-router.js:36`, `solana-powerups-router.js:26`). `{ capability: <name> }` is verified by `powerupGate('<name>')` (or `powerupGate('param')` for the generic Powerup build) on the route and a row `<name>` in `DEFAULT_TABLE.capabilities` (`src/availability/availability-table.js:112-127`, required only when a contract names a capability).
- **Stage switch**: `none`, `{ section: <name> }` (every `src/network-capabilities/network-capabilities-*.js` has `sections.<name>`; `transactions` at line 48 of each), or `{ powerup: <id> }` (the id is in at least one stage's `powerups` block).
- **Networks**: each id is in `src/constants/networks.js` (module exports the array, line 67; ids from run 4).
- **Rate-limit tier**: `global` or `tx`; `tx` when an `app.use('<prefix>', txRateLimit)` in `src/index.js:78-80` is a prefix of the trigger, `global` otherwise.
- **Transaction**: `none` is verified by the walk not reaching `src/services/solana/powerups/unsigned-transaction-builder.js` (the shared compile step every build goes through, AGENTS.md "community-powerups"); history's 67 reached files do not include it. `{ registry: <id> }` is verified by an entry with that id and a non-empty `programIds` in `src/services/solana/powerups/registry.js` (required lazily, it loads adapters). Programs are never copied into the contract, so "programs differ" reduces to "the entry exists and declares programs".

## R8. Error codes

- **Decision**: each `errors[].code` must appear as a string literal in a listed or reached file, or in `src/middlewares/error-handler.js` (the shared final handler). The status of each pair is reviewed by a person.
- **Rationale**: run 5: `bad_request` in the controller (`solana-account-controller.js:53`) and `error-handler.js`; `request_budget_exhausted` in `providers/request-deadline.js:47`; `upstream_rate_limited` in `providers/shared-rate-limiter.js:68`; `upstream_unavailable` in `providers/circuit-breaker.js:31`; `server_error` only in `error-handler.js:121`. The three provider files are in the reached set (through `provider-client.js`). Pairing a status with a code statically would need to parse each `res.status(n).json(...)` and each `error.status =`; not worth it for the first contract.
- **Not checked**: the set being closed (every code the chain can produce is declared): the parser and catalog files carry many unrelated literals. Reviewed by a person; the page says so.

## R9. Scheduled functions

- **Decision**: read the `functions:` block of `serverless.yml` only, by slicing the text from `^functions:` to the next top-level key, and load that slice with js-yaml. A scheduled function is any function with a `schedule` event; its key in the uncovered list is `job <functionName>`. A job contract's trigger is `{ function, schedule }`, checked against that function's `handler` (must name `files[0]`) and its `schedule.rate`.
- **Rationale**: js-yaml 5.5.0 refuses the whole file: `unknown scalar tag !<!Sub> (42:28)` (CloudFormation tags at lines 42, 46, 200-202, 227, 249, 378, 455-456). The `functions:` block has no such tag. Run 2 finds 6 functions, 4 scheduled.
- **Alternatives considered**: registering the CloudFormation tags with `CORE_SCHEMA.withTags(...)` (js-yaml 5 API, `defineScalarTag` etc.; about fifteen tags in three kinds to keep current); a regex over handler lines (breaks on layout).

## R10. FR-007 declarations in full and by reference

- **Decision**: an `outsideSystems` entry may carry `through: <contract id>`: the feature reaches it through another feature's code. While no contract has that id, the entry stands. Once a contract with that id exists, the check fails: "replace the entries marked `through: <id>` with `uses: [<id>]`". With `uses: [<id>]`, the walk stops at that contract's files and the page lists its outside systems under "Through <id>".
- **Rationale**: it makes "the full declaration is still there once the other contract exists" a mechanical test, with no guess about which entry belonged to which feature.

## R11. Generated output, Prettier and determinism

- **Decision**: one page per contract at `docs/features/<id>.md` and one index at `docs/features/README.md`. `docs/features/` is added to `.prettierignore`: the check owns those bytes.
- **Rationale**: `.prettierignore` already lists the files whose bytes something else owns (`docs/openapi.yaml`, `src/availability/region-ranges.json`, lines 3-5); the pre-commit hook runs `prettier --check --ignore-unknown` on staged files (`.githooks/pre-commit:10-11`) and CI runs `format:check`, so a generated file Prettier would reflow (it pads Markdown tables) would fail both. Formatting through Prettier's API inside the generator was rejected: async, a Prettier upgrade would turn every page stale, and it adds work to a check that must stay under 5 s.
- **Determinism**: fields rendered in schema order; index rows sorted by id; Mermaid node ids `n0…nk` in chain order; repository-relative paths with `/`; `\n` line endings and one trailing newline; no date, no commit, no machine path. A test renders twice and compares bytes.
- **Contracts themselves** are not ignored: they are hand-written YAML and pass Prettier like any other file.

## R12. Mermaid shape

- **Decision**: `flowchart TD`. The trigger is a stadium node; each `files` entry a box in order; outside systems hexagons; the cache a cylinder; failure outcomes parallelograms; the response a stadium. Edges to outside systems come from the deepest listed file whose walk reaches that system's profile (or `file`); `onFailure` entries with a `path` draw that path as a dashed branch labelled with its `when`; entries with `errors` draw a dashed edge to a node naming the status codes. Systems reached through another feature are drawn dashed with "via <id>". Labels are quoted (`n3["…"]`) so `{env}` and slashes render.
- **Rationale**: GitHub and Obsidian render `flowchart` without tooling; C4 is not supported by GitHub's renderer for this use and was excluded by the owner.

## R13. One script or two

- **Decision**: one file, `scripts/check-contracts.mjs`, with exported pure functions and a CLI: no flag checks, `--write` regenerates. Tests in `scripts/check-contracts.test.mjs`. npm scripts `check:contracts` and `generate:contracts`.
- **Rationale**: FR-010 makes the check render every page in memory, so the renderer must be importable by the check; a second file would only re-export it. Follows `check-architecture.mjs` (exported pure functions, `if (process.argv[1] === fileURLToPath(import.meta.url))` CLI block, lines 235-249) and `check-architecture.test.mjs` (fixture repos built in a temp folder from an object of files, lines 15-32).

## R14. CI job name

- **Decision**: the step goes into the PR gate job `checks` ("lint / test / config", `.github/workflows/ci.yml:20-21`), next to "Architecture rules" (lines 66-74), with the same shape: `node --test scripts/check-contracts.test.mjs` then `npm run check:contracts`.
- **Rationale**: the spec says "the CI `verify` job"; in this repository `verify` is a job of `.github/workflows/deploy.yml` (tag deploys), and the PR gate job is `checks`. Adding a step to an existing job changes no required-check name, so the `Protect main` ruleset needs no edit (AGENTS.md maintenance table, "Rename or add a CI job").

## R15. Things deliberately left as reviewed by a person (FR-012)

The order of `files`; `summary`, every `when`/`outcome` sentence, `providerChoice`; the status of each error pair; cache `what`/`where`/`ttlSeconds`; page sizes and other `limits` beyond the rate-limit tier; that the error set is closed; that the walk's over-approximation (R4) hides nothing; the `why` of each `notCalled` entry; a transaction's `feePayer` and `signing`, and that a `programs` list is complete. Everything else on the page carries "checked".

## Runs

All runs on Node 24.21.0 from the repository root at `3891cb8`; scratch scripts lived outside the repository.

1. Require walk from `src/services/solana/solana-transaction-service.js` and `src/resources/solana/solana-transaction-resource.js` (resolver identical to `resolveModule`): **67 files reached**; profiles `triton`, `solana-public`, `coingecko`; 5 reached files open a client outside `providerCall` (R5); `unsigned-transaction-builder.js` not reached.
2. `codeRoutes(root, BLOCKCHAINS)` imported from `scripts/check-architecture.mjs`: **23 routes**. The `functions:` block of `serverless.yml` loaded with js-yaml: **6 functions, 4 scheduled**. Loading the whole file fails with `unknown scalar tag !<!Sub> (42:28)`.
3. Direct-require adjacency of the history chain (router→controller→service→`providers/index.js`→`triton-provider.js`→`parser/triton-rpc.js`; service→`budgeted-connection.js`; controller→cache file; controller→resource): **8 of 8 pairs require directly**. Settings read by `parser/triton-rpc.js` and its direct requires: `TRITON_API_TOKEN TRITON_RPC_URL TRITON_RPC_URL_DEVNET`; by `coingecko-service.js` and its direct requires: `COINGECKO_API_KEY COINGECKO_API_URL REQUEST_BUDGET_MS STAGE`.
4. `require('./src/infrastructure/providers/profiles.js').PROVIDER_NAMES`: `coingecko triton solana-public mempool blockstream dapp trm jupiter zeroex` (9). Network ids from `src/constants/networks.js`: `bitcoin-mainnet bitcoin-testnet solana-mainnet solana-testnet solana-devnet ethereum-mainnet ethereum-sepolia` (7).
5. `grep -rl "'<code>'"` over the controller, `src/infrastructure/providers`, `src/middlewares/error-handler.js` and the service: every one of the five history codes is found (R8).
6. `npm run -s check:architecture`: passes in 0.13 s ("15 layer, 11 outbound and 2 undocumented-route entries left to fix"); the prototype walk ran in 0.03 s. The new check does the same kind of work, so SC-005 (under 5 s) has wide margin; it is measured again once written.
