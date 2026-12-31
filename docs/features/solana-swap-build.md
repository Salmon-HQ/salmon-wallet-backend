# solana-swap-build

Generated from `src/routes/solana/solana-swap-build.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Builds an unsigned swap transaction on Solana mainnet from the quote of the provider chosen for the caller's country and platform (0x or Jupiter), after the region and sanctions checks, then refuses it unless it calls only allowed programs, is signed by the wallet alone, passes a simulation and moves no funds beyond the swap itself; the wallet signs and sends it.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/ft/swap/build"])
  n1["src/routes/solana/solana-ft-router.js"]
  n2["src/controllers/solana/solana-ft-controller.js"]
  n3["src/services/solana/swap/solana-swap-build-service.js"]
  n4["src/middlewares/powerup-gate.js"]
  s0{{"0x (swap instructions; receives the mints, the amount, the slippage, the wallet address and the fee settings; every answer's signature is checked)"}}
  s1{{"Jupiter (Metis swap build; receives the mints, the amount, the slippage, the wallet address and the fee settings)"}}
  s2{{"TRM Labs (sanctions screening on Jupiter rows; receives the wallet address)"}}
  s3{{"Triton One (the network's Solana node where Triton hosts it, for token accounts, the blockhash, recent priority fees, lookup tables and the simulation)"}}
  s4{{"Public Solana cluster (the same reads where Triton does not host the network)"}}
  s5{{"CoinGecko"}}
  s6{{"Triton One (asset index; reached through solana-ft-service, which this route shares with token search; the verified list never calls it)"}}
  e0[/"400 bad_request"/]
  e1[/"400 invalid_parameter, missing_parameter"/]
  e2[/"404 not_found"/]
  e3[/"403 region_restricted"/]
  e4[/"403 wallet_restricted"/]
  e5[/"503 upstream_unavailable"/]
  e6[/"422 token_not_supported"/]
  e7[/"404 no_route"/]
  e8[/"502 provider_bad_response, provider_fee_mismatch"/]
  e9[/"502 provider_program_mismatch, provider_signer_mismatch"/]
  e10[/"422, 500 slippage_exceeded, insufficient_funds, insufficient_sol, simulation_failed, swap_misconfigured"/]
  e11[/"503 simulation_unavailable"/]
  e12[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  e13[/"400 unknown_mint"/]
  e14[/"503 upstream_rate_limited"/]
  r0(["shaped by src/resources/solana/solana-swap-build-resource.js"])
  n0 --> n1 --> n2 --> n3
  n1 -->|"middleware"| n4
  n3 --> s0
  n3 --> s1
  n4 --> s2
  n3 --> s3
  n3 --> s4
  n2 -.->|"via solana-fungible-token-catalog"| s5
  n1 -.->|"via solana-fungible-token-catalog"| s5
  n2 -.->|"via solana-fungible-token-catalog"| s6
  n1 -.->|"via solana-fungible-token-catalog"| s6
  n2 -.->|"The network in the path is not in the network catalog."| e0
  n2 -.->|"The network is not solana-mainnet, a required field is missing, an address is not a Solana address, the two mints are the same, the slippage or the amount is not in the accepted form, or the amount does not fit the input token's decimals."| e1
  n2 -.->|"The stage file does not switch swap on, or the swap row is switched off."| e2
  n2 -.->|"The caller's country is unavailable for swap or cannot be placed."| e3
  n2 -.->|"On a Jupiter row, the wallet is on the block list or the Treasury list, or TRM Labs says it is sanctioned; or the provider refuses the taker."| e4
  n2 -.->|"The country database cannot be opened, the Treasury list copy is missing or older than seven days on a Jupiter row, or the row names a provider with no configured credential."| e5
  n2 -.->|"A mint carries a Token-2022 extension the router cannot trade, or the provider refuses a token."| e6
  n2 -.->|"The provider finds no route."| e7
  n2 -.->|"The provider's answer is unsigned or altered (0x), breaks the expected instruction shape (Jupiter), skips Salmon's fee, or the simulation shows the wallet losing more than the swap and its fees."| e8
  n2 -.->|"The built transaction calls a program outside the swap allowlist, or needs a signature other than the wallet's."| e9
  n2 -.->|"The simulation rejects the transaction."| e10
  n2 -.->|"The node cannot simulate, or cannot report the simulation's effect on the wallet."| e11
  n2 -.->|"The request's time budget is spent, or the Solana node's shared rate limit is exhausted or its circuit is open, when a read the build depends on would start (token and fee accounts, lookup tables, the blockhash)."| e12
  n2 -.->|"uiAmount is given and the decimals of inputMint cannot be resolved."| e13
  n2 -.->|"The provider's rate limit is spent."| e14
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/ft/swap/build` | check |
| Summary | Builds an unsigned swap transaction on Solana mainnet from the quote of the provider chosen for the caller's country and platform (0x or Jupiter), after the region and sanctions checks, then refuses it unless it calls only allowed programs, is signed by the wallet alone, passes a simulation and moves no funds beyond the swap itself; the wallet signs and sends it. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet` | check |
| Availability | region-gated, capability `swap` | check |
| Stage switch | powerup `swap` | check |
| Files | `src/routes/solana/solana-ft-router.js` → `src/controllers/solana/solana-ft-controller.js` → `src/services/solana/swap/solana-swap-build-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-swap-build-resource.js` | check |
| Provider choice | The checks run in this order. The rate limit of transaction routes; the network must be solana-mainnet; inputMint, outputMint and publicKey must be present, Solana addresses and two different mints, and the stage file must switch swap on; then the availability gate reads the caller's country from its IP in the country database packaged with the code (the IP is sent nowhere), the platform from the x-salmon-platform header and the swap row of the availability table (the stage's AWS SSM parameter named by AVAILABILITY_TABLE_PARAMETER, which the check cannot see), which refuses the region or picks the provider, and logs the decision with the country and never the address. On a Jupiter row the wallet address is screened, first against the hand-kept block list and the Treasury sanctions list copy in Redis, then, when neither lists it, with TRM Labs, which receives the address and whose verdict is kept 24 hours by address; 0x rows are not screened here because 0x screens on its side. Then slippage and amount are read, the token descriptions decide whether both mints can be traded, and the chosen provider receives the two mints, the amount, the slippage, the wallet address as taker and Salmon's fee settings. The network's Solana node, called directly (Triton where configured, else the public cluster), receives the wallet address and the provider's instructions for the fee accounts, the wallet's token accounts, the priority fees and the simulation. Once the transaction is built, the two mints go to the token catalog for their names, symbols and logos and to CoinGecko for their USD prices, which the review screen shows; without prices the answer still goes out, with no USD values. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | tx | check |
| Limit expiry | The answer says the transaction expires 60 seconds after it was built. | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | built and checked against the allowlist `SWAP_ALLOWED_PROGRAMS` | check |
| Fee payer | The wallet named by publicKey pays the network fee and a compute-unit price (the 75th percentile of recent fees on the accounts the swap writes, clamped to a fixed range, or the value POWERUP_PRIORITY_FEE_MICROLAMPORTS pins); Salmon's fee, SWAP_FEE_BPS basis points of the swap, goes to the fee account of SWAP_FEE_ACCOUNT_OWNER when one exists. | reviewer |
| Signing | The backend never signs. The transaction is compiled with the wallet as payer and no signature, and a build that needs any other signer is refused. | reviewer |
| Uses | `solana-fungible-token-catalog` | check |
| Simulation | Every build is simulated on state at least as recent as the wallet's accounts were read; a rejected simulation is refused, never returned. | reviewer |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| 0x (swap instructions; receives the mints, the amount, the slippage, the wallet address and the fee settings; every answer's signature is checked) | `zeroex` | `ZEROEX_API_URL`, `ZEROEX_API_KEY`, `ZEROEX_DISABLED_SOURCES` | `src/services/solana/swap/zeroex-swap-provider.js` | - |
| Jupiter (Metis swap build; receives the mints, the amount, the slippage, the wallet address and the fee settings) | `jupiter` | `JUPITER_SWAP_API_URL`, `JUPITER_API_KEY` | `src/services/solana/swap/jupiter-swap-provider.js` | - |
| TRM Labs (sanctions screening on Jupiter rows; receives the wallet address) | `trm` | `TRM_API_KEY` | `src/services/shared/sanctions-service.js` | - |
| Triton One (the network's Solana node where Triton hosts it, for token accounts, the blockhash, recent priority fees, lookup tables and the simulation) | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/budgeted-connection.js`, `src/services/solana/token-metadata-service.js` | - |
| Public Solana cluster (the same reads where Triton does not host the network) | `solana-public` | none | `src/services/solana/budgeted-connection.js` | - |
| CoinGecko | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/controllers/solana/solana-ft-controller.js`, `src/routes/solana/solana-ft-router.js` | solana-fungible-token-catalog |
| Triton One (asset index; reached through solana-ft-service, which this route shares with token search; the verified list never calls it) | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/controllers/solana/solana-ft-controller.js`, `src/routes/solana/solana-ft-router.js` | solana-fungible-token-catalog |

## On failure

- The network in the path is not in the network catalog. → The request is answered 400 before the route's own checks run. Codes: `bad_request`.
- The network is not solana-mainnet, a required field is missing, an address is not a Solana address, the two mints are the same, the slippage or the amount is not in the accepted form, or the amount does not fit the input token's decimals. → The request is answered 400 before the gate and before any provider call. Codes: `invalid_parameter`, `missing_parameter`.
- The stage file does not switch swap on, or the swap row is switched off. → The request is answered 404, the same answer as a Powerup that does not exist. Codes: `not_found`.
- The caller's country is unavailable for swap or cannot be placed. → The request is answered 403 before any provider call. Codes: `region_restricted`.
- On a Jupiter row, the wallet is on the block list or the Treasury list, or TRM Labs says it is sanctioned; or the provider refuses the taker. → The request is answered 403; the gate's refusal is logged with the capability, platform and country, not the address. Codes: `wallet_restricted`.
- The country database cannot be opened, the Treasury list copy is missing or older than seven days on a Jupiter row, or the row names a provider with no configured credential. → The request is answered 503; there is no fallback to the other provider. Codes: `upstream_unavailable`.
- A mint carries a Token-2022 extension the router cannot trade, or the provider refuses a token. → The request is answered 422. Codes: `token_not_supported`.
- The provider finds no route. → The request is answered 404. Codes: `no_route`.
- The provider's answer is unsigned or altered (0x), breaks the expected instruction shape (Jupiter), skips Salmon's fee, or the simulation shows the wallet losing more than the swap and its fees. → The request is answered 502 and logged; no transaction is returned. Codes: `provider_bad_response`, `provider_fee_mismatch`.
- The built transaction calls a program outside the swap allowlist, or needs a signature other than the wallet's. → The request is answered 502 and logged; no transaction is returned. Codes: `provider_program_mismatch`, `provider_signer_mismatch`.
- The simulation rejects the transaction. → The request is answered with the reason read from the logs (slippage, funds, SOL for fees, no route, unsupported token, misconfiguration) or 422 simulation_failed; no transaction is returned. Codes: `slippage_exceeded`, `insufficient_funds`, `insufficient_sol`, `simulation_failed`, `swap_misconfigured`.
- The node cannot simulate, or cannot report the simulation's effect on the wallet. → The request is answered 503. Codes: `simulation_unavailable`.
- The request's time budget is spent, or the Solana node's shared rate limit is exhausted or its circuit is open, when a read the build depends on would start (token and fee accounts, lookup tables, the blockhash). → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- uiAmount is given and the decimals of inputMint cannot be resolved. → The request is answered 400. Codes: `unknown_mint`.
- The provider's rate limit is spent. → The request is answered 503. Codes: `upstream_rate_limited`.
- No fee account exists for either side. → The swap is built without Salmon's fee and SWAP_FEE_SKIPPED is logged; the user is not blocked.
- The Solana node does not answer a read before the request's time budget runs out (25 seconds unless REQUEST_BUDGET_MS says otherwise). → The read is cut off at that moment instead of holding the request. A cut simulation or priority-fee read is handled as its own row says; a cut blockhash read fails the request.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 400 | `invalid_parameter` |
| 400 | `missing_parameter` |
| 400 | `unknown_mint` |
| 403 | `region_restricted` |
| 403 | `wallet_restricted` |
| 404 | `not_found` |
| 404 | `no_route` |
| 422 | `token_not_supported` |
| 422 | `slippage_exceeded` |
| 422 | `insufficient_funds` |
| 422 | `insufficient_sol` |
| 422 | `simulation_failed` |
| 429 | `too_many_requests` |
| 500 | `swap_misconfigured` |
| 502 | `provider_bad_response` |
| 502 | `provider_fee_mismatch` |
| 502 | `provider_program_mismatch` |
| 502 | `provider_signer_mismatch` |
| 503 | `simulation_unavailable` |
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
