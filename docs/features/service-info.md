# service-info

Generated from `src/routes/shared/service-info.contract.yaml` by `npm run generate:contracts`. Never edit this page by hand: change the contract and run the command.

Two monitoring answers no app calls, whether the service can reach its Redis database, and which build runs with where the country gate places the caller.

## Flow

The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.

```mermaid
flowchart TD
  n0(["GET /health, GET /status"])
  n1["src/routes/shared/info-router.js"]
  n2["src/controllers/shared/info-controller.js"]
  n3["src/services/shared/health-service.js"]
  e2[/"500 server_error"/]
  r0(["written by health, status"])
  n0 --> n1 --> n2 --> n3
  n2 -.->|"Any other error."| e2
  n2 --> r0
```

## Facts

| Fact | Value | Checked by |
| --- | --- | --- |
| Trigger | `GET /health, GET /status` | check |
| Summary | Two monitoring answers no app calls, whether the service can reach its Redis database, and which build runs with where the country gate places the caller. | reviewer |
| Owner | Luca | reviewer |
| Networks | none (no trigger names a network) | check |
| Availability | not region-gated | check |
| Stage switch | none | check |
| Files | `src/routes/shared/info-router.js` → `src/controllers/shared/info-controller.js` → `src/services/shared/health-service.js` | check |
| Order of the files as the flow | as listed in Files | reviewer |
| Response | written by the controller handler `health`, `status`, no resource file | check |
| Provider choice | No outside provider is called. /health pings the stage's Redis database and answers with the result and the caller's IP as the API sees it. /status answers the package name and version, the build run, commit and stage from the environment, the time, and the caller's country from its IP in the country database packaged with the code (the IP is sent nowhere), with the database's build date. | reviewer |
| Cache | none | reviewer |
| Rate-limit tier | global | check |
| Limit browserCache | /status carries Cache-Control no-store. | reviewer |
| Transaction | none | check |
| Uses | none | check |

`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.

## Outside systems

Each profile's rate, timeout, retries and breaker are in [`src/infrastructure/providers/profiles.js`](../../src/infrastructure/providers/profiles.js).

| System | Profile | Settings | Reached from | Via |
| --- | --- | --- | --- | --- |

## On failure

- Redis does not answer the ping. → /health is answered 500 with app_state DOWN and Redis's error message, in the health shape rather than the error envelope.
- The country database cannot be opened. → /status answers country and countryDatabase null.
- Any other error. → The request is answered 500. Codes: `server_error`.

## Errors

| Status | Code |
| --- | --- |
| 429 | `too_many_requests` |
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
