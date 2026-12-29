# Changelog

All notable, user-visible changes to this API are recorded here, newest first. Releases are tag-driven (`prod/vX.Y.Z` from `main`, matching `package.json#version` — see `docs/DEPLOY.md`). Each release entry should list contract-relevant changes: new/changed/removed endpoints, response-shape changes, provider or behavior changes observable by clients.

## 0.29.0 — 2026-12-29

- No route added or removed. Changes a client can observe:
  - `GET /v1/solana-*/account/:address/balance`: when CoinGecko fails the balance is served without prices instead of an error.
  - `GET /v1/solana-*/account/:address/transactions`: a received NFT outside a verified collection follows the spam setting: hidden by default, counted in `meta.hidden`, returned with `includeSpam=true`. A transaction the node lists but does not return stays in its page as an `unknown` row, and a fallback row keeps the failure its signature reported.
  - `GET /v1/bitcoin-*/account/:address/transactions`: a row shows the wallet's net movement, so an ordinary send reads as `send`, and `fee` appears only when the address spent coins.
  - `GET /v1/solana-*/account/:address/stakes`: lists only the stake accounts the wallet can withdraw from.
  - `GET /v1/solana-mainnet/skr/stake`: new field `historyAvailable`, false when the reward history could not be read in full.
  - `GET /v1/solana-mainnet/powerups/availability`: new field `countryUnknown: true` when the reason is `region` because the country could not be determined.
  - NFT listings are served without blocklist flags when the spam blocklist cannot be fetched.
  - CoinGecko-backed routes answer `404` for a stored not-found on the fallback path too.
  - Swap, burn, transfer and Powerup builds read the Solana node under the request's time budget: a node failure can answer `503` with `request_budget_exhausted`, `upstream_rate_limited` or `upstream_unavailable`. The error envelope is unchanged.
  - `POST /v1/events`: a transaction event is stored and forwarded without the session id. Response unchanged.
- AWS WAF: the anti-DDoS managed group blocks the requests it is most sure take part in a detected event instead of only counting them; its challenge rules still only count. `docs/DEPLOY.md` has the way back to counting.

## 0.28.2 — 2026-12-17

- No API change. The deploy accepts the installer Serverless, Inc. publishes today, so the monthly redeploy that renews the country database runs again; without it Swap is refused everywhere once that database is 45 days old.

## 0.28.1 — 2026-11-21

- Security fixes; no response shape changes.
  - `GET /v1/bitcoin-*/account/:address/transactions`: `pageToken` must be a transaction id (64 hex characters); anything else is `400 invalid_parameter`.
  - Transaction history (Solana and Bitcoin): the cache key uses the page size and spam flag the request resolves to, so varying their spelling no longer bypasses the cache.
  - `GET /v1/dapp`, NFT listings and content URLs: text patterns that a crafted page, NFT name or URL could stall now run in linear time (a 256 kB hostile page went from 24 s to 130 ms).
  - NFT metadata fetches: IPv4-mapped IPv6 addresses written in hex groups are refused like the private IPv4 address they map to.
  - Scam blocklist: an entry written as a full URL is matched by its hostname.

## 0.28.0 — 2026-11-11

- `GET /v1/exchange-rates`: `rates` covers 45 fiat currencies instead of 15, every one CoinGecko both rates and quotes market data in. Added: aed, ars, bdt, bhd, bmd, clp, czk, dkk, gel, huf, idr, ils, kwd, lkr, mmk, myr, ngn, nok, nzd, php, pkr, pln, rub, sar, sek, thb, twd, uah, vnd, zar. The `currency` parameter of `GET /chart/...` and `GET /coin/...` accepts the same 45. Response shape unchanged.
- `GET /v1/solana-*/account/:address/stakes`: an address with more than 100 stake accounts gets its stakes instead of `500`; rewards are requested from the RPC 100 accounts at a time. Response shape unchanged.

## 0.27.3 — 2026-11-11

