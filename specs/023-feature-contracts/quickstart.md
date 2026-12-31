# Quickstart: Feature contracts

How to prove each user story once the feature is built. Run from the repository root on Node 24.

## Run the gate

```bash
node --test scripts/check-contracts.test.mjs   # fixtures: every rule fails when it should
npm run check:contracts                         # the repository: passes
time npm run -s check:contracts                 # SC-005: well under 5 s
npm run format:check                            # contracts pass Prettier; docs/features/ is ignored on purpose
npm run check:architecture                      # still passes after the extracted/exported helpers
npm run check:duplication && npm run check:dead-code
npm run test:unit                               # SC-007: unchanged
```

## US1: a verified answer about transaction history

1. Open `docs/features/solana-transaction-enrichment.md`.
2. Find, without opening code:
   - which provider: the outside systems table (Triton One, profile `triton`; the public cluster; CoinGecko and NFT metadata hosts via other features);
   - where offered: networks (`solana-mainnet`, `solana-testnet`, `solana-devnet`), "not region-gated" marked `check`, stage switch `transactions`;
   - what happens when Triton fails: the two `onFailure` outcomes (503 with three codes; any other failure falls back to unclassified reads on the same endpoint).
3. Undeclared provider: in a scratch branch add `providerCall('jupiter', …)` to `src/services/solana/providers/triton-provider.js`, run `npm run check:contracts`: it fails naming the feature, the file and `jupiter`. Revert.
4. Missing piece: rename `bad_request` to `bad_requst` in the contract: the check names the code. Revert.

## US2: documentation that cannot drift

1. Change `ttlSeconds: 15` to `16` in the contract; `npm run check:contracts` fails naming `docs/features/solana-transaction-enrichment.md` and `npm run generate:contracts`.
2. Run `npm run generate:contracts`; the check passes. Revert both.
3. Add a word to the generated page by hand; the check fails the same way.
4. Run `npm run generate:contracts` twice and `git diff --exit-code docs/features`: no change (byte-identical).

## US3: the next feature

1. Write `src/routes/solana/solana-stake-accounts.contract.yaml` by copying the history contract's shape. The stakes route has no path in `docs/openapi.yaml` yet (`KNOWN_UNDOCUMENTED_ROUTES`, `scripts/check-architecture.mjs:77`), so the trigger rule fails until that path is written; for a pure SC-004 rehearsal pick a documented route instead that no other contract names under `through` (for example `GET /v1/networks`, id `network-catalog`; `solana-nft-listing` would also make the history contract replace its `through` entry with `uses`).
2. Run the check: it fails with `"GET /v1/solana-{env}/account/{address}/stakes" is fixed. Delete it from the list`. Delete the entry; run `npm run generate:contracts`; the check passes.
3. Only the contract, `UNCOVERED_TRIGGERS` and `docs/features/` changed (SC-004): `git diff --stat`.
4. Add `router.get('/thing', …)` to any router without a contract or entry: the check fails with "uncovered trigger". Revert.

## US4: the index

Open `docs/features/README.md`: one row per contract; for history its trigger, networks and outside systems equal the page's.
