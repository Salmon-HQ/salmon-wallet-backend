# AGENTS.md instructions for `src/constants`

## Responsibility

- shared static data shapes (network catalog, blockchain enum,
  transaction-type enum, Solana program IDs)

## Current contents

- `blockchains.js` — the `BITCOIN` / `SOLANA` / `ETHEREUM` literals plus
  the `BLOCKCHAINS` array that drives the chain-mount loop in
  `src/index.js`. Every entry in `BLOCKCHAINS` MUST have a matching
  `src/routes/<chain>/index.js`. Asserted by
  `__tests__/blockchains.spec.js`.
- `networks.js` — public network catalog (id, blockchain, environment,
  RPC config, explorer URL, icon), without the node URL the server calls.
  Consumed by `network-catalog-service`, `network-capabilities-service` and
  `src/infrastructure/networks.js`, which adds the node URL the server calls.
- `transaction-types.js` — the canonical 9-bucket type enum.
- `trustwallet.js` — the Trustwallet assets CDN address and the native
  logo URL built from it. Here because a service and two resources read it.
- `solana-constants.js`, `solana-program-ids.js` — Solana-specific data
  shared between services and resources. Kept here (rather than under
  `src/services/solana/`) because both layers consume them; the layer
  rules are in `docs/ARCHITECTURE-RULES.md`.
- `swap-providers.js` — the swap providers by the name the availability table uses, and whether each screens wallets itself. Read by the table validator and by the wallet screening; steps to add one: `src/services/solana/AGENTS.md`.

## Rules

- This folder is data, not behavior. Do not put functions with
  branching logic here.
- Adding a new chain: add the literal + push it into `BLOCKCHAINS`.
  Then create `src/routes/<chain>/index.js` (even empty) so the boot
  loop succeeds. The constants test enforces that pairing.
- Adding a new network: append to `networks.js`. Activation in the FE
  is a separate concern and lives in `src/network-capabilities/`.

## Testing

- `__tests__/blockchains.spec.js` enforces the
  `BLOCKCHAINS` -> `routes/<chain>/index.js` invariant. Add similar
  asserts when introducing other "code-must-exist-when-listed"
  constants.
- `__tests__/swap-providers.spec.js` ties the catalogue to the adapters' names and to the provider lists in `docs/openapi.yaml`.
