# Contract: commands, exports and output

The interface this feature exposes is a command line and the functions `scripts/check-architecture.mjs` exports to `scripts/check-contracts.mjs` and to the two fixture suites.

## Commands

| npm script                      | Runs                                                | Exit                                                                                                                                              |
| ------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check:architecture`    | `node scripts/check-architecture.mjs` (unchanged)   | 0 when no finding; 1 with the findings on stderr. Blueprint findings alone when the blueprint is invalid; else rule findings, then page findings. |
| `npm run generate:architecture` | `node scripts/check-architecture.mjs --write` (new) | 0 after writing `docs/ARCHITECTURE-RULES.md`, whatever the code findings; 1 and nothing written when the blueprint has a finding.                 |

Clean output of `check:architecture`: every rule by its `label` with its exception count, in blueprint order, joined with `, ` and a last `and` (one rule: no `and`). On the current tree:

```text
architecture: no new finding (15 layers, 7 outbound, 0 undocumented route and 1 documented path with no route entries left to fix)
```

This line is the second difference FR-006 allows; nothing parses it (research.md, run 15).

Failing output, unchanged: the findings joined by newlines, then `\narchitecture: <n> finding(s).`. `--write` with blueprint findings prints them and `\narchitecture: <n> finding(s), nothing written.`; on success it prints `architecture: wrote docs/ARCHITECTURE-RULES.md.`.

The CI step "Architecture rules" (`.github/workflows/ci.yml`) and `.githooks/pre-commit` keep their commands; only the CI step comment changes to name `architecture.yaml` (FR-013).

## Exports of `scripts/check-architecture.mjs`

| Export                                                                                                                                                      | Status                                                                         | Used by                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `loadBlueprint(root, { tree = true } = {})` → `{ blueprint, errors }`                                                                                       | new                                                                            | CLI, `check` default, contract check (`tree: false`), fixtures                                  |
| `check(root, chains, loaded = loadBlueprint(root))` → findings                                                                                              | changed: third argument is a loaded blueprint instead of `lists`; judging only | CLI, architecture fixtures, raw-findings proof                                                  |
| `freshness(root, blueprint)` → findings                                                                                                                     | new                                                                            | CLI, architecture fixtures                                                                      |
| `renderRules(blueprint)` → page text                                                                                                                        | new                                                                            | `freshness`, CLI `--write`, fixtures (determinism)                                              |
| `textTest(rule)` → `(text) => boolean`                                                                                                                      | new, replaces `opensBareClient`                                                | the `text` finder, contract check                                                               |
| `resolveModule(from, request, extensions)`                                                                                                                  | changed: extensions are an argument (the blueprint's `files.extensions`)       | `imports` finder, `routeTable`, contract check                                                  |
| `generatedFindings(root, rendered, command, source)` → findings                                                                                             | split out of the contract check (see below)                                    | `freshness`, contract check                                                                     |
| `finding(id, field, what, fix)`, `isMapping(value)`, `isText(value)`, `readYaml(root, file)` → `{ data }` or `{ error }`                                    | moved from the contract check (`readYaml` extracted from `loadContracts`)      | blueprint validation, contract check                                                            |
| `againstList(found, known, label, fix, listFile)`                                                                                                           | changed only in `listFile`, now required (no default naming the script)        | `check` (passes `rule.fix`), contract check                                                     |
| `routeTable(root, chains, extensions)`                                                                                                                      | changed: passes `extensions` to `resolveModule`                                | `undocumentedRoutes`, `pathsWithNoRoute`, contract check                                        |
| `documentedRoutes`, `shape`                                                                                                                                 | unchanged                                                                      | contract check                                                                                  |
| `KNOWN_LAYER_DEBT`, `KNOWN_DIRECT_CLIENTS`, `KNOWN_UNDOCUMENTED_ROUTES`, `SERVED_ELSEWHERE`, `opensBareClient`, `layerEdges`, `directClients`, `codeRoutes` | removed or made private                                                        | no file outside the script names them except `opensBareClient` (contract check, replaced below) |

## Changes to `scripts/check-contracts.mjs`

- imports `finding`, `isMapping`, `isText`, `readYaml`, `generatedFindings` (as `sharedGeneratedFindings`), `loadBlueprint`, `textTest`; deletes its own `finding`, `isMapping`, `isText`; keeps `STRING_OR_COMMENT` and `stripComments`, which version 1 of the architecture check does not use (research.md R10); stops importing `opensBareClient`;
- `loadContracts` maps each file through `readYaml`;
- `repoOf(root, chains)` calls `loadBlueprint(root, { tree: false })` (shape only, so its fixtures need no folders for the blueprint's sake) and throws `new Error(errors.join('\n'))` when it has findings (the command line, with or without `--write`, catches an error whose message starts with `architecture.yaml `, prints the message alone on stderr and exits 1; any other error is thrown on); it then requires a rule with id `outbound` and `kind: text`, else throws `architecture.yaml rules: the contract check needs a rule with id outbound and kind text.\n  It reads the outbound client patterns from it.`; it sets `repo.opensBareClient = textTest(rule)`;
- `contextOf(root, repo, contract)` takes `repo` instead of `repo.routes` and carries `opensBareClient`; its two call sites (`run`, `render`) pass `repo`; the two readers (`systemFindings`, `page`) call `context.opensBareClient(source)`;
- a constant `EXTENSIONS = ['.js']` of the contract check is passed to `resolveModule` (in `resolved`) and to `routeTable` (in `repoOf`), because the contract check reads only CommonJS `.js` requires with its own expressions;
- `generatedFindings` is split. Today it is the contract check's private `generatedFindings(root, rendered)`, where `rendered` is a `Map` from repository-relative file to page text, with three branches: a missing page, a page that differs (`differs from what the contracts and the code render`), and a page under `docs/features/` with no contract. The first two move to the shared `generatedFindings(root, rendered, command, source)`, which prints `Run <command> and commit the result.` and `differs from what <source>.`, where `source` is the whole verb phrase; the contract check's `generatedFindings(root, rendered)` returns `sharedGeneratedFindings(root, rendered, 'npm run generate:contracts', 'the contracts and the code render')` followed by its orphan-page findings, so every message and their order stay byte-identical. The architecture check's `freshness` passes `new Map([[PAGE, renderRules(blueprint)]])` with `PAGE = 'docs/ARCHITECTURE-RULES.md'`, `'npm run generate:architecture'` and `'architecture.yaml renders'`, so its message reads `differs from what architecture.yaml renders.`;
- its `againstList` call already passes its own list file.

## Change to `scripts/check-contracts.test.mjs`

`repo()` writes a fixture `architecture.yaml` through the existing `write` (an object, dumped as YAML): `files` as the real one, `areas: {}`, `outside: []`, and one `text` rule with id `outbound` holding the three patterns the suite exercises (`require('axios')`, `fetch(`, `providerCall(`). Two new tests, each writing the bad blueprint with `write` after `repo()` returns (because `repo()` renders the pages, which loads the blueprint): a malformed blueprint makes `check` throw with a message naming `architecture.yaml`; a blueprint whose `outbound` rule has another kind throws the message above. No other test changes.
