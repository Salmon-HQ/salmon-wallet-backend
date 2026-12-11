# solana-transaction-enrichment

Generated from `src/routes/solana/solana-transaction-enrichment.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Lists the transactions of a Solana address, newest first, each described in plain terms (what moved, to whom, through which program).

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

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
  c0[("cache src/infrastructure/cache/transaction-history-cache.js")]
  s0{{"Triton One"}}
  s1{{"Public Solana cluster"}}
  s2{{"CoinGecko (token catalog)"}}
  s3{{"NFT metadata hosts (the address each NFT names for its off-chain document)"}}
  e0[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  r0(["shaped by src/resources/solana/solana-transaction-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4 --> n5 --> n6
  n2 -.-> c0
  n3 -.->|"Any other failure of the enriched read, or a network Triton does not host."| n7
  n7 --> s0
  n6 --> s0
  n5 --> s0
  n7 --> s1
  n3 --> s2
  n3 --> s3
  n2 -.->|"The request's time budget is spent, Triton's shared rate limit is exhausted, or Triton's circuit is open."| e0
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/account/{address}/transactions` | check |
| Summary | Lists the transactions of a Solana address, newest first, each described in plain terms (what moved, to whom, through which program). | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | section `transactions` | check |
| Files | `src/routes/solana/solana-account-router.js` → `src/controllers/solana/solana-account-controller.js` → `src/services/solana/solana-transaction-service.js` → `src/services/solana/providers/index.js` → `src/services/solana/providers/triton-provider.js` → `src/services/solana/parser/triton-rpc.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-transaction-resource.js` | check |
| Provider choice | Where Triton hosts the network (mainnet; devnet when TRITON_RPC_URL_DEVNET is set) the enriched path reads Triton and the local parser classifies each transaction. Elsewhere (testnet always) only the unclassified reads run, against the public Solana cluster. | reviewer |
| Cache file | `src/infrastructure/cache/transaction-history-cache.js` | check |
| Cache | The first page of an address's history, per network, address, page size and spam setting. Memory of each running instance (not shared between instances). 15 s. | reviewer |
| Rate-limit tier | global | check |
| Limit pageSize | min 1, max 25, default 10 | reviewer |
| Limit paging | The first page comes from Triton's single-call history method; deeper pages follow a signature cursor (pageToken). | reviewer |
| Limit firewall | In production the AWS firewall in front of the API also caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). That cap is lower than the global rate limit, so it is the one a caller meets first. | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/budgeted-connection.js`, `src/services/solana/parser/triton-rpc.js`, `src/services/solana/providers/triton-provider.js`, `src/services/solana/token-metadata-service.js` | - |
| Public Solana cluster | `solana-public` | none | `src/services/solana/budgeted-connection.js` | - |
| CoinGecko (token catalog) | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |
| NFT metadata hosts (the address each NFT names for its off-chain document) | none, `src/repositories/solana/nft-metadata-repository.js` | none | `src/repositories/solana/nft-metadata-repository.js` | - |

## On failure

- The request's time budget is spent, Triton's shared rate limit is exhausted, or Triton's circuit is open. → The request is answered 503 at once; nothing falls back, because the fallback would read the same Triton endpoint under the same limits. On the public cluster the same three refusals also answer 503, since the unclassified read is already the last tier there. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- Any other failure of the enriched read, or a network Triton does not host. → The page is read again without classification (signatures, then each transaction) on the same endpoint, and every item is tagged _source rpc-standard. There is no second provider.
- The Triton endpoint does not offer the single-call history method (JSON-RPC -32601). → Triton itself is paged by signatures and batched transaction reads; logged once as TRITON_HISTORY_METHOD_MISSING.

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

A file is listed here because a file on the feature's path imports it. The contract either declares what the file calls (an outside system with profile none) or lists it under `notCalled` with the reason the feature never calls it; the check proves one of the two, a person confirms the reason.

- `src/repositories/solana/nft-metadata-repository.js`, declared as "NFT metadata hosts (the address each NFT names for its off-chain document)"
- `src/services/solana/address-lookup-table-service.js`, not called: Required by burn-service.js for the compressed NFT burn; the burn route calls it, not this feature.
- `src/services/solana/burn-service.js`, not called: Required by solana-nft-service.js, which also holds the burn builder; only the burn route calls it.
- `src/services/solana/nft-transfer-service.js`, not called: Required by solana-nft-service.js, which also holds the transfer builder; only the transfer route calls it.
- `src/services/solana/solana-address-service.js`, not called: Required by solana-nft-service.js to find the token account a printed edition burn needs; only the burn route calls it.

## What the check cannot judge

- The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.
- The `summary`, `providerChoice` and every `when` and `outcome` sentence.
- The HTTP status of each error pair, and that the list of errors is complete.
- What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).
- Page sizes, paging and every limit other than the rate-limit tier.
- That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses and a middleware only when the route statement calls it, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).
- That a file under `notCalled` is never called by the feature: the check proves the file is reached and opens a client outside `providerCall`, a person confirms the `why`. A system called from a file the walk never reaches, or through a client the check does not recognise, is not seen at all.
- For a transaction: the fee payer and the signing note, and, under `programs`, that the list is complete (the check proves each name is used by the reached code, not that no other program can be called).
