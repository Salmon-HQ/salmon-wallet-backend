# multichain-account-balance

Generated from `src/routes/multichain/multichain-account-balance.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Lists what a Solana or Bitcoin address holds (the native coin and, on Solana, each token), with each amount in base units and a USD price where one is known.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/bitcoin-{env}/account/{address}/balance, GET /v1/solana-{env}/account/{address}/balance"])
  n1["src/routes/multichain/account-router.js"]
  n2["src/controllers/multichain/account-controller.js"]
  n3["src/services/multichain/account-service.js"]
  n4["src/services/multichain/balance-providers/index.js"]
  n5["src/services/solana/solana-balance-provider.js"]
  n6["src/services/solana/solana-ft-service.js"]
  n7["src/services/solana/token-metadata-service.js"]
  n8["src/middlewares/multinetwork.js"]
  c0[("cache src/infrastructure/cache/cache-helper.js")]
  s0{{"Triton One"}}
  s1{{"CoinGecko"}}
  s2{{"mempool.space (Esplora)"}}
  s3{{"blockstream.info (Esplora)"}}
  s4{{"TrustWallet asset CDN (token logos, only when the caller asks for include=logo)"}}
  e0[/"503 upstream_unavailable"/]
  e1[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  r0(["shaped by src/resources/shared/account-balance-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4 --> n5 --> n6 --> n7
  n7 -.-> c0
  n1 -->|"middleware"| n8
  n7 --> s0
  n6 --> s1
  n4 --> s2
  n4 --> s3
  n2 --> s4
  n2 -.->|"The Solana node answers an error for any of the three reads (SOL balance, Token accounts, Token-2022 accounts)."| e0
  n2 -.->|"The request's time budget is spent, a provider's shared rate limit is exhausted, or its circuit is open."| e1
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/bitcoin-{env}/account/{address}/balance, GET /v1/solana-{env}/account/{address}/balance` | check |
| Summary | Lists what a Solana or Bitcoin address holds (the native coin and, on Solana, each token), with each amount in base units and a USD price where one is known. | reviewer |
| Owner | Luca | reviewer |
| Networks | `bitcoin-mainnet`, `bitcoin-testnet`, `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/multichain/account-router.js` → `src/controllers/multichain/account-controller.js` → `src/services/multichain/account-service.js` → `src/services/multichain/balance-providers/index.js` → `src/services/solana/solana-balance-provider.js` → `src/services/solana/solana-ft-service.js` → `src/services/solana/token-metadata-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/shared/account-balance-resource.js` | check |
| Provider choice | On Solana the address goes to the network's RPC node, which is Triton where Triton hosts the network (mainnet; devnet when TRITON_RPC_URL_DEVNET is set) and the public Solana cluster elsewhere; the call is counted against the triton profile either way. Token descriptions come from Triton's asset index, the token list and USD prices from CoinGecko, which receives token mints and never the address. On Bitcoin the address goes to mempool.space, and to blockstream.info when mempool.space is unreachable, times out or answers 5xx or 429; the BTC price is read from the copy the price job keeps and never fetched by this request. | reviewer |
| Cache file | `src/infrastructure/cache/cache-helper.js` | check |
| Cache | Each token's description (symbol, name, decimals, logo, token program), per network and mint, never per address. The same store keeps each mint's USD price and its Token-2022 display settings for 5 minutes, the CoinGecko token list for 24 hours, and the BTC price the price job writes. The stage's Redis database, shared by every instance. 3600 s. | reviewer |
| Rate-limit tier | global | check |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/solana-rpc-balance-provider.js`, `src/services/solana/token-metadata-service.js`, `src/services/solana/token-ui-amount-service.js` | - |
| CoinGecko | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |
| mempool.space (Esplora) | `mempool` | none | `src/infrastructure/esplora-client.js` | - |
| blockstream.info (Esplora) | `blockstream` | none | `src/infrastructure/esplora-client.js` | - |
| TrustWallet asset CDN (token logos, only when the caller asks for include=logo) | none, `src/services/shared/trustwallet-service.js` | none | `src/services/shared/trustwallet-service.js` | - |

## On failure

- The Solana node answers an error for any of the three reads (SOL balance, Token accounts, Token-2022 accounts). → The request is answered 503; the wallet never receives an empty or partial balance. Codes: `upstream_unavailable`.
- The request's time budget is spent, a provider's shared rate limit is exhausted, or its circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- The token descriptions or the token list cannot be read. → The balance is served without names, logos or the spam filter, so every token the address holds is shown rather than hidden.
- CoinGecko fails to quote a Solana mint whose price is not cached (after its retries), on any network. → The whole balance request fails, 500 server_error, or 503 when CoinGecko's circuit is open or its rate limit is spent; the price step has no fallback that serves the balance without prices.
- A Token-2022 mint's display settings cannot be read. → That balance is served unscaled and the miss is logged.
- mempool.space is unreachable, times out, or answers 5xx or 429. → The same read goes to blockstream.info. A 400, 404 or 422 from either host is not retried and reaches the client with the same status; when both hosts fail the request is answered with the last host's failure.

## Errors

| Status | Code |
| --- | --- |
| 400 | `invalid_parameter` |
| 400 | `bad_request` |
| 429 | `too_many_requests` |
| 503 | `request_budget_exhausted` |
| 503 | `upstream_rate_limited` |
| 503 | `upstream_unavailable` |
| 500 | `server_error` |

## Reached code that calls out without a provider profile

A file is listed here because a file on the feature's path imports it. The contract either declares what the file calls (an outside system with profile none) or lists it under `notCalled` with the reason the feature never calls it; the check proves one of the two, a person confirms the reason.

- `src/services/shared/scam-service.js`, not called: Reached because the balance resource requires resource-includes.js; the balance calls only its includeLogo, and the scam host list is read by includeBlacklisted, which only the NFT listing calls.
- `src/services/shared/trustwallet-service.js`, declared as "TrustWallet asset CDN (token logos, only when the caller asks for include=logo)"

## What the check cannot judge

- The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.
- The `summary`, `providerChoice` and every `when` and `outcome` sentence.
- The HTTP status of each error pair, and that the list of errors is complete.
- What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).
- Page sizes, paging and every limit other than the rate-limit tier.
- That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses and a middleware only when the route statement calls it, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).
- That a file under `notCalled` is never called by the feature: the check proves the file is reached and opens a client outside `providerCall`, a person confirms the `why`. A system called from a file the walk never reaches, or through a client the check does not recognise, is not seen at all.
- For a transaction: the fee payer and the signing note, and, under `programs`, that the list is complete (the check proves each name is used by the reached code, not that no other program can be called).
