# Testing guide — Salmon API

This guide describes how to run the project's tests.

## Table of contents

- [Quick start](#quick-start)
- [Running tests locally](#running-tests-locally)
- [Running tests in Docker](#running-tests-in-docker)
- [Test types](#test-types)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)

## Quick start

### Quick run (local):

```bash
# All tests
npm test
```

### Quick run (Docker):

```bash
# Start containers
docker-compose up -d

# Run tests
./scripts/test-docker.sh all
```

## Integration-spec integrity guard

CI runs only `test:unit`, so `*.integration.spec.js` files are never loaded in CI. To keep them from silently rotting when code is refactored, `src/__tests__/integration-spec-integrity.spec.js` runs **inside the unit suite** and fails the build when any integration spec references code that no longer exists: relative requires that don't resolve, destructured exports that are gone, or member accesses (`service.method`) missing from the module's exports. It never executes the integration specs' network calls. If it flags a spec, fix the spec (or the refactor), not the guard.

## Running tests locally

### Prerequisites

1. Node.js >= 20.0.0 installed
2. Dependencies installed: `npm install`
3. `.env` file populated with the required variables

### Available scripts

```bash
# All tests
npm test

# Unit tests (mocked, no external calls)
npm run test:unit

# Integration tests (real API calls)
npm run test:integration

# Watch mode (for local development)
npm run test:watch

# Coverage report
npm run test:coverage
```

### Run a specific test file

```bash
# By full path
npm test src/services/solana/__tests__/solana-transaction-service.integration.spec.js

# By pattern
npm test solana-transaction-service
```

## Running tests in Docker

### Prerequisites

1. Docker and Docker Compose installed
2. `.env` file populated
3. Containers started: `docker-compose up -d`

### Using the helper script

```bash
# Make it executable (first time only)
chmod +x scripts/test-docker.sh

# Run all tests
./scripts/test-docker.sh all

# Run unit tests
./scripts/test-docker.sh unit

# Run integration tests
./scripts/test-docker.sh integration

# Run with coverage
./scripts/test-docker.sh coverage
```

### Using docker-compose directly

```bash
# All tests
docker-compose exec api npm test

# Specific tests
docker-compose exec api npm run test:unit

# With coverage
docker-compose exec api npm run test:coverage
```

## Test types

### 1. Unit tests

**What they cover:** isolated business logic, data transformations,
type mapping.

**Files:**

Resource specs (`src/resources/solana/__tests__/`):

- `helius-transaction-resource.spec.js`
- `helius-transaction-resource.amounts.spec.js`
- `helius-transaction-resource.nft-helpers.spec.js`
- `helius-transaction-resource.type-inference.spec.js`
- `solana-transaction-resource.spec.js`

Service specs (`src/services/solana/__tests__/`):

- `providers.spec.js` — provider resolver (Triton only)
- `solana-burn-routing.spec.js`
- other unit specs such as `burn-service.spec.js`,
  `token-catalog-service.spec.js`, `token-metadata-service.spec.js`, `solana-ft-service.spec.js`,
  `solana-nft-service.spec.js`, `solana-transaction-service.spec.js`,
  `address-lookup-table-service.spec.js`

Property-based specs (`*.property.spec.js`, [fast-check](https://fast-check.dev/)):

- `src/services/solana/parser/__tests__/parser.property.spec.js` — the tx
  parser never throws on any RPC-shaped or arbitrary-JSON input and always
  answers a known `type`
- `src/resources/solana/__tests__/content-urls.property.spec.js` — URL
  normalizer is total, idempotent and strips query/fragment
- `src/utils/__tests__/address-validation.property.spec.js` — address
  validators are total and accept every well-formed key

These generate hundreds of random inputs per run and shrink any failure to a
minimal counterexample (fast-check prints it). They exist because the parser
and the validators sit on attacker-controlled data; the first run found a
real crash on a `null` entry in `postTokenBalances`. They run inside
`test:unit` and are what OpenSSF Scorecard's Fuzzing check detects.

Security specs (`*.security.spec.js`) — the suite that attacks this API:

Each one is an abuse case: a `describe('abuse: …')` that states what an
attacker tries, and tests that play the attacker and assert the attempt
fails. They sit in `__tests__/` beside the code they attack, run inside
`test:unit` on every pull request, and run alone with `npm run test:security`.

- `src/controllers/solana/__tests__/solana-account-controller.security.spec.js`,
  `src/services/bitcoin/__tests__/bitcoin-transaction-service.security.spec.js`
  — cache busting: a query parameter nothing reads cannot force a second
  provider call
- `src/services/shared/__tests__/scam-service.security.spec.js` — blocklist
  evasion: every stored entry matches the hostname of the site it names
- `src/resources/solana/__tests__/nft-spam-detector.security.spec.js`,
  `src/resources/solana/__tests__/content-urls.security.spec.js` — regular
  expression denial of service: minter-written names and URLs are handled in
  linear time
- `src/services/shared/__tests__/dapp-service.security.spec.js`,
  `src/infrastructure/__tests__/log-redaction.security.spec.js` — the same
  attack through a hostile page's HTML and through a long log message
- `src/routes/bitcoin/__tests__/bitcoin-account-router.security.spec.js` —
  upstream request forgery: the history cursor reaches Esplora only as a
  transaction id (driven over HTTP against the real router)
- `src/repositories/solana/__tests__/nft-metadata-repository.security.spec.js`
  — SSRF: an internal address is blocked in every spelling a resolver can
  answer with, IPv4-mapped IPv6 included

The lint gate carries the deterministic half of that last abuse case:
`regexp/no-super-linear-backtracking` and `regexp/no-super-linear-move`
(eslint-plugin-regexp) fail `lint:check` on a pattern in `src/` or `packages/`
that can be made to run in more than linear time. A flagged pattern is
rewritten or bounded (`{0,2048}` instead of `*`), not disabled. The rules see
simple cases only; `/redeem.*voucher/` passed them and was caught by CodeQL.

Rules for this suite:

1. **A security fix lands with its security spec**, and the spec fails
   without the fix — check that by stashing the fix once. A fix with no spec
   is a bug waiting to come back (NIST SSDF PW.8.2: tests for previously
   reported vulnerabilities join the suite).
2. **State the property, then let fast-check attack it.** "No parameter the
   service ignores changes the answer" over generated queries finds the
   spelling nobody listed; three hand-picked examples do not.
3. **Name the catalogue entry when one applies**, in the `describe` title:
   `[API4:2023]` for the OWASP API Security Top 10, `[v5.0.0-1.2.5]` for an
   OWASP ASVS requirement. Only an identifier read in the catalogue itself.
4. **A time budget proves linear time only with a wide margin**: size the
   input so the quadratic version needs seconds and the budget is a hundred
   times the linear one, or the spec flakes on a slow runner.

**Characteristics:**

- No calls to external APIs
- Use mocks and synthetic data
- Fast (<5 seconds)
- Do not require API keys

**Run:**

```bash
npm run test:unit
```

### 2. Integration tests

**What they cover:** real integration with external APIs (CoinGecko,
Triton, Solana RPC).

**Files:**

- `src/services/solana/__tests__/solana-transaction-service.integration.spec.js`

**Characteristics:**

- Make real API calls
- Require valid API keys
- Slower (10-30 seconds)
- 30-second timeout

**Run:**

```bash
npm run test:integration
```

### 3. End-to-End (E2E) tests

**What they cover:** the full path from controllers down to services.

**Files:**

- `src/controllers/solana/__tests__/solana-account-controller.spec.js`

**Characteristics:**

- Use service mocks
- Validate response structure
- Simulate HTTP requests

**Run:**

```bash
npm test solana-account-controller
```

## Configuration

### Required environment variables

Create a `.env` file in the project root:

```bash
# Solana data providers
# Triton One — the Solana provider (RPC + DAS). Embed the token as a path segment.
TRITON_RPC_URL=https://<tenant>.solana-mainnet.rpcpool.com/<token>
TRITON_RPC_URL_DEVNET=

# Required for the CoinGecko token-catalog / price tests
COINGECKO_API_KEY=your-api-key-here

# Optional
SOLANA_FEE_ACCOUNT=9mpJyg7iEse9rPMP1tdiSdSAYbLJX6nJyGbNkbT3SAd3
```

#### Solana provider variables in integration tests

The integration tests target the post-migration stack:

- `TRITON_RPC_URL` — primary provider for mainnet. Without this
  value, `src/infrastructure/triton-client.js` throws
  `TRITON_NOT_CONFIGURED` and the Triton suites skip. Paste
  the full URL with the token as a path segment
  (`https://<tenant>.solana-mainnet.rpcpool.com/<token>`).
- `TRITON_RPC_URL_DEVNET` — optional. When missing, devnet uses the
  Solana public endpoint (bare RPC only, no DAS).

For local development copy `.env.example` into `.env` and fill in
`TRITON_RPC_URL` with your Triton credentials.

### Jest configuration

`jest.config.js` is already set up with:

- `testRegex: ['.*.spec.js']` — pattern that finds tests
- `testEnvironment: 'node'` — Node.js test environment
- `timeout: 30000` — 30-second timeout (also configured per test)

## Troubleshooting

### Error: "Cannot find module '...'"

**Fix:** Install dependencies:

```bash
npm install
```

### Tests time out after 30 seconds

**Possible causes:**

- Triton is unresponsive
- Rate limiting kicked in
- Slow internet connection

**Fix:**

- Bump the timeout in the specific test: `jest.setTimeout(60000)`
- Use mocks instead of real calls

### Tests fail with "TypeError: fetch is not a function"

**Cause:** Node.js < 18 has no global `fetch`

**Fix:**

1. Upgrade to Node.js >= 18, or
2. Install a polyfill: `npm install node-fetch`

### Tests pass locally but fail in Docker

**Cause:** environment differences

**Fix:**

```bash
# Inspect env vars inside the container
docker-compose exec api printenv | grep TRITON

# Rebuild the image
docker-compose build api

# Restart the container
docker-compose restart api
```

## Coverage reports

### Generate the coverage report

```bash
# Local
npm run test:coverage

# Docker
./scripts/test-docker.sh coverage
```

### Open the HTML report

```bash
# Generated under coverage/lcov-report/index.html
open coverage/lcov-report/index.html
```

### Target metrics

- **Statements:** > 80%
- **Branches:** > 75%
- **Functions:** > 80%
- **Lines:** > 80%

## CI/CD

Three workflows split the suites by determinism (specs 001–003 under
`specs/`):

- **`ci.yml`** (every PR + push to main): `npm run lint:check`,
  `npm run test:unit`, a `serverless print` smoke (skipped where the
  PR gets no secrets), and
  `npm run test:integration:hermetic` — the curated hermetic integration
  set (today: the redis-connector suite) against a `redis:7-alpine` service
  container. Safe for fork PRs: the one secret, the Serverless key, is
  given to the `serverless print` step only, and a fork never receives it.
- **`integration-external.yml`** (nightly + manual dispatch, never on PRs):
  `npm run test:integration` against live providers with repository
  secrets. Suites probe their provider and skip with a logged reason when
  unreachable or unconfigured. A red run signals provider drift or a real
  regression — maintainer signal, not a merge blocker. Its
  `production country gate` job checks prod itself: the country database is
  at most 35 days old, the runner's address is placed, and a US runner is
  routed to 0x. Integration suites share one Redis client through the
  provider rate limiter and circuit breaker; `jest.integration.setup.js`
  closes it after each suite, and `--forceExit` keeps a leaked handle from
  turning a result into a timeout. To reproduce a red night locally, run
  `./scripts/integration-ci-env.sh`: an empty Redis and only the variables
  the nightly passes. A plain `npm run test:integration` lets `jest.setup.js`
  fill every other variable from `.env`, so it can pass where the nightly
  fails.
- **`deploy.yml`** (tag `prod/v*`, and the newest such tag on the 2nd of
  every month): re-runs lint + unit as a pre-deploy gate.

Every scheduled workflow (`integration-external.yml`, `deploy.yml`,
`solana-validator.yml`) ends with a `report-failure` job that calls
`report-scheduled-failure.yml`: a failed or timed-out scheduled run opens an
issue assigned to a maintainer, or comments on it while it stays open.
GitHub's own email for a scheduled run reaches only whoever last edited its
cron line, and none is sent for a timeout. A new scheduled workflow adds the
same job.

A new integration suite that only needs docker-compose services belongs in
the hermetic set (extend the `test:integration:hermetic` pattern); anything
that touches a live provider or needs a real key stays external and must
probe-skip, mirroring `triton-provider.integration.spec.js`.

A third, local-only tier exists for behaviour that only a real Solana node
can prove: `npm run test:integration:local-validator` runs the
`*.local-validator.integration.spec.js` suites against a
`solana-test-validator` (Agave ≥ 4.2, https://docs.anza.xyz/cli/install)
on `SOLANA_LOCAL_RPC_URL` (default `http://127.0.0.1:8899`). No secrets and
no external network — a validator is a single binary with unlimited local
airdrops — and the suites skip when nothing answers on that port. Today it
holds the bare-RPC history path reading a real version 1 (4096-byte)
transaction through the pinned `@solana/web3.js`.

- **`solana-validator.yml`** (PRs + `main` + nightly): the `local-validator`
  job installs a pinned Solana CLI (cached by version), boots a
  `solana-test-validator` on the runner and runs the tier above, so it is
  part of the PR gate. The nightly `mainnet-feature-status` job asks the
  public mainnet RPC whether the v1 transaction feature (SIMD-0296) has
  activated and **fails on purpose when it has** — the cue to revisit the
  `@solana/web3.js` prerelease pin; acknowledge by removing that job.

## Testing policy for contributions

What reviewers (human and AI) check when a PR adds or changes behavior. The deterministic gates catch naming, formatting and regressions; this section is the judgment layer they cannot automate.

### Which layer gets the test

Match the test to the layer that owns the behavior — one focused suite beats a broad end-to-end one:

- **`services`** own business flow, fallback policy and caching decisions → test orchestration: which provider gets called, what happens when it fails, what gets cached under which key. Mock providers/repositories with `jest.mock` at the top of the file.
- **`controllers`** translate HTTP → test input extraction, status codes, and error envelopes (`{ error, error_description }`). Mock the service. Expected upstream 404s (e.g. `chart_not_found`, `info_not_found`) are contract cases and need their own test.
- **`resources`** are the public payload contract → test exact field names and shapes. If you touch a resource, a shape assertion must exist — deployed wallets parse these fields with no compile-time signal.
- **`repositories`/`infrastructure`** → unit-test only real logic (key construction, TTL policy, error mapping). Plumbing that just forwards to a client does not need a unit test.
- **`routes`** rarely need tests; the layer is wiring. Exceptions exist where the wiring IS the contract (e.g. the blockchains-registry spec).

### Hard rules

1. **Unit tests are hermetic.** No network, no Redis, no real `.env`. `jest.mock` axios and `infrastructure/data-source` wherever the module under test can reach them. CI runs `test:unit` with dummy env values — a test that needs a real key is misnamed.
2. **A suite that touches a live service is `*.integration.spec.js`** — enforced by the naming split. If it only needs docker-compose services (Redis), it can join the hermetic set in the PR gate; if it hits a provider, it runs in the nightly and MUST probe first: hit the provider directly (raw axios, not through the code under test) and skip with a logged reason when unreachable or unauthenticated. Never guard with `expect(process.env.X).toBeDefined()` — `jest.setup.js` injects dummies that satisfy it.
3. **A test that cannot fail is worse than no test.** No `typeof x === 'function'` placeholders, no try/catch that accepts both outcomes, no asserting a mock returns the mock, no restating a lookup table. If you cannot make it fail by breaking the code, delete it.
4. **Bug fixes ship with the regression test that fails on the old code.** Same PR, same commit if possible.
5. **Behavior changes to a contract listed in `AGENTS.md` need tests at the contract's layer** plus a consumer check in the sibling frontend repo.

### What NOT to test

Trivial mappers with no branching, config/constant plumbing, framework behavior (Express routing, jest itself), and provider payloads verbatim (that is the nightly's job). Coverage has no numeric gate here on purpose: reviewers judge whether the _new_ behavior is covered, not whether a percentage moved.

### Conventions

- AAA structure (arrange / act / assert), one behavior per test.
- Descriptive names that state the behavior: `returns null when CoinGecko has no quote`, not `test price 2`.
- Timeouts: unit ~5 s default; integration declares its own budget with a comment when it needs more.
- Clean up what you create (open handles fail the suite — `--detectOpenHandles` is on).

## Resources

- [Jest documentation](https://jestjs.io/docs/getting-started)
- [Project architecture](./ARCHITECTURE.md) — Solana provider model
  (Triton only) and stack migration notes.
