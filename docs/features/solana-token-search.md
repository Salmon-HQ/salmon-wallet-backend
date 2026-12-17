# solana-token-search

Generated from `src/routes/solana/solana-token-search.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Finds Solana tokens by symbol, name or mint address in Salmon's token list, best matches first, and resolves a mint address that is not on the list from the chain so any token can be found by its address.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/ft/search"])
  n1["src/routes/solana/solana-ft-router.js"]
  n2["src/controllers/solana/solana-ft-controller.js"]
  n3["src/services/solana/solana-ft-service.js"]
  n4["src/services/solana/token-metadata-service.js"]
  c0[("cache src/infrastructure/cache/cache-helper.js")]
  s0{{"Triton One"}}
  s1{{"CoinGecko (token list)"}}
  e0[/"400 bad_request"/]
  e1[/"400 missing_parameter, invalid_parameter"/]
  e2[/"500 server_error"/]
  e3[/"500 server_error"/]
  e4[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  r0(["shaped by src/resources/solana/solana-ft-batch-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4
  n4 -.-> c0
  n4 --> s0
  n3 --> s1
  n2 -.->|"The network in the path is not in the network catalog."| e0
  n2 -.->|"The query parameter is missing, or shorter than 2 or longer than 64 characters once trimmed."| e1
  n2 -.->|"The token list snapshot cannot be rebuilt from CoinGecko and no 48-hour copy exists."| e2
  n2 -.->|"The asset index read fails or answers an error."| e3
  n2 -.->|"The request's time budget is spent, a provider's shared rate limit is exhausted, or its circuit is open."| e4
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/ft/search` | check |
| Summary | Finds Solana tokens by symbol, name or mint address in Salmon's token list, best matches first, and resolves a mint address that is not on the list from the chain so any token can be found by its address. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-ft-router.js` → `src/controllers/solana/solana-ft-controller.js` → `src/services/solana/solana-ft-service.js` → `src/services/solana/token-metadata-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-ft-batch-resource.js` | check |
| Provider choice | The search text is matched inside the backend against the token list built from CoinGecko, which never receives it. The up to 50 matching mints, or the text itself when nothing on the list matches and it is a valid Solana address, go to Triton's asset index for each token's on-chain description; no wallet address is sent. Devnet without TRITON_RPC_URL_DEVNET, and testnet always, send that read to the public Solana cluster, which has no asset index. | reviewer |
| Cache file | `src/infrastructure/cache/cache-helper.js` | check |
| Cache | Each token's on-chain description, per network and mint, for one hour. The token list it searches is the same 24-hour catalog snapshot the verified list is built from. The stage's Redis database, shared by every instance. 3600 s. | reviewer |
| Rate-limit tier | global | check |
| Limit paging | At most 50 results, in one answer; there is no paging. | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/token-metadata-service.js` | - |
| CoinGecko (token list) | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |

## On failure

- The network in the path is not in the network catalog. → The request is answered 400 before the route's own checks run. Codes: `bad_request`.
- The query parameter is missing, or shorter than 2 or longer than 64 characters once trimmed. → The request is answered 400 before any outside call. Codes: `missing_parameter`, `invalid_parameter`.
- The token list snapshot cannot be rebuilt from CoinGecko and no 48-hour copy exists. → The search fails rather than answering from an empty list. Codes: `server_error`.
- The asset index read fails or answers an error. → The search fails; there is no answer without the on-chain descriptions. Codes: `server_error`.
- The request's time budget is spent, a provider's shared rate limit is exhausted, or its circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 400 | `missing_parameter` |
| 400 | `invalid_parameter` |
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
