# solana-nft-listing

Generated from `src/routes/solana/solana-nft-listing.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Lists the NFTs a Solana address owns, one page at a time, with each NFT's name, image and collection, and hides the ones scored as spam unless the caller asks to see them.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/nft"])
  n1["src/routes/solana/solana-nft-router.js"]
  n2["src/controllers/solana/solana-nft-controller.js"]
  n3["src/services/solana/solana-nft-service.js"]
  n4["src/services/solana/nft-metadata-hydrator.js"]
  n5["src/repositories/solana/nft-metadata-repository.js"]
  c0[("cache src/repositories/helper.js")]
  s0{{"Triton One"}}
  s1{{"Public Solana cluster"}}
  s2{{"NFT metadata hosts (the address each NFT names for its off-chain document)"}}
  s3{{"Phantom blocklist (GitHub)"}}
  e0[/"400 bad_request"/]
  e1[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  e3[/"500 server_error"/]
  r0(["shaped by src/resources/solana/solana-nft-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4 --> n5
  n5 -.-> c0
  n3 --> s0
  n3 --> s1
  n5 --> s2
  n2 --> s3
  n2 -.->|"The publicKey query parameter is missing or is not a Solana address."| e0
  n2 -.->|"The request's time budget is spent, Triton's shared rate limit is exhausted, or Triton's circuit is open."| e1
  n2 -.->|"Phantom's blocklist cannot be fetched and no copy is cached."| e3
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/nft` | check |
| Summary | Lists the NFTs a Solana address owns, one page at a time, with each NFT's name, image and collection, and hides the ones scored as spam unless the caller asks to see them. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-nft-router.js` → `src/controllers/solana/solana-nft-controller.js` → `src/services/solana/solana-nft-service.js` → `src/services/solana/nft-metadata-hydrator.js` → `src/repositories/solana/nft-metadata-repository.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-nft-resource.js` | check |
| Provider choice | The owner's address goes to Triton twice, once to its asset index (every NFT the address owns, up to 1000, in one call) and once as a Token-2022 account read on the same endpoint. Testnet, and devnet without TRITON_RPC_URL_DEVNET, use the public Solana cluster instead, which has no asset index, so only Token-2022 NFTs can appear there. Each NFT's own document is then fetched from the address the NFT names, IPFS links through Filebase's public gateway (the backend fetches it, not the wallet, and sends no wallet address with it), and the hosts in Phantom's public blocklist mark NFTs whose image or document lives on a known scam host. | reviewer |
| Cache file | `src/repositories/helper.js` | check |
| Cache | Each NFT's off-chain document, by its address, never by owner. A document at a content-addressed location (IPFS on that gateway, an Arweave transaction) is kept 30 days, any other one day, and a failed fetch one hour so a dead link is not retried on every request. The same store keeps Phantom's blocklist for one day. The list of what an owner holds is not cached. The stage's Redis database, shared by every instance. 86400 s. | reviewer |
| Rate-limit tier | tx | check |
| Limit pageSize | min 1, max 100, default 50 | reviewer |
| Limit paging | The page is cut from one list of up to 1000 NFTs that the asset index returns in a single call, by limit and offset; an owner with more than 1000 NFTs sees only the first 1000. | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/budgeted-connection.js`, `src/services/solana/parser/triton-rpc.js`, `src/services/solana/providers/triton-provider.js` | - |
| Public Solana cluster | `solana-public` | none | `src/services/solana/budgeted-connection.js` | - |
| NFT metadata hosts (the address each NFT names for its off-chain document) | none, `src/repositories/solana/nft-metadata-repository.js` | none | `src/repositories/solana/nft-metadata-repository.js` | - |
| Phantom blocklist (GitHub) | none, `src/services/shared/scam-service.js` | none | `src/services/shared/scam-service.js` | - |

## On failure

- The publicKey query parameter is missing or is not a Solana address. → The request is answered 400 before any outside call. Codes: `bad_request`.
- The request's time budget is spent, Triton's shared rate limit is exhausted, or Triton's circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- An NFT's document cannot be fetched within 3 seconds, is larger than 512 KB, or sits on a private network address, or the whole listing's 8-second budget for these fetches is spent. → That NFT is served without the document's fields and marked unresolved, and the spam score skips the checks that need those fields, so a dead link never hides an NFT the user owns.
- Phantom's blocklist cannot be fetched and no copy is cached. → The error is not caught on the way to the response, so the listing answers 500. Codes: `server_error`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 404 | `nfts_not_found` |
| 429 | `too_many_requests` |
| 503 | `request_budget_exhausted` |
| 503 | `upstream_rate_limited` |
| 503 | `upstream_unavailable` |
| 500 | `server_error` |

## Reached code that calls out without a provider profile

A file is listed here because a file on the feature's path imports it. The contract either declares what the file calls (an outside system with profile none) or lists it under `notCalled` with the reason the feature never calls it; the check proves one of the two, a person confirms the reason.

- `src/repositories/solana/nft-metadata-repository.js`, declared as "NFT metadata hosts (the address each NFT names for its off-chain document)"
- `src/services/shared/scam-service.js`, declared as "Phantom blocklist (GitHub)"
- `src/services/shared/trustwallet-service.js`, not called: Reached because the NFT resource requires resource-includes.js; the listing calls only its includeBlacklisted, and the TrustWallet token list is read by includeLogo, which only the balance calls.
- `src/services/solana/address-lookup-table-service.js`, not called: Required by burn-service.js for the compressed NFT burn; the burn route calls it, this feature never does.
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
