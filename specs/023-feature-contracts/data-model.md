# Data model: Feature contracts and generated flow diagrams

Four entities: the contract (hand-written YAML), the uncovered list (a constant in the check), the generated page and the index (both written by the generator). The worked example is [`contracts/solana-transaction-enrichment.contract.yaml`](./contracts/solana-transaction-enrichment.contract.yaml), committed as `src/routes/solana/solana-transaction-enrichment.contract.yaml`.

## Feature contract

One YAML file per trigger, `<id>.contract.yaml`, in the folder of the file that declares the trigger (R1). Read with `load` from js-yaml. Keys are checked by hand-written code: no schema library.

| Field                            | Type                                                                                 | Required          | Checked by the check | Rule                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------ | ----------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `version`                        | integer                                                                              | yes               | yes                  | The contract format version. Only `1` is known; any other value, or none, is refused with a finding that lists the known versions.                                                                                                                                                                                                                                       |
| `owner`                          | non-empty string                                                                     | yes               | no (person)          | The person who answers whether the page is still right. Shown in the page's Facts table (`reviewer`) and as a column of the index.                                                                                                                                                                                                                                       |
| `id`                             | kebab-case string                                                                    | yes               | yes                  | Equals the file name stem; is a bullet id in AGENTS.md "API contracts"; that bullet links `docs/features/<id>.md` (FR-015); unique across contracts.                                                                                                                                                                                                                     |
| `kind`                           | `http` \| `job`                                                                      | yes               | yes                  | Decides the shape of `trigger`. Any other value is a finding; the contract is judged no further.                                                                                                                                                                                                                                                                         |
| `summary`                        | one sentence                                                                         | yes               | no (person)          | Plain language.                                                                                                                                                                                                                                                                                                                                                          |
| `trigger`                        | `http`: `'<METHOD> <path>'` with `{param}` segments; `job`: `{ function, schedule }` | yes               | yes                  | `http`: equals a key of `routeTable` and has the same shape as a path in `docs/openapi.yaml`; `files[0]` is the file that declares it. `job`: a function in the `functions:` block of `serverless.yml` with that `schedule.rate`, whose `handler` module is `files[0]`.                                                                                                  |
| `networks`                       | list of network ids                                                                  | yes               | yes                  | Each id is in `src/constants/networks.js`. Non-empty.                                                                                                                                                                                                                                                                                                                    |
| `availability`                   | `not-region-gated` \| `{ capability: <name> }`                                       | yes               | yes                  | `not-region-gated`: no `powerupGate(` in the route statement, and no `router.use(… powerupGate(…))` in its router file. Capability: `powerupGate('<name>')` or `powerupGate('param')` on the route and a row in `DEFAULT_TABLE.capabilities`. Countries and providers are never copied.                                                                                  |
| `stageSwitch`                    | `none` \| `{ section: <name> }` \| `{ powerup: <id> }`                               | yes               | yes                  | `section`: every stage file has `sections.<name>`. `powerup`: at least one stage file's `powerups` block has the id.                                                                                                                                                                                                                                                     |
| `files`                          | ordered list of repo paths                                                           | yes               | partly               | Each exists; each file requires the next one directly. The order as a description of the flow is reviewed by a person.                                                                                                                                                                                                                                                   |
| `resource`                       | repo path                                                                            | yes               | yes                  | Exists under `src/resources/`; required directly by a file in `files`.                                                                                                                                                                                                                                                                                                   |
| `outsideSystems`                 | list of systems (below)                                                              | yes               | yes                  | Every profile the walk reaches is declared here or through `uses` (FR-006).                                                                                                                                                                                                                                                                                              |
| `cache`                          | `none` \| `{ what, where, ttlSeconds, file }`                                        | yes               | partly               | `file` exists and is required directly by a file in `files`; `what`, `where`, `ttlSeconds` by a person.                                                                                                                                                                                                                                                                  |
| `onFailure`                      | list of `{ when, outcome, errors?, path? }`                                          | yes               | partly               | `errors` ⊆ the codes in `errors`; `path[0]` is in `files`, each path file exists and requires the next one directly. `when` and `outcome` by a person.                                                                                                                                                                                                                   |
| `errors`                         | list of `{ status, code }`                                                           | yes               | partly               | Each `code` is produced (assigned, or an object property or branch value; never a comparison or a comment) in a listed or reached file, in `src/middlewares/error-handler.js`, or, when `limits.rateLimit` names a tier, in `src/middlewares/rate-limit.js` (429 `too_many_requests` in enforce mode). The status of each pair, and that the set is closed, by a person. |
| `limits`                         | `{ rateLimit: global \| tx, pageSize?, paging?, timeouts? }`                         | yes               | partly               | `rateLimit` against the `txRateLimit` mounts in `src/index.js`. The rest by a person. Provider timeouts are not repeated: they are the profile's (`profiles.js`).                                                                                                                                                                                                        |
| `transaction`                    | `none` \| `{ registry: <id> }`                                                       | yes               | yes                  | `none`: the walk does not reach `src/services/solana/powerups/unsigned-transaction-builder.js`. Registry: `POWERUPS[<id>]` exists with non-empty `programIds`.                                                                                                                                                                                                           |
| `uses`                           | list of contract ids                                                                 | no (default `[]`) | yes                  | Each id is an existing contract; the walk stops at that contract's `files` and takes its outside systems.                                                                                                                                                                                                                                                                |
| `providerChoice`                 | sentence                                                                             | no                | no (person)          | When the path depends on the environment.                                                                                                                                                                                                                                                                                                                                |
| `simulation`, `fallbackProvider` | sentence                                                                             | no                | no (person)          | Reserved by FR-002 for transaction-building and multi-provider features; unused by the first contract.                                                                                                                                                                                                                                                                   |