- No endpoint or response-shape change. Hardening after three request floods against `GET /v1/exchange-rates` on 2026-11-11:
  - AWS WAF in front of the API now blocks: AWS's anti-DDoS managed group (counting until it has a traffic baseline, browser challenge off), per-IP caps (150 per minute overall, 100 on provider-backed routes, 30 on exchange-rates), AWS's IP reputation list, and a cap on cloud-hosting addresses (20 per minute each, 3,000 together). A capped request gets 429.
  - API Gateway: 200 requests per second per method (400 burst); `GET /v1/exchange-rates` has its own route and bucket (20 per second), so a flood on it fails alone. Lambda reserved concurrency: api 300, events 20.
  - `GET /chart/...` and `GET /coin/...`: `days` must be `ytd`, `max` or a whole number from 1 to 365, `currency` one of the supported fiat codes, and ids their own charset; anything else is `400 invalid_parameter`. CoinGecko-backed reads refresh with one upstream call per cache entry, and a 404 is cached for the short term.
  - `GET /v1/solana-mainnet/skr/stake`: the answer is cached per owner for 60 s; an owner's history read is bounded.
  - `GET /v1/solana-*/ft/search`: `query` must be 2 to 64 characters; `Cache-Control: max-age=60`.
  - The per-IP limiter keeps counting in memory while Redis is unavailable instead of skipping the check.
  - The deploy role may set Lambda reserved concurrency (`aws-deploy-policy.json`, applied in IAM as policy v30).

## 0.27.2 — 2026-10-27

- Provider credentials stay out of every serialized object: the Solana network configuration no longer lists the credential-bearing RPC URL among its fields, a Powerup build's display fields are scalars that never replace `transaction`, `provider` or `contributor`, and a failed `refreshSanctionsJob` reports its error without the source URL or headers. Request and response shapes are unchanged.
- Production deploys run as the GitHub environment `production`, so the monthly redeploy of the newest tag, which ships that month's country database, can assume the deploy role. No change to the API.

## 0.27.1 — 2026-10-22

- `POST /v1/events` (usage analytics): events that follow an on-chain transaction (sends, NFT sends, swaps, memos, paid payment requests, dApp transactions) are stored and forwarded to GA4 dated to the start of their UTC day, in a GA4 request of their own; other events keep the hour the batch arrived. Request and response are unchanged.

## 0.27.0 — 2026-10-21

- `GET /v1/solana-*/ft/swap/build`: every instruction of an upstream build is checked against the taker's own accounts before it is returned (one router call, the taker's token accounts for the requested mints, the requested amount, slippage and fee, SOL wrap and unwrap only), and a simulated balance check refuses a build that would move the taker's funds beyond the swap. A refused upstream answer is `502 provider_bad_response`. Both of Jupiter's router forms are accepted; while installed wallets accept only one of them, the build asks Jupiter again (at most 3 calls, within the request budget) and prefers an answer whose transaction fits the 1232-byte limit.
- `uiAmount` is converted to base units exactly; a value with more decimal places than the token, zero, past u64 or longer than 300 characters is `400 invalid_parameter`.
- Transaction history: when the enriched provider fails, the basic RPC fallback serves at most 25 rows per page and runs within the provider budget; while the provider is rate limited or down the request answers `503` instead of falling back.
- NFT listing: off-chain metadata documents are fetched within hard deadlines, stored trimmed to the fields the API returns (at most 16 KB), and kept 30 days only for content-addressed links (1 day otherwise). The stored copies start fresh after this release.
- dApp metadata (`GET /v1/dapp/metadata`) resolves sites given by hostname again.
- The country database age limit (45 days) also applies on staging.
- Logs and error descriptions never carry a provider credential. Each Lambda function receives only the environment variables it reads.
- A regional AWS WAF web ACL with a per-IP rate rule (300 requests per 60 s) sits in front of the API stage, counting only: it blocks nothing until the switch to blocking is made in a later release.
- `follow-redirects` 1.16.1.

## 0.26.1 — 2026-10-21

- No endpoint, response or behavior change. Deployment hardening:
  - The Lambda role carries a permissions boundary (`gol-salmon-api-lambda-boundary`): its own log groups and the availability table parameter, nothing in IAM.
  - The CI deploy role can create or change project roles only with that boundary, pass roles only to Lambda, and write only the project's CloudFormation stacks.
  - The nightly provider-test job runs only on `main`, with its keys in the `provider-tests` environment.

## 0.26.0 — 2026-10-20

