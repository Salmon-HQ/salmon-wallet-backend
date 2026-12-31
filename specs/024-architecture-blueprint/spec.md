# Feature Specification: Architecture blueprint, version 1

**Feature Branch**: `feat/024-architecture-blueprint`

**Created**: 2026-12-16

**Status**: Draft

**Input**: User description: "Architecture blueprint, version 1. One blueprint per repository is the single source of the structural rules: the checks read their rules from it, and the human-readable description of the layers is generated from it, so nobody edits that description by hand and CI fails when it is out of date. Same pattern as feature contracts (spec 023). Version 1 changes no behaviour and adds no new rule: `npm run check:architecture` reports exactly what it reports today, the frozen debt lists hold the same entries, and the false statements in the hand-written structure text are gone."

## Why

The repository's structural rules live in two places that nothing keeps in step:

- prose: root `AGENTS.md` ("Repo shape", "Placement rules", "Tooling"), `docs/ARCHITECTURE.md` and 33 nested `src/**/AGENTS.md` files;
- rule data hard-coded in `scripts/check-architecture.mjs`: the forbidden-require table between layers, the frozen debt lists (15 layer entries, 7 direct-client entries), the undocumented-route list, the paths served by another function, and the patterns that recognise an outbound network client.

No check reads the prose, and it already disagrees with the code and with itself:

- `src/network-capabilities/AGENTS.md` says four stage files are byte-identical; the folder holds five and all five differ;
- `src/utils/AGENTS.md` says the folder is empty; it holds two address helpers;
- `docs/ARCHITECTURE.md` ("Main flow") places `resources` at the bottom of the flow, below data access, while root `AGENTS.md` and the check treat `resources` as a side layer that never requires the flow.

Prior art this feature follows rather than replaces: feature contracts (`*.contract.yaml` → `scripts/check-contracts.mjs` → generated `docs/features/`, spec 023): one declarative source, a check that judges the code against it, a generated page that CI keeps fresh. An agent may edit the blueprint; only a machine (CI) judges whether code and generated text agree with it.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - One source for the structure rules, same verdict as today (Priority: P1)

A maintainer moves every structural rule and every frozen debt entry out of the check script into one blueprint file. The architecture check reads its rules from the blueprint and reaches the same verdict on the same code: the same findings, the same entries left to fix, the same exit status.

**Why this priority**: it is the single-source property itself; without it the generated description in Story 2 would describe a copy of the rules rather than the rules.

**Independent Test**: record the check's output on the current tree, apply the change, run it again; the findings and counts are identical. Run the check's fixture suite; it passes. Search the check script for rule data (layer names, debt entries, route keys, client patterns); none is left.

**Acceptance Scenarios**:

1. **Given** the current tree, **When** the architecture check runs before and after the change, **Then** both runs report no new finding and exit 0, with the same entries left to fix: 15 for the layer rule, 7 for the outbound rule and 0 undocumented routes.
2. **Given** a fixture tree with a new layer violation, a new bare network client, an undocumented route and a fixed debt entry, **When** the check runs, **Then** each finding carries the same rule label and the same item as before the change, and the "fixed, delete it" message names the blueprint file as the place to delete the entry.
3. **Given** a blueprint whose debt entry is removed while the code still breaks the rule, **When** the check runs, **Then** it fails on that entry exactly as it does today when an entry is removed from the script.
4. **Given** the feature-contracts check, which reuses the architecture check's route table and outbound-client recognition, **When** it runs after the change, **Then** its result on the current tree is unchanged.

---

### User Story 2 - A generated layer description that cannot drift (Priority: P1)

