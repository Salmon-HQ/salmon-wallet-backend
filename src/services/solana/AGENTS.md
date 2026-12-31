# AGENTS.md instructions for `src/services/solana`

## Scope

These rules apply to Solana service code only.

## Responsibilities

- `solana-transaction-service.js`
  - orchestrates transaction lookup/history
  - delegates the enriched-tx path to the provider resolver (`./providers`)
  - falls back to bare RPC when Triton is not configured for the env or the resolver throws, except on the provider layer's own refusals the fallback would repeat: `request_budget_exhausted`, and `upstream_rate_limited` / `upstream_unavailable` raised by the Triton profile (`error.provider === 'triton'`), which reach the caller. The fallback page is capped at 25, like the enriched page
- `budgeted-connection.js`
  - the `@solana/web3.js` Connection every service uses for RPC reads; each HTTP call goes through `providerCall` on the `triton` profile where Triton hosts the environment, else `solana-public` (its own small bucket), with 429/5xx thrown for the breaker and the body read inside the deadline
- `solana-rpc-enrichment.js`
  - preloads the lookups the bare-RPC transaction resource reads (token list, per-tx NFT metadata) onto `locals`, so `src/resources/solana/solana-transaction-resource.js` stays a pure mapper with no network I/O
- `providers/`
  - resolver dispatches every tx-enrichment and DAS call to Triton One and logs it; there is no fallback provider
  - canonical provider abstraction lives in `solana-data-provider.js`
- `parser/`
  - local Triton parser pipeline that produces the same enriched-tx shape as Helius Enhanced API, so the resource decorator stays provider-agnostic
  - per-program parsers under `parser/parsers/`: `system`, `spl-token`, `metaplex`, `bubblegum`, `aggregator`, `stake`, `staking`, `lending`, `dex`
- `transaction-serialization.js`
  - common serialization helpers used by transaction flows
- `solana-ft-service.js`
  - FT-oriented read flows and token fetch orchestration
- `token-catalog-service.js`
  - CoinGecko Solana token list + coin ids → verified catalog, local search (24 h snapshot)
- `token-metadata-service.js`
  - Triton DAS `getAssetBatch` → per-mint metadata, token program
- `powerups/` — `registry.js` (Salmon-maintained Powerup entries: tier, networks, contributor, `programIds` / `endpoints`, optional adapter), `powerup-catalog-service.js` (the `powerups` list `/v1/networks` publishes per network), `powerup-build-service.js` (resolve via the catalog predicate → adapter validate → adapter build → declared lookup tables → shared compile → declared-program check on the COMPILED message → simulation check; `salmonFee` forced null), `unsigned-transaction-builder.js` (the shared compile step: ALTs, blockhash, priority fee, compute-unit limit, simulation), `powerup-errors.js`. Adapters never read `req`; they get validated params + `{ locals, connection }` and every upstream call goes through `providerCall` under the entry's `providerProfile` row.
- `solana-nft-service.js`
  - NFT read flows
- `burn-service.js`
  - burn routing and transaction creation for supported asset types
- `solana-address-service.js`
  - address validation and normalization helpers
- `address-lookup-table-service.js`
  - resolves Solana address lookup tables for transaction parsing
- `solana-nft-burn-errors.js`
  - typed error mapping for NFT burn flows

## Local rules

- Keep provider selection and fallback policy in services, not in controllers.
- Keep public payload shaping in `src/resources/solana` unless a helper is clearly internal to the service layer.
- Do not leak raw Helius, DAS or CoinGecko payloads upward if the rest of the app expects normalized data.
- When adding a helper, prefer extracting a focused local helper over growing one large service file further.

## Contract-sensitive areas

- Transaction history/detail must keep frontend-compatible shape.
- Burn flows are sensitive to asset type routing. Verify standard NFT, programmable NFT, and compressed NFT paths as applicable.
- Every Powerup build is instructions → unsigned transaction only (root `AGENTS.md` "Signing boundary"); never accept signed bytes or broadcast.
- A Powerup build must refuse a compiled message whose top-level instructions (lookup tables resolved) invoke a program outside the registry entry's `programIds` + ComputeBudget (502 `provider_program_mismatch`) — that check is the only thing standing between an adapter bug and a transaction the wallet signs. A declared program is trusted with everything it can CPI into.

## Adding or replacing a swap provider

A swap provider is one adapter behind `swap/solana-swap-build-service.js`; the availability table picks which one serves each country. Do every step. Where a step names a check, that check fails until the step is done; the other steps have no check, so the list is the only guard.

1. Catalogue: add the provider to `src/constants/swap-providers.js` under the name the table will use, with `screensWallets`. Write `true` only with the provider's own terms or documentation in hand saying it screens wallets against sanctions lists, and cite it in a comment; otherwise `false`, and Salmon screens every caller. No test can tell a wrong `true`. Check: `swap-providers.spec.js` (the field is a boolean, an adapter file carries the name).
2. Profile: add its row to `src/infrastructure/providers/profiles.js` (rate from its plan, timeout, retry, breaker), with the source of the rate in a comment. No check: without the row the first call throws `Unknown provider profile`.
3. Adapter: `swap/<name>-swap-provider.js` exporting `requestSwapInstructions`, `isConfigured`, `PROVIDER` (`id` equal to the catalogue name) and `FEE`, like the two there. Every network call goes through `providerCall` with that profile: `check:architecture` only sees whether the file uses `providerCall` at all, so one bare call beside a wrapped one passes it. It returns instructions only; the build service adds the fee, simulates and returns the unsigned transaction.
4. Register it in `ADAPTERS` in `swap/solana-swap-build-service.js`. Check: its spec, while the catalogue and the adapters differ.
5. Programs and errors: add the provider's on-chain program to `swap/simulation-errors.js` with the error codes it publishes, so a failed simulation tells the user why. No check.
6. Credential: its name goes in the stage files under `config/` (they bring it from SSM into the Lambda; without it `isConfigured()` is false and every row the provider serves answers 503), in `scripts/rotate-provider-key.sh` (the list and the `case`) with `docs/DEPLOY.md`, and in `scripts/integration-ci-env.sh` with `.github/workflows/integration-external.yml` if it gets an integration spec. No check. The owner creates the SSM value.
7. Published shapes: the provider lists in `docs/openapi.yaml` (check: `swap-providers.spec.js`) and the provider, its profile and its credential in `src/routes/solana/solana-swap-build.contract.yaml` (check: `check:contracts`).
8. Wallet: `../salmon-wallet-frontend` shows fee rows per provider in `packages/shared/src/powerups/swap/useSwapScreenLogic.ts`; a provider that deducts a fee the way 0x does needs its rows there. No check; backend first, then the wallet.
9. Table: the provider serves nobody until a row of the availability table names it. Which countries it may serve is a legal decision, the owner's; a restriction the provider's terms impose goes into `availability-table.js` as a validation, the way `JUPITER_PROHIBITED` does, so a table edit cannot break it.

Replacing a provider is steps 1 to 9 for the new one, then moving the table rows (the built-in default table in `availability-table.js` included), then deleting the old adapter with its catalogue entry, profile, program table, credential and validation in one change.

## Testing rules

- Put tests in `src/services/solana/__tests__` unless another layer is the real contract under change.
- Add or update tests for new Solana behavior at the narrowest useful scope.
- Before refactoring transaction, burn, Powerup build, FT, or NFT flows, capture a baseline with targeted tests when practical.
- After changes, rerun the touched backend tests and the most relevant frontend tests in `../salmon-wallet-frontend` when contract-sensitive.
