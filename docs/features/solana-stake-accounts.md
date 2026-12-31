# solana-stake-accounts

Generated from `src/routes/solana/solana-stake-accounts.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Lists the SOL stake accounts an address can withdraw from (an account it only manages as staker, whose SOL someone else withdraws, is left out), with the validator each one is delegated to, whether the stake is active, and the rewards it earned in the last five epochs.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/account/{address}/stakes"])
  n1["src/routes/solana/solana-account-router.js"]
  n2["src/controllers/solana/solana-account-controller.js"]
  n3["src/services/solana/stake-account-service.js"]
  c0[("cache src/infrastructure/cache/cache-helper.js")]
  s0{{"Triton One"}}
  s1{{"CoinGecko"}}
  e0[/"400 bad_request"/]
  e1[/"500 server_error"/]
  e2[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  r0(["shaped by src/resources/solana/solana-stake-account-resource.js"])
  n0 --> n1 --> n2 --> n3
  n3 -.-> c0
  n3 --> s0
  n3 --> s1
  n2 -.->|"The address is not a Solana address."| e0
  n2 -.->|"Any RPC read (the stake accounts, the epoch, a validator or a reward) answers an error or fails."| e1
  n2 -.->|"The request's time budget is spent, the shared rate limit is exhausted, or the circuit is open."| e2
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/account/{address}/stakes` | check |
| Summary | Lists the SOL stake accounts an address can withdraw from (an account it only manages as staker, whose SOL someone else withdraws, is left out), with the validator each one is delegated to, whether the stake is active, and the rewards it earned in the last five epochs. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-account-router.js` → `src/controllers/solana/solana-account-controller.js` → `src/services/solana/stake-account-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-stake-account-resource.js` | check |
| Provider choice | The address goes to the network's RPC endpoint, Triton on mainnet (and on devnet when TRITON_RPC_URL_DEVNET is set), the public Solana cluster otherwise; every one of these reads is counted against the triton profile, whichever endpoint answers. The SOL price comes from CoinGecko, which receives the wrapped SOL mint and never the address. | reviewer |
| Cache file | `src/infrastructure/cache/cache-helper.js` | check |
| Cache | Each stake account's reward for a completed epoch, by stake account and epoch (an epoch with no reward is kept as none) for 30 days, and each validator's published name and icon by vote account for one day. The list of stake accounts itself is read fresh on every request. The stage's Redis database, shared by every instance. 2592000 s. | reviewer |
| Rate-limit tier | global | check |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/stake-account-service.js` | - |
| CoinGecko | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |

## On failure

- The address is not a Solana address. → The request is answered 400 before any outside call. Codes: `bad_request`.
- Any RPC read (the stake accounts, the epoch, a validator or a reward) answers an error or fails. → The whole request fails; nothing is served partially. Codes: `server_error`.
- The request's time budget is spent, the shared rate limit is exhausted, or the circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- The SOL price or SOL logo cannot be read. → The stakes are served with usdPrice or logo null; the price miss is logged as STAKING_PRICE and the logo miss as CATALOG_LOGO.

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
