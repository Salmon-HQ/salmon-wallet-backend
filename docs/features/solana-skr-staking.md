# solana-skr-staking

Generated from `src/routes/solana/solana-skr-staking.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Shows what an address has staked in Solana Mobile's SKR staking program, with each position's guardian, what it earned, any amount waiting to be withdrawn, the program's payout schedule and the reward history of the last 30 days.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/skr/stake"])
  n1["src/routes/solana/solana-skr-router.js"]
  n2["src/controllers/solana/solana-skr-controller.js"]
  n3["src/services/solana/skr-staking-service.js"]
  c0[("cache src/infrastructure/cache/cache-helper.js")]
  s0{{"Triton One"}}
  s1{{"CoinGecko"}}
  e0[/"404 not_found"/]
  e1[/"400 bad_request"/]
  e2[/"500 server_error"/]
  e5[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  r0(["shaped by src/resources/solana/solana-skr-stake-resource.js"])
  n0 --> n1 --> n2 --> n3
  n2 -.-> c0
  n3 --> s0
  n3 --> s1
  n2 -.->|"The network is not solana-mainnet."| e0
  n2 -.->|"The owner query parameter is not a Solana address."| e1
  n2 -.->|"A read of the stake positions, the program's accounts, the owner's SKR balance or a position's oldest transaction fails or answers an error, and no stale copy of the answer is kept."| e2
  n2 -.->|"The request's time budget is spent, the shared rate limit is exhausted, or the circuit is open."| e5
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/skr/stake` | check |
| Summary | Shows what an address has staked in Solana Mobile's SKR staking program, with each position's guardian, what it earned, any amount waiting to be withdrawn, the program's payout schedule and the reward history of the last 30 days. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-skr-router.js` → `src/controllers/solana/solana-skr-controller.js` → `src/services/solana/skr-staking-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-skr-stake-resource.js` | check |
| Provider choice | The owner's address goes to the mainnet Solana node, Triton (counted against the triton profile), for the owner's stake positions, its SKR balance and, when there is history to compute, up to 5 pages of its transaction list and up to 200 of its transactions. The USD price of SKR comes from CoinGecko, which receives the SKR mint and never the address; SKR's logo comes from the token catalog. Any network other than solana-mainnet is answered 404 before any outside call. | reviewer |
| Cache file | `src/infrastructure/cache/cache-helper.js` | check |
| Cache | The whole answer, by owner address, for 60 seconds, with a stale copy kept 10 minutes that is served while a refresh fails; the program's share price once per UTC day (400 days); the share-changing events found in each of the owner's transactions, by transaction (400 days); and each position's oldest transaction time (30 days). The stage's Redis database, shared by every instance. 60 s. | reviewer |
| Rate-limit tier | global | check |
| Limit history | The reward history reads at most 5 pages of 1000 signatures and at most 200 transactions of the owner; an address with more activity gets the history of the most recent days, those whose transactions were all read, and the date the history starts from moves forward with it. | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/skr-staking-service.js` | - |
| CoinGecko | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |

## On failure

- The network is not solana-mainnet. → The request is answered 404 before any outside call. Codes: `not_found`.
- The owner query parameter is not a Solana address. → The request is answered 400 before any outside call. Codes: `bad_request`.
- A read of the stake positions, the program's accounts, the owner's SKR balance or a position's oldest transaction fails or answers an error, and no stale copy of the answer is kept. → The request is answered 500; with a stale copy, that copy is served and the failure is logged. Codes: `server_error`.
- The owner's transactions cannot be read, or the node lists one it cannot serve yet. → The positions are served with an empty history, never an inexact one, with historyAvailable false so the wallet can say the history could not be read, and SKR_HISTORY is logged.
- The SKR price or SKR logo cannot be read. → The answer is served with usdPrice or logo null; the price miss is logged as STAKING_PRICE and the logo miss as CATALOG_LOGO.
- The request's time budget is spent, the shared rate limit is exhausted, or the circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 404 | `not_found` |
| 429 | `too_many_requests` |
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
