# CLI contract: `scripts/check-contracts.mjs`

The interface this feature exposes is a command and the files it judges and writes. No HTTP surface changes (FR-016).

## Commands

| Command                                        | Runs                                       | Writes                                                                                                              | Exit                                                                                                             |
| ---------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `npm run check:contracts`                      | `node scripts/check-contracts.mjs`         | nothing                                                                                                             | `0` and one summary line when there is no finding; `1` and every finding otherwise                               |
| `npm run generate:contracts`                   | `node scripts/check-contracts.mjs --write` | `docs/features/<id>.md` for each contract, `docs/features/README.md`; deletes any other file under `docs/features/` | `0` when written; `1` with the findings when a contract is invalid (nothing is written from an invalid contract) |
| `node --test scripts/check-contracts.test.mjs` | the fixture suite                          | temp folders only                                                                                                   | `node:test` exit code                                                                                            |

Summary line on success (counts come from the run):

```text
contracts: no finding (1 contract, 26 uncovered triggers left)
```

## Exported functions (for the test suite)

| Function                          | Returns                                                                                                                          |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `loadContracts(root)`             | `[{ path, contract }]`, sorted by path; YAML errors become findings                                                              |
| `check(root, chains, lists = {})` | array of finding strings; `lists.uncovered` overrides `UNCOVERED_TRIGGERS` for fixtures                                          |
| `render(root, chains)`            | `Map<relativePath, content>` of every generated file; `chains` gives the route handlers that bound the walk through a controller |
| `UNCOVERED_TRIGGERS`              | the list in data-model.md                                                                                                        |

`check` calls `render` once, with the contracts it already loaded, and compares with the files on disk (FR-010), so one entry point covers every rule; `--write` writes that same rendering. While a contract fails its shape (YAML, keys, `kind`, types), the uncovered list and the generated files are not compared. The command also runs when started through a symlink.

## Finding format (FR-011)

One finding per line block, the same shape as `check-architecture`:

```text
<feature id> <field>: <what disagrees>
  <how to fix>
```

Examples, one per FR-005 / FR-006 / FR-007 / FR-008 / FR-010 rule:

```text
solana-transaction-enrichment trigger: GET /v1/solana-{env}/account/{address}/txs is not a route in src/routes.
  Write the trigger as the route is declared (src/routes), or add the route.
solana-transaction-enrichment files: src/services/solana/providers/index.js does not require src/services/solana/parser/triton-rpc.js.
  List the files in the order a request passes through them; each one requires the next.
solana-transaction-enrichment outsideSystems: src/services/solana/foo.js calls provider profile "jupiter", which the contract does not declare.
  Declare it under outsideSystems (name, profile, settings), or remove the call.
solana-transaction-enrichment outsideSystems: setting TRITON_KEY is not read (process.env.TRITON_KEY) by the code that calls profile "triton".
  Use the name the code reads.
solana-transaction-enrichment outsideSystems: "CoinGecko (token catalog)" is marked through: solana-fungible-token-catalog, and that contract exists.
  Replace the entries marked through: solana-fungible-token-catalog with uses: [solana-fungible-token-catalog].
solana-transaction-enrichment errors: code not_a_code is not produced (assigned or a property value) by the files this feature reaches, src/middlewares/error-handler.js or src/middlewares/rate-limit.js.
  Remove it, or name the code the code produces.
solana-transaction-enrichment summary: holds a value that looks like a URL or a credential.
  Contracts hold setting names only (FR-003).
solana-transaction-enrichment kind: route is not a kind this check knows.
  Kinds: http, job.
solana-transaction-enrichment cache: ttlSecond is not a key of cache.
  Keys: what, where, ttlSeconds, file.
uncovered trigger: GET /v1/thing
  Add a contract for it next to its route. Adding it to UNCOVERED_TRIGGERS needs the owner's agreement.
uncovered trigger: "GET /v1/solana-{env}/account/{address}/stakes" is fixed. Delete it from the list in scripts/check-contracts.mjs.
generated: docs/features/solana-transaction-enrichment.md differs from what the contracts and the code render.
  Run npm run generate:contracts and commit the result. Never edit a generated page by hand.
generated: docs/features/old-feature.md has no contract behind it.
  Run npm run generate:contracts, which deletes it.
```