- Swap availability fails closed: a caller whose country cannot be worked out gets `403 region_restricted` for `swap` (and `swap` reads as unavailable with `reason: 'region'` in `GET /v1/{network}/powerups/availability`); other Powerups are unaffected. A table without the `swap` row is now invalid.
- The country database is DB-IP's current monthly edition, downloaded on every deploy; the region ranges for Crimea, Sevastopol, Donetsk, Luhansk, Kherson and Zaporizhzhia come from the same edition. On prod, a database older than 45 days places nobody, so `swap` closes until the next deploy.
- `GET /status` adds `country` (where the country gate places the caller, or `null`) and `countryDatabase` (the database's build date), and is sent with `Cache-Control: no-store`.
- A request that reaches the API through a CloudFront distribution in front of API Gateway (two or more CloudFront hops in `Via`) is not placed in any country, so `swap` is refused: the source address is then a CloudFront server, not the caller. The wallet calls the execute-api URL and is unaffected.
- The availability table must keep the United Kingdom, Kherson, Zaporizhzhia and the twelve Jupiter localities 0x does not serve unavailable for `swap`; a table that reopens any of them is invalid and never applied.
- `POST /v1/events` no longer accepts the `amount_bucket` prop (no client sent it); a refused `Origin` is logged with its scheme only.
- The prod deploy runs on its own on the 2nd of every month, redeploying the newest `prod/v*` tag with that month's country database, and its smoke test fails when the deployed stack reports no country database.
- `POST /v1/events` (usage analytics): a POST sent by a web page (`Origin` `http(s)://…` or `null`) is refused with `403 origin_not_allowed`; extension origins and requests without `Origin` (mobile) are unchanged. A batch without a usable install id is refused with `400 install_id_required` instead of being counted under an invented user. Events reach GA4 dated to the start of the hour they arrived, not the exact moment.
- Swap availability: the built-in table, which serves when the live table cannot be read, now blocks the United Kingdom, mainland China, Myanmar, Côte d'Ivoire, DR Congo, Iraq, Libya, Mali, Nicaragua, Somalia, Sudan, Yemen and Zimbabwe, matching the live table. 0x serves only the United States, Singapore and Taiwan; elsewhere `swap` answers `403 region_restricted` as for any blocked country.

## 0.25.0 — 2026-10-19

- `POST /v1/events` (usage analytics, opt-in): the allow-list grows from 9 to 20 events (`app_opened`, `powerup_installed`, `powerup_uninstalled`, `swap_completed`, `first_swap_completed`, `memo_sent`, `payment_request_created`, `payment_request_paid`, `dapp_connected`, `dapp_message_signed`, `dapp_transaction_signed`) and adds the prop `powerup` (`swap`, `payments`, `memo`, `skr`), forwarded to GA4 as an event param. `success` is accepted only as a boolean. The batch platform accepts `ios`, `android` and `seeker` besides `extension` and `mobile`; `web` and any other value are stored as `unknown`. No other endpoint changes.

## 0.24.1 — 2026-10-12

- No endpoint, response or behavior change. Security fixes from Solana Mobile's audit of the dependencies:
  - `bigint-buffer` (GHSA-3gc7-fjrx-p6mg, no fixed release) is replaced by its own pure-JS path, so the native addon with the overflow is no longer built or shipped. Token amounts decode exactly as before.
  - `stream-json` 3.7 under `jayson` (GHSA-528h-pc64-c93x), `proxy-addr` 2.0.8, and `adm-zip` 0.6.1 in the deploy tooling. `npm audit --omit=dev` reports no vulnerabilities.
  - The Docker image's development and production stages run as the unprivileged `node` user.
  - The off-chain NFT metadata cache keys hash the URL with SHA-256; each cached document is fetched once more after the deploy.

## 0.24.0 — 2026-10-11

- Powerups: `skr` is enabled on prod.
- `GET /v1/solana-mainnet/skr/stake`: new field `totalStaked`, everything staked in the SKR staking program (all holders' shares at today's share price), as a base-unit string, and `logo`, SKR's image from the token catalog (null when unavailable), so a wallet holding no liquid SKR still shows it. No existing field changes.
- `GET /v1/solana-mainnet/skr/stake`: `history` is exact across stakes, unstakes and cancelled unstakes, read from the owner's own staking transactions; days without rewards have no row. New fields `historySince` (epoch ms of the first share-price record the history counts from, or null) and `payouts` (`intervalSeconds`, `lastAt`, `nextAt`: when the last SKR payout fell due and when the next one does, from the inflation program's schedule on chain).
- New scheduled function `recordSkrSharePriceJob` (daily, 02:05 UTC): records SKR's share price just after each payout, so the history counts from the day it first runs.
- `GET /v1/solana-{env}/account/:address/stakes`: new field `logo`, SOL's image from the token catalog (null when unavailable). No existing field changes.

## 0.23.0 — 2026-10-09