A reader (a coding agent on a small model, a partner's agent, or a human reviewer) opens one short generated description of the layers: what each layer is for, which layers it may not require, the side layers, and the frozen exceptions with a count per rule. A contributor who changes the blueprint and forgets to regenerate gets a CI failure that names the stale file and the one command that rebuilds it; a hand edit of the generated text fails the same way.

**Why this priority**: without it the description stays a hand-written copy, which is the problem being solved, and the order mismatch in `docs/ARCHITECTURE.md` comes back.

**Independent Test**: change one rule in the blueprint without regenerating; the check fails on staleness. Regenerate; it passes. Edit the generated text by hand; it fails. Generate twice; the output is byte-identical.

**Acceptance Scenarios**:

1. **Given** a blueprint edit without regeneration, **When** CI or the pre-commit hook runs, **Then** it fails naming the stale file and the command to run.
2. **Given** two generator runs on the same blueprint, **When** their outputs are compared, **Then** they are byte-identical (no dates, no machine paths, stable ordering).
3. **Given** the generated description, **When** a reader asks "may a resource require a service?", **Then** the description answers no, names the rule's source as the blueprint, and lists the frozen exceptions that do so today.
4. **Given** root `AGENTS.md`, `docs/ARCHITECTURE.md` and the generated description, **When** a reader compares the layer order in each, **Then** none states an order different from the blueprint: the hand-written order is replaced by the generated text or by a pointer to it.

---

### User Story 3 - The structure prose tells the truth (Priority: P2)

A reader of the nested folder guides finds no statement the code contradicts among the three known false statements, and finds the layer rules in one place instead of restated per folder.

**Why this priority**: it removes the known wrong answers; it depends on Story 2 for the place the rules point to.

**Independent Test**: read `src/network-capabilities/AGENTS.md`, `src/utils/AGENTS.md` and the layer section of `docs/ARCHITECTURE.md`; each matches the tree.

**Acceptance Scenarios**:

1. **Given** the network-capabilities folder guide, **When** read against the folder, **Then** it names five stage files and does not claim they are identical.
2. **Given** the utils folder guide, **When** read against the folder, **Then** it lists the two address helpers.
3. **Given** a nested folder guide that restates a layer rule, **When** the change lands, **Then** the restated rule is replaced by hand with a pointer to the generated description; version 1 generates no per-folder block and no check reads the nested guides.

---

### User Story 4 - A short place for agents to find the rules (Priority: P3)

A coding agent that loads root `AGENTS.md` finds one pointer to the blueprint and its generated description, and reads the full rules only when it is about to place code or add a `require` across folders.

**Why this priority**: the always-loaded instruction text is paid on every session; the gain is small per session but constant.

**Independent Test**: measure root `AGENTS.md` and `CLAUDE.md` before and after; they do not grow, and "Repo shape" and "Tooling" point to the generated description.

**Acceptance Scenarios**:

1. **Given** root `AGENTS.md` after the change, **When** its size is measured, **Then** it is not larger than before (8,705 words today) and its "Tooling" line for the architecture check names the blueprint, not the script, as the place the lists live.

### Edge Cases

- An empty rule list (the undocumented-route list is empty today): the blueprint holds it as an empty list and the check treats it as today.
- The route served by another function (`POST /v1/events`): it stays an exception in the blueprint, with its reason, and the check behaves as today.
- A blueprint that cannot be read (malformed, unknown format version, an area whose path is not a folder the rules cover, a duplicated debt entry, a client pattern that does not compile): the check fails with a message naming the blueprint, the field and the fix, before judging any code.
- A debt entry added to the blueprint: the check accepts it as it accepts a new script entry today; adding to a list still needs the owner's agreement in the pull request, and the generated description shows the new count, so the growth is visible in the diff.
- Rule data written back into the check script (a constant list beside the blueprint): caught by the check's own fixture suite, which builds fixture trees whose rules come only from a fixture blueprint.
- Prose outside the structure docs that mentions the check (README tooling line, CI step comment): it names the blueprint where it names the lists, and otherwise stays as is.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The repository has exactly one blueprint file at a fixed, documented path; it is declarative data that a non-programmer can read and the check reads without running repository code.
- **FR-002**: The blueprint carries a format version (`1`); the check refuses a version it does not know.
- **FR-003**: The blueprint holds every structural rule the architecture check applies today: the areas (named folders, here the layers) with their purpose, the order of the request flow, the bans between areas, the outbound-client and wrapped-call patterns, the files the rules cover (roots, extensions, skipped names), and, per rule, its plain-language statement and the fix message the check prints.
- **FR-003a**: Rules are a list, and each rule names its kind: `imports` (what a file in one area may not require), `text` (text a file may not contain unless a condition holds), or `custom` (a finder that lives in the script, such as routes against the public API description). A later rule of an existing kind is added as data only, with no change to the format or to the script. The format grows by optional fields without a new version: a key the format does not have is refused, and the version changes only when an existing field changes meaning. This is how the same format later describes a repository made of packages and apps, where an area is a package and a ban names a module instead of a folder; version 1 holds only the fields this repository uses.
- **FR-003b**: The flow order is enforced, never only described: the bans "a later step never requires an earlier one" are derived from the declared flow, so the order shown in the generated description cannot disagree with what the check applies.
- **FR-004**: The blueprint holds every frozen exception list the check uses today, with the same entries: layer debt (15), direct clients (7), undocumented routes (0), and paths served by another function (1).
- **FR-005**: The architecture check holds no rule data: no layer name, debt entry, route key, client pattern or file scope is written in the script; it reads them all from the blueprint. What stays in the script is one finder per rule kind and the custom finders (where routes are read from and how a route key is built).
- **FR-006**: On the current tree the check reports the same findings (rule label and item), the same summary counts and the same exit status as before the change; two differences are allowed: a "delete it from the list" message names the blueprint instead of the script, and the one-line summary of a clean run lists every rule by its label with its count (so it also shows the 1 documented path with no route), because the wording of that line comes from the blueprint and nothing reads it by machine.
- **FR-007**: The feature-contracts check keeps its current result on the current tree; the route table and outbound-client recognition it reuses come from the same blueprint.
- **FR-008**: The check refuses a malformed blueprint (unreadable, unknown version, an area whose path is not a folder the rules cover, a duplicated entry, a pattern that does not compile, a pattern that is not text, a pattern without one example it matches and one it does not, a folder directly under a covered root (here `src/`) that is neither inside an area nor listed as outside the areas with its reason, a folder listed as outside the areas that no longer exists, a key the format does not have) with a message naming the field and the fix. Patterns are tested one by one, never joined.
- **FR-009**: A generator renders the human-readable layer description from the blueprint: purpose of each layer, the layers it may not require, the side layers, each rule's statement, and each frozen list with its count and entries.
- **FR-010**: Generation is deterministic: the same blueprint yields byte-identical output (no dates, no machine paths, stable order).
- **FR-011**: The generated description is a standalone generated page under `docs/` (a whole file, like `docs/features/`) that `docs/ARCHITECTURE.md` and root `AGENTS.md` point to; it replaces the hand-written "Main flow" layer order and is marked as generated, with the command that rebuilds it.
- **FR-012**: The check regenerates the description in memory and fails when the committed text differs or is missing, naming the file and the command that regenerates it.
- **FR-013**: The freshness check runs in the CI pull-request gate and in the local pre-commit hook, inside the existing architecture step and hook line.
- **FR-014**: The three false statements are removed: the network-capabilities guide matches its five stage files, the utils guide lists its two helpers, and no hand-written layer order disagrees with the blueprint.
- **FR-015**: Root `AGENTS.md` "Repo shape" and "Tooling" point to the blueprint and the generated description; root `AGENTS.md` and `CLAUDE.md` do not grow.
- **FR-016**: The check's fixture suite builds its fixture trees from fixture blueprints, covers every rule and every malformed-blueprint case of FR-008, and covers a stale and a hand-edited description.
- **FR-017**: No change in API behaviour and no new structural rule: no source file under `src/` changes except the nested guides named in FR-014 and User Story 3, and no finding appears that the current check does not produce.
- **FR-018**: The work follows the repository's tooling conventions: exported pure functions with a `node:test` suite, the existing `check:architecture` npm script, a generate npm script beside it, and the README and AGENTS.md tooling lines updated.

### Key Entities

- **Blueprint**: the repository's one declaration of its structure: layers, forbidden requires, outbound-client patterns, rule statements, frozen exception lists; written by a person or an agent, judged by the check.
- **Frozen exception list**: places that break a rule today; only shrinks, now held in the blueprint.
- **Generated layer description**: the human-readable rendering of the blueprint; never edited by hand.
- **Folder guide**: a nested `src/**/AGENTS.md`; holds folder-level detail, not a copy of the layer rules.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: One file holds the structure rules: rule data in the check script goes from 7 hard-coded constants (the forbidden table, four exception lists, two client patterns) plus four inline fix messages to 0.
- **SC-002**: The check's output on the current tree before and after the change is identical in findings and counts (15 layer, 7 outbound, 0 undocumented-route entries), compared with a saved run.
- **SC-003**: A stale or hand-edited generated description fails CI and the pre-commit hook in 100% of fixture cases, and two generator runs produce byte-identical output.
- **SC-004**: The three known false statements are gone, and the layer order agrees across root `AGENTS.md`, `docs/ARCHITECTURE.md` and the generated description.
- **SC-005**: Root `AGENTS.md` plus `CLAUDE.md` stay at or below 8,766 words.
- **SC-006**: The architecture and feature-contracts fixture suites and the API's unit suites pass unchanged in behaviour; the check plus generation runs in under 5 seconds on a developer machine, so it stays in the pre-commit hook.
- **SC-007**: A reader can answer "which layers may this folder require, and which files break that today?" from the generated description alone.
- **SC-008**: The format is tried on both repositories before it is fixed: a prototype outside the repository, reading files in this format, reproduces today's lists here (15 and 7 entries); with three optional fields added (a ban on a module, an exemption by file ending, folders where a text is allowed) and a finder that reads `import` statements, it reproduces the frontend repository's two text-rule lists (2 and 2 entries) and reports no break of its package table once imports written inside comments are ignored.

## Assumptions

- The blueprint uses the same declarative format family as feature contracts (YAML read with the installed js-yaml), so no new dependency is added and readers already know the shape.
- One blueprint per repository; the frontend's blueprint is a later spec in that repository.
- Fix messages and labels move into the blueprint word for word in version 1, so the check's messages stay the same; rule statements and the one-line description of each exception list are written for the generated description where the script has no sentence to move. Rewording a message is a later change.
- The generated description replaces the hand-written layer text rather than adding a third copy; text that keeps folder-level detail (the per-chain mount loop, plug-points for new chains) stays hand-written in `docs/ARCHITECTURE.md`.
- Adding to a frozen list keeps needing the owner's agreement in review, as today; version 1 adds no enforcement for it.
- Out of scope for version 1, each a later spec: new rules (chain-slice isolation, rules for routes, middlewares and jobs, file placement, size and complexity limits, error-envelope shape, logging), paying down the frozen debt, and the frontend repository.