### Outside system

| Field      | Type                               | Required             | Rule                                                                                                                                                                    |
| ---------- | ---------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | string                             | yes                  | Plain name shown on the page.                                                                                                                                           |
| `profile`  | profile name \| `none`             | yes                  | A name in `PROVIDER_NAMES` (`src/infrastructure/providers/profiles.js`). `none` only for a system the code calls outside `providerCall`; then `file` is required.       |
| `file`     | repo path                          | with `profile: none` | A reached file that opens a client outside `providerCall` (R5).                                                                                                         |
| `settings` | list of environment variable names | yes (may be `[]`)    | Each matches `^[A-Z][A-Z0-9_]*$` and is read as `process.env.NAME` in a reached file calling that profile (or in `file`), or in a file that one requires directly (R6). |
| `through`  | contract id                        | no                   | The system is reached through another feature's code. Fails once a contract with that id exists: replace with `uses` (FR-007, R10).                                     |

### Validation that applies to the whole file

- Unknown top-level keys fail (a typo would otherwise be silently ignored).
- No string anywhere contains `://`, a host with a path (`host.tld/…`), or a 20+ character run of `[A-Za-z0-9_+=-]` with a digit in it (FR-003, SC-006).
- Each value has its type: `summary`, `owner`, `resource` and an `http` trigger are strings, a `job` trigger a mapping; `networks`, `files`, `uses` and `settings` lists of strings; `errors`, `outsideSystems`, `onFailure` lists of mappings; `cache` and `limits` a mapping or `none`. Inside `trigger`, `cache`, `errors[]`, `outsideSystems[]` and `onFailure[]` only the keys of the tables above are allowed. A contract that fails any of these is not judged further and not rendered, and while one fails, the uncovered list and the generated files are not compared.
- The file is valid YAML and a mapping.

### Relationships

- Contract → existing sources of truth, by reference only: route table and `docs/openapi.yaml` (trigger), `serverless.yml` (job), `profiles.js` (profile), network list, stage files (stage switch), availability table (capability row), Powerup registry (programs), AGENTS.md (id and link).
- Contract → contract, through `uses` (reference) and `through` (pending reference).
- Contract → code: every source is read with its comments removed; a profile is a quoted string or a template literal without interpolation. The walk follows relative requires inside `src/`; a router is read and not followed; a controller is followed only into the requires whose bound name the route's handler uses (every require when the handler is not found). `serverless.yml` is read whole, every CloudFormation tag loading as its plain value.

### State of an `outsideSystems` entry reached through another feature

```text
declared in full, through: X   --(contract X is added)-->   check fails: "replace with uses: [X]"
                                                             --(entry removed, uses: [X] added)--> passes
```

## Uncovered list

`UNCOVERED_TRIGGERS` in `scripts/check-contracts.mjs`, checked both ways with `againstList` (FR-008): a route or scheduled function with no contract and no entry fails ("add a contract; adding an entry needs the owner's agreement"); an entry whose trigger has a contract or no longer exists fails ("delete it from the list"). Keys are the `routeTable` key for routes and `job <functionName>` for scheduled functions.

Initial content, from run 2 of research.md: 23 routes minus the history route, plus the 4 scheduled functions = **26 entries**.

