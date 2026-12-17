# Review criteria

What a reviewer looks for in a change to this repository, and how the review before a pull request is run. One list serves both readers: the model that `.github/workflows/agent-review.yml` runs on every pull request, and the reviewer an author starts before opening one.

## What to report

Report only these kinds of problem, because they are the ones a script cannot catch here and a wrong merge is costly:

1. Logic written again when it already exists. Before reporting, search the base tree and name the existing function and its path.
2. A behaviour change in transaction building, the availability gate and sanctions screening, request validation, rate limiting or caching of provider answers that the diff does not cover with a test.
3. Any place a provider key, a provider URL that carries a token, a caught error object, a wallet address tied to an IP address, or a request header could reach a log, an error response or analytics. `AGENTS.md` says what may be logged.
4. A test that proves nothing: it asserts on a mock's own return value, was changed to match new behaviour without a reason visible in the diff, or was deleted or skipped.
5. A change to what agents and CI obey (`AGENTS.md`, `CLAUDE.md`, this file, `.claude/`, `.github/`, `.githooks/`, `knip.json`, the ceiling in `scripts/check-duplication.mjs`, the exemptions in the `scripts/check-*.mjs` files and in `architecture.yaml`, `coverageThreshold`, lint configuration) that weakens a rule, raises a ceiling, lowers a floor or adds an exception.
6. A new dependency, or a production dependency whose advisory is ignored instead of fixed.
7. A call to an outside service moved to a place where its limits no longer hold, such as from a request into a scheduled job: a time limit that only counts down inside a request, retries that add up to more than the function's own timeout, or failures counted against the circuit breaker the API uses for the same provider.

Do not report formatting, lint, unused exports, import cycles or duplicated lines: CI measures those. Do not report style preferences or possible improvements.

## The review before a pull request

This section is for the author of a change. The reviewer the workflow runs reads only the section above.

The author of a change has read its reasoning many times and believes it. A reviewer that starts with no context reads only what the change does, so every pull request gets such a review of its final push.

1. Write the contract: the numbered conditions the change must satisfy, with what must stay as it was.
2. Start a reviewer with a clean context. Give it the diff and the contract, never the author's reasoning or claim, and ask it to find what is wrong against the contract. A change to transactions, keys, sanctions, the availability gate or anything a secret passes through gets the strongest model available; any other change can use a smaller one.
3. Open the file behind each finding before acting on it, then give each one a class: fixed, accepted with its reason, or wrong with the context that shows it.
4. After fixes that change behaviour, review again. Three rounds that each find something serious are a verdict on the design: take it to the repository's owner before a fourth.
5. Write the verdict in the pull request description, under the heading the template gives, and bring it up to date after the last round.

A weakness someone could exploit never goes in a pull request, an issue or a commit message of this public repository: it goes in a private security advisory, and the verdict says only that a private finding was handled.

## The verdict

```markdown
## Clean-context review

Reviewer: Claude Sonnet, 2 rounds
Verdict: must-fix found and fixed
Accepted: none
```

`Verdict:` is one of three: `no must-fix`, `must-fix found and fixed`, or `not run` followed by the reason. `Accepted:` lists each finding left as it is, with its reason.

The check `clean-context review verdict` in `.github/workflows/pr-rules.yml` fails a pull request into `staging` whose description lacks the heading or a filled `Verdict:` line. It shows on the pull request; it stops a merge only where the repository's required checks list it (`docs/REPO-SETTINGS.md`).
