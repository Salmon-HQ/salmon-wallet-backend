# Quickstart: proving the architecture blueprint

These commands prove each story, run from the repository root with Node 24 on `PATH`. `$TMPDIR` holds the saved runs; nothing here is committed.

## 0. Save the baseline (before any change)

```sh
npm run -s check:architecture > "$TMPDIR/arch-before.txt" 2>&1; echo "exit=$?" >> "$TMPDIR/arch-before.txt"
npm run -s check:contracts > "$TMPDIR/contracts-before.txt" 2>&1; echo "exit=$?" >> "$TMPDIR/contracts-before.txt"
node --input-type=module -e "
import { createRequire } from 'node:module';
import { check } from './scripts/check-architecture.mjs';
const { BLOCKCHAINS } = createRequire(import.meta.url)('./src/constants/blockchains.js');
console.log(check(process.cwd(), BLOCKCHAINS, { layerDebt: [], clients: [], undocumented: [], elsewhere: [] }).join('\n'));
" > "$TMPDIR/arch-raw-before.txt"
wc -w AGENTS.md CLAUDE.md > "$TMPDIR/words-before.txt"
```

Expected: `architecture: no new finding (15 layer, 7 outbound and 0 undocumented-route entries left to fix)`, exit 0; contracts `no finding (19 contracts, 4 uncovered triggers left)`, exit 0; 23 raw findings (15 `layers:`, 7 `outbound:`, 1 `documented path with no route:`); 8,766 words in total.

## Story 1: same verdict from the blueprint

```sh
node --test scripts/check-architecture.test.mjs
npm run -s check:architecture > "$TMPDIR/arch-after.txt" 2>&1; echo "exit=$?" >> "$TMPDIR/arch-after.txt"
diff "$TMPDIR/arch-before.txt" "$TMPDIR/arch-after.txt"
node --input-type=module -e "
import { createRequire } from 'node:module';
import { check, loadBlueprint } from './scripts/check-architecture.mjs';
const { BLOCKCHAINS } = createRequire(import.meta.url)('./src/constants/blockchains.js');
const loaded = loadBlueprint(process.cwd());
for (const rule of loaded.blueprint.rules) rule.exceptions = [];
console.log(check(process.cwd(), BLOCKCHAINS, loaded).join('\n'));
" > "$TMPDIR/arch-raw-after.txt"
diff "$TMPDIR/arch-raw-before.txt" "$TMPDIR/arch-raw-after.txt" && echo SAME-FINDINGS
```

Pass: the first `diff` shows only the summary line, now `architecture: no new finding (15 layers, 7 outbound, 0 undocumented route and 1 documented path with no route entries left to fix)`, and `exit=0` on both sides; the second prints nothing. The raw run calls `check` only (no page comparison) with every list emptied, so no "is fixed" line appears; the other text allowed to change (the list file in an "is fixed" line) is asserted by the fixture test for a fixed entry.

No rule data left in the script (FR-005, SC-001): the fixture suite builds every tree from a fixture blueprint (one with areas named `alpha` and `beta`), and this grep prints only the accepted remainder:

```sh
grep -nE "'(routes|controllers|services|repositories|infrastructure|resources|constants|__tests__|__mocks__)'|\.spec\.js|axios|createUmi|Connection|fetch\(|providerCall|/v1/events|-> src/" scripts/check-architecture.mjs
```

Accepted remainder, the inputs of the two route finders: `path.join(src, 'routes', chain, 'index.js')` in `routeTable`, and `path.join(root, 'src', 'constants', 'blockchains.js')` in the CLI block. Also kept, not matched by the grep: `src/index.js` and `docs/openapi.yaml` as route sources, `/v1/${chain}-{env}` as the chain mount prefix, and the `require(...)` expression of the `imports` finder.

## Story 1, scenario 4: contract check unchanged

```sh
node --test scripts/check-contracts.test.mjs
npm run -s check:contracts > "$TMPDIR/contracts-after.txt" 2>&1; echo "exit=$?" >> "$TMPDIR/contracts-after.txt"
diff "$TMPDIR/contracts-before.txt" "$TMPDIR/contracts-after.txt" && echo SAME-CONTRACTS
git diff --stat 019e7c3 -- scripts/check-contracts.test.mjs   # only the fixture blueprint and two new tests
```

## Story 2: the generated page cannot drift

```sh
npm run -s generate:architecture && git diff --exit-code docs/ARCHITECTURE-RULES.md && echo DETERMINISTIC
printf '\nhand edit\n' >> docs/ARCHITECTURE-RULES.md; npm run -s check:architecture; echo "exit=$?"   # 1, names the file and the command
git checkout docs/ARCHITECTURE-RULES.md
```

Then change one `purpose` in `architecture.yaml` without regenerating: `check:architecture` exits 1 naming `docs/ARCHITECTURE-RULES.md` and `npm run generate:architecture`; revert. The fixture suite covers a missing, a stale and a hand-edited page, two renders being equal, and `--write` writing while a code finding exists (SC-003).

## Story 3 and 4: prose tells the truth, always-loaded text does not grow

```sh
ls src/network-capabilities/*.js | wc -l             # 5, and the guide names five, not identical
ls src/utils/*.js                                    # the two helpers the guide lists
grep -n "Main flow" AGENTS.md docs/ARCHITECTURE.md   # no hand-written order left: each is a pointer
wc -w AGENTS.md CLAUDE.md                            # total at most 8,766
```

## Full local gate

```sh
npm run lint:check && npm run format:check && npm run test:unit \
  && npm run check:duplication \
  && node --test scripts/check-architecture.test.mjs scripts/check-contracts.test.mjs \
  && npm run check:architecture && npm run check:contracts \
  && npm run check:dead-code && npm run check:cycles
time npm run -s check:architecture   # under 5 s (SC-006)
```

What protects the scripts is the two fixture suites, ESLint, the duplication ceiling and knip's unused-file pass; `check:cycles` and the unused-export pass do not read `scripts/` and run here only because the gate runs them for `src/`.
