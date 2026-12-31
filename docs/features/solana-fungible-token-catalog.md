# solana-fungible-token-catalog

Generated from `src/routes/solana/solana-fungible-token-catalog.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Returns the full list of Solana tokens Salmon recognises, built from CoinGecko's Solana token list and ordered by market size, each tagged verified (the top market-cap tier) or community.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/ft/verified"])
  n1["src/routes/solana/solana-ft-router.js"]
  n2["src/controllers/solana/solana-ft-controller.js"]
  n3["src/services/solana/solana-ft-service.js"]
  n4["src/services/solana/token-catalog-service.js"]
  n5["src/services/shared/coingecko-service.js"]
  c0[("cache src/repositories/solana/solana-ft-repository.js")]
  s0{{"CoinGecko"}}
  s1{{"Triton One (asset index; reached through solana-ft-service, which this route shares with token search; the verified list never calls it)"}}
  e0[/"400 bad_request"/]
  e2[/"503, 500 upstream_unavailable, upstream_rate_limited, request_budget_exhausted, server_error"/]
  r0(["shaped by src/resources/solana/solana-ft-batch-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4 --> n5
  n3 -.-> c0
  n5 --> s0
  n3 --> s1
  n2 -.->|"The network in the path is not in the network catalog."| e0
  n2 -.->|"CoinGecko cannot rebuild the snapshot and no copy exists."| e2
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/ft/verified` | check |
| Summary | Returns the full list of Solana tokens Salmon recognises, built from CoinGecko's Solana token list and ordered by market size, each tagged verified (the top market-cap tier) or community. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-ft-router.js` → `src/controllers/solana/solana-ft-controller.js` → `src/services/solana/solana-ft-service.js` → `src/services/solana/token-catalog-service.js` → `src/services/shared/coingecko-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-ft-batch-resource.js` | check |
| Provider choice | The request carries no user data. The list is CoinGecko's mainnet Solana token list joined with its coin ids and its top 1000 Solana coins by market cap, so testnet and devnet receive the same mainnet list; every item carries chainId 101 (mainnet). | reviewer |
| Cache file | `src/repositories/solana/solana-ft-repository.js` | check |
| Cache | The finished list, per network. Beneath it the catalog snapshot it is built from is kept 24 hours (CoinGecko's terms ask for a refresh at least daily), with a 48-hour copy served while a rebuild fails, and each instance reuses the snapshot for 5 minutes in memory. The stage's Redis database, shared by every instance. 300 s. | reviewer |
| Rate-limit tier | global | check |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds on every path (custom.wafRateLimitPerIp in serverless.yml); this path is not among the tighter provider paths. | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| CoinGecko | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |
| Triton One (asset index; reached through solana-ft-service, which this route shares with token search; the verified list never calls it) | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/token-metadata-service.js` | - |

## On failure

- The network in the path is not in the network catalog. → The request is answered 400 before the route's own checks run. Codes: `bad_request`.
- CoinGecko cannot rebuild the snapshot (any of its three lists fails) and a 48-hour copy exists. → The copy is served and the failure is logged.
- CoinGecko cannot rebuild the snapshot and no copy exists. → The request fails rather than serving an empty list; 503 when CoinGecko's circuit is open, its rate limit is spent or the time budget is gone, otherwise 500. Codes: `upstream_unavailable`, `upstream_rate_limited`, `request_budget_exhausted`, `server_error`.
- The cached list is an empty array. → It is treated as missing and the list is read again, so an empty catalog is never served for five minutes.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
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
