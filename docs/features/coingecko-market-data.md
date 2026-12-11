# coingecko-market-data

Generated from `src/routes/shared/coingecko-market-data.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Gives the wallet market data from CoinGecko, the rate of each supported currency against the US dollar, a coin's price chart and a coin's description with its market figures, by CoinGecko coin id or by token contract address, served from a short-lived copy and from an older copy when CoinGecko fails.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/exchange-rates, GET /v1/chart/{coinId}, GET /v1/chart/{platform}/contract/{address}, GET /v1/coin/{coinId}, GET /v1/coin/{platform}/contract/{address}"])
  n1["src/routes/shared/coingecko-router.js"]
  n2["src/controllers/shared/coingecko-controller.js"]
  n3["src/services/shared/coingecko-service.js"]
  n4["src/repositories/shared/coingecko-repository.js"]
  c0[("cache src/infrastructure/cache/cache-helper.js")]
  s0{{"CoinGecko"}}
  e0[/"400 invalid_parameter"/]
  e1[/"404 chart_not_found, info_not_found"/]
  e2[/"400, 404 not_found, bad_request"/]
  e4[/"503, 500 request_budget_exhausted, upstream_rate_limited, upstream_unavailable, server_error"/]
  r0(["written by getExchangeRates, getMarketChart, getContractMarketChart, getCoinInfo, getContractCoinInfo"])
  n0 --> n1 --> n2 --> n3 --> n4
  n3 -.-> c0
  n3 --> s0
  n2 -.->|"The coin id, platform, contract address, currency or days is not in the accepted form (days ytd, max or a whole number of at least 1; a larger number is cut to 365)."| e0
  n2 -.->|"CoinGecko does not list the contract address."| e1
  n2 -.->|"CoinGecko does not know the coin id, or refuses the request as malformed."| e2
  n2 -.->|"The same failure with no older copy, the request's time budget spent, CoinGecko's shared rate limit exhausted, or its circuit open."| e4
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/exchange-rates, GET /v1/chart/{coinId}, GET /v1/chart/{platform}/contract/{address}, GET /v1/coin/{coinId}, GET /v1/coin/{platform}/contract/{address}` | check |
| Summary | Gives the wallet market data from CoinGecko, the rate of each supported currency against the US dollar, a coin's price chart and a coin's description with its market figures, by CoinGecko coin id or by token contract address, served from a short-lived copy and from an older copy when CoinGecko fails. | reviewer |
| Owner | Luca | reviewer |
| Networks | none (no trigger names a network) | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/shared/coingecko-router.js` → `src/controllers/shared/coingecko-controller.js` → `src/services/shared/coingecko-service.js` → `src/repositories/shared/coingecko-repository.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Response | written by the controller handler `getExchangeRates`, `getMarketChart`, `getContractMarketChart`, `getCoinInfo`, `getContractCoinInfo`, no resource file | check |
| Provider choice | Every route asks CoinGecko alone, sending only what the request names, a coin id or a platform and contract address, the currency and the number of days; no wallet address is part of these requests. The key is sent only when COINGECKO_API_KEY is set, under the paid or the demo header name depending on the address COINGECKO_API_URL points to. | reviewer |
| Cache file | `src/infrastructure/cache/cache-helper.js` | check |
| Cache | Each answer, by what the request names, in two copies. The short-lived copy serves first, 15 minutes for the exchange rates, 5 minutes for a chart (1 hour for 'max', 'ytd' or more than 30 days), 10 minutes for a coin description; a CoinGecko 404 is stored the same way, so an unlisted id costs one CoinGecko call per window. The older copy, 6 hours (24 hours for a long chart and for a coin description), is served when the fetch fails and while another request is refreshing the same entry, which holds a lock of 6 seconds so CoinGecko is asked once per entry. The stage's Redis database, shared by every instance. 300 s. | reviewer |
| Rate-limit tier | global | check |
| Limit days | A chart covers at most 365 days, CoinGecko's free-tier limit. | reviewer |
| Limit browserCache | The answer carries Cache-Control max-age=900 for the exchange rates and max-age=300 for charts and coin descriptions; a 404 for an unlisted contract address drops it. | reviewer |
| Limit firewall | In production API Gateway gives GET /v1/exchange-rates its own throttle (20 requests per second, 40 at once) and the AWS firewall caps each IP more tightly on it than on other paths (custom.wafExchangeRatesLimitPerIp in serverless.yml); every path is capped per IP (custom.wafRateLimitPerIp). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| CoinGecko | `coingecko` | `COINGECKO_API_URL`, `COINGECKO_API_KEY` | `src/services/shared/coingecko-service.js` | - |

## On failure

- The coin id, platform, contract address, currency or days is not in the accepted form (days ytd, max or a whole number of at least 1; a larger number is cut to 365). → The request is answered 400 before any outside call. Codes: `invalid_parameter`.
- CoinGecko does not list the contract address. → The request is answered 404 with a code the wallet reads as "no data for this token". Codes: `chart_not_found`, `info_not_found`.
- CoinGecko does not know the coin id, or refuses the request as malformed. → The error handler passes CoinGecko's status on, 404 not_found or 400 bad_request. Codes: `not_found`, `bad_request`.
- CoinGecko fails or answers in a shape the service cannot read (for the rates, no US dollar rate), and an older copy is kept. → The older copy is served and the failure is logged.
- The same failure with no older copy, the request's time budget spent, CoinGecko's shared rate limit exhausted, or its circuit open. → The request is answered 503 for the budget, the rate limit and the circuit, else 500. Codes: `request_budget_exhausted`, `upstream_rate_limited`, `upstream_unavailable`, `server_error`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `invalid_parameter` |
| 400 | `bad_request` |
| 404 | `chart_not_found` |
| 404 | `info_not_found` |
| 404 | `not_found` |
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
