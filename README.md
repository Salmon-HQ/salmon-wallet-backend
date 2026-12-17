# Salmon API

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Salmon-HQ/salmon-wallet-backend/badge)](https://scorecard.dev/viewer/?uri=github.com/Salmon-HQ/salmon-wallet-backend)

Salmon API is the backend that powers the Salmon wallet across mobile, web, and extension. It exposes multi-chain endpoints (Solana, Bitcoin), token / price / NFT services and unsigned Powerup builds.

## Stack

- Node.js `>=24.0.0` (matches the `nodejs24.x` Lambda runtime)
- Express, deployed via the Serverless Framework (`serverless-offline` for local dev)
- Redis (cache)
- Jest for unit and integration tests

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy env and edit local values
cp .env.example .env

# 3. Start Redis (and optionally the backend container)
docker-compose up -d redis

# 4. Start the API locally with serverless-offline
npm run serverless:start:local
```

By default the offline HTTP server listens on `OFFLINE_HTTP_PORT` (3000) with the lambda port on `OFFLINE_LAMBDA_PORT` (3002).

## Required Environment

The full set of variables lives in [`.env.example`](./.env.example). The most important ones for Solana traffic:

| Variable                                                                              | Purpose                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TRITON_RPC_URL`                                                                      | Mandatory for mainnet. Every Solana surface — RPC, **transaction enrichment** and **DAS / NFT** — goes to Triton through `src/services/solana/providers/index.js`. There is no fallback provider.                                                                                                                                                                                                            |
| `TRITON_RPC_URL_DEVNET`                                                               | Optional. When unset, devnet reads the public Solana endpoint (bare RPC only: no DAS, unclassified history).                                                                                                                                                                                                                                                                                                 |
| `TRITON_API_TOKEN`                                                                    | Optional. Appended as a path segment when `TRITON_RPC_URL` is a bare `rpcpool.com` host. Most deployments embed the token in the URL and leave this unset. Read by `src/infrastructure/triton-client.js`.                                                                                                                                                                                                    |
| `ETHEREUM_MAINNET_RPC_URL`, `ETHEREUM_SEPOLIA_RPC_URL`                                | Optional overrides for default Ethereum RPC endpoints (`https://eth.llamarpc.com`, `https://rpc.sepolia.org`). Read by `src/constants/networks.js`.                                                                                                                                                                                                                                                          |
| `COINGECKO_API_KEY`, `COINGECKO_API_URL`                                              | CoinGecko: Solana token catalog + search, USD prices, charts, exchange rates. Paid plans use `https://pro-api.coingecko.com`.                                                                                                                                                                                                                                                                                |
| `POWERUP_PRIORITY_FEE_MICROLAMPORTS`                                                  | Optional compute-unit price pinned on every unsigned Powerup build (unset = dynamic).                                                                                                                                                                                                                                                                                                                        |
| `REDIS_*`                                                                             | Redis connectivity (defaults work against the docker-compose stack).                                                                                                                                                                                                                                                                                                                                         |
| `RATE_LIMIT_MODE`, `RATE_LIMIT_MAX`, `RATE_LIMIT_TX_MAX`, `RATE_LIMIT_WINDOW_SECONDS` | Per-IP rate limiting (fixed window in Redis, fail-open), configured in `src/index.js`. `RATE_LIMIT_MODE` defaults to `enforce` in prod (`config/env.prod.yml`) and to `log` (count and log, don't block) locally (`config/env.local.yml`); the global limiter defaults to 300 req/60s over `/v1`, with a stricter 30 req/60s limiter on the transaction-building routes (NFT burn/transfer, Powerup builds). |

Solana data path summary: **Triton One is the only provider (RPC + DAS + parser-enriched history); history degrades to unclassified bare-RPC reads.** See `src/services/solana/providers/` and `docs/ARCHITECTURE.md` for the routing model.

## Tests

Scripts defined in `package.json`:

```bash
npm test                 # all tests with --detectOpenHandles
npm run test:unit        # *.spec.js excluding integration suites
npm run test:integration # only *integration.spec.js (runInBand)
npm run test:watch       # watch mode
npm run test:coverage    # coverage report
npm run check:dead-code  # no unused file or dependency (knip), no export that no other file names
npm run check:cycles     # no import cycle (madge)
npm run check:duplication # duplicated lines at or under the ceiling (jscpd)
npm run check:architecture # the rules and lists in architecture.yaml, and the page generated from it
npm run generate:architecture # rewrite docs/ARCHITECTURE-RULES.md from architecture.yaml
npm run check:contracts  # each feature contract against the code and its generated page
npm run generate:contracts # rewrite docs/features/ from the contracts
npm run check:hidden-unicode # no zero-width, bidirectional or tag character in tracked files
npm run check:audit      # no high or critical advisory in production dependencies
```

Docker-based test runs are documented in `docs/TESTING.md` (`./scripts/test-docker.sh ...`).

## Deploy

Production deploys are tag-triggered via CI (GitHub Actions + OIDC, no long-lived AWS keys). Secrets live in AWS SSM Parameter Store, not in the repo. See [`docs/DEPLOY.md`](./docs/DEPLOY.md) for the full model, how to add/rotate a secret, and local dev setup.

## Documentation

- [`docs/openapi.yaml`](./docs/openapi.yaml) — OpenAPI 3.0 reference for the public HTTP API.
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — layered architecture, Solana slice, package ownership.
- [`docs/ARCHITECTURE-RULES.md`](./docs/ARCHITECTURE-RULES.md) — generated layer and file-name rules and the places that break them today.
- [`docs/TESTING.md`](./docs/TESTING.md) — running tests locally and in Docker.
- [`docs/DEPLOY.md`](./docs/DEPLOY.md) — CI/CD deploy model, SSM secrets, local setup.
- [`docs/ANALYTICS.md`](./docs/ANALYTICS.md) — anonymous usage-analytics ingest (`POST /v1/events`) and the GA4 sink.
- [`docs/features/`](./docs/features/README.md) — generated flow pages, one per feature contract.
- [`AGENTS.md`](./AGENTS.md) — operating rules for AI agents working in this repo.
- [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`SECURITY.md`](./SECURITY.md), [`CHANGELOG.md`](./CHANGELOG.md) — contribution rules, vulnerability disclosure, release notes.
