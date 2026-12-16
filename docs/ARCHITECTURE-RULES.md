# Architecture rules

This page is generated from `architecture.yaml` by `npm run generate:architecture`. Never edit it by hand: `npm run check:architecture` fails when it differs.

## Areas

| Area | Folder | Purpose |
| --- | --- | --- |
| `routes` | `src/routes` | wires paths and middlewares |
| `controllers` | `src/controllers` | translates HTTP input/output |
| `services` | `src/services` | owns business flow and orchestration |
| `repositories` | `src/repositories` | talks to data sources or external providers |
| `infrastructure` | `src/infrastructure` | holds the shared technical clients for data sources and external providers |
| `resources` | `src/resources` | shapes public API payloads |
| `constants` | `src/constants` | holds shared static data |

A file belongs to every area whose folder holds it.

## Folders outside the areas

| Folder | Reason |
| --- | --- |
| `src/analytics` | the analytics ingest, a Lambda function of its own beside the API |
| `src/availability` | decides per request where a capability is offered; used by middlewares and controllers |
| `src/jobs` | scheduled functions, entry points of their own beside the API |
| `src/middlewares` | run before controllers on the routes that mount them |
| `src/network-capabilities` | one configuration file per stage, read by a service |
| `src/utils` | small helpers several folders use |

No `imports` rule applies inside them, and a new folder under a root must join one of the two tables unless its name is listed under skipped folders below.

## Files the rules read

Every rule reads each file under a root whose name ends with an extension, except inside a skipped folder or with a skipped ending.

- Roots: `src`
- Extensions: `.js`
- Skipped folders: `__tests__`, `__mocks__`
- Skipped endings: `.spec.js`

## Rules

Each list is checked both ways: a new item fails, and an entry the code no longer has fails until it is deleted. Adding an entry needs the owner's agreement in the pull request.

### layers

A file never requires a layer above its own, a resource or a constant never requires the flow, and a controller reaches data sources through a service.

Fix: A file never requires a layer above its own. Move the logic down, or pass the value in from the caller.

Flow: `routes` → `controllers` → `services` → `repositories` / `infrastructure`. A step never requires an earlier step, and may require a later one unless the table below bans it.

Side areas, outside the flow: `resources`, `constants`.

| Area | May not require |
| --- | --- |
| `controllers` | `routes`, `repositories`, `infrastructure` |
| `services` | `routes`, `controllers` |
| `repositories` | `routes`, `controllers`, `services` |
| `infrastructure` | `routes`, `controllers`, `services` |
| `resources` | `routes`, `controllers`, `services`, `repositories`, `infrastructure` |
| `constants` | `routes`, `controllers`, `services`, `repositories`, `infrastructure`, `resources` |

Any other area may be required.

Exceptions (15): Requires that break the rule today.

- `src/constants/networks.js -> src/infrastructure/triton-client.js`
- `src/controllers/shared/info-controller.js -> src/repositories/data-source.js`
- `src/controllers/solana/solana-account-controller.js -> src/infrastructure/cache/transaction-history-cache.js`
- `src/controllers/solana/solana-skr-controller.js -> src/infrastructure/cache/cache-helper.js`
- `src/repositories/solana/nft-metadata-repository.js -> src/services/shared/dapp-url-guard.js`
- `src/repositories/solana/solana-nft-repository.js -> src/services/solana/providers/index.js`
- `src/resources/bitcoin/bitcoin-transaction-resource.js -> src/services/shared/trustwallet-service.js`
- `src/resources/shared/resource-includes.js -> src/services/shared/scam-service.js`
- `src/resources/shared/resource-includes.js -> src/services/shared/trustwallet-service.js`
- `src/resources/solana/helius-transaction-resource.js -> src/services/solana/nft-image-override-service.js`
- `src/resources/solana/solana-nft-resource.js -> src/services/solana/nft-image-override-service.js`
- `src/resources/solana/solana-nft-resource.js -> src/services/solana/nft-spam-detector.js`
- `src/resources/solana/solana-swap-build-resource.js -> src/services/shared/coingecko-service.js`
- `src/resources/solana/solana-swap-build-resource.js -> src/services/solana/solana-ft-service.js`
- `src/resources/solana/solana-transaction-resource.js -> src/services/solana/nft-image-override-service.js`

### outbound

A file that opens a network client (axios, fetch, a Solana Connection, Umi) also goes through `providerCall` or `createBudgetedConnection`, which carry the budget, the breaker, the rate limit and the metrics.

Fix: This file opens a network client outside providerCall. Wrap the call in providerCall (src/infrastructure/providers/provider-client.js) with a profile from profiles.js.

A file breaks the rule when it matches any of:

- `require\(\s*['"]axios['"]\s*\)`
- `\bnew Connection\(`
- `\bcreateUmi\(`
- `\bfetch\(`

unless it also matches:

- `\bproviderCall\(`
- `\bcreateBudgetedConnection\(`

Exceptions (7): Files that open a network client outside providerCall today.

- `src/analytics/sink.js`
- `src/jobs/handler.js`
- `src/repositories/solana/nft-metadata-repository.js`
- `src/services/shared/scam-service.js`
- `src/services/shared/trustwallet-service.js`
- `src/services/solana/burn-service.js`
- `src/services/solana/nft-transfer-service.js`

### undocumented route

Every route in `src/routes` is a path in `docs/openapi.yaml`.

Fix: Add the path to docs/openapi.yaml: it is the public description the website publishes.

Found by the script's `undocumentedRoutes` finder.

Exceptions (0): Routes with no path in docs/openapi.yaml yet.

None.

### documented path with no route

Every path in `docs/openapi.yaml` is a route in `src/routes`.

Fix: docs/openapi.yaml describes a path src/routes does not serve. Remove it, or fix the path.

Found by the script's `pathsWithNoRoute` finder.

Exceptions (1): Paths in docs/openapi.yaml served by another Lambda function (the analytics ingest, `src/analytics/handler.js`), which `src/routes` does not mount.

- `POST /v1/events`
