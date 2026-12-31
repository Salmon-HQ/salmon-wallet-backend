# AGENTS.md instructions for `src/repositories`

## Responsibility

- access data sources
- wrap reads and writes against storage or provider-specific data layers

## Slices

Mirrors the `src/services/` layout:

- `shared/` — chain-agnostic repositories that back services in
  `src/services/shared/`: `coingecko`, `scam`, `trustwallet`.
- `solana/` — Solana-specific repositories.
- Every file here ends in `-repository`. The Redis client and the cache
  primitives repositories use live in `src/infrastructure`
  (`data-source.js`, `cache/cache-helper.js`).

Add a new chain-specific repository under `src/repositories/<chain>/`
when its service slice grows persistence concerns.

## Rules

- Keep business orchestration out of repositories.
- Use repositories for data access concerns, not HTTP routing or response shaping.
- If logic is purely technical and reusable beyond one repository, consider `src/infrastructure`.

## Testing

- Update repository tests when data access behavior or source assumptions change.
