# solana-powerup-build

Generated from `src/routes/solana/solana-powerup-build.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Builds the unsigned transaction of the Powerup the wallet names (today the Memo note, and a test Powerup that is always refused, both switched on only on the local stage, so this route answers 404 on every deployed stage), after checking where the Powerup is offered, the request's fields and the programs the transaction calls, and simulates it before answering; the wallet signs and sends it.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/powerups/{id}/build"])
  n1["src/routes/solana/solana-powerups-router.js"]
  n2["src/controllers/solana/solana-powerups-controller.js"]
  n3["src/services/solana/powerups/powerup-build-service.js"]
  n4["src/services/solana/powerups/unsigned-transaction-builder.js"]
  n5["src/middlewares/powerup-gate.js"]
  s0{{"Triton One (the network's Solana node where Triton hosts it, for the blockhash, recent priority fees, lookup tables and the simulation)"}}
  s1{{"Public Solana cluster (the same reads where Triton does not host the network)"}}
  s2{{"TRM Labs (sanctions screening, receives the wallet address; see provider choice for when)"}}
  e0[/"400 bad_request"/]
  e1[/"404 not_found"/]
  e2[/"403 region_restricted"/]
  e3[/"403 wallet_restricted"/]
  e4[/"503 upstream_unavailable"/]
  e5[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  e6[/"400 missing_parameter, invalid_parameter, note_too_long"/]
  e7[/"503 network_catalog_unavailable"/]
  e8[/"502 provider_program_mismatch, provider_signer_mismatch"/]
  e9[/"422, 503 simulation_failed, simulation_unavailable"/]
  r0(["shaped by src/resources/solana/solana-powerup-build-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4
  n1 -->|"middleware"| n5
  n3 --> s0
  n3 --> s1
  n5 --> s2
  n2 -.->|"The network in the path is not in the network catalog."| e0
  n2 -.->|"The id's row in the availability table is switched off, or the Powerup is not in the registry with a builder, or the stage file does not switch it on for this network."| e1
  n2 -.->|"The id's row marks the caller's country as unavailable."| e2
  n2 -.->|"The row's provider is one Salmon screens for and the address is on the hand-kept block list or the Treasury sanctions list, or TRM Labs says it is sanctioned."| e3
  n2 -.->|"The country database cannot be opened, or a screening is needed and the Treasury list copy is missing or older than seven days."| e4
  n2 -.->|"The request's time budget is spent, or the Solana node's shared rate limit is exhausted or its circuit is open, when the build reads the node (the simulation aside, which has its own row)."| e5
  n2 -.->|"publicKey is missing or is not a Solana address, or a Powerup field is missing, malformed or too long (a Memo note over 256 bytes)."| e6
  n2 -.->|"The stage's configuration is invalid, so it has no Powerups block."| e7
  n2 -.->|"The built transaction calls a program the registry entry does not declare (the compute budget program is always allowed), names an undeclared lookup table, or needs any signature other than the wallet's."| e8
  n2 -.->|"The simulation rejects the transaction, or the node cannot simulate it."| e9
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/powerups/{id}/build` | check |
| Summary | Builds the unsigned transaction of the Powerup the wallet names (today the Memo note, and a test Powerup that is always refused, both switched on only on the local stage, so this route answers 404 on every deployed stage), after checking where the Powerup is offered, the request's fields and the programs the transaction calls, and simulates it before answering; the wallet signs and sends it. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-devnet` | check |
| Availability | region-gated, capability the one the request's {id} names (an id with no row in the availability table is offered everywhere) | check |
| Stage switch | powerup the one the request's {id} names | check |
| Files | `src/routes/solana/solana-powerups-router.js` → `src/controllers/solana/solana-powerups-controller.js` → `src/services/solana/powerups/powerup-build-service.js` → `src/services/solana/powerups/unsigned-transaction-builder.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-powerup-build-resource.js` | check |
| Provider choice | The checks run in this order. The rate limit of transaction routes; the availability gate, which reads the caller's country from its IP in the country database packaged with the code (the IP is sent nowhere), the platform from the x-salmon-platform header and the table of where each capability is offered (the stage's AWS SSM parameter named by AVAILABILITY_TABLE_PARAMETER, which the check cannot see), and logs the decision with the country and never the address; then publicKey; then the Powerup must exist in the registry with a builder and be switched on for this network in the stage file; then the Powerup's own fields. The wallet's address then goes to the network's Solana node, called directly (Triton where Triton hosts the network, the public cluster elsewhere), for a recent block reference, the recent priority fees on the accounts the transaction writes, and the simulation. The gate screens the address against the sanctions lists, and TRM Labs, only when the table's row for the id names a provider Salmon screens for (Jupiter); the built-in table has no row for any Powerup this route builds. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | tx | check |
| Limit expiry | The answer says the transaction expires 60 seconds after it was built. | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | registry entry the one the request's {id} names | check |
| Fee payer | The wallet named by publicKey; the transaction carries a compute-unit price, the 75th percentile of recent fees on the accounts it writes clamped to a fixed range, or the value POWERUP_PRIORITY_FEE_MICROLAMPORTS pins, used as given. | reviewer |
| Signing | The backend never signs. The transaction is compiled with the wallet as payer and no signature, and a build that needs any other signer is refused. | reviewer |
| Uses | none | check |
| Simulation | Every build is simulated on the network before it is returned, and the compute-unit limit comes from the simulation plus a margin; a rejected simulation is refused, never returned. | reviewer |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One (the network's Solana node where Triton hosts it, for the blockhash, recent priority fees, lookup tables and the simulation) | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/budgeted-connection.js` | - |
| Public Solana cluster (the same reads where Triton does not host the network) | `solana-public` | none | `src/services/solana/budgeted-connection.js` | - |
| TRM Labs (sanctions screening, receives the wallet address; see provider choice for when) | `trm` | `TRM_API_KEY` | `src/services/shared/sanctions-service.js` | - |

## On failure

- The network in the path is not in the network catalog. → The request is answered 400 before the route's own checks run. Codes: `bad_request`.
- The id's row in the availability table is switched off, or the Powerup is not in the registry with a builder, or the stage file does not switch it on for this network. → The request is answered 404 not_found, the same answer as a Powerup that does not exist. Codes: `not_found`.
- The id's row marks the caller's country as unavailable. → The request is answered 403 before any build. Codes: `region_restricted`.
- The row's provider is one Salmon screens for and the address is on the hand-kept block list or the Treasury sanctions list, or TRM Labs says it is sanctioned. → The request is answered 403 before any build; the refusal is logged with the capability, platform and country, not the address. A TRM verdict is kept 24 hours by address. Codes: `wallet_restricted`.
- The country database cannot be opened, or a screening is needed and the Treasury list copy is missing or older than seven days. → The request is answered 503. Codes: `upstream_unavailable`.
- The request's time budget is spent, or the Solana node's shared rate limit is exhausted or its circuit is open, when the build reads the node (the simulation aside, which has its own row). → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- publicKey is missing or is not a Solana address, or a Powerup field is missing, malformed or too long (a Memo note over 256 bytes). → The request is answered 400 before any call to the Solana node. Codes: `missing_parameter`, `invalid_parameter`, `note_too_long`.
- The stage's configuration is invalid, so it has no Powerups block. → The request is answered 503. Codes: `network_catalog_unavailable`.
- The built transaction calls a program the registry entry does not declare (the compute budget program is always allowed), names an undeclared lookup table, or needs any signature other than the wallet's. → The request is answered 502 and the mismatch is logged; no transaction is returned. Codes: `provider_program_mismatch`, `provider_signer_mismatch`.
- The simulation rejects the transaction, or the node cannot simulate it. → The request is answered 422 simulation_failed, or 503 simulation_unavailable; no transaction is returned. Codes: `simulation_failed`, `simulation_unavailable`.
- The recent priority fees cannot be read. → The minimum priority fee is used and the miss is logged.
- The Solana node does not answer a read before the request's time budget runs out (25 seconds unless REQUEST_BUDGET_MS says otherwise). → The read is cut off at that moment instead of holding the request. A cut simulation or priority-fee read is handled as its own row says; a cut blockhash read fails the request.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 400 | `missing_parameter` |
| 400 | `invalid_parameter` |
| 400 | `note_too_long` |
| 403 | `region_restricted` |
| 403 | `wallet_restricted` |
| 404 | `not_found` |
| 422 | `simulation_failed` |
| 429 | `too_many_requests` |
| 502 | `provider_program_mismatch` |
| 502 | `provider_signer_mismatch` |
| 503 | `simulation_unavailable` |
| 503 | `network_catalog_unavailable` |
| 503 | `request_budget_exhausted` |
| 503 | `upstream_rate_limited` |
| 503 | `upstream_unavailable` |
| 500 | `server_error` |

## Reached code that calls out without a provider profile

None.

## What the check cannot judge

- The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.
- The `summary`, `providerChoice` and every `when` and `outcome` sentence.
- The HTTP status of each error pair, and that the list of errors is complete.
- What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).
- Page sizes, paging and every limit other than the rate-limit tier.
- That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses and a middleware only when the route statement calls it, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).
- That a file under `notCalled` is never called by the feature: the check proves the file is reached and opens a client outside `providerCall`, a person confirms the `why`. A system called from a file the walk never reaches, or through a client the check does not recognise, is not seen at all.
- For a transaction: the fee payer and the signing note, and, under `programs`, that the list is complete (the check proves each name is used by the reached code, not that no other program can be called).
