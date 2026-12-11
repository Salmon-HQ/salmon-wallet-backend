# network-catalog

Generated from `src/routes/shared/network-catalog.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Lists every network the wallet knows, with whether each one is switched on for this stage, which screens and Powerups it offers, and the RPC address a wallet may use (on Solana a public one that never carries the provider credential).

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/networks"])
  n1["src/routes/shared/network-router.js"]
  n2["src/controllers/shared/network-controller.js"]
  n3["src/services/shared/network-catalog-service.js"]
  n4["src/services/shared/network-capabilities-service.js"]
  s0{{"CoinGecko (only its attribution text is read; the check reaches the file that holds it, and this route makes no call)"}}
  e0[/"503 network_catalog_unavailable"/]
  r0(["shaped by src/resources/shared/network-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4
  n3 --> s0
  n2 -.->|"NODE_ENV names no known stage, its stage file cannot be loaded, or the stage file's Powerups block is malformed."| e0
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/networks` | check |
| Summary | Lists every network the wallet knows, with whether each one is switched on for this stage, which screens and Powerups it offers, and the RPC address a wallet may use (on Solana a public one that never carries the provider credential). | reviewer |
| Owner | Luca | reviewer |
| Networks | `bitcoin-mainnet`, `bitcoin-testnet`, `solana-mainnet`, `solana-testnet`, `solana-devnet`, `ethereum-mainnet`, `ethereum-sepolia` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/shared/network-router.js` → `src/controllers/shared/network-controller.js` → `src/services/shared/network-catalog-service.js` → `src/services/shared/network-capabilities-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/shared/network-resource.js` | check |
| Provider choice | Nothing outside the backend is called and the request carries no user data. What each network offers comes from the stage file the deployment's NODE_ENV names; the Solana RPC address published is SOLANA_PUBLIC_RPC_URL_<ENV> when set, else the public Solana cluster, never the Triton address that carries the token. Each Ethereum network publishes ETHEREUM_MAINNET_RPC_URL or ETHEREUM_SEPOLIA_RPC_URL as set, so those must hold public addresses. solana-mainnet carries CoinGecko's attribution text. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | global | check |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds on every path (custom.wafRateLimitPerIp in serverless.yml); this path is not among the tighter provider paths. | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| CoinGecko (only its attribution text is read; the check reaches the file that holds it, and this route makes no call) | `coingecko` | none | `src/services/shared/coingecko-service.js` | - |

## On failure

- NODE_ENV names no known stage, its stage file cannot be loaded, or the stage file's Powerups block is malformed. → The request is answered 503 instead of a list whose networks are all switched off; the misconfiguration is logged. Codes: `network_catalog_unavailable`.

## Errors

| Status | Code |
| --- | --- |
| 429 | `too_many_requests` |
| 503 | `network_catalog_unavailable` |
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