- `GET /v1/solana-{env}/account/:address/stakes`: the SOL stake accounts an address manages (as staker or withdrawer), each with its amount, state, the validator's published name and icon, and the rewards of the last five completed epochs, plus SOL's USD price. Read-only.
- `GET /v1/solana-mainnet/skr/stake?owner=`: the owner's SKR staking position in Solana Mobile's staking program — staked, earned, guardian, any unstake and when it is withdrawable, liquid SKR, SKR's USD price — and a reward history built from a daily record of the share price, kept from this release on. Read-only; mainnet only.
- Powerups: `skr` is listed (read-only) and enabled on local and staging only.

## 0.22.0 — 2026-10-08

- NFT listing (`GET /nft`) and the by-mint lookup the burn and transfer builds use: a Token-2022 NFT that the indexer lists without a name is named from the mint's own on-chain `tokenMetadata`, or from the account its `metadataPointer` names when the mint is a member of that token group. The Seeker Genesis Token, which keeps its metadata on its group, now appears with its name and image instead of as a blank item, and its empty duplicate from the indexer is dropped. A metadata pointer to an account the mint is not a member of is not followed.
- Every NFT in `GET /nft` carries two new fields: `animation` (the metadata document's `animation_url`, or null) and `frozen` (true when the holder's token account is frozen, so it can be neither sent nor burned). No existing field changes.

## 0.21.0 — 2026-10-07

- The availability table can switch a Powerup off outright: a capability entry, or its `platforms.<platform>` override, takes `enabled: false` with `reason: maintenance | deprecated`. `GET /v1/solana-mainnet/powerups/availability` then answers that Powerup `enabled: false` with the reason, on every country, and its build route answers `404 not_found` before any provider call. Taking a Powerup down everywhere or on one platform is an SSM edit, live within 5 minutes, without a release or a store update.

## 0.20.1 — 2026-10-06

- Swap is on in prod: `GET /v1/solana-mainnet/powerups/availability` answers `swap` as enabled, with its provider, wherever the availability table offers it. It answered `enabled: false, reason: maintenance` everywhere.

## 0.20.0 — 2026-10-06

- Removed `GET /ip`: it sent the caller's IP to ip-api.com over plain HTTP, a third party the privacy policy does not name, and no client called it (no requests in 30 days of prod logs). Swap availability resolves the country from the bundled DB-IP data and sends the IP nowhere.

- Swap availability: the United States is served by 0x on every platform, as the Power-ups 1.4 Terms and Privacy Policy state; it was unavailable. Jupiter still never serves it.

