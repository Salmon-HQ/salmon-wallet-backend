# bitcoin-account-history

Generated from `src/routes/bitcoin/bitcoin-account-history.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Lists the confirmed transactions of a Bitcoin address, newest first, each described as what was sent or received and the fee paid.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/bitcoin-{env}/account/{address}/transactions"])
  n1["src/routes/bitcoin/bitcoin-account-router.js"]
  n2["src/controllers/bitcoin/bitcoin-account-controller.js"]
  n3["src/services/bitcoin/bitcoin-transaction-service.js"]
  n4["src/infrastructure/esplora-client.js"]
  c0[("cache src/infrastructure/cache/transaction-history-cache.js")]
  s0{{"mempool.space (Esplora)"}}
  s1{{"blockstream.info (Esplora)"}}
  e0[/"400 invalid_parameter"/]
  e1[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  e2[/"500 server_error"/]
  r0(["shaped by src/resources/bitcoin/bitcoin-transaction-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4
  n3 -.-> c0
  n4 --> s0
  n4 --> s1
  n2 -.->|"The address is not a Bitcoin address, or pageToken is not a transaction id."| e0
  n2 -.->|"The request's time budget is spent, the host's shared rate limit is exhausted, or its circuit is open."| e1
  n2 -.->|"mempool.space is unreachable, times out, or answers 5xx or 429."| e2
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/bitcoin-{env}/account/{address}/transactions` | check |
| Summary | Lists the confirmed transactions of a Bitcoin address, newest first, each described as what was sent or received and the fee paid. | reviewer |
| Owner | Luca | reviewer |
| Networks | `bitcoin-mainnet`, `bitcoin-testnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/bitcoin/bitcoin-account-router.js` → `src/controllers/bitcoin/bitcoin-account-controller.js` → `src/services/bitcoin/bitcoin-transaction-service.js` → `src/infrastructure/esplora-client.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/bitcoin/bitcoin-transaction-resource.js` | check |
| Provider choice | The address, and the cursor of a deeper page, go to the public Esplora API at mempool.space; when mempool.space is unreachable, times out or answers 5xx or 429, the same read goes to blockstream.info. Neither host takes a credential. Transactions still waiting in the mempool are left out. | reviewer |
| Cache file | `src/infrastructure/cache/transaction-history-cache.js` | check |
| Cache | The first page of an address's history, per network, address and page size. Memory of each running instance (not shared between instances). 15 s. | reviewer |
| Rate-limit tier | global | check |
| Limit pageSize | min 10, max 100, default 100 | reviewer |
| Limit paging | Esplora answers in chunks of 25 confirmed transactions (50 on mempool.space's first answer); the service reads chunks until the page is full, and a deeper page follows the id of the last transaction of the previous one (pageToken). | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| mempool.space (Esplora) | `mempool` | none | `src/infrastructure/esplora-client.js` | - |
| blockstream.info (Esplora) | `blockstream` | none | `src/infrastructure/esplora-client.js` | - |

## On failure

- The address is not a Bitcoin address, or pageToken is not a transaction id. → The request is answered 400 before any outside call, so the cursor can never steer the request to another Esplora endpoint. Codes: `invalid_parameter`.
- The request's time budget is spent, the host's shared rate limit is exhausted, or its circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- mempool.space is unreachable, times out, or answers 5xx or 429. → The same read goes to blockstream.info. A 400, 404 or 422 from either host is not retried and reaches the client with the same status; when both hosts fail without a status the request is answered 500. Codes: `server_error`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `invalid_parameter` |
| 429 | `too_many_requests` |
| 503 | `request_budget_exhausted` |
| 503 | `upstream_rate_limited` |
| 503 | `upstream_unavailable` |
| 500 | `server_error` |

## Reached code that calls out without a provider profile

A file is listed here because a file on the feature's path imports it. The contract either declares what the file calls (an outside system with profile none) or lists it under `notCalled` with the reason the feature never calls it; the check proves one of the two, a person confirms the reason.

- `src/services/shared/trustwallet-service.js`, not called: The transaction resource uses only its getNativeLogo, which builds the address of the BTC logo without a network call.

## What the check cannot judge

- The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.
- The `summary`, `providerChoice` and every `when` and `outcome` sentence.
- The HTTP status of each error pair, and that the list of errors is complete.
- What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).
- Page sizes, paging and every limit other than the rate-limit tier.
- That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses and a middleware only when the route statement calls it, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).
- That a file under `notCalled` is never called by the feature: the check proves the file is reached and opens a client outside `providerCall`, a person confirms the `why`. A system called from a file the walk never reaches, or through a client the check does not recognise, is not seen at all.
- For a transaction: the fee payer and the signing note, and, under `programs`, that the list is complete (the check proves each name is used by the reached code, not that no other program can be called).
