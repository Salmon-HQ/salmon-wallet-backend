# capability-availability

Generated from `src/routes/solana/capability-availability.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Tells the wallet which Powerups it may show on this network, for the caller's platform and country, and which swap provider serves the caller where swap is offered.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/solana-{env}/powerups/availability"])
  n1["src/routes/solana/solana-powerups-router.js"]
  n2["src/controllers/solana/solana-powerups-controller.js"]
  n3["src/services/solana/powerups/powerup-availability-service.js"]
  n4["src/services/solana/powerups/powerup-catalog-service.js"]
  c0[("cache src/availability/availability-table.js")]
  e0[/"400 bad_request"/]
  e1[/"503 network_catalog_unavailable"/]
  e2[/"503 upstream_unavailable"/]
  r0(["shaped by src/resources/solana/solana-powerup-availability-resource.js"])
  n0 --> n1 --> n2 --> n3 --> n4
  n2 -.-> c0
  n2 -.->|"The network in the path is not in the network catalog."| e0
  n2 -.->|"The stage file has no Powerups block."| e1
  n2 -.->|"The country database cannot be opened."| e2
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/solana-{env}/powerups/availability` | check |
| Summary | Tells the wallet which Powerups it may show on this network, for the caller's platform and country, and which swap provider serves the caller where swap is offered. | reviewer |
| Owner | Luca | reviewer |
| Networks | `solana-mainnet`, `solana-testnet`, `solana-devnet` | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/solana/solana-powerups-router.js` → `src/controllers/solana/solana-powerups-controller.js` → `src/services/solana/powerups/powerup-availability-service.js` → `src/services/solana/powerups/powerup-catalog-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Resource | `src/resources/solana/solana-powerup-availability-resource.js` | check |
| Provider choice | No outside provider is called. The country comes from the caller's IP looked up in a country database packaged with the code (DB-IP Lite, with a fixed list of regions such as Crimea read first); the IP is never sent anywhere. The platform comes from the x-salmon-platform header, and an absent or unknown value is read as iOS, the most restrictive platform. The table of where each capability is offered is the stage's AWS SSM parameter named by AVAILABILITY_TABLE_PARAMETER, which the check cannot see. Which Powerups exist on the network comes from the stage file. | reviewer |
| Cache file | `src/availability/availability-table.js` | check |
| Cache | The availability table read from AWS SSM. A table that cannot be refreshed keeps serving for at most one hour, then the built-in default table, the restrictive one, takes over. Memory of each running instance (not shared between instances). 300 s. | reviewer |
| Rate-limit tier | tx | check |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds, on every path and more tightly on the paths that call a provider, this one included (custom.wafRateLimitPerIp and custom.wafProviderPathsLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |

## On failure

- The network in the path is not in the network catalog. → The request is answered 400 before the route's own checks run. Codes: `bad_request`.
- The stage file has no Powerups block. → The request is answered 503 instead of an empty list. Codes: `network_catalog_unavailable`.
- The country database cannot be opened. → The request is answered 503, never as "country unknown", and COUNTRY_DB_UNAVAILABLE is logged. Codes: `upstream_unavailable`.
- The country database is older than 45 days on a deployed stage, the caller's IP is not in it, or the request arrived through more than one CloudFront hop. → The country is unknown, so swap (the regulated capability) is answered as off for reason region with countryUnknown true, which lets the wallet say it could not check the region; other Powerups are decided without a country.
- The SSM parameter cannot be read, is missing, or does not pass validation. → The last good table keeps serving, for at most one hour, then the built-in default; each failure is logged as AVAILABILITY_TABLE.

## Errors

| Status | Code |
| --- | --- |
| 400 | `bad_request` |
| 429 | `too_many_requests` |
| 503 | `network_catalog_unavailable` |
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
