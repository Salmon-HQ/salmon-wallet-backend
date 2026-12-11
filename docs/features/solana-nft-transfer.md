# solana-nft-transfer

Generated from `src/routes/solana/solana-nft-transfer.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Builds, for the NFT the wallet names, a transaction that sends it to another address, which the wallet's owner signs and sends; the backend checks first that the token is an NFT it can move and, when the asset index says who holds it, that the owner named in the request is the holder; the request itself proves nothing about who sends it, so what stops anyone else is that only the owner's signature, made on the owner's device, makes the transaction valid. The backend never signs.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["POST /v1/solana-{env}/nft/{mintAddress}/transfer"])
  n1["src/routes/solana/solana-nft-router.js"]
  n2["src/controllers/solana/solana-nft-controller.js"]
  n3["src/services/solana/solana-nft-service.js"]
  n4["src/services/solana/nft-transfer-service.js"]
  n5["src/repositories/solana/solana-nft-repository.js"]
  n6["src/services/solana/providers/index.js"]
  n7["src/services/solana/providers/triton-provider.js"]
  s0{{"Triton One (asset index)"}}
  s1{{"Public Solana cluster (the code reads a nameless Token-2022 NFT's name through it where Triton does not host the network; there the asset lookup already answers 404, so a transfer does not get that far)"}}
  s2{{"Solana node of the network, and Triton's asset index for a compressed NFT's proof, called directly without the provider client"}}
  e0[/"400 bad_request"/]
  e1[/"404 nft_not_found"/]
  e2[/"422 transfer_not_supported"/]
  e3[/"422 nft_not_owned"/]
  e4[/"422 transfer_transaction_too_large"/]
  e5[/"503 request_budget_exhausted, upstream_rate_limited, upstream_unavailable"/]
  e6[/"500 transfer_transaction"/]
  e7[/"500 server_error"/]
  r0(["written by transferTransaction"])
  n0 --> n1 --> n2 --> n3 --> n4
  n3 -.->|"The asset index has no such asset, answers with an error instead of a result, or the network has no asset index (testnet)."| n5
  n5 --> n6
  n6 --> n7
  n7 --> s0
  n4 --> s1
  n7 --> s1
  n4 --> s2
  n2 -.->|"The owner or destination query parameter is missing, or the owner, the destination or the mint is not a Solana address."| e0
  n2 -.->|"The asset index has no such asset, answers with an error instead of a result, or the network has no asset index (testnet)."| e1
  n2 -.->|"The token has decimals above zero or the index calls it fungible, it is a Metaplex Core asset, or its on-chain metadata names no token standard."| e2
  n2 -.->|"The asset index names a holder other than the owner in the request, the owner has no token account for the NFT, or a compressed NFT's leaf belongs to someone else."| e3
  n2 -.->|"The transfer does not fit in one transaction."| e4
  n2 -.->|"The request's time budget is spent, Triton's shared rate limit is exhausted, or Triton's circuit is open."| e5
  n2 -.->|"The builder returns nothing."| e6
  n2 -.->|"The Solana node fails or refuses a read the builder makes directly."| e7
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `POST /v1/solana-{env}/nft/{mintAddress}/transfer` | check |
| Summary | Builds, for the NFT the wallet names, a transaction that sends it to another address, which the wallet's owner signs and sends; the backend checks first that the token is an NFT it can move and, when the asset index says who holds it, that the owner named in the request is the holder; the request itself proves nothing about who sends it, so what stops anyone else is that only the owner's signature, made on the owner's device, makes the transaction valid. The backend never signs. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-nft-router.js` → `src/controllers/solana/solana-nft-controller.js` → `src/services/solana/solana-nft-service.js` → `src/services/solana/nft-transfer-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Response | written by the controller handler `transferTransaction`, no resource file | check |
| Provider choice | The request names the NFT (its mint address in the path), the owner and the destination (query parameters). The mint address goes to Triton's asset index, which says what kind of token it is and who holds it; neither address is sent there. The builder then talks to the network's Solana node directly, Triton where Triton hosts the network (mainnet; devnet when TRITON_RPC_URL_DEVNET is set), the public Solana cluster elsewhere, to read the NFT's accounts with the owner's address and a recent block reference; a compressed NFT's proof is read from Triton the same direct way. The destination address is written into the transaction and sent nowhere else. On testnet, which has no asset index, the lookup finds nothing and the request is answered 404. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | tx | check |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | built without a program allowlist; programs named in the code: `transferV1`, `transferCompressed`, `transferV2` | check |
| Fee payer | The owner named in the request pays the fee; the builder sets the owner as fee payer. | reviewer |
| Signing | The backend never signs. The owner is a no-op signer (createNoopSigner) that carries only the public key, and the answer is the unsigned transaction in base64 for the wallet to sign. | reviewer |
| Uses | none | check |
| Simulation | The backend does not simulate the transfer before answering; the transaction is checked against the chain only when the wallet sends it. | reviewer |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Triton One (asset index) | `triton` | `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `TRITON_API_TOKEN` | `src/services/solana/budgeted-connection.js`, `src/services/solana/parser/triton-rpc.js`, `src/services/solana/providers/triton-provider.js` | - |
| Public Solana cluster (the code reads a nameless Token-2022 NFT's name through it where Triton does not host the network; there the asset lookup already answers 404, so a transfer does not get that far) | `solana-public` | none | `src/services/solana/budgeted-connection.js` | - |
| Solana node of the network, and Triton's asset index for a compressed NFT's proof, called directly without the provider client | none, `src/services/solana/nft-transfer-service.js` | none | `src/services/solana/nft-transfer-service.js` | - |

## On failure

- The owner or destination query parameter is missing, or the owner, the destination or the mint is not a Solana address. → The request is answered 400 before any outside call. Codes: `bad_request`.
- The asset index has no such asset, answers with an error instead of a result, or the network has no asset index (testnet). → The request is answered 404, the same answer as an NFT that does not exist. Codes: `nft_not_found`.
- The token has decimals above zero or the index calls it fungible, it is a Metaplex Core asset, or its on-chain metadata names no token standard. → The request is answered 422 before any transaction is returned, so a token balance is never moved by this route. Codes: `transfer_not_supported`.
- The asset index names a holder other than the owner in the request, the owner has no token account for the NFT, or a compressed NFT's leaf belongs to someone else. → The request is answered 422 so the wallet can drop the NFT from its list. When the index names no holder, this first check is skipped; the builder still reads the NFT through the owner's own token account (a compressed NFT through its leaf owner), and the owner is the only authority in the transaction. Codes: `nft_not_owned`.
- The transfer does not fit in one transaction. → The request is answered 422. Codes: `transfer_transaction_too_large`.
- The request's time budget is spent, Triton's shared rate limit is exhausted, or Triton's circuit is open. → The request is answered 503. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`.
- The builder returns nothing. → The request is answered 500 transfer_transaction. Codes: `transfer_transaction`.
- The Solana node fails or refuses a read the builder makes directly. → The error is not caught on the way to the response, so the request is answered 500. Codes: `server_error`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 404 | `nft_not_found` |
| 422 | `transfer_not_supported` |
| 422 | `nft_not_owned` |
| 422 | `transfer_transaction_too_large` |
| 429 | `too_many_requests` |
| 503 | `request_budget_exhausted` |
| 503 | `upstream_rate_limited` |
| 503 | `upstream_unavailable` |
| 500 | `transfer_transaction` |
| 500 | `server_error` |

## Reached code that calls out without a provider profile

A file is listed here because a file on the feature's path imports it. The contract either declares what the file calls (an outside system with profile none) or lists it under `notCalled` with the reason the feature never calls it; the check proves one of the two, a person confirms the reason.

- `src/repositories/solana/nft-metadata-repository.js`, not called: Reached through the listing's metadata step in solana-nft-service.js; the transfer reads the asset straight from the index and never fetches an NFT's off-chain document.
- `src/services/solana/address-lookup-table-service.js`, not called: Required by burn-service.js for the compressed NFT burn; the transfer never builds a lookup table.
- `src/services/solana/burn-service.js`, not called: Required by solana-nft-service.js, which also holds the burn builder; only the burn route calls it.
- `src/services/solana/nft-transfer-service.js`, declared as "Solana node of the network, and Triton's asset index for a compressed NFT's proof, called directly without the provider client"
- `src/services/solana/solana-address-service.js`, not called: Required by solana-nft-service.js for the printed edition burn; the transfer never calls it.

## What the check cannot judge

- The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.
- The `summary`, `providerChoice` and every `when` and `outcome` sentence.
- The HTTP status of each error pair, and that the list of errors is complete.
- What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).
- Page sizes, paging and every limit other than the rate-limit tier.
- That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses and a middleware only when the route statement calls it, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).
- That a file under `notCalled` is never called by the feature: the check proves the file is reached and opens a client outside `providerCall`, a person confirms the `why`. A system called from a file the walk never reaches, or through a client the check does not recognise, is not seen at all.
- For a transaction: the fee payer and the signing note, and, under `programs`, that the list is complete (the check proves each name is used by the reached code, not that no other program can be called).