```js
export const UNCOVERED_TRIGGERS = [
  'GET /health',
  'GET /status',
  'GET /v1/bitcoin-{env}/account/{address}/transactions',
  'GET /v1/bitcoin-{env}/account/{address}/utxo',
  'GET /v1/chart/{coinId}',
  'GET /v1/chart/{platform}/contract/{address}',
  'GET /v1/coin/{coinId}',
  'GET /v1/coin/{platform}/contract/{address}',
  'GET /v1/dapp/metadata',
  'GET /v1/exchange-rates',
  'GET /v1/networks',
  'GET /v1/solana-{env}/account/{address}/stakes',
  'GET /v1/solana-{env}/ft/search',
  'GET /v1/solana-{env}/ft/swap/build',
  'GET /v1/solana-{env}/ft/verified',
  'GET /v1/solana-{env}/nft',
  'GET /v1/solana-{env}/powerups/availability',
  'GET /v1/solana-{env}/powerups/{id}/build',
  'GET /v1/solana-{env}/skr/stake',
  'GET /v1/{param}/account/{address}/balance',
  'POST /v1/solana-{env}/nft/{mintAddress}',
  'POST /v1/solana-{env}/nft/{mintAddress}/transfer',
  'job listTokensJob',
  'job recordSkrSharePriceJob',
  'job refreshPricesJob',
  'job refreshSanctionsJob',
];
```

`POST /v1/events` (the `events` function, `serverless.yml`) is not a route in `src/routes` and not a scheduled function; it is outside FR-008, as it is outside rule 3 of `check-architecture` (`SERVED_ELSEWHERE`).

## Generated page

`docs/features/<id>.md`, one per contract, never edited by hand (FR-009, FR-010, FR-012). Sections in this order:

1. `# <id>` and a line saying the page is generated from `<contract path>` by `npm run generate:contracts`.
2. The `summary`.
3. Flow diagram: a fenced `mermaid` block, `flowchart TD` (R12).
4. Facts table: `| Fact | Value | Checked by |`, one row per field, `Checked by` is `check` or `reviewer` per the table above.
5. Outside systems table: name, profile (linked to `src/infrastructure/providers/profiles.js` as the source of rps, timeout, retry and breaker), settings, reached from (the reached files that call the system's profile or open its client; when none does, the deepest listed file whose walk reaches it), and "via <id>" for `through`/`uses`.
6. On failure: each entry's `when` → `outcome`, with its codes.
7. Errors table.
8. "Reached code that calls out without a provider profile (not judged by the check)": the computed list (R5), under one sentence saying a file is listed because a file on the path imports it and the feature may never call it.
9. "What the check cannot judge": the fixed list from research R15.

Edges to outside systems: one edge from each drawn file (a file of `files` or of an `onFailure[].path`) that calls the system's profile (or is its `file`). When no drawn file calls it, one edge per chain from the deepest file of that chain whose walk reaches it; duplicates removed. So the public cluster hangs off `budgeted-connection.js`, the file that picks `triton` or `solana-public`. The diagram shows what the code can reach, and the page says so.

Expected diagram for the first contract:

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/account/{address}/transactions"])
  n1["src/routes/solana/solana-account-router.js"]
  n2["src/controllers/solana/solana-account-controller.js"]
  n3["src/services/solana/solana-transaction-service.js"]
  n4["src/services/solana/providers/index.js"]
  n5["src/services/solana/providers/triton-provider.js"]
  n6["src/services/solana/parser/triton-rpc.js"]
  n7["src/services/solana/budgeted-connection.js"]
  c0[("first page, 15 s, memory of each instance")]
  s0{{"Triton One"}}
  s1{{"Public Solana cluster"}}
  s2{{"CoinGecko (token catalog)"}}
  s3{{"NFT metadata hosts"}}
  e0[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  r0(["200 via src/resources/solana/solana-transaction-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4 --> n5 --> n6
  n2 -.-> c0
  n3 -.->|"any other failure of the enriched read"| n7
  n7 --> s0
  n6 --> s0
  n5 --> s0
  n7 --> s1
  n3 -.->|"via solana-fungible-token-catalog"| s2
  n3 -.->|"via solana-nft-listing"| s3
  n3 -.->|"budget spent, rate limit, circuit open"| e0
  n2 --> r0
```

## Feature index

`docs/features/README.md`: one generated table, `| Feature | Trigger | Networks | Outside systems | Region-gated | Owner |`, one row per contract sorted by id, each feature linking its page (FR-009, US4). With one contract it has one row whose cells equal the page's facts.
