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

Exceptions (0): Requires that break the rule today.

None.

Allowed by design (2): the rule's finder reports these and they stay.

- `src/resources/shared/resource-includes.js -> src/services/shared/scam-service.js`: Side-loading. This one file fetches a related value (here, the scam address list) only when the caller asks for it with include, so every other resource stays free of services.
- `src/resources/shared/resource-includes.js -> src/services/shared/trustwallet-service.js`: Side-loading, as above, for the token logo list.

### name

A file whose name ends in `-router`, `-controller`, `-service`, `-repository` or `-resource` lives in the area that ending names, and every file in routes, controllers and repositories carries its area's ending, an `index` file aside. Services and resources also hold helpers, named for what they do.

Fix: Rename the file so its ending names its area, or move it to the area its ending names.

A file's name is its file name without the extension. A name that carries an area's ending lives in that area. Where the last column says yes, every file of the area carries it.

| Area | File names end in | Every file |
| --- | --- | --- |
| `routes` | `-router` | yes |
| `controllers` | `-controller` | yes |
| `services` | `-service` | no |
| `repositories` | `-repository` | yes |
| `resources` | `-resource` | no |

Names that need no ending where every file carries one: `index`.

Exceptions (0): Files named another way today.

None.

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

Exceptions (0): Files that open a network client outside providerCall today.

None.

Allowed by design (2): the rule's finder reports these and they stay.

- `src/analytics/sink.js`: The analytics ingest is a function of its own with no Redis, so a burst of events cannot take capacity from the API; the provider client keeps its breaker and its rate limit in Redis. The call to Google has its own 5 s limit, is best-effort, and the function runs at most 20 at a time.
- `src/repositories/solana/nft-metadata-repository.js`: Each NFT names its own host, so there is no provider quota to share or to protect, and a page reads up to 100 documents; the provider client would add a Redis command to each. The fetch has its own bounds, 3 s per document, 8 at a time, 8 s per listing, and a failure is remembered for an hour.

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
