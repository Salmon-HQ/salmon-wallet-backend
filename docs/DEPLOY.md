# Deploy

## Model

Prod deploys are tag-triggered: push a git tag `prod/vX.Y.Z` from `main`. A scheduled run on the 2nd of every month redeploys the newest `prod/v*` tag as it is (see [The monthly country database](#the-monthly-country-database)).

`.github/workflows/deploy.yml` runs three jobs:

- **`target`** — picks the tag to ship: the pushed one, or on the scheduled run the newest `prod/v*` by version. Both jobs below check out that tag.
- **`verify`** — no AWS credentials. `npm ci`, the same `format:check` + `lint:check` gate as `ci.yml`, `test:unit`, and a `serverless print --stage local` sanity check with the `SERVERLESS_ACCESS_KEY` secret (proves the config resolves without needing AWS/SSM before we trust the same file with the prod stage).
- **`deploy`** (`needs: [target, verify]`) — first runs `node scripts/refresh-geo-data.mjs` (downloads and checks the month's DB-IP country database, before the job holds any AWS credentials; a download or check failure fails the deploy), then assumes the `GithubActionsRole` via GitHub OIDC as the `production` environment (`production-refresh` on the monthly run; `aws-actions/configure-aws-credentials`; `docs/REPO-SETTINGS.md`, section 6), runs `npm run serverless:deploy` (`serverless deploy --stage prod`), runs `refreshSanctionsJob` once, then smokes `GET /health` on the stack's execute-api URL (read from `serverless info --verbose`, not CloudFront, whose cache could mask a broken deploy) and fails when `GET /status` reports no `countryDatabase`, since Swap is then closed. A red smoke step only alerts — nothing rolls back on its own.

Rollback is a human step, run locally with prod credentials:

```bash
npx serverless deploy list --stage prod          # timestamps of stored artifacts
npx serverless rollback --stage prod --timestamp <t>
```

Each artifact carries the country database of the deploy that built it. That database is DB-IP's edition of the 1st of the month the artifact was deployed in (of the month before, for a deploy early on the 1st), so check the target's timestamp before rolling back: once its database is more than 45 days old, prod places nobody and Swap closes everywhere. After a rollback the monthly run refuses to redeploy, so that it never undoes one: prod then keeps the restored artifact's country database until a new release is tagged and approved, and Swap closes 45 days after that database's date. Never roll back to an artifact older than 0.26.0 without the owner: those place a caller whose country is unknown as unrestricted and carry a looser built-in table. Never roll back past the release that adds the Lambda role's permissions boundary either ([CI IAM permissions](#rollout-order)): the rollback would strip the boundary and every later CI deploy would fail. After a rollback the newest `prod/v*` tag is still the release that was rolled back, and the monthly run on the 2nd redeploys it; before the 2nd, push a fix as a new tag or delete the bad tag so the newest one is the release now running.

`concurrency: deploy-prod` (`cancel-in-progress: false`) prevents two tags pushed close together from deploying in parallel.

Three stages exist: `local` (dev, no AWS), `prod` (tag-triggered deploy), and `staging`.

`staging` is a mirror of `prod` for testing a branch before it ships: stack `gol-salmon-api-staging`, params under `/salmon-api/staging/*`, capabilities in `network-capabilities-staging.js` (the Powerups under test are on there and off in prod). It is deployed from the `staging` branch by the `Deploy staging` workflow (`.github/workflows/deploy-staging.yml`), started by hand:

```bash
gh workflow run deploy-staging.yml --ref staging
```

The workflow assumes `GithubActionsStagingRole` as the `staging` environment, which admits the `staging` branch only (`docs/REPO-SETTINGS.md`, section 6). The role reaches the staging stack, its API, its schedules and the `/salmon-api/staging/*` params, and nothing of prod. Like the prod deploy, a `bundle` job without the role installs and downloads everything, and the `deploy` job takes the code from git, unpacks the packages and deploys.

A deploy from a machine is the fallback when the workflow cannot run, and needs administrator credentials:

```bash
eval "$(aws configure export-credentials --profile <admin profile> --format env)"
npm run serverless:deploy:staging
```

Name the administrator profile explicitly. A machine's default AWS profile is best kept read-only, so that a tool picking up ambient credentials cannot write to the account: `serverless package`, for one, creates a bucket when it finds credentials and no stack.

Both paths first run `node scripts/refresh-geo-data.mjs`, so staging ships the month's DB-IP country database like prod; a failed download stops it before anything is deployed. Staging holds to the same 45-day limit as prod: a staging stack not redeployed for 45 days places nobody and refuses every swap. It then runs `refreshSanctionsJob` once. Swap screening reads the sanctions list from Redis and only that daily job fills it, so a fresh or emptied Redis would otherwise block every swap for up to a day. A failed refresh prints a warning and leaves the deploy in place.

Staging differs from prod on purpose in three places: the Powerups switched on for testing, analytics written to Lambda's `/tmp` instead of GA4 (so testers never reach the production property), and Redis on Upstash over TLS. It shares every provider key with prod, so a load test against staging spends prod's provider quotas.

## Release, step by step

The owner's order is staging first, then prod, so a change runs on the staging stack before it reaches users. `main` is what prod runs and takes changes only from `staging`; the `PR rules` workflow fails a PR into `main` from any other branch unless it carries the `exception` label.

1. Branch from `staging` and open the PR into `staging`. Merge only what can ship with the next release, because the release PR carries everything `staging` holds.
2. Squash-merge it (the PR title becomes the commit), then deploy staging by hand from `origin/staging` (the commands above; `aws login` first, since the session expires). Smoke it against the staging execute-api URL the deploy prints, for example `GET /v1/solana-mainnet/powerups/availability` with each `X-Salmon-Platform`.
3. Open the release PR from `staging` to `main` and merge it with a merge commit, never squash: `main` then shares `staging`'s history, and the next release PR carries only what is new. `main` requires an approving review; while the owner is the only developer, the merge uses `gh pr merge <number> --merge --admin`. A release leaves its merge commit on `main` only, so the next release PR shows as out of date (`main` requires an up-to-date branch): `gh pr update-branch <number>` merges `main` into `staging` and changes no file.
4. Tag the merge commit `prod/vX.Y.Z`, matching `package.json#version` and the CHANGELOG entry, and push the tag. The `deploy.yml` run verifies, deploys and smokes `/health`; its log prints the prod execute-api URL.
5. A red `verify` caused by a timing test is rerun with `gh run rerun <id> --failed`; any other red stops the release.
6. A fix that cannot wait for the next release goes straight to `main` as an exception: branch from `main`, label the PR `exception` and squash-merge it. Right after, merge `main` into `staging` with a merge commit (`git switch staging && git merge origin/main`), run `npm run lint:check && npm run test:unit`, then `git push origin staging`; never reset `staging` to `main`. Git can join two copies of the same new function without marking a conflict, and the checks catch it.

### The monthly country database

Each prod deploy downloads that month's DB-IP country database (`scripts/refresh-geo-data.mjs`; the previous month's early on the 1st, before DB-IP publishes), rebuilds the Ukrainian region ranges from the same month's City Lite, and checks known addresses in the US, GB, IR, CU and CN plus all six regions; any failure fails the deploy. Prod stops placing callers once the database is 45 days old, which switches Swap off everywhere. DB-IP publishes on the 1st, so `deploy.yml` also runs on a schedule, the 2nd of every month at 06:30 UTC, and redeploys the newest `prod/v*` tag with that month's database: no release is needed to keep Swap open. That run asks for no approval (environment `production-refresh`, `docs/REPO-SETTINGS.md` section 6) and, before it takes credentials, stops unless the commit it built is the one the last successful Deploy run for a pushed tag built, that run carries the maintainer's approval, and `/status` shows prod running that version as built by the last Deploy run that succeeded: it repeats the release approved last and nothing else, and a release goes out through its own tag, which waits for the maintainer. The schedule has a second slot on the 9th, because GitHub can drop a scheduled run. The nightly `production country gate` job (`integration-external.yml`) goes red when the database is more than 35 days old (the monthly run failed or did not run; find out why and get a deploy out before day 45), when prod cannot place the runner's address, and when a request from a US runner is not routed to 0x. Its failure opens its own issue, "Production country gate failing: Swap closes for everyone at day 45". Beside it, the nightly `production deploy readiness` job fails when the Serverless CLI the vendor serves no longer matches the fingerprints the newest `prod/v*` tag holds (the fix is a new release with the new values), or when that tag is not the release approved last and still live: either one would stop the next monthly run, and it opens the issue "The next production deploy would fail".

## AWS WAF in front of the API

Production gets a regional AWS WAF web ACL, `gol-salmon-api-prod-api`, associated with its API Gateway stage (the `IsProd` condition; staging and `local` get none, because staging carries partner tests rather than public traffic and the web ACL costs the same per stage) (`resources` in `serverless.yml`). Its rules, in priority order:

- `aws-anti-ddos` is the AWS managed group `AWSManagedRulesAntiDDoSRuleSet`, AWS's application-layer DDoS protection: it learns the API's normal traffic and, during an event, labels and blocks the requests taking part in it, however many addresses they come from, which is what the per-IP caps below cannot do. Requests it blocks are not charged WAF's per-request fee ([AWS WAF pricing](https://aws.amazon.com/waf/pricing/): "All requests blocked by the AWS WAF DDoS AWS Managed Rule (AMR) are not charged towards WAF requests"). Its browser challenge is disabled (`ClientSideActionConfig`), because a challenge is solved by a browser and the wallets are native apps; its `DDoSRequests` rule is the one that acts, and it blocks because `custom.wafAntiDdosAction` is `block` (`count` makes it only record). The group acts only while it detects an event, a large departure from the traffic it learned, so outside an event its metrics stay at zero. `SensitivityToBlock` is `LOW`: it blocks the requests it labels high suspicion; `MEDIUM` adds medium suspicion and `HIGH` adds low, for a sustained event that `LOW` lets through ([how the group works](https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-anti-ddos.html)). Its two challenge rules are also overridden to count, so no client can receive a challenge even if the setting above were lost. What it blocks counts in the `salmon-api-prod-waf-blocked` alarm like any other rule's blocks, and is answered 403. If it ever blocks real users, the fast way back is for an administrator to set the rule's action to Count on the web ACL in the AWS console, which takes effect in about a minute; follow it the same day with the pull request that sets `custom.wafAntiDdosAction` to `count`, because the next deploy writes the file's value over the console's.
- `per-ip-rate-limit` blocks a source IP that sends more than `custom.wafRateLimitPerIp` requests (150) in any 60 seconds. The wallets send a few dozen requests a minute at most; the Express per-IP limit (`RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_SECONDS`, `src/index.js`, 300) stays as the inner layer.
- `exchange-rates-rate-limit` blocks a source IP that sends more than `custom.wafExchangeRatesLimitPerIp` requests (30) to `GET /v1/exchange-rates` in any 60 seconds. The wallet clients fetch that endpoint once per 15 minutes and cache it; it is the endpoint request floods target.
- `provider-paths-rate-limit` blocks a source IP that sends more than `custom.wafProviderPathsLimitPerIp` requests (100) in any 60 seconds to the routes that call a provider: account balances, history, stakes and NFTs (`/account/`, `/nft`), SKR staking (`/skr/`), prices (`/chart/`, `/coin/`), token search (`/ft/search`), dApp metadata (`/dapp/`), Powerups (`/powerups/`), swap (`/ft/swap`) and the analytics ingest (`/v1/events`, which calls no provider but would skew GA4 under a flood; the clients send one batch every 30 seconds). A flood there also burns Triton, Helius and CoinGecko quota, which costs every user a longer outage than the flood itself.
- `aws-ip-reputation` is the AWS managed group `AWSManagedRulesAmazonIpReputationList`: addresses AWS observes as sources of bots, scanners, reconnaissance and DDoS, all blocking (the group ships its DDoS list counting; the override blocks it).
- `aws-anonymous-ip-labels` is the AWS managed group `AWSManagedRulesAnonymousIpList` with both of its rules overridden to count, so it only labels requests from VPN, proxy and Tor exits and from cloud hosting providers. Blocking every datacenter address would also block GitHub Actions runners (the deploy's post-deploy check and the daily check of the country database run on Azure), store reviewers' device farms and users on datacenter-hosted VPNs.
- `hosting-providers-rate-limit` blocks a hosting-provider address (the label from the group above) that sends more than `custom.wafHostingProvidersLimitPerIp` requests (20) in any 60 seconds: a rented-server fleet pacing itself under the general caps is caught here, while a CI runner or a VPN user sending a handful a minute is not.
- `hosting-providers-total-limit` blocks every hosting-provider address once they send more than `custom.wafHostingProvidersLimitTotal` requests (3,000) together in any 60 seconds: a rented fleet pacing each address under the cap above still adds up, while legitimate datacenter traffic is a few hundred a minute. While it is tripped, CI checks and VPN users get 429 too; the alarm on blocked requests says when.

The rate rules answer 429 with an empty body, the status the Express limiter uses, so a client never mistakes a block for the availability 403. The managed group blocks answer WAF's default 403.

The aim is that a flood can no longer empty the stage throttle for everyone. The throttle (`custom.apiGatewayThrottling`) is a token bucket per method, 200 requests per second sustained and 400 as burst, about 600 times the API's normal rate; `ANY /`, `ANY /{proxy+}`, `GET /v1/exchange-rates` and `POST /v1/events` each get one. `GET /v1/exchange-rates`, the endpoint request floods have targeted, has its own route and a smaller bucket (20 per second, 40 burst) so that a flood paced under the per-IP caps fills only that bucket: the wallets fall back to USD prices and every other route keeps serving. Lambda spend is bounded by the functions' `reservedConcurrency` (300 for `api`, 20 for `events`), which also keeps the scheduled jobs runnable during a flood; it needs `lambda:PutFunctionConcurrency` on the deploy role (`aws-deploy-policy.json`), applied in IAM before the deploy that carries it. WAF checks the rate-based rules about every 10 seconds, so a flood is cut off within seconds rather than at once. Whether a request WAF blocks still takes a token from the stage throttle is not documented by AWS; the next flood's `BlockedRequests` against API Gateway's `Count` will say.

What the rules do not stop: a flood spread over enough addresses that each stays under every per-IP cap, and that the anti-DDoS group does not label high suspicion, can still fill the shared bucket for the routes it targets, for as long as it lasts. The alarms say when that is happening; the per-route bucket keeps it from taking exchange-rates and balances down together.

`custom.wafRuleAction` is `block`; `count` would only record what the rules match and let every request through, which is useful for trying a new rule. The rules block because the regional web ACL sees client addresses on this edge-optimized API: during the floods of 11 November 2026 the rule's sampled requests and managed keys held the clients' own addresses, no CloudFront ones, and `src/__tests__/prod-config.spec.js` guards the setting. Aggregating on `X-Forwarded-For` instead is not an option: a rate-based rule reads the first address in that header, which the client itself can write.

Salmon's own CloudFront distribution in front of the API (origin `te4x28v8e0.execute-api…`, no alias) receives no traffic: the clients call the execute-api hostname directly. If a client is ever pointed at that distribution, its requests reach API Gateway from CloudFront's addresses, many users per address, and the IP-aggregated rules would block them together; the rate rules then need a `ScopeDownStatement` that leaves out requests carrying a secret origin header the distribution adds (an origin custom header, [CloudFront: adding custom headers to origin requests](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html), value in SSM Parameter Store), with the distribution's own WAF limiting those requests.

Cost, from [AWS WAF pricing](https://aws.amazon.com/waf/pricing/): USD 5 per web ACL per month, USD 1 per rule or managed group per month (seven here), USD 20 per month and USD 0.15 per million requests for the anti-DDoS group, and USD 0.60 per million requests inspected, so about USD 32 a month plus the request charge, which is cents at the API's normal volume (41,414 production requests in the 29 days before 11 November 2026) and USD 0.60 per million during a flood for the requests the rate rules block; API Gateway charges nothing for what WAF blocks.

The GitHub deploy role needs WAF permissions before the first deploy that carries the web ACL; these are the actions CloudFormation's handlers for `AWS::WAFv2::WebACL` and `AWS::WAFv2::WebACLAssociation` call:

- `wafv2:CreateWebACL`, `UpdateWebACL`, `DeleteWebACL`, `GetWebACL`, `ListTagsForResource`, `TagResource` and `UntagResource` on `arn:aws:wafv2:us-east-1:<AWS_ACCOUNT_ID>:regional/webacl/gol-salmon-api-*/*`, and `CreateWebACL` and `UpdateWebACL` also on `arn:aws:wafv2:us-east-1:<AWS_ACCOUNT_ID>:regional/managedruleset/*/*`: a web ACL that uses an AWS managed rule group needs the right on that resource type too, and without it the update fails and rolls back (the 0.27.3 deploy did). The policy sits at IAM's 6,144-character limit, which is why the Lambda statement's read actions are `lambda:Get*` and `lambda:List*` rather than listed one by one;
- `wafv2:AssociateWebACL`, `DisassociateWebACL` and `GetWebACLForResource` on any regional web ACL, `arn:aws:wafv2:us-east-1:<AWS_ACCOUNT_ID>:regional/webacl/*/*`, and on the stage, `arn:aws:apigateway:us-east-1::/restapis/*/stages/*`. `GetWebACLForResource` names only the stage, so IAM checks it against `webacl/*/*`; scoped to the project's web ACL, the association fails and the stack rolls back. The account holds only the project's web ACLs, and the role can already edit them, so the wider scope grants nothing new;
- `apigateway:SetWebACL` on the stage, which API Gateway requires both to attach and to remove a web ACL.

Without them the stack update fails and CloudFormation rolls it back. They belong in `aws-deploy-policy.json` (statements `WafWebAclForProject` and `WafAssociateStage`); the order to apply them in IAM is under [CI IAM permissions](#ci-iam-permissions). Staging is deployed by hand with the owner's own credentials, not with this role.

Release order: the web ACL ships after the deploy-role change that carries these permissions (`fix/deploy-least-privilege`, which also adds the Lambda role's permissions boundary). Merge it after that change, and push its `prod/vX.Y.Z` tag only once step 1 of that change's rollout (the temporary inline policy with the WAF permissions) is applied in IAM. A tag pushed earlier fails: CloudFormation cannot create the web ACL and rolls the stack back. The monthly scheduled run then redeploys that same newest tag and fails the same way, so the country database stops being refreshed and Swap closes once it is 45 days old.

After a deploy that changes the web ACL, check the association and what the rules are acting on:

```bash
aws wafv2 get-web-acl-for-resource --region us-east-1 \
  --resource-arn arn:aws:apigateway:us-east-1::/restapis/<api-id>/stages/<stage>
aws wafv2 get-rate-based-statement-managed-keys --region us-east-1 --scope REGIONAL \
  --web-acl-name gol-salmon-api-prod-api --web-acl-id <web-acl-id> --rule-name per-ip-rate-limit
```

The CloudWatch metrics `BlockedRequests` and `CountedRequests` in the `AWS/WAFV2` namespace, per rule, show what each rule did; the sampled requests (AWS WAF console → the web ACL → Sampled requests, or `aws wafv2 get-sampled-requests` with the rule's metric name) show the addresses and paths. A legitimate client that gets 403 from WAF is a rule that is too tight: lower its action to count in `serverless.yml` while the cap is revised.

## Provisioned but unused: Solana Actions / Blinks infrastructure

The Blinks design (`docs/plans/2026-05-05-solana-actions-blinks.md`, a local
planning note) was never merged: there is no `/v1/solana/actions/*` route, no
`ACTIONS_ICON_BASE_URL` / `STAKE_*` env wiring. Its AWS side, however, was
provisioned and is still live in the prod account (verified 2026-09-09):

| Resource                                                                            | What it is                                                               | Effect today                                                                                                       |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| API Gateway custom domain `actions.salmonwallet.io` (EDGE, ACM cert in `us-east-1`) | Base-path mapping `(none)` → the prod REST API, stage `prod`             | **A second public hostname for the entire prod API**, bypassing the main CloudFront distribution. Nothing uses it. |
| CloudFront distribution with alias `cdn.salmonwallet.io`                            | Origin: a private S3 icon bucket ("CDN for Solana Actions/Blinks icons") | Serves 3 icon files (~18 KB). Nothing references them.                                                             |
| The icon bucket                                                                     | Icon bucket, created 2026-05-11                                          | Idle.                                                                                                              |

Both hostnames resolve at the registrar (name.com, managed by the tech lead).
Cost is negligible; the concern is an undocumented hostname in front of prod.

If Blinks is built, reuse these (the design note has the intended layout). If
it is dropped, decommission in this order so nothing dangles:

```bash
# 1. detach the API from the custom domain, then delete the domain
aws apigateway delete-base-path-mapping --domain-name actions.salmonwallet.io --base-path '(none)'
aws apigateway delete-domain-name --domain-name actions.salmonwallet.io
# 2. disable, wait for Deployed, then delete the CDN distribution (needs the ETag)
aws cloudfront get-distribution-config --id <distribution-id>   # set Enabled=false, update, wait
aws cloudfront delete-distribution --id <distribution-id> --if-match <etag>
# 3. empty and delete the bucket
aws s3 rm s3://<icon-bucket> --recursive && aws s3 rb s3://<icon-bucket>
# 4. ask the tech lead to delete the two CNAMEs (actions, cdn) and the ACM
#    validation CNAME for actions.salmonwallet.io; then delete the ACM cert.
```

Resource IDs (distribution, bucket, certificate) are deliberately not in this public doc; they live in the maintainers' private ops notes and are one `aws cloudfront list-distributions` / `aws s3 ls` away. Every step is a prod-account mutation: confirm with the owner first, one step
at a time.

## Secrets: SSM Parameter Store

Prod env values live in **AWS SSM Parameter Store** under `/salmon-api/prod/*`, type `SecureString`, region `us-east-1`.

- `config/env.prod.yml` — the `${ssm:/salmon-api/prod/X}` refs consumed by `serverless.yml` via `custom.envFile`, laid out as one map per function (`api`, `coingeckoJob`, `sanctionsJob`, `skrJob`, `events`) built from shared groups (`redis`, `resilience`, `coingecko`, `triton`) merged with `<<`. Each Lambda receives only its own map, so a function never holds a credential its code does not read; `src/__tests__/prod-config.spec.js` pins which secrets each map may hold. Vars that previously had an `${env:X, <default>}` fallback keep a matching `${ssm:X, <default>}` fallback, so an optional/missing param doesn't break a deploy. Vars that were previously required (no default) stay strict and fail the deploy loudly if the param is missing.
- `config/env.staging.yml` — the same map pointed at `/salmon-api/staging/*`. To refresh staging after a prod param changes, copy that param to the staging path.
- `config/env.local.yml` — the local/dev mirror: every var comes from `${env:X, ''}`, loaded from `.env` by Serverless itself (`useDotenv: true`). The `local` stage never touches AWS.

## Adding or rotating a secret

Lambda env vars are resolved from SSM at deploy time, so a changed parameter reaches a stage only when that stage is deployed again. Keep secret values off the command line (shell history, process list): pass them as `--value "file://"<(printf '%s' "$VALUE")`, as the script below does.

**Rotating a provider credential** (`JUPITER_API_KEY`, `ZEROEX_API_KEY`, `COINGECKO_API_KEY`, `TRITON_RPC_URL`, `TRITON_RPC_URL_DEVNET`, `SOLANA_PUBLIC_RPC_URL_MAINNET`):

1. Create the new credential at the provider and keep the old one active.
2. Copy it and run `./scripts/rotate-provider-key.sh NAME`. It proves the value with one read-only call to the provider, then writes `/salmon-api/prod/NAME` and `/salmon-api/staging/NAME`, the `provider-tests` environment secret when the nightly workflow reads it, and the local `.env` line. It prints only 8-character SHA-256 fingerprints and empties the clipboard.
3. Deploy staging (`npm run serverless:deploy:staging`, below) and prod. Prod needs no release: re-running the last Deploy workflow run redeploys the same tag (`gh run rerun <run id>`, within 30 days of that run; the script prints the command). Otherwise push the next `prod/v*` tag.
4. `./scripts/rotate-provider-key.sh NAME --verify` prints the fingerprint in SSM and in every Lambda that carries the variable. Revoke the old credential at the provider once they all match.

`./scripts/rotate-provider-key.sh NAME --check` tests the value already in SSM prod without changing anything. `TRITON_RPC_URL` is the server's token URL and must never equal `SOLANA_PUBLIC_RPC_URL_MAINNET`, which `/v1/networks` hands to every client.

**Adding a new variable:**

1. Write `/salmon-api/prod/YOUR_VAR` and `/salmon-api/staging/YOUR_VAR` with `aws ssm put-parameter --type SecureString --overwrite --region us-east-1`, value passed as above.
2. Add it to the map (or group) of every function that reads it in `config/env.prod.yml` (`${ssm:/salmon-api/prod/YOUR_VAR}`), `config/env.staging.yml` and `config/env.local.yml` (`${env:YOUR_VAR, ''}`), and to the `PARAM_NAMES` list in `scripts/ssm-put-params.sh`.
3. Deploy, as in step 3 above.

## One-time / bulk seeding

`scripts/ssm-put-params.sh` seeds params from the **live prod Lambda's env vars** (`gol-salmon-api-prod-api` — what's actually running in prod today), falling back to local `.env` only for vars that don't exist on the Lambda yet (new, never-deployed vars, e.g. `GA4_MEASUREMENT_ID`/`GA4_API_SECRET`).

It deliberately does **not** use `.env` as a general source: local dev values intentionally diverge from prod (dev-safe values, cost/blast-radius isolation), so seeding SSM from `.env` wholesale would push dev values into prod.

```bash
./scripts/ssm-put-params.sh          # dry-run (default) — prints param NAMES only, never values
./scripts/ssm-put-params.sh --execute
```

After this one-time seed, SSM is the single source of truth for prod — rotate via "Adding or rotating a secret" above, not `.env`.

## Local development

Unchanged: `cp .env.example .env`, fill in values, `npm run serverless:start:local`. No AWS credentials needed — `config/env.local.yml` only ever reads `.env`/`process.env`.

## GitHub repo secrets

One: `SERVERLESS_ACCESS_KEY`, an access key of the Serverless, Inc. organization `walletsalmon`, labelled `github-ci` there. Serverless Framework v4 runs no command without it, so `ci.yml` (the config smoke) and `deploy.yml` (`verify` and `deploy`) read it; deleting it stops every production deploy at `verify`. It identifies the organization to Serverless, Inc. and grants nothing in AWS. To rotate it, create a new key under Settings → Access Keys at app.serverless.com, run `gh secret set SERVERLESS_ACCESS_KEY`, re-run CI on any open PR to see the config smoke pass, then delete the old key.

## CI IAM permissions

The GitHub Actions OIDC role (`GithubActionsRole`) deploys with the customer managed policy `GithubActionsPolicy`, which this repository checks in as `aws-deploy-policy.json` (`LambdaInvokeSanctionsRefresh` lets the deploy run `refreshSanctionsJob` once and nothing else). The role also carries an inline `ReadSalmonApiProdParams` that lets it read `/salmon-api/prod/*` from SSM, which the deploy needs to resolve every `${ssm:...}` ref; keep any tightening of that one scoped to `ssm:GetParameter*` on that prefix. The policy is close to IAM's limit of 6,144 characters for a managed policy (white space not counted), so a large addition needs a second managed policy on the role.

### Checking the deploy role before a tooling or permissions change

Staging is deployed with a maintainer's own credentials, so a permission `GithubActionsRole` lacks first shows on a production deploy. Before merging a change to the deploy tool, its plugins or `aws-deploy-policy.json`, prove the role can do what the new deploy does:

1. Deploy the branch to staging and note the start and end time in UTC.
2. List what that deploy did in AWS from the audit log, all pages: `aws cloudtrail lookup-events --region us-east-1 --lookup-attributes AttributeKey=Username,AttributeValue=<your IAM user> --start-time <start> --end-time <end> --output json`. Each event's `eventSource` and `eventName` give the action; the log lags up to 15 minutes, and S3 object reads and writes are not in it.
3. Ask IAM whether the role may do each action on the production resource it would touch: `aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::<account>:role/GithubActionsRole --resource-arns <prod ARN> --action-names <actions>`. Pass a real production ARN per service (the stack, a function, the API's stage, a schedule rule, the Lambda role, the deployment bucket and an object in it, an SSM parameter under `/salmon-api/prod/`): the policy is scoped by resource, so a simulation without `--resource-arns` answers `implicitDeny` for everything.
4. Every action must answer `allowed`. One that does not is added to `aws-deploy-policy.json` and applied before the release, in the order under "Rollout order".

Nothing in steps 2 and 3 changes AWS.

### The Lambda role's permissions boundary

The Lambda role of each stage (`gol-salmon-api-<stage>-us-east-1-lambdaRole`) carries the managed policy `gol-salmon-api-lambda-boundary` (`aws-lambda-permissions-boundary.json`) as its permissions boundary (`provider.iam.role.permissionsBoundary` in `serverless.yml`). Whatever policy is put on the role, it can only write its own log groups and read the availability table parameter, and nothing in IAM. The functions read no other parameter at runtime: every other value reaches them as an environment variable at deploy time. A feature that reads another parameter, or calls another AWS service, at runtime needs the boundary widened first.

`aws-deploy-policy.json` holds the deploy role to that boundary:

- it may create, change or delete a `gol-salmon-api-*` role, its inline policies, attached policies or trust policy only while that role carries `gol-salmon-api-lambda-boundary` (`iam:PermissionsBoundary` condition), and set no other boundary;
- it may pass `gol-salmon-api-*` roles only to Lambda (`iam:PassedToService`);
- it may never remove a boundary or edit, roll back or delete the boundary policy (explicit denies);
- it may create, update, delete or change-set only the `gol-salmon-api-*` stacks. A stack with a service role runs under that role, not the caller's, so write access to every stack in the account would be access to every role a stack carries.

So a compromised deploy job can no longer create an administrator role. What it can still do: IAM has no condition key on the contents of a trust policy, so it could make a bounded project role trust another account, which then gets only what the boundary allows. `iam:UpdateAssumeRolePolicy` stays allowed on bounded roles because CloudFormation's handler for `AWS::IAM::Role` lists it among the permissions its updates may use; whether a deploy that leaves the trust policy unchanged calls it is unverified.

To change the boundary, edit `aws-lambda-permissions-boundary.json` and publish it with administrator credentials (the deploy role is denied this):

```bash
ACCOUNT_ID=<AWS_ACCOUNT_ID>
sed "s/<AWS_ACCOUNT_ID>/$ACCOUNT_ID/g" aws-lambda-permissions-boundary.json > /tmp/lambda-boundary.json
aws iam create-policy-version --set-as-default \
  --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/gol-salmon-api-lambda-boundary" \
  --policy-document file:///tmp/lambda-boundary.json
```

### Rollout order

Applying the restrictive `aws-deploy-policy.json` before a deploy has attached the boundary to the Lambda role breaks every deploy: CloudFormation could no longer update a role that carries no boundary. The first rollout therefore runs in three steps, in this order, with administrator credentials (`aws login`). Every command uses the account id placeholder the rest of this repository uses.

Ship the boundary in a release of its own (release A) and the web ACL in the next one (release B): when a deploy that sets the boundary fails, CloudFormation rolls back by removing it again, and a release that changes only the role keeps that rollback small and easy to read.

**Step 1 — create the boundary policy and add only what the next deploys need.** This is additive: the live `GithubActionsPolicy` keeps working unchanged, and a temporary inline policy adds setting the boundary on project roles, removing it again (only our boundary, so a failed release A can roll back), and the WAF permissions release B needs (statements `WafWebAclForProject` and `WafAssociateStage`).

```bash
ACCOUNT_ID=<AWS_ACCOUNT_ID>
sed "s/<AWS_ACCOUNT_ID>/$ACCOUNT_ID/g" aws-lambda-permissions-boundary.json > /tmp/lambda-boundary.json
aws iam create-policy --policy-name gol-salmon-api-lambda-boundary \
  --description "Ceiling for the gol-salmon-api Lambda roles" \
  --policy-document file:///tmp/lambda-boundary.json

jq '{Version, Statement: [(.Statement[] | select(.Sid == "WafWebAclForProject" or .Sid == "WafAssociateStage")), (.Statement[] | select(.Sid == "IamWriteOnlyWithBoundary") | .Sid = "IamSetProjectRoleBoundary" | .Action = ["iam:PutRolePermissionsBoundary", "iam:DeleteRolePermissionsBoundary"])]}' \
  aws-deploy-policy.json | sed "s/<AWS_ACCOUNT_ID>/$ACCOUNT_ID/g" > /tmp/deploy-step1.json
aws iam put-role-policy --role-name GithubActionsRole \
  --policy-name SalmonApiBoundaryAndWaf --policy-document file:///tmp/deploy-step1.json
```

**Step 2 — release A, then the checks.** Merge the change and push its `prod/vX.Y.Z` tag ([Release, step by step](#release-step-by-step)); the deploy attaches the boundary to the prod Lambda role. Deploy staging the same way, by hand, so its role carries the boundary too. Then check three things before step 3:

```bash
# 1. Every project role carries the boundary. Delete a leftover role, or put the boundary on it,
#    before step 3: the deploy role may still pass any gol-salmon-api-* role to a Lambda function,
#    so an unbounded leftover would be a way around the boundary.
aws iam list-roles \
  --query "Roles[?starts_with(RoleName,'gol-salmon-api-')].[RoleName,PermissionsBoundary.PermissionsBoundaryArn]" \
  --output table
# 2. Which stacks run under a service role. No gol-salmon-api-* stack should; the others are the
#    ones the deploy role can no longer update.
aws cloudformation describe-stacks --region us-east-1 --query 'Stacks[?RoleARN].[StackName,RoleARN]' --output table
# 3. The live deploy policy is the one this repository last recorded, so step 3 drops nothing
#    someone added by hand. Compare it with aws-deploy-policy.json from before this change.
DEFAULT=$(aws iam get-policy --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/GithubActionsPolicy" \
  --query 'Policy.DefaultVersionId' --output text)
aws iam get-policy-version --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/GithubActionsPolicy" \
  --version-id "$DEFAULT" --query 'PolicyVersion.Document' > /tmp/live-deploy-policy.json
git show <commit-before-this-change>:aws-deploy-policy.json | sed "s/<AWS_ACCOUNT_ID>/$ACCOUNT_ID/g" > /tmp/previous-deploy-policy.json
diff <(jq -S . /tmp/live-deploy-policy.json) <(jq -S . /tmp/previous-deploy-policy.json)
```

Any difference in the third check is a permission added outside the repository: carry it into `aws-deploy-policy.json`, or confirm it is no longer needed, before step 3.

**Step 3 — apply the restrictive policy and drop the temporary one.** A managed policy keeps at most five versions; when `list-policy-versions` shows five, delete the oldest non-default one first.

```bash
ACCOUNT_ID=<AWS_ACCOUNT_ID>
aws iam list-policy-versions --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/GithubActionsPolicy"
# only when five versions exist:
aws iam delete-policy-version --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/GithubActionsPolicy" --version-id <oldest-non-default>

sed "s/<AWS_ACCOUNT_ID>/$ACCOUNT_ID/g" aws-deploy-policy.json > /tmp/deploy-policy.json
aws iam create-policy-version --set-as-default \
  --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/GithubActionsPolicy" \
  --policy-document file:///tmp/deploy-policy.json
aws iam delete-role-policy --role-name GithubActionsRole --policy-name SalmonApiBoundaryAndWaf
```

Check the result without deploying. With no boundary in the request, creating a project role must come back `implicitDeny`; passing a project role to Lambda `allowed`; with our boundary in the request, changing the Lambda role's inline policy `allowed` and removing its boundary `explicitDeny`:

```bash
BOUNDARY="ContextKeyName=iam:PermissionsBoundary,ContextKeyValues=arn:aws:iam::$ACCOUNT_ID:policy/gol-salmon-api-lambda-boundary,ContextKeyType=string"
ROLE="arn:aws:iam::$ACCOUNT_ID:role/gol-salmon-api-prod-us-east-1-lambdaRole"
SOURCE="arn:aws:iam::$ACCOUNT_ID:role/GithubActionsRole"
aws iam simulate-principal-policy --policy-source-arn "$SOURCE" \
  --action-names iam:CreateRole --resource-arns "arn:aws:iam::$ACCOUNT_ID:role/gol-salmon-api-check" \
  --query 'EvaluationResults[].EvalDecision'
aws iam simulate-principal-policy --policy-source-arn "$SOURCE" \
  --action-names iam:PassRole --resource-arns "$ROLE" \
  --context-entries "ContextKeyName=iam:PassedToService,ContextKeyValues=lambda.amazonaws.com,ContextKeyType=string" \
  --query 'EvaluationResults[].EvalDecision'
aws iam simulate-principal-policy --policy-source-arn "$SOURCE" \
  --action-names iam:PutRolePolicy --resource-arns "$ROLE" --context-entries "$BOUNDARY" \
  --query 'EvaluationResults[].EvalDecision'
aws iam simulate-principal-policy --policy-source-arn "$SOURCE" \
  --action-names iam:DeleteRolePermissionsBoundary --resource-arns "$ROLE" --context-entries "$BOUNDARY" \
  --query 'EvaluationResults[].EvalDecision'
```

Release B (the web ACL) can follow once step 2's checks pass; the restrictive policy carries the WAF permissions too.

If the next deploy fails on an IAM permission, roll step 3 back by making the previous version the default again (`aws iam set-default-policy-version --policy-arn "arn:aws:iam::$ACCOUNT_ID:policy/GithubActionsPolicy" --version-id <previous>`) and re-run the `put-role-policy` of step 1.

Never roll back past release A, the release that adds the boundary. `serverless rollback` with administrator credentials would deploy a template without the boundary and remove it from the Lambda role, after which every CI deploy fails (the deploy role may change only bounded roles); a CI deploy of an older tag fails on the role straight away, since removing the boundary is denied.