- Swap availability: Taiwan routes to 0x (Jupiter's terms exclude "the Republic of China"). Crimea, Sevastopol, Donetsk and Luhansk are unavailable everywhere, and Kherson and Zaporizhzhia by default — detected by IP region even where DB-IP files the address under Russia; the table may name ISO 3166-2 codes (`UA-43`…).

- Solana chain data comes from Triton One alone: Helius is no longer called, so there is no fallback provider. A Triton failure now reaches the client as it is (through the resilience 503s) instead of being retried on Helius; transaction history still degrades to unclassified bare-RPC reads. Response shapes are unchanged — `heliusType` keeps its name and is filled by the local parser. Env removed: `HELIUS_API_KEY`, `HELIUS_TIER`, `HELIUS_MAX_RPS`, `SOLANA_FALLBACK_MAX_RPS`.

- Solana balances are read from the RPC only (native + Token + Token-2022), no longer from Blockdaemon, which answered large wallets past the 6 s budget. A mint held in several token accounts now shows their sum, not one of them.

- Bitcoin balance, history and UTXOs come from the public Esplora API (mempool.space, then blockstream.info) instead of Blockdaemon; Blockdaemon is no longer used. Response shapes are unchanged (diffed field by field against Blockdaemon on mainnet and testnet addresses). Observable differences: transactions mined in the same block may swap places; `/utxo` answers 422 `utxo_set_too_large` past 500 outputs (mempool.space's limit; Blockdaemon walked up to 10,000). Env removed: `UBIQUITY_API_KEY`, `BLOCKDAEMON_MAX_RPS`; added (optional) `MEMPOOL_MAX_RPS`, `BLOCKSTREAM_MAX_RPS`.

- `GET /v1/solana-{env}/powerups/availability` (never cached): what this caller may use on the network, one entry per Powerup plus `swap`, decided per request from the caller's country (API Gateway source address + DB-IP) and the `X-Salmon-Platform` header (`ios` | `android` | `extension`; missing → `ios`). `enabled`, `reason`, and `provider` (`jupiter` | `0x`) when a capability routes through one. The availability table lives in SSM and is read at runtime, so a country change is a configuration edit, never a release. `/v1/networks.powerups` is unchanged for 1.2.0 clients.

- `GET /v1/solana-{env}/powerups/{id}/build` and the new `GET /v1/solana-mainnet/ft/swap/build` pass the availability gate first: `403 region_restricted` where the capability is not offered, before any provider call.

- Swap build: an UNSIGNED v0 transaction from Jupiter (default) or 0x (where Jupiter may not serve), the provider chosen by the availability row and named in the response (`provider`, `providerDisplayName`, `attribution`), Salmon's fee as a separate line (`salmonFee`), `routeFee` when the provider reports one. On a Jupiter row the wallet is screened against a daily copy of the US Treasury SDN list and TRM Labs: `403 wallet_restricted` when listed, `503 upstream_unavailable` when neither layer can answer. A row naming a provider without a credential answers `503 upstream_unavailable`, never the other provider. The Jupiter build is attributed as `Powered by Metis (Jupiter)` (`providerDisplayName: 'Metis'`), the label Jupiter's API licence requires for its onchain router. Every 0x answer is checked against 0x's published response-signing key before it is used; one that is unsigned, altered or for a different order is `502 provider_bad_response`. Swap stays off on prod until the stage switch is flipped.

- New scheduled job `refreshSanctionsJob` (daily): the SDN digital-currency addresses, replaced atomically in Redis.

## 0.19.1 — 2026-09-29

- The scheduled token-list and price-refresh jobs send the CoinGecko API key and honour `COINGECKO_API_URL`, like every other CoinGecko call. They called the public endpoint with no key, which CoinGecko answers with 403, so the hourly Bitcoin price refresh failed.

- A balance no longer fetches the Trustwallet token list to resolve a native asset's logo. Bitcoin has no `tokenlist.json`, so every Bitcoin balance made a request that answered 404 and logged an error; the logo itself was unaffected.

## 0.19.0 — 2026-09-29

- NFT media and metadata URIs no longer point at `ipfs.io` (the public gateway answers 429 with a `Sunset: 21 Sep 2026` header) or `dweb.link`: `ipfs://` URIs and links on those hosts are rewritten to `ipfs.filebase.io`, the gateway the clients already normalise to.

- The bare-RPC history fallback (Triton and Helius both down) reads its legs the same way as the enriched path: the wallet's net change per asset off the parsed result's `preBalances` / `postBalances` and pre/post token balances, one leg per asset, direction from the legs (spec 016). It used to read the first transfer instruction, so a swap read as a send of one side and a fee-only interaction as unknown. The fallback no longer fetches the wallet's token accounts. `action` / `app` stay absent on that path.

- History items carry `action` (`swap`, `nft_sale`, `nft_purchase`, `accounts_closed`, `program_call`; only on `interaction`), `actionMeta` (`{ count }` for closed accounts) and `app` (the name the user knows the program family by — Jupiter, Raydium, Magic Eden, Marinade…; on any type, absent for the platform's own programs): the verb inside an interaction as a stable key the client translates (spec 017). Token accounts closed for their rent (`accounts_closed`) are hidden from the page like spam and counted in `meta.hidden`.

- History legs are the wallet's net balance change per asset (spec 016). `inputs` / `outputs` now come from the ledger's balance changes (`accountData`: lamports per account, raw token deltas per token account with its owner — Helius carries it, the local parser now fills it from `preTokenBalances` / `postTokenBalances`), one leg per asset, instead of one leg per provider transfer: a token that hopped between two accounts of the same wallet leaves no leg, five fee transfers are no rows, rent returned by closed accounts is one SOL input. Direction is read off the legs, never off the provider: outputs only → `send`, inputs only → `receive`, both → `interaction`, nothing moved → `memo` / `interaction` (the wallet signed) / `unknown`; the old rule that forced `send` whenever the wallet was on both sides is gone, and SOL that only came back to a wallet that signed (its own accounts' rent, a refund) is an `interaction`, not a `receive`. A SOL leg riding beside token legs is reported only from 0.005 SOL (two associated-token-account rents); alone it is always reported. Counterparties (`destination` / `source`) name the transfer of that asset with the largest amount; an `interaction`'s legs carry none. Programmable NFTs (`ProgrammableNonFungible*`) are NFT legs like the plain ones. Shape unchanged.

- `broken-build`, a local-stage fixture Powerup the backend always refuses with 502 `provider_program_mismatch`, so the guard is demonstrable on a device.

- History items carry `memo` (the on-chain note, or null); a memo-only transaction is `type: 'memo'` instead of `unknown`.

- `memo` reference Powerup (one SPL Memo instruction) registered as the first transaction-building Powerup, enabled on the `local` stage only, so the generic build path can be exercised end to end.

- Community Powerups (`community-powerups`): `/v1/networks` now carries `powerups: [{ id, enabled, reason? }]` on every network (`[]` when none; `reason` ∈ `region` | `maintenance` | `deprecated`, only when disabled). Added `GET /v1/solana-{env}/powerups/{id}/build`: an **unsigned** transaction for a registered, transaction-building Powerup, in one flat envelope (`salmonFee` always `null` for now) plus `contributor { name, url }` and the Powerup's typed fields; 404 `not_found` for unknown / disabled / read-only ids, 400 `missing_parameter` / `invalid_parameter`, 502 `provider_program_mismatch`, 422 `simulation_failed`, 503 `simulation_unavailable`. No transaction-building Powerup is registered yet, so the route answers 404 for every id today.

- Native SOL is named `Solana` everywhere (history legs, token metadata); the balance already did. The catalog's "Wrapped SOL" no longer leaks into the SOL leg name.

- History: plain SPL transfers carry `source: 'SOLANA_PROGRAM_LIBRARY'` whichever provider enriched them (the local parser said `TOKEN_PROGRAM`). Hop accounts closed within the transaction net out instead of leaving a phantom leg, NFT legs use the same curated image overrides as the NFT list, and token legs carry `symbol`/`name`/`decimals`/`logo` from the catalog + DAS with correctly scaled `amount` (regression from the token-data change: SPL legs were shown with 0 decimals and a truncated mint). Incoming transfers of unverified tokens are hidden from the page unless `includeSpam=true` (`meta.hidden` counts them). Triton stays the history primary on endpoints without `getTransactionsForAddress` by paging through the standard signature + transaction pair (`[TRITON_HISTORY_METHOD_MISSING]`).

- Provider resilience: every upstream call (CoinGecko, the node provider's RPC + DAS, the enrichment provider, Blockdaemon, dapp metadata) now runs through one client that shares a Redis token bucket across Lambda containers, bounds every wait, timeout and retry by a per-request budget (25 s, under the API Gateway cut-off), opens a per-provider/per-environment circuit breaker after repeated failures and emits CloudWatch EMF metrics (`SalmonApi/Providers`). Two new deliberate 503s: `upstream_unavailable` (circuit open) and `request_budget_exhausted` (budget spent before the call); `upstream_rate_limited` is unchanged. Token metadata and price cache reads/writes are batched (one MGET / one MULTI per balance), and the Solana token catalog snapshot is held in Redis (24 h, 48 h stale copy) and rebuilt single-flight, serving the previous snapshot while one container rebuilds or while its provider is down. Catalog `icon` URLs from CoinGecko's CDN are served in the `large` size. New optional env: `REQUEST_BUDGET_MS`, `<PROVIDER>_MAX_RPS`, `BREAKER_DISABLED`, `METRICS_DISABLED`.
- Token data has new sources. `/ft/verified` and `/ft/search` are served from CoinGecko's curated Solana token list (`tags` keeps `verified`, `coingeckoId` is now populated) joined with on-chain metadata from the node provider's DAS API; search is over the catalog (exact symbol first) and a bare mint address not in the catalog still resolves on-chain (unverified). Balance items keep logo/name/symbol for every mint, while USD price and 24h change now come from CoinGecko and are absent (never 0) for unlisted tokens. `tags` is now two-level: `verified` for the top-1000 Solana tokens by market cap, `community` for every other listed token, none for unlisted mints; the balance keeps hiding everything without `verified` unless `includeSpam=true`, and `/ft/verified` is ordered by market cap. Additive field: `attribution { text, url }` on the `solana-mainnet` entry of `/v1/networks` (CoinGecko requires it rendered). Env: `AGGREGATOR_PRICE_URL` / `AGGREGATOR_API_KEY` removed; `COINGECKO_API_URL` added (paid plan → `https://pro-api.coingecko.com`).

## 0.18.0 — 2026-09-14

- **Breaking**: removed the Solana swap surface — `GET /v1/solana-{env}/ft/swap/order` and `POST /v1/solana-{env}/ft/swap/execute` answer the standard 404 envelope. No client calls them: the wallets offer no swap. Both were reachable without authentication, so anyone with the base URL could ask the backend to quote and execute a Jupiter swap against an arbitrary wallet address. The `/ft` surface is read-only — `verified` and `search` list and search tokens and build nothing.
- The stricter per-IP transaction rate limiter covers the Solana NFT routes alone, since the `/ft/swap` prefix it also guarded stops resolving.
- OpenAPI synced with the code: both swap paths and the now-unreferenced `SwapOrder`, `SwapLegToken` and `SwapExecuteResult` schemas are removed. The swap controller, service and resources stay in the repository for whoever rebuilds the feature; nothing reaches them over HTTP.

## 0.17.0 — 2026-09-10

- Solana transaction history: every RPC reader (Triton JSON-RPC and the bare-RPC fallback) now opts into `maxSupportedTransactionVersion: 1`, so pages containing a v1 / 4096-byte transaction (SIMD-0296) are read instead of failing with `-32015`. Response shape unchanged: v1 carries every account inline and `meta.fee` already includes the priority fee. `@solana/web3.js` is pinned to `1.99.0-beta.0` (first 1.x that accepts `version: 1` in a parsed response; read-only, the backend never builds v1).
- Runtime: Lambda moved from `nodejs20.x` (deprecated by AWS on 2026-04-30) to `nodejs24.x`. No observable API changes.
- Hardening, no observable API changes: caller-supplied path segments are encoded before reaching the CoinGecko URL; `?include=` refuses `__proto__` / `constructor` / `prototype`; the transaction parser tolerates null RPC entries (found by the new property-based suites). NFT burn/transfer domain errors now render through the shared error middleware (same status, code and message as before).
- Dependency maintenance: js-yaml 5.4.1 (merge-key CPU limit), digital-asset-standard-api 2.1.1, jest 30.5.

## 0.16.0 — 2026-09-03

- **Breaking**: removed the cross-chain Bridge surface — every `/v1/bridge/*` endpoint now answers the standard 404 envelope. The flow routed user funds through a centralized exchange, which the published Terms no longer offer; the wallet ships without a Bridge tab.
- **Breaking**: removed `POST /v1/bitcoin-{env}/account/{address}/transactions` (signed-transaction broadcast relay). The wallet broadcasts its signed Bitcoin transaction directly to a public endpoint; the backend never receives signed bytes. The Bitcoin slice is now read-only (history + UTXO).
- Solana balance: when the Blockdaemon lookup fails on transport or an upstream 5xx, the multichain balance endpoint now falls back to the bare RPC (native + Token + Token-2022 aggregated per mint, same item shape). An upstream 4xx still propagates; a failing fallback still propagates — never an empty balance.
- Dependency and security maintenance: redis 5→6, js-yaml 4→5, axios 1.20, mpl-bubblegum 5.1, transitive overrides to clear the npm audit and license blockers. No observable API changes.

## 0.15.2 — 2026-08-26

- Bridge: migrated the bridge provider's API from v2 to v4. Added `POST /v1/bridge/exchange` (creates the exchange server-side so a retried request cannot open duplicate orders) and an optional refund address forwarded to the provider.
- Bitcoin: transaction responses emit the UTXO field names the wallet reads.
- NFT listing: ownership check before building a print-edition burn, malformed metadata URLs no longer fail the whole listing, exposes `creators` and real `collection.verified`, weighted spam score with corroborating signals, per-page hidden counts in pagination, and a `?debug=1` flag.
- Errors: every endpoint reports what actually failed; transport failures no longer echo provider addresses.
- Rate limiting: the per-IP limit is enforced in production.
- Outbound connections get more than 250ms to complete; security hardening (rate-limit coverage, address validation, SSRF pinning, dependency updates).
- OpenAPI synced with the code: bridge status enum, `/transaction` 404, `noCache`.

## 0.15.1 — 2026-08-13

- No API changes. Renames the scheduled-job EventBridge rules (`listTokensJobBtc-*`, `refreshPricesJobBtc-*`): removing the Solana schedules in 0.15.0 shifted the named BTC rules to new CloudFormation logical IDs, and create-before-delete collided with the existing rule names, failing the `prod/v0.15.0` deploy (stack rolled back cleanly; 0.15.0 never went live — its changes ship with this tag).

## 0.15.0 — 2026-08-12

- Added `GET /v1/chart/{platform}/contract/{address}`: market chart by token contract address (mint), so SPL tokens whose metadata lacks a CoinGecko id can still chart. 404 `chart_not_found` for unlisted contracts.
- Added `GET /v1/coin/{platform}/contract/{address}`: coin detail (Info/About sections — market cap, rank, ATH/ATL, supply, volume, description) by token contract address, same response shape as `/v1/coin/{coinId}` including the resolved CoinGecko `id` so clients can cache it and switch to the coin-id paths. 404 `info_not_found` for unlisted contracts.
- Runtime dependency updates (@solana/web3.js 1.98, @solana/spl-token 0.4.15, umi 1.5, express 5.2, bs58 6 — behavior preserved, covered by a new base58 regression test) and removal of three unused runtime dependencies. No observable API changes.

- `GET /v1/bridge/minimal` now resolves the pair minimum from the provider's fee _range_ endpoint — the previous upstream endpoint is deprecated upstream — and additionally returns `max_amount` when the pair has an upstream cap (additive; `min_amount` unchanged).
- **Breaking / bug fix**: `GET /v1/bridge/exchange` and `GET /v1/bridge/transaction` now return the camelCase public shape (`payinAddress`, `amountExpectedTo`, …) instead of the raw snake_case provider payload. This fixes bridge-exchange creation: the wallet reads `payinAddress` as the deposit address, which previously arrived undefined.

- **Breaking**: removed `GET /v1/solana-{env}/ft/batch` (batch token lookup) — no consumers in the current frontend and near-zero traffic in 30 days of prod. `/ft/verified` and `/ft/search` are unchanged; the internal batch lookup still backs balances.
- **Breaking**: removed `GET /v1/solana-{env}/ft` (full token list) — zero traffic in 30 days of prod and no consumers in the current frontend. `/ft/verified` and `/ft/search` are unchanged.
- **Breaking**: removed `GET /v1/solana-{env}/ft/price/:mintAddress` and `GET /v1/solana-{env}/ft/price/batch` — zero traffic in 30 days of prod and no consumers in the current frontend.
- **Breaking**: removed `GET /v1/coins` and `GET /v1/coins/:platform` — zero traffic in 30 days of prod and no consumers in the current frontend. `/v1/exchange-rates`, `/v1/chart/:coinId`, `/v1/coin/:coinId` are unchanged.
- Removed the Solana schedules of the CoinGecko `listTokensJob` and `refreshPricesJob` — their output (`solana:tokens_list` / `solana:tokens_prices`) only fed the removed `/v1/coins` surface. The Bitcoin schedules stay (they feed BTC balance pricing).
- Removed the scheduled Solana token-refresh Lambda (it populated a cache no code read; no observable behavior change).
- Added open-source scaffolding: `LICENSE`, `NOTICE`, `SECURITY.md`, `CONTRIBUTING.md`, this changelog, and an OpenAPI reference (`docs/openapi.yaml`).
- Relicensed from ISC to Apache-2.0.
- Removed the unused `SYNDICA_API_KEY` configuration (no code read it).
- **Breaking**: removed `GET /v1/solana-{env}/nft/{mintAddress}` (single NFT detail) — no consumers in the current frontend and near-zero traffic in 30 days of prod. The NFT owner list (`GET /nft`), burn (`POST /nft/{mintAddress}`), and transfer (`POST /nft/{mintAddress}/transfer`) endpoints are unchanged.
- **Breaking**: removed `GET /v1/solana-{env}/account/{address}/transactions/{signature}` (single enriched tx detail) — no consumers in the current frontend and near-zero traffic in 30 days of prod. The transaction history endpoint and its enrichment/fallback policy are unchanged.
- **Breaking**: removed `GET /v1/bitcoin-{env}/account/{address}/transactions/{id}` (single tx detail) — no consumers in the current frontend and near-zero traffic in 30 days of prod. Transaction history, UTXO, and broadcast endpoints are unchanged.
- **Breaking**: removed the Bitcoin raw JSON-RPC pass-through (`/v1/bitcoin-{env}/rpc`, any method) — no consumers in the current frontend and near-zero traffic in 30 days of prod. Account history, UTXO, and broadcast endpoints are unchanged.
- `GET /ip` now returns the standard `{ error, error_description }` envelope on failure instead of a raw upstream error object.
- Internal refactors with no contract change: spam-filter decision centralized in the NFT service, transaction resources made I/O-free, `shared/` folders for cross-chain controllers/routes.

## 0.14.0 — 2026-08

Baseline entry; history before this point lives in the git log (`git log --oneline`). Notable state at 0.14.0:

- Health endpoint reports `DOWN` with a 500 when a probe fails.
- Hardened analytics version validation; GA4 sink for `POST /v1/events`.
- MySQL/Twitter waitlist surface fully removed; Redis is the only data store.
