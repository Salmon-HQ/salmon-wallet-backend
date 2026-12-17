# dapp-metadata

Generated from `src/routes/shared/dapp-metadata.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Reads the name and icon a website publishes about itself, from the page at the address the wallet sends, so the wallet can show who is asking to connect; the backend fetches that page itself, only from public internet addresses.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /v1/dapp/metadata"])
  n1["src/routes/shared/dapp-router.js"]
  n2["src/controllers/shared/dapp-controller.js"]
  n3["src/services/shared/dapp-service.js"]
  n4["src/infrastructure/dapp-url-guard.js"]
  s0{{"The website the wallet is connecting to (the url the request names)"}}
  e0[/"400 missing_parameter"/]
  e1[/"400 invalid_url"/]
  e2[/"502 dapp_unreachable"/]
  e3[/"503 upstream_rate_limited, request_budget_exhausted"/]
  r0(["written by showMetadata"])
  n0 --> n1 --> n2 --> n3 --> n4
  n3 --> s0
  n2 -.->|"The url query parameter is missing."| e0
  n2 -.->|"The url is not a valid address, is not http or https, its host cannot be resolved, or it or any address it resolves to is not public; the same for a redirect's target."| e1
  n2 -.->|"The site does not answer within 5 seconds, answers 400 or above, sends more than 1 MB, redirects without a target or more than 2 times."| e2
  n2 -.->|"The shared limit of 10 site fetches per second (20 in a burst) is spent, or the request's time budget is spent."| e3
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /v1/dapp/metadata` | check |
| Summary | Reads the name and icon a website publishes about itself, from the page at the address the wallet sends, so the wallet can show who is asking to connect; the backend fetches that page itself, only from public internet addresses. | reviewer |
| Owner | Luca | reviewer |
| Networks | none (no trigger names a network) | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/shared/dapp-router.js` → `src/controllers/shared/dapp-controller.js` → `src/services/shared/dapp-service.js` → `src/infrastructure/dapp-url-guard.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Response | written by the controller handler `showMetadata`, no resource file | check |
| Provider choice | The backend's server, not the wallet, sends one plain GET request to the address in the url query parameter, from the backend's own internet address; nothing about the wallet (no wallet address, no user detail) is added to it. Before connecting, the address must be http or https, its host is looked up in DNS and every address it resolves to must be public (refused in IPv4 are the private, loopback, link-local, carrier-grade NAT, benchmark, 192.0.0.x and 192.0.2.x, multicast and reserved ranges, in IPv6 everything outside the public range 2000::/3, which leaves out the unspecified and loopback addresses and the unique-local, link-local and multicast ranges, plus the Teredo and documentation prefixes inside it; an IPv4 address carried inside an IPv6 one, whether mapped, NAT64 or 6to4, is judged by the IPv4 rules), and the connection goes to the very address that was checked, so a DNS answer that changes between the check and the fetch cannot send it elsewhere. A redirect is not followed by itself; its target passes the same check, at most 2 times. Only the page's first 256 KB are read for its og:site_name, og:title and og:image tags. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | global | check |
| Limit answer | The name is cut to 64 characters and the icon is kept only when it is an https address, because both are text the site chose, shown next to a signing prompt. | reviewer |
| Limit ports | The address may name any port on a public host; only the scheme and the address are checked. | reviewer |
| Limit browserCache | The answer carries Cache-Control max-age=60; the backend keeps no copy. | reviewer |
| Limit firewall | In production the AWS firewall in front of the API caps each IP per 60 seconds on every path (custom.wafRateLimitPerIp in serverless.yml). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| The website the wallet is connecting to (the url the request names) | `dapp` | none | `src/services/shared/dapp-service.js` | - |

## On failure

- The url query parameter is missing. → The request is answered 400 before any outside call. Codes: `missing_parameter`.
- The url is not a valid address, is not http or https, its host cannot be resolved, or it or any address it resolves to is not public; the same for a redirect's target. → The request is answered 400 and nothing is fetched from that address. Codes: `invalid_url`.
- The site does not answer within 5 seconds, answers 400 or above, sends more than 1 MB, redirects without a target or more than 2 times. → The request is answered 502. Codes: `dapp_unreachable`.
- The shared limit of 10 site fetches per second (20 in a burst) is spent, or the request's time budget is spent. → The request is answered 503; a failed fetch is never retried. Codes: `upstream_rate_limited`, `request_budget_exhausted`.

## Errors

| Status | Code |
| --- | --- |
| 400 | `missing_parameter` |
| 400 | `invalid_url` |
| 429 | `too_many_requests` |
| 502 | `dapp_unreachable` |
| 503 | `upstream_rate_limited` |
| 503 | `request_budget_exhausted` |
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
