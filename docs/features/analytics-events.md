# analytics-events

Generated from `src/analytics/analytics-events.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Takes the wallet's usage events in batches, which carry a random id made when the wallet is installed and never an address or a name, keeps only known events with allowed, non-identifying fields, and stores them in a local file or forwards them to Google Analytics 4; a transaction event keeps only its day, and any other event reaches Google Analytics 4 with the hour it arrived; it runs as its own function, apart from the wallet API.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["POST /v1/events"])
  n1["src/analytics/handler.js"]
  n2["src/analytics/sink.js"]
  s0{{"Google Analytics 4 (Measurement Protocol, only with the ga4 sink)"}}
  e0[/"405 method_not_allowed"/]
  e1[/"403 origin_not_allowed"/]
  e2[/"400 invalid_json, events_array_required, install_id_required"/]
  e3[/"400 no_valid_events"/]
  r0(["written by handler"])
  n0 --> n1 --> n2
  n2 --> s0
  n1 -.->|"The method is not POST (OPTIONS is answered 204)."| e0
  n1 -.->|"The request carries an Origin that is not a browser extension's (a web page's, or null)."| e1
  n1 -.->|"The body is not JSON, has no events list, or its context has no usable install id (letters, digits and hyphens, 1 to 64)."| e2
  n1 -.->|"An event is not in the list of known events, or a field is not one of chain, from_chain, to_chain, success and powerup, holds a value outside its allowed list, is longer than 32 characters, or looks like a wallet address or token mint."| e3
  n1 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `POST /v1/events` | check |
| Summary | Takes the wallet's usage events in batches, which carry a random id made when the wallet is installed and never an address or a name, keeps only known events with allowed, non-identifying fields, and stores them in a local file or forwards them to Google Analytics 4; a transaction event keeps only its day, and any other event reaches Google Analytics 4 with the hour it arrived; it runs as its own function, apart from the wallet API. | reviewer |
| Owner | Luca | reviewer |
| Networks | none (no trigger names a network) | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/analytics/handler.js` → `src/analytics/sink.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Response | written by the handler `handler` of `src/analytics/handler.js` | check |
| Provider choice | Where the events go is decided by ANALYTICS_SINK in the stage's configuration, which the check cannot see. Production's configuration sets ga4, and staging's sets file, in the function's temporary disk, which is discarded with it. The file sink, the default where nothing is set, appends each record as one JSON line to the file named by ANALYTICS_FILE_PATH. The ga4 sink posts them to Google Analytics 4's Measurement Protocol, up to 25 per request, with the wallet's random install id as the client id, the session id, the platform, the app version and the event's allowed fields, dated to the hour the batch arrived; a transaction event is dated to the start of the day and carries no session id, so it cannot be placed inside a session's hours; the user's IP is never read by the handler and never forwarded, so Google sees only this function's address. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | none | check |
| Limit batch | At most 100 events are read from one request; the rest are counted as rejected. | reviewer |
| Limit fields | The platform is kept only when it is extension, mobile, ios, android or seeker (else unknown), and the app version only when it is plain semver of at most 32 characters (else empty). | reviewer |
| Limit time | Transaction events (sends, swaps, memos, NFT sends, payments, signed dApp transactions) keep only the day they happened and arrived, because an exact time could be matched to the chain. | reviewer |
| Limit function | The events function runs with at most 20 copies at once and 15 seconds per request (serverless.yml); API Gateway gives POST /v1/events its own bucket of the stage throttle, and in production the AWS firewall caps each IP on this path as on the provider paths (custom.wafProviderPathsLimitPerIp). | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |
| Google Analytics 4 (Measurement Protocol, only with the ga4 sink) | none, `src/analytics/sink.js` | `ANALYTICS_SINK`, `ANALYTICS_FILE_PATH`, `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` | `src/analytics/sink.js` | - |

## On failure

- The method is not POST (OPTIONS is answered 204). → The request is answered 405. Codes: `method_not_allowed`.
- The request carries an Origin that is not a browser extension's (a web page's, or null). → The request is answered 403 and only the origin's scheme is logged, so a web page cannot make its visitors' browsers post events; a script outside a browser can still post. Codes: `origin_not_allowed`.
- The body is not JSON, has no events list, or its context has no usable install id (letters, digits and hyphens, 1 to 64). → The request is answered 400. Codes: `invalid_json`, `events_array_required`, `install_id_required`.
- An event is not in the list of known events, or a field is not one of chain, from_chain, to_chain, success and powerup, holds a value outside its allowed list, is longer than 32 characters, or looks like a wallet address or token mint. → That event is dropped and counted as rejected; when none is left the request is answered 400. Codes: `no_valid_events`.
- The sink fails (Google answers other than 2xx, does not answer within 5 seconds, or the file cannot be written). → The request is answered 202 with nothing accepted, so the wallet does not resend, and the failure is logged.

## Errors

| Status | Code |
| --- | --- |
| 400 | `invalid_json` |
| 400 | `events_array_required` |
| 400 | `install_id_required` |
| 400 | `no_valid_events` |
| 403 | `origin_not_allowed` |
| 405 | `method_not_allowed` |

## Reached code that calls out without a provider profile

A file is listed here because a file on the feature's path imports it. The contract either declares what the file calls (an outside system with profile none) or lists it under `notCalled` with the reason the feature never calls it; the check proves one of the two, a person confirms the reason.

- `src/analytics/sink.js`, declared as "Google Analytics 4 (Measurement Protocol, only with the ga4 sink)"

## What the check cannot judge

- The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.
- The `summary`, `providerChoice` and every `when` and `outcome` sentence.
- The HTTP status of each error pair, and that the list of errors is complete.
- What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).
- Page sizes, paging and every limit other than the rate-limit tier.
- That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses and a middleware only when the route statement calls it, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).
- That a file under `notCalled` is never called by the feature: the check proves the file is reached and opens a client outside `providerCall`, a person confirms the `why`. A system called from a file the walk never reaches, or through a client the check does not recognise, is not seen at all.
- For a transaction: the fee payer and the signing note, and, under `programs`, that the list is complete (the check proves each name is used by the reached code, not that no other program can be called).
