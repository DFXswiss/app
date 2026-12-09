# Contributing

## Deviating from these guidelines

These guidelines are binding. A pull request that knowingly does not meet one
of them says so **explicitly in its description**, naming the guideline it
departs from and the reason. An undeclared deviation is not a discussion point
— the pull request is rejected.

A declared deviation is the reviewer's call: they may accept it or refuse it at
their own discretion. Declaring one is not the same as being granted one.

The only exception is
[Complete test coverage is mandatory](#complete-test-coverage-is-mandatory):
no deviation from it can be declared or granted.

## Complete test coverage is mandatory

This rule is binding for every pull request and every contributor at DFX. It
takes precedence over any softer wording elsewhere in this repository's
documentation. It is excluded from the deviation process above: no deviation
from this rule can be declared or granted.

### Every function is fully covered

Every function must be fully covered by tests. Every single one, without
exception. A function without complete tests is not done.

### Changing a function means covering it

If you change an existing function that is not yet fully covered, you cover it
completely in the same pull request. "It was untested before" is not an excuse;
touching it makes you responsible for it.

### 100 % is the goal, and everyone works towards it

Complete test coverage is the goal of this repository. Everyone who opens a pull
request actively helps to reach 100 %. Excuses for not having raised the
coverage of an element you changed are not accepted and can lead to sanctions.
Avoid them.

### What 100 % means

100 % test coverage means that the customer's behaviour — clicking buttons,
calling functions — is completely represented by end-to-end tests. For these
tests:

- A **real backend API** and a **real database** run inside the end-to-end test.
- The tests are **self-contained**. They have no dependency on any server,
  hosted API or other running service. Never call `api.dfx.swiss`, the DEV or
  STG API or any other deployed environment; everything runs locally.
- **All external providers are fully mocked**: banks, KYC providers such as
  SumSub, screening and compliance services such as Dilisense and Scorechain,
  exchanges, blockchain nodes, pricing, and every other outbound integration.
  "The provider is switched off in the test environment" is not a mock; a
  disabled provider leaves the function untested.

### Mocks cover every known provider response

Before you write or change a mock, use the DEBUG endpoint (`POST /v1/gs/debug`)
in the PRD environment to check which responses of that external provider are
known — every outcome and every shape the provider has actually returned (for
example pass, fail, pending, error, no coverage). Every known response form must
be simulated by a mock and exercised by a test. Fixtures contain no personal
data: derive the response forms from production, never copy customer data into
the repository.

The full-stack harness under `e2e-stack/` (see
[Full-stack E2E tests](#full-stack-e2e-tests)) is where these end-to-end tests
run.

## Development and release workflow

This repository follows the work rule "DFX – Verbindlicher Entwicklungs- und Freigabeworkflow" (binding development
and release workflow) of the DFX team rule set (skill `entwicklungs-und-freigabeworkflow` of the team plugin `dfx`).
It applies to every new feature and to the autonomous work of AI agents. Its binding core, as written here, is what
binds in this repository; a change of the rule comes into this section through a pull request of its own:

- Development, deployment and switching a feature on are separate steps.
- A new feature is defined explicitly in the versioned feature configuration files below: on for Develop, off for
  Staging and Production. A missing configuration is not allowed. Staging and Production have the same feature
  configuration; they differ only for a while during an explicitly ordered release, to test the coming change on
  Staging.
- A feature can be merged and deployed safely while it is off, and existing behaviour does not change by accident.
- Every change goes from its feature branch into `develop`, then into `staging`, then into `main`. `develop` deploys
  only Develop, `staging` deploys only Staging, and `main` is Production. Every deployment runs automatically after the
  merge, with no manual step and no manual approval between the merge and the rollout.
- The release pull requests `develop` -> `staging` and `staging` -> `main` come only from the release automation of
  this repository. No person and no agent opens one by hand (no `gh pr create`, no `github.create_pull_request`, no
  pull request opened on the GitHub page).
- An agent develops and tests locally, merges into `develop` and tests the feature on Develop, then merges the release
  pull request `develop` -> `staging` and tests on Staging that the feature is really off and that the existing
  functions still work. It goes to the next stage only after successful tests and then reports to a person that the
  change is ready for Production. Only a person merges into Production.
- Switching an existing feature on or off is a pull request of its own that changes only the feature configuration
  files: no code, no fix, no refactoring and no unrelated configuration change. A test or a document that states the
  value of a switch counts as part of the feature configuration, so it changes in that same pull request. An agent
  prepares and opens it only after an explicit order of a person; it never decides on its own to switch a feature on
  or off. An activation changes `stg.json` and `prd.json` together; it is then merged into `develop`, reaches `staging`
  through the release pull request, is tested on Staging, and a person merges the release pull request into `main`,
  which switches the feature on in Production.
- Emergency exception: a process or a feature may be switched **off** at runtime without a pull request, through an
  operational kill switch that can only switch off, and later back to the value of its file. Whoever does so opens
  the config pull request that follows it up. Switching a feature **on** beyond its file is never possible without a
  pull request. This app has no such kill switch today.

### Who merges

An agent merges a pull request into `develop`, and the release pull request `develop` -> `staging`, itself once every
condition of this repository is met on the final head of that pull request. `develop` reaches `staging` only through
that release pull request, which only the release automation opens; the agent never opens it itself, and a direct push
or a local merge into `staging` is not allowed. While no automation opens it, `develop` does not reach `staging`, and
the agent reports that instead. The conditions are:

- every required check is green: a check that is red, ends in an error, is cancelled or is absent is not green;
- the first and the second review comment (see [A38](#a38)) name exactly that head and report no defect; an agent's
  merge needs both, also for an author in `one_review_authors`, for whom the guard sets Ready after one;
- the A38 report is posted where this file requires one;
- where the A38 guard applies to the target branch, the pull request has left draft through the guard, never by a
  hand that sets it ready;
- GitHub reports no conflict.

The agent merges with one explicit merge at exactly that head, never with the auto-merge switch, and then checks that
the merge commit is on the target branch. If a condition cannot be met for a reason outside its reach, for example an
approval only a person can give, it does not merge and reports what is missing. An agent never merges into `main`:
`main` is Production here, and only a person merges into it, including the release pull request `staging` -> `main`
(see [Releases into main](#releases-into-main)).

Not settled by the rule yet: the technical enforcement through GitHub permissions and CI checks, and the test procedure
for a deactivation.

The other sections of this file stay in force where they do not differ from this rule.

### Feature configuration

The feature switches of this app are in `src/config/features/`, one file per environment: `dev.json` (Develop),
`stg.json` (Staging), `prd.json` (Production) and `loc.json` (local development and Jest). A new feature is on in
`loc.json`, like in `dev.json`. `src/config/feature-flags.ts` names the switches and reads the file of the environment
the build chose. `scripts/build.sh` and `scripts/build-widget.sh` choose it with the environment they build for
(`dev`, `stg`, `loc`, and `prd` for `prod`, no argument or any other argument) and pass it as `REACT_APP_FEATURE_ENV`.
The deploy workflows, PR CI, the deploy by hand and a local `npm run build`, `build:dev` or `build:stg` build through
these scripts. The images of the full-stack harness set `loc` themselves. Without that variable only a development run
and Jest use `loc.json` (`npm start` and every other local start, also those against a hosted API, and Jest); every
other build uses `prd.json`, for example an app that bundles the npm package `@dfx.swiss/services-react`.

Every file sets every switch to `true` or `false`, and nothing else. The switches are one list,
`FEATURE_FLAG_NAMES`, and the key set is the type `Record<Feature, boolean>` over it: a missing switch, an unknown
switch or a value other than `true` or `false` fails the type check of the build. The same cases fail
`src/__tests__/feature-flags.test.ts`, and the app refuses to load such a file. That test also refuses a switch
written twice in one file and an unknown environment name, and checks that `stg.json` equals `prd.json` (`loc.json`
is excluded). A build whose environment has no file stops. Code reads a switch only through `FeatureFlags` of
`src/config/feature-flags.ts`, never a file directly. Secrets and connection settings (for example the API address)
are not feature switches: they stay in the build environment. No unit test pins the value of a switch. The end-to-end
and visual tests build with `loc.json` and test a feature in the state it has there (for example the service notice on
`/sell` and `/swap`), so switching a feature on or off in Develop, Staging or Production changes only `dev.json`,
`stg.json` or `prd.json`; changing `loc.json` also changes those tests, and they change in the same pull request.

#### The DFX feature configuration model

The DFX team rule set describes how a DFX repository keeps its feature switches, "the DFX feature configuration model":

1. One versioned file per environment (`dev`, `stg`, `prd`, and `loc` for local runs and tests where a repository needs
   one) that holds only non-secret boolean switches; secrets and connection settings stay in environment variables.
2. The key set is a type (`Record<Feature, boolean>` over one list of features), so a missing or extra key fails the
   build; a test checks that every file has exactly the keys and only booleans, and that an unknown environment name
   is refused.
3. The environment is selected once (at build time for a browser app); a missing or unknown value fails hard and never
   falls back to a permissive default.
4. Code reads a switch only through one accessor, never the file directly.
5. A switched-off feature is off everywhere: entry points refuse, no route, no menu entry, no request to its backend
   endpoint; its jobs, observers, alerts and logs are off; tests cover both positions.
6. Runtime overrides may only switch further off, never on.
7. New features are on in `dev` and off in `stg` and `prd`; `stg` equals `prd` (the `loc` file is excluded from both),
   and a test checks it.

This app meets points 1 and 2. It meets points 4, 6 and 7 for the switches in the files (no runtime override reads or
sets them), and point 5 as follows:

- `serviceNotice`: the service notice renders nothing when it is off, it has no route, menu entry or backend request of
  its own, and `src/__tests__/service-notice-banner.test.tsx` tests both positions.
- `passwordWallet`: when it is off, a passkey wallet session without keys gets the old answer "This passkey did not
  unlock the wallet" without the app asking `GET /v1/wallet/seed`, a registration does not ask wallet-api for a
  password account, and no password step shows; `src/__tests__/connect-passkey.test.tsx` tests both positions. When
  the app has it on and wallet-api has its own switch `passwordWallet` off (for example a local run against Staging),
  wallet-api answers the seed read with 403 `WalletFeatureDisabled` and the app keeps the old answer as well. Point 5
  is not met for one request: `WalletApiAuth.login` of `@dfx.swiss/wallet` reads `GET /v1/wallet/seed` after every
  login with PRF output, whatever the position of this switch, and the package has no option to leave it out.
- `debugQuery`: when it is off, the route `/support/debug` answers 404 like an unknown path (`featureRoute` in
  `src/App.tsx`), so the staff page never mounts and sends no request to `POST /v1/support/debug`, and the sitemap
  does not list it; `src/__tests__/app-routes.test.tsx` and `src/__tests__/sitemap-personal-iban.test.tsx` test both
  positions.
- `pwaAppShell`: when it is off, a page registers no service worker and leaves the viewport as it is, and it and the
  worker that build serves remove the caches and a worker an earlier build left; see
  [Installable app](#installable-app). `src/__tests__/installable-app.test.ts` and
  `src/__tests__/app-shell-worker.test.ts` test both positions.

Point 7 holds in the files themselves: Staging and Production differ only for a while during an explicitly ordered
release, by deploying different commits, never by different values in `stg.json` and `prd.json`. The functions that
the URL flag and the page host decide (below) are not in the files: the URL flag misses points 4, 5 and 6, the page
host points 4, 5, 6 and 7. The deviations below keep their behaviour; each needs a pull request of its own, and
changing what a person can see needs the owner's order.

- Point 3: a build without a feature environment does not fail. Without `REACT_APP_FEATURE_ENV`, a development run and
  Jest use `loc.json` and every other build uses `prd.json`, and `scripts/build.sh` and `scripts/build-widget.sh`
  build any argument they do not know as Production. For a build the fallback is the most restrictive file, not a
  permissive one, but it is a fallback; only a development run and Jest fall back to `loc.json`. An unknown value of
  `REACT_APP_FEATURE_ENV` is refused only when the app loads, not by the build: a build that sets it to an unknown
  value outside the two scripts completes and then fails on every page load. Recommendation: let the build scripts
  refuse an unknown argument, check `REACT_APP_FEATURE_ENV` before the bundler runs, and decide whether an app that
  bundles `@dfx.swiss/services-react` names its environment instead of getting `prd.json`.
- Points 4, 5 and 6, the URL flag: the passkey entry points follow the URL flag `?feature=Passkey`
  (`src/hooks/feature-flag.hook.ts`) and never show when the app is embedded or framed. The passkey login tile, the
  home Wallet tile and the menu entry Wallet show only with the flag, on every host. `useFeatureFlags` of that hook is
  a second accessor beside `FeatureFlags`, and the URL flag switches a feature on at runtime, outside the files. The
  flag gates only these entry points: `/wallet` and its subpages open the passkey wallet on every host without it.
  Recommendation: a switch `passkeyWallet` in the files (on in `dev` and `loc`, with Staging and Production as the
  owner orders) that also turns those routes off, and that the URL flag may only narrow further, never widen.
- Points 4, 5, 6 and 7, the page host: outside a frame, the DFX Wallet tile of the wallet selection shows without the
  URL flag on the Develop, Staging and local hosts (`openOnTestNetwork` in `src/hooks/feature-tree.hook.ts`, host list
  in `src/util/test-network.ts`) and on every other host, Production included, only with the URL flag. The simulated
  bank payment and payout show only on the Develop, Staging and local hosts (`src/util/test-network.ts`). These host
  checks switch functions on at runtime outside the files, and they make Staging show what Production does not.
  Recommendation: switches in the files, with the simulated payment kept off in `prd.json` for good and its use on
  Staging decided by the owner, because it breaks `stg` equals `prd`.
- The passkey wallet chooses its environment (relying party and wallet-api environment) in `walletEnvForHost`
  (`src/components/home/wallet/passkey-host.ts`). That is environment wiring, not a feature switch, and no deviation.
- Spark is described as switched off by configuration (see [Where the logic lives](#where-the-logic-lives)); no such
  switch exists in this repository, so it is not in these files. When Spark comes into the wallet, its switch comes
  into these files, off in `stg.json` and `prd.json`.

### Branches and environments

| Environment | Branch    | Workflow                    | Feature configuration          |
| ----------- | --------- | --------------------------- | ------------------------------ |
| Develop     | `develop` | `.github/workflows/dev.yml` | `src/config/features/dev.json` |
| Staging     | `staging` | `.github/workflows/stg.yml` | `src/config/features/stg.json` |
| Production  | `main`    | `.github/workflows/prd.yml` | `src/config/features/prd.json` |

A change goes from its feature branch into `develop`, then through the release pull request `develop` -> `staging`,
then through the release pull request `staging` -> `main`. A push to each branch builds and deploys only its own
environment, automatically, with no manual step and no manual approval between the merge and the rollout: `develop`
deploys Develop, `staging` deploys Staging with the feature configuration of Production, and `main` deploys Production.
Only the release automation of this repository opens the two release pull requests; no person and no agent opens one
by hand. An agent merges into `develop` and merges the release pull request into `staging` (see
[Who merges](#who-merges)); a person merges into `main`.

Where today's workflows and settings differ from this rule, they stay until a pull request or a setting of their own
changes them; this section changes no workflow and no branch protection:

- `.github/workflows/auto-release-pr.yaml` opens only the release pull request `Release: develop -> main` after a push
  to `develop`, and the check `Main only from develop` (`.github/workflows/main-from-develop.yml`) refuses a pull
  request into `main` whose head is not `develop`. No automation opens `develop` -> `staging` or `staging` -> `main`
  yet, so `develop` does not reach `staging` under this rule, and a release cannot come from `staging`.
- `staging` has no branch protection.

Follow-up work, each a pull request or a setting of its own: the release automation for both release pull requests
and a check that a pull request into `staging` comes from `develop` and one into `main` from `staging` (replacing
`main-from-develop.yml`); branch protection for `staging` without force pushes; and the technical enforcement of who
may merge into which branch.

## Pull requests

### Every pull request is self-contained

A pull request lands complete or it does not land. Findings raised in review on
your own pull request are fixed in that pull request — never deferred to a
follow-up. Deferring a fix requires an explicit exception from the reviewer,
granted in writing on the pull request.

A follow-up that exists only as an intention is a follow-up nobody opens. The
next reviewer then finds the same points again and the work is done twice.

### Releases into main

Open feature pull requests against `develop`. `main` receives only the release
pull request `staging` -> `main` that the release automation opens (see
[Branches and environments](#branches-and-environments)). Today CI still rejects
a pull request into `main` unless its head is this repository's `develop` (check
name `Main only from develop`), a deviation listed there. Only a person merges
into `main`; an agent never does (see [Who merges](#who-merges)).

### Staging

The `staging` branch deploys to [stg-app.dfx.swiss](https://stg-app.dfx.swiss).
Feature pull requests target `develop`, never `staging`. Under the
[Development and release workflow](#development-and-release-workflow), `staging`
receives `develop`: once the change passed its tests on Develop, an agent merges
the release pull request `develop` -> `staging` that the release automation
opened, when the conditions of [Who merges](#who-merges) are met on its head, and
then tests on Staging. Nobody opens that pull request by hand. Do not merge other
branches into `staging`, and do not rebase or force-push it: Staging shows the
state of `develop` that is being tested for Production. `staging` has no branch
protection yet, so nothing but this rule stops a force push (see
[Branches and environments](#branches-and-environments)).

A pull request into `staging` runs PR CI like one into `develop`: Jest runs
`--findRelatedTests` on the changed files under `src/` and `functions/` unless
`ci:full` or another full-run trigger applies, and lint, Markdown format,
`build:dev` and `widget:dev` run in full. PR CI does not bring up the
full-stack harness; a maintainer starts it by hand (see
[Starting the long runs by hand](#starting-the-long-runs-by-hand)) with
`base_ref=staging`, which builds against `DFXswiss/backend` at `staging` unless
the run names another `api_ref`.

The Pages project `dfx-app-stg` and its custom domain must exist before the first
`staging` deploy runs.

| Branch    | URL                                            | Pages project | Workflow                    |
| --------- | ---------------------------------------------- | ------------- | --------------------------- |
| `develop` | [dev-app.dfx.swiss](https://dev-app.dfx.swiss) | `dfx-app-dev` | `.github/workflows/dev.yml` |
| `staging` | [stg-app.dfx.swiss](https://stg-app.dfx.swiss) | `dfx-app-stg` | `.github/workflows/stg.yml` |
| `main`    | [app.dfx.swiss](https://app.dfx.swiss)         | `dfx-app-prd` | `.github/workflows/prd.yml` |

DEV and STG are deliberately not subdomains of `app.dfx.swiss`. A WebAuthn relying-party ID may be the page
host or any parent domain of it, so code on a subdomain of `app.dfx.swiss` could request the production
passkey (`rpId: "app.dfx.swiss"`) and derive the production seed from its PRF output. No host that serves
app or handbook code may live under `app.dfx.swiss` other than PRD itself; the handbook therefore runs on
`handbook-app.dfx.swiss`. The retired hosts `dev.app.dfx.swiss` and `stg.app.dfx.swiss` serve no app code;
they only answer with a 301 redirect to the new host, keeping path and query. Passkeys created on the retired
hosts do not work on the new ones; test users create new passkeys on DEV and STG.

### When the PRD workflow cannot run

`PRD CI/CD` (`.github/workflows/prd.yml`) builds `main` and deploys it to the Cloudflare Pages project
`dfx-app-prd`. When GitHub Actions does not run in this repository (no new runs, a dispatched run stays
`queued` without jobs), a person with deploy rights on `dfx-app-prd` deploys by hand with the same steps (the
fallback for an outage of GitHub Actions only, not a step of a release: normally `prd.yml` deploys every push to `main`
automatically):

```bash
# Node 24, about 10 GB of memory (RAM and swap; the runner of prd.yml has 16 GB); OUT defaults to
# ~/dfx-app-prd-out, must neither lie inside the checkout nor contain it, and is replaced only when it is
# empty or the output of an earlier build
bash scripts/deploy-prd-by-hand.sh build              # origin/main; deploys nothing; prints the fingerprint
EXPECTED_FINGERPRINT=<fingerprint> bash ~/dfx-app-prd-out/tools/deploy-prd-by-hand.sh publish
```

`build` clones the repository into a fresh temporary directory, so no `.env.local` or other ignored file of
the checkout reaches the build, and runs npm with a fixed environment (`env -i` with `PATH`, `HOME`,
`TMPDIR`, `LANG`, proxies, `NODE_OPTIONS` and `CI=true` as on GitHub Actions), so no `REACT_APP_*`,
`PUBLIC_URL`, `CUSTOM_CHUNK_PATH` or other build variable of the shell reaches it. It runs what `prd.yml`
runs on `origin/main`: `npm ci`, lint, the Jest suite, `npm run build` with the build id
`manual-<random>-<commit>` and `npm run widget`, and copies the widget the same way. It writes the build id
to `deploy-id.txt`, copies `build/`, `functions/` and the script of the built commit (`tools/`; the running
script must be identical to it) to `$OUT` and writes `SHA256SUMS`. A commit older than the script (as `main`
is until the first release with it) has no copy; then `build` takes the script of the checkout, only when it
is committed and unchanged, and says so. `build <ref>` builds another ref (for example the head of a
release pull request) for checks only: `publish` refuses every build whose source commit is not the head of
`main` on GitHub, so what goes to PRD is the reviewed release, never a `develop` or feature head.

`check` (also run by `build`, `pack` and `publish`) refuses the output when `SHA256SUMS` does not match or
does not list every file of `build/`, `functions/` and `tools/`, when `$OUT` holds anything else (a
`wrangler.toml`, for example) or a symlink, when `version.json` does not name the source commit, when the
build id is not in the bundle, when the bundle names any API address other than `https://api.dfx.swiss`,
when `index.html` is not built for `https://app.dfx.swiss`, or when `_headers`, `_routes.json`, the widget
or `functions/[[path]].js` is missing. It prints the fingerprint, the SHA-256 of `SHA256SUMS`.

The machine that builds need not be the one that publishes. `pack` writes the checked build as
`dfx-app-prd-<build id>.tar.gz` next to `$OUT`, with a `.sha256` file. The person who publishes needs no
checkout and no build, only `curl`, `tar`, `shasum` (or `sha256sum`) and Node 20 or later for `wrangler`.
The builder reports the fingerprint on another channel than the archive. The person who publishes checks the
archive with their own tools first, so that not even a changed script can hide a difference:

```bash
shasum -a 256 -c dfx-app-prd-<build id>.tar.gz.sha256 && tar -xzf dfx-app-prd-<build id>.tar.gz
(cd dfx-app-prd-<build id> && shasum -a 256 -c SHA256SUMS >/dev/null && shasum -a 256 SHA256SUMS)
EXPECTED_FINGERPRINT=<reported fingerprint> bash dfx-app-prd-<build id>/tools/deploy-prd-by-hand.sh publish
```

`publish` runs `check`, refuses without `EXPECTED_FINGERPRINT` or with another one, refuses a source commit
that is not the head of `main`, refuses a `wrangler.toml`, `wrangler.json` or `wrangler.jsonc` in `$OUT` or
any directory above it (wrangler would read it), signs in with `wrangler login` (or uses `CLOUDFLARE_API_TOKEN` together with
`CLOUDFLARE_ACCOUNT_ID`), saves the list of production deployments to `$OUT/deployments-before.txt`, runs
`wrangler pages deploy build --project-name=dfx-app-prd --branch=main` from `$OUT` (so the Pages Functions in
`functions/` go along), and then runs the smoke test of `prd.yml`: the deploy marker is live, and a missing
`/static/*` asset answers a bare 404. It waits up to 24 times 5 seconds for the marker (`prd.yml`: up to 45 seconds),
because a deploy by hand has no runner time to lose. Last, it checks that `https://app.dfx.swiss/version.json`
names the source commit. It signs out again when it signed in.

`bash scripts/deploy-prd-by-hand.test.sh` tests `build` (with `npm` and `node` replaced by stubs), `check`,
`pack`, `publish`, the smoke test and `rollback` against a local git repository in place of GitHub, a fake
`wrangler` and a local HTTP server in place of app.dfx.swiss, the GitHub API and the Cloudflare API; nothing
leaves the machine. Its `DEPLOY_TEST_*` variables work only all together: with one of them missing the script
refuses to run. The PR workflow runs the test file in its lint job.

Rollback: the earlier production deployment stays in Cloudflare Pages. Its id is the top production entry of
`$OUT/deployments-before.txt`.

```bash
bash ~/dfx-app-prd-out/tools/deploy-prd-by-hand.sh rollback <deployment-id>
```

With `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set, this calls the Pages rollback API; without them it
prints the way in the dashboard (Workers & Pages > `dfx-app-prd` > Deployments > Rollback). A rollback takes
effect at once and needs no build.

The person who publishes needs a Cloudflare account membership with Pages edit rights on the account of
`dfx-app-prd` (or an API token with `Account > Cloudflare Pages > Edit`). Building needs only read access to this
repository. What goes to `main` still goes through the release pull request and its review.

### Report every bug you find, including pre-existing ones

A defect in code a pull request touches is reported as a bug — with the same
rigour and the same evidence — whether the change introduced it or it was
already there. Age does not make a defect milder, and "pre-existing" is not a
category that demotes it to an observation or puts it out of scope.

Whether a pre-existing bug is fixed in the same pull request is a separate
decision, and it follows the same route as any other deferral above: the
reviewer grants the exception in writing on the pull request. It is never a
reason to leave the bug unreported.

## Local development against STG

Running the app on localhost against the hosted STG API (`npm run start:stg`) is allowed, including the passkey
wallet; the STG wallet-api accepts `http://localhost:3001` as a second relying party with the RP ID `localhost`. The
steps and limits are in the README, [Developing against STG](README.md#developing-against-stg). Running localhost
against the production API is not allowed; tests never call a hosted environment (see
[What 100 % means](#what-100--means)).

## Where the logic lives

**Logic and control belong in the API; the frontend holds only what must be there.** This is binding for the whole
app, decided by the owner on 2026-12-06. State machines, locks, retries, idempotency, validation, calculations, data
preparation and decisions about what the user may do belong in the API that owns the data: wallet-api for the wallet,
the DFX API for the app's own screens. The frontend contains only what cannot live anywhere else: keys and signing on
the device, rendering, collecting the user's intent and sending it, and showing what the API returns. Where a package
documents a client protocol, the frontend follows it and adds nothing (see
[Contracts with wallet-api and the DFX packages](#contracts-with-wallet-api-and-the-dfx-packages)). A pull request
that puts such logic into the frontend is incomplete, also when the API does not expose it yet: instead of building
it, the pull request states in its body what the API must provide (what it stores, which endpoint answers what, its
error codes) and what the frontend then only shows. Such logic that is already in the frontend may stay until the API
provides it; a pull request that changes it, other than removing it, declares that as a deviation and names the API
work that replaces it.

For the wallet, that API is [DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api). The screen shows what it
returns and sends the user's intent back. It does not talk to a chain node.

For Bitcoin and EVM, balances, prices, fees, input selection, destination checks, history, the unsigned payment, and
submission belong in that service. The device holds the seed, derives an address from that seed, signs the WebAuthn
challenge, and signs the unsigned payment. It returns the signed payment.

Spark is merged and switched off by configuration; it is completed rule-conforming, with its network traffic through
wallet-api and its sync service, not from the device (see the wallet client rule below). wallet-api may store the
Spark address and return destination checks and prices from its database. LNURL and Lightning-address lookups go
through wallet-api, which answers from its database; only its sync service contacts the LNURL servers. A pull request
that moves the seed or the private key off the device is incomplete.

The app's own buy, sell, swap, KYC, and banking screens stay on the DFX API. For the wallet, only the DFX login and the
existing buy and sell flows may use the DFX API (the exception below); swap, KYC, and banking are not part of it.

### Wallet client rule

**The passkey wallet talks to wallet-api only.** This is binding and comes before the other sections of this file.
The rule, decided by the owner on 2026-12-01:

1. The passkey wallet (this app and `@dfx.swiss/wallet`) talks to wallet-api only. The client calls no other service
   directly: no Esplora, no mempool.space, no CoinGecko, no RPC.
2. Every endpoint of wallet-api reads and writes only the internal database of wallet-api. No endpoint reaches an
   external service or another program while it answers a request: no HTTP, no RPC, no websocket, no forwarding.
3. Only a separate sync service reaches external providers and other programs, in both directions. What has to go
   out, for example a signed transaction to be sent, the endpoint puts into the database, and the sync service takes
   it out.

In this app:
The wallet code (`src/components/home/wallet/passkey-*`, `wallet-client.ts`, `connect-passkey.tsx`) gets every wallet
datum through `WalletApi` of `@dfx.swiss/core` (built in `wallet-client.ts`) or `useWalletApi` of `@dfx.swiss/react`,
both below `<api>/v1/wallet/`. It calls no other service directly: no Esplora, no mempool.space, no CoinGecko, no RPC
node, no third-party SDK with its own connections, no other DFX API client or hook, and no `fetch`, `WebSocket`, or
socket of its own. wallet-api answers from its own database; only its separate sync service talks to providers. Links
the user opens (for example a transaction on a block explorer) are not calls.

There is one exception, decided by the owner on 2026-12-01 and drawn narrowly: the DFX API is DFX's own core service,
not a wallet data source, so the wallet may sign in to it (`passkey-dfx-account.ts`) and the app's existing buy and
sell flows run against it. Nothing else: not swap, not KYC, not banking, and wallet data (balances, history, prices,
fees, the blocklist) never comes through the DFX API, only from wallet-api.

There is no exception for Spark (owner decision of 2026-12-01). Spark (DFXswiss/packages#275) is merged and switched
off by configuration. A task of its own makes it rule-conforming, so that its traffic runs through wallet-api and its
sync service instead of from the device to Spark operators and Breez; only then is it switched on. Until then Spark is
not allowed in the wallet, and Spark code in the wallet files is not exempt from the check below.

The full rule, with its reasons, is the architecture rule of DFXswiss/wallet-api,
[docs/architecture-rule.md](https://github.com/DFXswiss/wallet-api/blob/develop/docs/architecture-rule.md) on its
`develop` branch. `src/__tests__/passkey-wallet-api-only.test.ts` checks it in this app. It checks that
`createWalletApi` builds its `WalletApi` on the versioned DFX API URL and that only `wallet-client.ts` constructs a
`DfxHttpClient` or `WalletApi`; that `WalletApi` addresses only `wallet/` below that URL is checked in
DFXswiss/packages (`packages/core/src/__tests__/wallet-api-base-url.test.ts`), and the URL `useWalletApi` uses is for
the review. It allows the wallet files only a fixed list of named imports from `@dfx.swiss/core`, `@dfx.swiss/react`,
`@dfx.swiss/wallet` (subpaths included; `@dfx.swiss/wallet` also exports its own data paths such as `EsploraClient`
and `DfxData`, which stay out) and the app's modules outside the wallet folder, because the app's contexts and hooks
wrap the DFX API; `wallet-client.ts` may also import what it builds its `WalletApi` with (`DfxHttpClient`,
`BitcoinSend`, `CredentialCache`, `PasskeyCeremonies`, `PasswordWallet`, `WalletApiAuth`, `walletApiBitcoinNetwork`),
the device store of a password wallet (`createDefaultKeyValueStore`), and
`passkey-dfx-account.ts` what the DFX login needs (`useAuthContext`, `useSessionContext`, `WalletType`,
`useWalletContext`). These per-file names stay in their file: they may not be re-exported (`export { X } from`), and
in the file they may only be called, constructed, have a member read (`new DfxHttpClient(…)`, `useWalletContext()`,
`WalletType.PASSKEY`) or stand right of `instanceof`; any other use (`export { X }`, `const Y = X`, `{ X }`,
`return X`, `X.bind(…)`, `X.prototype`, `Object.values(X)`) fails. `WalletApi` itself may be imported only in
`wallet-client.ts`. Of other npm packages it allows only `react`, `react-router-dom`, `bignumber.js` and
`@dfx.swiss/react-components`; any other package fails. Type-only imports are free. `import()` and `require` may load
only allowed npm packages and wallet files; at runtime the DFX packages and the app's modules always fail, as does a
computed module name. Also failing are `require` used other than as a direct call (`require.context`),
`module.require`, webpack's own runtime (`__webpack_require__`, `__webpack_modules__` and every other `__webpack_*`
name, `webpackChunk*`), `import.meta`, workers (`Worker`, `SharedWorker`, `importScripts`, `navigator.serviceWorker`),
the network globals `fetch`, `fetchLater`, `WebSocket`, `WebSocketStream`, `XMLHttpRequest`, `EventSource`,
`sendBeacon`, `RTCPeerConnection` (also `webkitRTCPeerConnection`), `WebTransport`, `caches`, `Image`, `Audio`,
`PaymentRequest` and `PresentationRequest` in any use, each also reached through a global object (`window['fetch']`,
`window.navigator.sendBeacon`, through `globalThis`, `window`, `self`, `global`, `top`, `parent`, `frames`, `opener`,
a frame `window[0]` or `window['0']`, the `defaultView` of any document, `(0, window)` or `ok ? window : self`) or
destructured from one (in a declaration, also nested; in an assignment, also nested and element by element from an
array), copying a global object (`{ ...window }`, `const { ...all } = window`), a computed property of a global
object, code from a string (`eval` and `Function` in any use except `instanceof Function`, also `(0, eval)` and
through a global object; `constructor` in any use except reading its `.name` or comparing it, also destructured; a
timer given a string written out, built, chosen by `?:`, `||`, `&&` or `??`, spread in or taken from an array literal,
also `window.setTimeout`, and a timer used other than as a direct call, `setTimeout.call(…)`), HTML
written or parsed from a string in any use (`innerHTML`, `outerHTML`, `srcdoc`, `insertAdjacentHTML`,
`setHTMLUnsafe`, `createContextualFragment`, `parseFromString`, and `write`, `writeln` and `open` of an expression
named like a document: `document`, `el.ownerDocument`, `frame.contentDocument`, `Document.prototype`; also through
brackets, and `dangerouslySetInnerHTML`, also as an object key), `<script>`, `<iframe>`, `<frame>`, `<object>`,
`<embed>`, `<link>`, `<portal>`, `<form>`, `<base>` and `<meta>`, media elements (`img`, `audio`, `video`, `source`,
`track`, `input`, `image`, `feImage`) whose URL may leave the app (allowed are app paths, `#` fragments, `blob:` and
`data:` URLs, for `srcSet` in every candidate; `/\` counts as leaving), spread attributes on media elements other than
`<input>`, and `createElement` of such elements other than `input` (also React's `createElement` imported by name).
Every wallet file is checked, whatever its script extension (JSX also in `.js`, platform files such as
`wallet-client.web.ts`) and also in a subfolder of a wallet name (`passkey-*/`); no other file may carry a wallet name
or sit in such a subfolder (a `package.json` there could redirect the import), and a symbolic link with a wallet name
fails (webpack resolves imports from its target), so an import of a wallet name always reaches a checked source file.
The check is by name: a local name equal to a checked global (`const caches = new Map()`) is reported, so rename it. A
syntax check cannot follow every indirection, and the review rejects these: a global object or a document under
another name, `Reflect.get`, `Reflect.set`, `Object.getOwnPropertyDescriptor` or `Object.assign` on a global object
or an element, destructuring in a `for … of` assignment or from nested arrays, a wrapper that hands a per-file
exception on (`export const useX = () => useWalletContext()`), a computed object key spread into JSX, a tag name or a
string for a timer passed through a variable, setting `.src` or `setAttribute` on an existing element, an
`<input type="image">` whose `src` comes through a spread or is set later, `cloneElement` with a new URL, components
of the allowed packages that render such elements (`StyledVideoGrid` of `@dfx.swiss/react-components`,
`<Form reloadDocument>` of `react-router-dom`), `FontFace`, `Notification` with an icon, worklets, a link's `ping`,
navigation by script that carries wallet data (`window.open`, `location`), and styles (a CSS `url(…)` outside the
app). A pull request that breaks it is rejected.

## Contracts with wallet-api and the DFX packages

Code that talks to wallet-api or uses `@dfx.swiss/core`, `@dfx.swiss/react` or
`@dfx.swiss/wallet` follows what the service and the package actually do, not
what a call looks like it should return. Three corrections after the passkey
wallet moved to wallet-api came from such assumptions (#1709, #1710 and #1714 on
`staging`, brought to `develop` with #1723):

- **Optional fields and error codes.** Type a response field as optional when
  the service may leave it out, and handle every documented error code by its
  `code`, for example `register/finish` and `authenticate/finish` without a
  credential ID, and HTTP 404 with `PasskeyCredentialNotFound` for a passkey the
  service never registered. Test each of these shapes.
- **Use the package's protocol.** When the package offers the flow (for example
  `LoginAutoSigner` for the DFX login signature, or `BitcoinSend.submit()` of the
  kept signed payment after a failed submit, never a new `send()`), use it and
  handle its errors instead of rebuilding the flow from lower-level calls.
- **Data the previous code wrote.** Before code reads a storage key, find out
  what earlier versions — of this app or of a package that uses the same key —
  stored there, and handle that shape: a legacy entry under the same key as the
  SDK's `CredentialCache` broke registration until it was migrated.

## Launch state

A launch is a standalone page load whose URL brings login credentials:
`?session=`, or `?address=` together with `&signature=`. Before React starts,
such a load clears what an earlier visit stored — the session token, the active
wallet, the stored parameters and the redirect target — and only then stores
what it brings itself (`src/util/boot-standalone.ts`). A load that brings only
`redirect-uri` is not a launch: it replaces the stored redirect target and keeps
the session.

- A redirect target never outlives the launch it came with. A target that
  survives into a later launch hands that launch's order to the wrong wallet
  (#1689).
- Launch credentials are dropped when another login or a session start replaces
  the session, and a session that the API rejects after an account merge is
  renewed once for the current launch instead of logging the partner out
  (#1700).
- Test both: a launch after one with a target, and the return after the change
  that invalidates the session.

## Installable app

The wallet is installable as an app (Add to Home Screen, Install app). `/wallet` and its subpages are served from
`wallet.html` with `public/wallet-manifest.json` (start URL `/wallet`, `display: standalone`, white theme and
background like the wallet page, icons of 192 and 512 pixels and a maskable one), and with the tags Safari on iOS
reads when the page is added to the home screen (`scripts/wallet-html.js`: open without the browser bar, default status
bar, name "DFX Wallet"). Every page uses the opaque `public/icons/apple-touch-icon.png`, because iOS fills a transparent
home screen icon with black. The icons in `public/icons/` show the DFX mark of `src/static/assets/logo-dark.svg` (the
"D" with its two circles) centred on white: at 72 % of the width in `icon-192.png` and `icon-512.png`, at 60 % in
`icon-maskable-512.png`, so the mark stays inside the central circle of 80 % that every mask keeps, and at 66 % in the
180-pixel `apple-touch-icon.png`. These are static
files that the browser reads before any script runs, so they are the same in every environment.

The switch `pwaAppShell` (see [Feature configuration](#feature-configuration)) turns on the rest:

- **The app-shell service worker** (`src/service-worker.ts`, built into `/service-worker.js`; the logic is in
  `src/pwa/app-shell-worker.ts`). It keeps only the static app shell of its build: the documents `/` and `/wallet`, the
  main script and style, the two web app manifests and the icons, loaded on install past the HTTP cache. Further
  content-hashed files under `/static/` that the same build produced are kept when a page first loads them. It never
  keeps wallet data, an API answer or any other response, and it does not answer them: a request to another origin
  (the DFX API and wallet-api have hosts of their own), a request that is not `GET`, `/v1/*` and every other path go to
  the network as if there were no worker. An answer under `/static/` is kept only when it is a complete same-origin
  answer that is not HTML, so the app shell that answers a missing file is never kept as a script.
- **Updates.** A page and a public file of the shell (the manifests and the icons) are always loaded from the network
  first; the kept `/` and `/wallet` and the kept public files answer only when the network fails (an offline start:
  the app starts, and the wallet shows its data once wallet-api answers again). Only the main script and style are
  kept on install; the other scripts and styles of the build are kept when a page first loads them under the worker.
  An offline start therefore has every screen whose files a page loaded under the worker before, and a screen whose
  split file no page loaded yet fails to open until the network is back. The next start
  after a deploy runs the new version. A new worker waits until no
  page of the old one is open, then deletes the caches of earlier builds and the files under `/static/` its build no
  longer has. `public/_headers` serves `/service-worker.js` with `no-cache`, and `public/_routes.json` answers it 404
  when it is missing.
- **Registration.** `src/pwa/installable-app.ts`, called from `src/index.tsx`, registers the worker on a top-level
  page of a production build. A page in a frame (a partner site that embeds the app) and the widget never register
  it; the widget build drops the worker (`config-overrides.js`).
- **No zoom into form fields on iOS.** On an iPhone or iPad the same file adds `maximum-scale=1` to the viewport, so
  focusing a field with text below 16 pixels does not zoom the page; iOS still lets a person zoom with two fingers.
  Other browsers keep the viewport as it is, because there the limit would also stop zooming with two fingers.

With the switch off (`stg.json` and `prd.json` today), a page registers nothing and keeps its viewport, and the worker
of that build answers nothing, deletes its caches and unregisters itself, so switching it off also removes a worker an
earlier build installed. Every start of a top-level page of that build also unregisters any worker of the app and
deletes the caches above, whether a worker still controls the page or not: an old worker that still controls an open
page can keep files again after it was unregistered, and the next start removes them.

The worker and the wallet client rule: the worker is not a wallet file, no wallet file imports it or its
registration, and it carries no wallet datum, because it never keeps or answers a request to wallet-api or the DFX
API (see [Wallet client rule](#wallet-client-rule)). A change that lets it keep or answer such a request breaks that
rule.

The browser offers the installation itself (the install button of Chrome and Edge, the menu of Safari and Firefox);
the app shows no install button of its own. The safe areas of a phone with a notch stay with the browser: the viewport
does not use `viewport-fit=cover`, so the page does not extend into them and the browser lays it out as before.

## Compliance AML UI

Manual `amlCheck = Pass` is **Admin-only**. The Compliance UI hides Pass for non-Admin roles
(`canManuallySetAmlPass`); the API is the source of truth and rejects Pass fail-closed for
Compliance and lower. Prefer Fail or Reset so the automatic AML pipeline can re-decide.

## Staff screens

- **No SuperAdmin role.** SuperAdmin is not a session role in this app: `Admin` covers it, and the
  page guard (`SUPPORT_DASHBOARD_ROLES`) does not admit it. When the API admits SuperAdmin, the
  screen's role check admits `Admin` and never lists SuperAdmin separately (#1684).
- **One audited operation.** A staff change that needs a reason and a log entry is sent as one API
  operation that writes both, for example `PUT userData/:id/operatorMutation`. Do not send the log
  and the change as two browser requests: a browser that switches customers, reloads or closes
  between them leaves a change without its log entry (#1682).
- **Late answers.** An answer to a request that updates a form (save, load, delete) can arrive
  after the screen has moved on to another account, or back to the same one (A → B → A). Such an
  answer must not close a form, release a lock or show a message. Comparing the account id is not
  enough, because after A → B → A an old answer matches again (#1684). The existing staff screens
  use an attempt number that the screen raises on every account switch, with a lock that keeps a
  second save from overlapping the first; an equivalent means, for example cancelling the request
  on the switch, is fine as well. When a late save succeeded and its account is shown again, the
  reload of that account still runs (#1686).
- **Amounts in the shown notation.** An amount field accepts the notation the screens show,
  including the Swiss thousands separator (`1’000`), and keeps rejecting wrong grouping, fractions
  where none are allowed, signs and exponents. Test the round trip: what the screen formats, the
  field parses back to the same value. A field shared by several screens is tested on each (#1692,
  #1697).

## Testing

### Real tests

Every function of the website is covered by a real test. A function without
that test is not done. Reviewers enforce this with [REVIEW.md](REVIEW.md).

A real test performs the function the way a visitor does. It uses the real
frontend, this service's real API, and this service's real database. It starts
from the screen a visitor sees, carries out the visitor's action, and checks
the result the visitor would see. It does not carry out the function's outcome
for the application, and it does not plant that result. A row written in the
database may be the visitor's starting state. It may not be the outcome.

A fake test is forbidden. A fake test replaces any part of a website function
and is then treated as proof that the function works. Replacing the screen,
the visitor's action, the session, the router, the navigation, this service's
API, or this service's database, and then treating that as the proof, is a
fake test. Opening a screen without performing the function, and then treating
that as the proof, is a fake test. A reality declaration, a comment, a green
unit test, a screenshot of the idle screen, or a route that was only opened
does not make a fake test acceptable.

A handbook baseline that only opens the screen and takes a screenshot, and a
unit test required by the coverage rule below, are not that proof. Adding
them does not by itself reject the pull request. They do not cover the
website function.

A pull request that adds or changes a website function is rejected unless the
same pull request contains a real test of that function and that test has run.
A pull request that adds a fake test, or that presents a fake test as the
coverage of a website function, is rejected. Removing a fake test is allowed.
A green check that did not run the real test does not satisfy this rule. For a
pull request into `develop`, a maintainer starts the full-stack harness on its
branch by hand (see
[Starting the long runs by hand](#starting-the-long-runs-by-hand)) and links
the run in the pull request, or the pull request is paired with its backend
companion as described under
[Paired backend and app pull requests](#paired-backend-and-app-pull-requests)
and the paired coordinator runs the one shared stack. A job that records
`mode=none` is not a run. A function this pull request does not touch is not
an excuse to add a fake test, and a fake test that already exists does not
count as the real test of a function this pull request changes.

A unit test of pure logic may exist. It is not coverage of a website function,
and it must not stand in for the real test.

Replacing an external provider does not cover a website function. The
visitor's action still runs through this frontend, this service's API, and
this service's database.

### A38

This repository requires A38 according to the canonical A38 standard in
[DFXswiss/agent](https://github.com/DFXswiss/agent/blob/3528240c62d72e8f50f8ec5ddda0c4d213f0f04a/docs/a38.md)
at commit `3528240c62d72e8f50f8ec5ddda0c4d213f0f04a`. Repo job selection:
`.github/a38.json`. Target-branch applicability and fork workflow approval:
`.github/pr-guard.json`. Pull request events reach the guard without
`pull_request_target`: the permission-less
[`.github/workflows/a38-pr-event.yml`](.github/workflows/a38-pr-event.yml)
(`a38 pr event`, one `echo`) runs on `pull_request`, and its completion starts
the guard on `workflow_run`; the pinned guard resolves the pull request by its
head branch and head commit. The signal follows the open draft DFXswiss/agent#623,
which the pinned guard documentation does not describe yet. `workflow_approval.workflows` stays a required field
there but no longer filters: after a fresh enforce pass the guard approves
every initial held fork `pull_request` run. `dfx pr guard` is
[wired in](https://github.com/DFXswiss/agent/blob/3528240c62d72e8f50f8ec5ddda0c4d213f0f04a/docs/a38-guard.md#how-fork-github-actions-are-meant-to-work).
`.github/pr-guard.json` also turns on the held-run drain (`held_run_drain`): on the
all-open reconcile (`schedule`, or `workflow_dispatch` without a pull request number)
the guard deletes never-started held fork `pull_request` runs that no open pull request
on the same fork and branch still needs, with the `actions: write` permission it already
has. Protection rules and bounds are in the pinned guard documentation.

This is a **public** repository. GitHub-hosted runners execute the heavy suite
(Jest, `build:dev`, `widget:dev`, handbook smoke, full-stack E2E, CodeQL).
A38 does not replace those GitHub checks. The author report only covers the
light local jobs in `.github/a38.json` (`npm run lint` and
`npm run format:md:check`). Do not run Jest, production builds, widget
builds, handbook Docker, or full-stack E2E locally for A38.

Draft pull requests run the GitHub PR CI jobs. GitHub holds fork runs from
external contributors as `action_required`. Ready does not start CI. After a
fresh A38 enforce pass on
the current head, `dfx pr guard` approves those waiting initial runs, then sets
Ready when the review rule below is met, required GitHub jobs are green, and
the PR is mergeable.
A draft that a person sets stays draft until a person marks the pull request
Ready or a first-run review comment posted after that draft names the current head.

Two reviews are required before Ready. One review is enough only when the
pull request opener is listed in one_review_authors in the trusted
.github/pr-guard.json on the default branch. A missing file, a missing key,
or an empty list keeps two reviews required. An entry that exists only on
the pull request head does not count.

The newest well-formed second review comment that covers the current head returns a Ready
pull request to draft when its `blocks_merge` is true and it counts at least
one defect; a newer well-formed second review with `blocks_merge` false clears
that. The merger
does not click Approve and run workflows. Do not ask a maintainer to approve
workflow runs. Post the light A38 report on the current head.

### Test architecture

`docs/test-architecture.md` describes the test layers this repository owns, with
measured numbers for the current state, and points at the canonical
cross-repository description in `DFXswiss/backend`. Read it before adding a test
layer, moving a test between layers, or extending the full-stack harness. (Given
as a path rather than a link on purpose: the handbook build renders every markdown
file to HTML, and its integrity check then requires every relative reference
beginning with `docs/`, `assets/` or `screenshots/` to exist in that output — which
a reference to a `.md` file never does, since only the rendered `.html` is there.
References outside those three prefixes are unaffected, which is why the link to
`e2e-stack/README.md` further down is fine.)

Two obligations bind every pull request. They are rules of this file. They do
not follow from `docs/test-architecture.md`, and the reality-declaration
section there does not relax [Real tests](#real-tests).

- **A website function is not pushed down to a lower layer.** The lowest layer
  that can express it by replacing part of it is not coverage. A failure that
  is not a website function, and that is reachable against a real database,
  does not belong in a browser test. The processing chain behind the API is
  not testable from this repository at all.
- **A fake test of a website function is forbidden, not declared.** A reality
  declaration does not permit one. Where the harness replaces something that
  is not the website function — an external provider, a cron job, or the
  migration chain — or writes a starting row, a placeholder, or a suppressed
  side effect, the declaration in `docs/test-architecture.md` changes in the
  same pull request. Each entry says in one plain sentence what a green run
  does **not** prove. That sentence is a limit. It is not coverage, and it
  does not excuse a missing real test.

### Unit tests

A unit test does not cover a website function. Coverage of a website function
is only the real test under [Real tests](#real-tests). A test that replaces
the screen, the session, the router, or this service's API and then claims to
have tested the function is a fake test and is forbidden.

```
npm run test
```

A test that acts after a load waits for what the screen shows once that load
has started or finished, not for the first paint. A mock that answers at once
hides the order: the screen can paint before the effect that starts the request
has run, and a test that settles or rejects "the" request then hits a
placeholder (#1702). Hold the answer in a deferred promise, wait until the
request was made, then settle it and assert the result.

Draft pull requests run the PR CI jobs. GitHub holds fork runs from external
contributors as `action_required`. Ready does not start CI. After a fresh A38
enforce pass on
the current head, `dfx pr guard` approves those waiting initial runs. Do not
ask a maintainer to approve workflow runs. When the job runs, develop PRs
without `ci:full` run Jest `--findRelatedTests` on changed files under `src/`
and `functions/`. A PR with no such files and no full-run trigger records
`mode=none` and skips the suite without failing. Apply `ci:full` to force the
full suite, as do PRs into `main`, a bare `workflow_dispatch`, unsafe path
characters, test/build infrastructure, and deleting or renaming files under
`src/` or `functions/`. Lint, Markdown formatting (`format:md:check`),
`build:dev` and `widget:dev` always run in full when the job runs. A standard
PR into `develop` (no `ci:full` and no active pair) must finish CI in under 10
minutes wall-clock. In fact every run that a pull request or a pull-request
comment starts finishes in under 10 minutes: each of its jobs has
`timeout-minutes` of 9 or less, and jobs that run one after another share those
9 minutes. Build and test is three jobs that run side by side, each on its own
runner: Unit tests, Build app and Build widget (7 each). The required check
`Build and test` is the summary job after them (1); it passes only when all
three succeeded, so a failed, cancelled or skipped part fails it. Full-stack
E2E (2) starts after the same three jobs. The deploys that a push starts are
built the same way: lint and test, the app build and the widget build run side
by side (6 each), then the deploy job publishes both builds (3 for DEV, STG and
PRD; on STG and PRD it also runs the smoke test, which waits at most 75
seconds). The jobs of a DEV, STG or PRD run therefore take at most 9 minutes
together; from the measured times such a run takes 3.5 to 7.5. The limits are guards, not targets: on the GitHub-hosted
runners `npm ci` takes 0:35 to 2:05, the Jest suite 0:36 to 1:30, the app build
1:35 to 2:50 and the widget build 1:10 to 2:15, so Build app, the slowest job,
takes 2.5 to 5.25 minutes. Waiting counts too: the limits bound the jobs at 9 minutes and leave
the tenth for the jobs to get their runners. A run never queues behind another run unless it
must: pull-request runs and all deploys (DEV, STG, PRD and the handbook) cancel
the older run of the same pull request or branch instead of waiting for it, so
an older deploy never goes live after a newer one. Only `dfx pr guard`
(one group per head commit for its event runs, comment runs per pull request) and the release pull-request job
keep one run at a time and wait for the run in progress; they have a limit of 4,
so waiting plus running stays at 8 minutes or less. The guard's all-open sweep
(schedule, or a manual run without `pr_number`) has its own repository-wide
group and 45 minutes; it is neither a pull-request nor a push run. The full-stack E2E job in PR CI
therefore never brings the stack up, not with `ci:full` and not for a pull
request into `main`; it only records `mode=none` or verifies a paired
attestation. Full-stack E2E is called from PR CI after the three parts of Build and test succeed,
so it cannot start while unit tests are still queued. The long runs (the stack,
paired runs) start only by hand, by `repository_dispatch` or on a schedule; see
[Starting the long runs by hand](#starting-the-long-runs-by-hand).

#### Coverage

Every file a pull request touches must reach **100 % statement, branch, function
and line coverage**, for every file Jest instruments — `src/**/*.{ts,tsx,js,jsx}`
minus `src/**/*.d.ts`, the two globs `collectCoverageFrom` in `package.json` is
built from. Translation JSON, lock files, assets, type declarations and
documentation carry no coverage and are not measured. Measure per file:

```
npm run test -- --coverage --collectCoverageFrom='src/screens/example.screen.tsx'
```

Partial coverage hides exactly what a code review cannot see either: error paths,
guard clauses and the state combinations a screen only reaches in production. If
a line genuinely cannot be exercised, delete it rather than excluding it from the
measurement.

CI runs the Jest suite without a coverage gate; the Node suites of the pairing
coordinator and of the lint-job checks are enforced at 100 % lines, branches
and functions, and the review-gate Python suite at 100 % lines and branches.
The rule is still mandatory for every file (see
[Complete test coverage is mandatory](#complete-test-coverage-is-mandatory)) and
reviewers reject a pull request that leaves a touched file below 100 %: state
the per-file numbers in the pull-request description and let the reviewer check
them against the diff. Most files in this repository are far below the mark
today, so touching a long-neglected one means bringing that whole file up — plan
for it rather than discovering it in review.

### Visual regression tests (Playwright)

The Playwright specs under `e2e/` render the app and compare screenshots with
the committed baselines in `e2e/screenshots/baseline/`. **Every pull request
runs the comparison in GitHub Actions** (`.github/workflows/visual.yml`, check
`Visual regression`). A difference or a missing baseline fails the check, and
the `visual-diff-*` artifact of the run holds the expected, actual and diff
images.

#### One environment

Baselines are made and compared only in CI, in one pinned environment: the
official Playwright image (`mcr.microsoft.com/playwright`, the version of
`@playwright/test` in `package-lock.json`, pinned by digest) on a GitHub-hosted
`ubuntu-24.04-arm` runner. Their names end in `-chromium-linux.png`. A run on
macOS or in another image has no baselines to compare with; do not commit
screenshots from your machine. `node scripts/checks/visual-image.mjs` (lint
job) keeps both workflows on the same pinned image of the lock file. A new
Playwright version changes the image and every baseline in the same pull
request. The digest names a multi-architecture image; the runner uses its
`linux/arm64` variant, so a run to reproduce CI uses that variant too
(`docker run --platform linux/arm64 …`). The workflows install with
`npm ci --ignore-scripts`: the image has no compiler for the native modules
without an arm64 build, and the dev server needs none of their install scripts.

`playwright.config.ts` fixes everything else a screenshot depends on: viewport
1280×720 at device scale 1, locale `en-US`, time zone `Europe/Zurich`, light
colour scheme, disabled animations and a hidden caret (a spec that needs
`prefers-reduced-motion` sets it itself; the gate does not force it). The gate
reaches no deployed environment: the API address of the dev server is a closed
local port (`http://127.0.0.1:9`), every request to another host fails at once,
and each spec answers the API calls it needs with `page.route`. Gate specs import
`test` and `expect` from `e2e/visual/fixtures.ts`: it answers pictures of other
hosts (the DFX logo, the wallet card background, tiles, partner logos) from the
copies in `e2e/fixtures/external/<host>/<path>`. A picture without a copy fails
the test with its address, so a broken picture never becomes a baseline: add the
copy (`VISUAL_RECORD_EXTERNAL=<file>` lists every missing one in a full run
instead of failing). The fixture also fails a test when the dev server's error
overlay ("Uncaught runtime errors") is open at its end: the app threw, and a
baseline of the overlay would test no page. A spec that shows the date of today,
or a time span up to now (for example how long a customer has waited), fixes the
clock (`page.clock`) at an instant, so the result depends neither on the
runner's time zone nor on the hour of the run. `e2e/visual/screenshot.css` is
applied to every screenshot: it hides what differs between runner machines
although the page is the same (the moving arc of the loading spinner, frozen as
a dot of a few pixels), each rule with its reason. Before its screenshot a gate
spec waits for the last part of the page to appear (a text or field of the
loaded page), never only for something that already shows while the page loads
(a banner, the URL, the header): on a busy runner the update run would otherwise
commit the loading page as the baseline.

#### What runs where

- **Gate** (project `chromium`): every spec directly under `e2e/` whose own
  source takes a screenshot, except the specs in
  `e2e/visual/live-backend-specs.json`. Ten shards run side by side, each with
  `timeout-minutes: 7`, and the summary job `Visual regression` (1 minute)
  passes only when every shard passed. A cancelled shard (timeout or cancelled
  run) is reported as such and still fails the check. The only tolerance is
  Playwright's per-pixel colour threshold of 0.2 (written out in
  `playwright.config.ts`), which absorbs anti-aliasing noise: one pixel beyond
  it fails the check. A gate spec sets no tolerance of its own (`maxDiffPixels`,
  `maxDiffPixelRatio`, `threshold`, or its own `toHaveScreenshot`
  configuration), and the lint job refuses a gate spec that does. A colour
  change smaller than that threshold can pass, so check colours in the updated
  images as well.
- **Live backend** (project `local`, not in CI): the specs listed in
  `e2e/visual/live-backend-specs.json`, each with its reason. They sign in
  against a running DFX API or read its database, so they cannot be
  deterministic in CI. The one exception is `spar-place-map.spec.ts`: it
  answers the API itself, but its map renders a live third-party map style with
  WebGL, a declared deviation named in the list. A test that needs no live
  backend belongs in a gate spec of its own, not in one of these files. Their
  baselines keep the old macOS names
  (`*-chromium-darwin.png`) and are not compared anywhere. Moving such a spec
  into the gate means answering its API calls with `page.route` and taking it
  off the list. The specs that take no screenshot are in this project as well.
  Run them by hand against the local API (see the API repository's README quick
  start; the API and this repository are sibling folders):
  ```
  REACT_APP_API_URL=http://localhost:3000 npx playwright test <spec> --project=local
  ```
  Specs that log in by mail reuse the full-stack harness fixtures: install them
  with `npm ci --prefix e2e-stack` and set the `E2E_*` variables the spec names.

#### Updating baselines

When your change affects the UI, regenerate the baselines in CI and keep the
commit in your pull request:

- Add the label `visual:update` to the pull request (its branch must be in
  this repository), or run
  `gh workflow run visual-update.yml --repo DFXswiss/app --ref <branch>`.
- `.github/workflows/visual-update.yml` renders every gate screenshot of the
  branch in the pinned image and commits the changed and new baselines, removes
  the ones no test takes any more, and removes the macOS baselines of every gate
  spec. A screenshot that the gate would still accept as its committed baseline
  keeps the committed file (`scripts/visual/keep-matching.cjs` with Playwright's
  comparator at the gate's threshold), so a few pixels of noise between runner
  machines never rewrite the baseline of a screen you did not touch. It commits through the GitHub API, so the commit is signed and verified,
  and it moves the branch only from the commit it rendered. The branch and its
  commit come from the event, never from the rendering jobs, and `main`,
  `develop` and `staging` are refused. The rendering jobs run the branch's code
  and npm packages with a read-only token and no secret; only the commit job
  writes, and no npm package or app code runs there (only
  `scripts/visual/commit-baselines.mjs` of the run's own commit, which, like the
  workflow file, only people with write access change). It removes the label
  when it starts, so adding the label again starts the next update whatever the
  outcome.
- GitHub does not run the workflows of the baseline commits by itself: their
  runs wait for a maintainer's approval ("requires action"). Push your next
  commit (or run `gh workflow run visual.yml --ref <branch>`) to run the gate on
  the new head.
- A pull request from a fork cannot use the label. Its author runs the same
  workflow in the fork
  (`gh workflow run visual-update.yml --repo <fork> --ref <branch>`), which
  renders in the same image and commits to the fork's branch.

Review the updated images in the pull-request diff: only the screens your
change touches may differ.

#### Passkey wallet coverage

Every user-visible state of the passkey wallet (the files
`src/components/home/wallet/passkey-*.tsx` and `connect-passkey.tsx`, and every
route of `passkey-wallet-routes.ts`) has a baseline, listed in
`e2e/visual/passkey-catalog.json`. A state that no visitor can reach names the
reason instead (`unreachable`). `node scripts/checks/passkey-visual-catalog.mjs`
(lint job) fails when a UI file, a route or a state has no committed baseline,
or when a baseline of a catalogued spec (`passkey-login.spec.ts`,
`passkey-wallet.spec.ts`, `passkey-wallet-states.spec.ts`,
`wallet-entry.spec.ts`) belongs to no state. A screenshot a spec no longer
takes disappears with the next update run, and its state then fails as not
committed. A new passkey screen or state therefore comes with a screenshot in
the spec that owns it (or in `e2e/passkey-wallet-states.spec.ts`) and a catalog
entry.

## No forced backup in the passkey wallet

Creating a passkey wallet does **not** offer, require or chase a backup of the
recovery words. This is a deliberate business decision of the product owner,
not a bug. The user can start right away and is not patronised: whether to make
a first transaction of any size without a backup is solely the user's decision
and responsibility. The words stay available on request under Settings →
"Export recovery phrase" (`passkey-words-sheet.tsx`), behind the warnings that
sheet shows.

- Reviews do not report a missing forced backup, a missing backup reminder or a
  missing backup step at creation as a defect.
- A pull request that adds such a step, a reminder or a block before the first
  transaction changes this decision and needs the product owner's written
  approval on the pull request.

Possible later, **not implemented** and not to be implemented without a
decision of the product owner:

1. A strong, amount-dependent warning later in the flow when no backup exists:
   nothing at about 100 EUR, a clear "You have no backup yet. Are you sure?" at
   about 1000 EUR.
2. DFX delivers bought coins to a passkey wallet above an amount X only when the
   receiving wallet has a sufficient backup.

## Handbook

The handbook assembles the committed Playwright baselines, the design tokens and
the Markdown documentation of this repository into a static site. It is built by
`scripts/handbook/build.js`; see `docs/handbook/README.md` for the sources and
the build guards.

**Handbook coverage must be complete.** Every screen or flow a pull request
changes has to be represented there:

- a committed Playwright baseline under `e2e/screenshots/baseline/`, covering each
  visual variant the change introduces — for example both sides of a device or
  mode split, not just the one you happened to look at, and
- an entry in `scripts/handbook/metadata.json` giving the flow a title and a
  description.

If the screen you touched has no baseline yet, create one. That is the case this
rule exists for: a screen you changed is affected, whether or not it had a
baseline before. The update workflow (see
[Updating baselines](#updating-baselines)) writes missing baselines as well as
changed ones, so the same run covers both, and the review of the updated images
still applies. If the screen has no spec
at all, add one next to the existing specs in `e2e/` — a spec that navigates to
the screen and takes one `toHaveScreenshot` per visual variant. That spec is
only the handbook baseline. It is not the real test of the function.

A visual variant is every state a visitor can see after the change: the resting
view of a loaded form or panel with its new lines, each error message a save
can show, and the confirmation. An existing full-page baseline that shows the
changed area is affected by the change too; regenerate it. Name every variant
you leave out, one by one, in the declared deviation of the pull request (#1682
added the save's not-enabled error as `compliance-user-20`; #1731 had to name
the loaded form's new line in its deviation, not only the confirmation).

A handbook spec that answers the API itself (`page.route(…)`) only brings the
screen into the state it photographs and takes the screenshot; clicking Save to
show a save error answered by a fixture is fine. It does not assert the outcome
of a change against the intercepted answer: checking what a save, reset or other
change did is the real test's job in `e2e-stack/` (#1724).

The build itself does not enforce any of this: it guards a global screenshot and
document floor, and a missing `metadata.json` entry is accepted silently, falling
back to a title derived from the file name — only an orphaned entry, one with no
matching screenshots, produces a stderr warning (see `docs/handbook/README.md`).

The registration is enforced by `node scripts/handbook/metadata-check.js`, which
the lint job runs on every pull request. It fails when a screenshot group the
build renders has no `metadata.json` entry, when a spec under `e2e/` whose own
source calls `toHaveScreenshot` or `toMatchSnapshot` has none, when an entry
lacks a title or a description, and when an entry has no committed baselines.
The specs listed in its `KNOWN_ORPHANS` had no committed baseline when the check
was introduced. A spec that leaves the list never returns to it. Adding a new
spec to the list is a declared deviation that needs the reviewer's written
grant; a test pins the list, so the addition shows in the diff. Baselines of a
gate spec come from the update workflow, never from your machine. Whether every
changed screen and every visual variant has a baseline is still checked in
review: the check sees files, not screens.

## Translations

The catalogs in `src/translations/languages/` (German, French and Italian) carry
the same texts. A pull request that adds, renames or removes a text does so in
every catalog, with a real translation in each, and keeps the `{{placeholders}}`
of the text in every language (#1720, #1722, #1740).

The lint job enforces this with `node scripts/checks/translation-catalogs.mjs`:
it fails when a catalog lacks a text another one has, when a translation is
empty or not a string, or when the placeholders of one text differ between the
languages or drop a placeholder of an English key. Run it locally before you
push a catalog change. Whether each text is really translated, and not copied
from another language, is still checked in review.

## Colours come from the Tailwind theme

`tailwind.config.js` sets `theme.colors`, not `theme.extend.colors`, so it
replaces Tailwind's default colour palette; `src/styles/tailwind-v3-compat.css`
clears Tailwind 4's default palette (`--color-*: initial`) for the same reason.
Only the colours defined there exist as named classes. Tailwind 4 generates
`transparent` and `inherit` without a theme colour; the classes with them that
existing components carry are listed there as not generated, because they never
had an effect. A default
colour class such as `text-red-600`, `bg-red-50` or
`border-blue-500` generates no CSS, so the element shows the wrong colour instead
of the intended one: text keeps its inherited colour, the background stays
transparent and a border is drawn in `currentColor`.

- Use a theme colour from `tailwind.config.js`, for example `text-dfxRed-100`,
  `text-primary-red` or `border-dfxBlue-300`. Opacity modifiers work, for
  example `bg-dfxRed-100/20`.
- For an exact colour the theme does not define, use an arbitrary value such as
  `text-[#FF4444]` or `bg-[#4BB543]/10`, or an inline style such as
  `style={{ color: '#…' }}`.
- A test that checks the DOM passes either way, because the class is present.
  The missing colour only shows in a screenshot, so check the colours in the
  baselines you regenerate for a UI change (see
  [Visual regression tests (Playwright)](#visual-regression-tests-playwright)).

### Tailwind CSS 4 with the Tailwind 3 rendering

The app builds with Tailwind CSS 4 (`@tailwindcss/postcss`, swapped in by
`scripts/tailwind-postcss.js` from `config-overrides.js`, because react-scripts
ignores `postcss.config.js`) and keeps the rendering it was designed with in
Tailwind 3. `src/index.css` imports Tailwind 4's theme and utilities, the
Tailwind 3 Preflight (`src/styles/tailwind-v3-preflight.css`) and
`src/styles/tailwind-v3-compat.css`, which restores the v3 shadow scale, the
v3 breakpoints in px (v4's are in rem and follow the browser's default font
size), plain `hover:` (v4 applies it only on devices that can hover), the v3
`space-*`,
`divide-*`, `outline`, `outline-2`, `outline-none`, `transition`,
`transition-colors`, fraction (`w-1/3`, `basis-*/12`), `drop-shadow-none` and
`bg-gradient-to-r` rules and the `*-opacity-*` combinations that
`@dfx.swiss/react-components` ships. Tailwind scans only the `content` globs of `tailwind.config.js`
(`source(none)` in `src/index.css`), as Tailwind 3 did. When you change it:

- The display classes (`block`, `inline-block`, `inline`, `flex`,
  `inline-flex`, `table`, `grid`, `contents`, `hidden`) come from
  `src/styles/tailwind-v3-display.css` in the Tailwind 3 order, before the
  generated utilities: v4 sorts them alphabetically, so `inline-block flex`
  (the buttons of `@dfx.swiss/react-components`) would lose `flex` and a
  `hidden` button would show. Another display class needs its entry there.
- A new `space-*`, `divide-*`, outline width or thirds/twelfths fraction class
  (or a new variant of one, or a variant of `transition`/`transition-colors`)
  needs its v3 rule and an entry in an `@source not inline(...)` line of that
  file; otherwise it renders with the v4 meaning (margin and border on the other
  side, an outline width that also draws the outline, a sub-pixel width, a
  transition that also fades the outline colour).
- Four v4 meanings that differ from Tailwind 3 and affect no element today:
  bare `ring` is 1px wide (v3: 3px), the `transform` class no longer sets an
  identity transform (so it creates no stacking context), a plain CSS or
  inline `transform` adds to a `translate-*`, `rotate-*` or `scale-*` class
  instead of replacing it (v4 uses the `translate`, `rotate` and `scale`
  properties), and a `group-*` variant has the specificity of two classes
  (v3: three), so it ties with a `hover:` class or a two-class rule on the
  same element and the order decides. Check the rendering when you use one of
  them.
- Plain CSS of the app (`src/index.css`, `src/wallet-design.css`,
  `src/components/home/wallet-transfer.css`) stays in `@layer utilities`:
  unlayered CSS beats every Tailwind 4 utility, whatever its specificity. The
  first `@layer` a browser sees fixes the order of the layers, and the widget
  bundle puts `src/wallet-design.css` before `src/index.css`, so
  `src/wallet-design.css` starts with the layer order
  (`@layer properties, theme, base, components, utilities;`); without it the
  Preflight in `base` beats the utilities. No other stylesheet repeats that
  line: the CSS minimizer keeps only the last of identical `@layer`
  statements, so a copy in a later file removes the one at the top and breaks
  the order again (the widget pixel comparison caught this once). `passkey-fonts.css` holds only font faces and a variable.
  Stylesheets of npm packages (MapLibre, React Flow, and
  `react-lazy-load-image-component/src/effects/opacity.css` in
  `src/screens/payment-link.screen.tsx`) stay unlayered; their class selectors
  do not compete with the utilities on the same elements today.
- `scripts/tailwind-properties.js` emits the defaults of Tailwind's `--tw-*`
  variables without the `@supports` guard, because the widget's shadow root
  ignores `@property`; do not remove it.
- `scripts/tailwind-srgb.js` writes the colours with an opacity modifier
  (`text-dfxBlue-800/40`, `bg-white/10`) as the sRGB values Tailwind 3
  generated; Tailwind 4 writes them in oklab (in development, which the visual
  gate renders, as `color-mix(in oklab, …, transparent)`), which the browser
  paints one colour step off on some pixels. Do not remove it.

## React 19 type bridges

The app runs on React 19. Three temporary declaration files keep code that was
written for the React 18 types compiling. None of them changes anything at run
time.

- `typings/react19-global-jsx.d.ts` restores the global `JSX` namespace
  (`): JSX.Element`) as an alias of React's own. New files import the type
  instead: `import type { JSX } from 'react'`.
- `typings/react19-use-ref.d.ts` restores `useRef<T>()` without an argument.
  New code passes the initial value: `useRef<T | undefined>(undefined)`.
- `typings/react19-callback-ref.d.ts` lets a callback ref return the element it
  stores (`ref={(el) => (refs.current[id] = el)}`). React 19 treats such a
  return value as React 18 did and calls the ref with `null` on unmount;
  `src/__tests__/react19-callback-ref.test.tsx` checks that. New code writes
  the callback with a block body: `ref={(el) => { refs.current[id] = el; }}`.

A pull request that touches a file which still relies on one of the three
declaration files migrates that file and covers it fully (see
[Coverage](#coverage)). Remove a declaration file once no file under `src/`
needs it: delete it and run `npm run build:dev`; the type check names every
file that still does. Remove the callback ref test together with its
declaration file.

## API access goes through the SDK

Every API call that `@dfx.swiss/react` already encapsulates must go through the
SDK. Do not hand-build an API URL and fire it with `fetch`, and do not fall back
to a raw `useApi().call` for a call the SDK covers.

If an SDK hook is missing a parameter or an endpoint, the fix belongs in the SDK
(DFXswiss/packages, `packages/react/src/hooks/`): add it additively so existing
callers stay source-compatible, release it, then consume it here. Working around
it at the call site moves endpoint knowledge — verb, query shape, response type —
into this repository, where it goes stale silently: the SDK gets updated, the call
site does not, and `call<T>()` type-checks against the generic you asserted
yourself, so nothing fails at build time.

The rule covers the route families the SDK encapsulates. Staff routes for which
the SDK has no hook family — the compliance and support lists, the `userData`
operator routes, the onboarding-fee and risk-status routes — go through
`useGuardedApi().call` in a hook under `src/hooks/`, like the existing staff
hooks (`risk-status.hook.ts`, `user-data-operator-mutation.hook.ts`). Check
`packages/react/src/hooks/` in DFXswiss/packages, or the installed
`@dfx.swiss/react`, before you ask for an SDK change: demanding a new
SDK family for one staff route is not a finding (#1696, #1699).

## Full-stack E2E tests

The full-stack harness under `e2e-stack/` runs the real frontend, API, and
Postgres together (external providers are mocked). Unlike the visual-regression
gate under `e2e/` — see [Visual regression tests (Playwright)](#visual-regression-tests-playwright)
above, which answers the API itself — this harness runs the real API and is
called from PR CI after the three parts of Build and test succeed. Draft pull requests run the job after them. GitHub
also holds fork runs from external contributors as `action_required`. Ready
does not start CI. After a
fresh A38 enforce pass on
the current head, `dfx pr guard` approves those waiting initial runs. Do not
ask a maintainer to approve workflow runs. In PR CI the job never brings the
stack up: a pull request without a pair records `mode=none` (the job still
runs), whatever its base or labels. A develop pull request that declares a
pair instead records `mode=paired-attested` after the trusted coordinator
verified its exact pair; see
[Paired backend and app pull requests](#paired-backend-and-app-pull-requests).
The pair runs once in the coordinator instead of starting a second stack in
either local job. The stack itself runs only by hand and every night on
`develop`; see [Starting the long runs by hand](#starting-the-long-runs-by-hand).

### Starting the long runs by hand

No run that a pull request, a pull-request comment or a push starts may take 10
minutes or more, so the runs that bring the stack up are started by a
maintainer (`workflow_dispatch`), by the backend's pairing notifier
(`repository_dispatch`) or by a schedule:

- **Full stack for a branch** (a feature branch, `develop`, or the head of a
  release pull request, which is `develop`):
  `gh workflow run e2e-stack.yml --repo DFXswiss/app --ref <branch>`. A run
  without `base_ref` is a full run against `DFXswiss/backend` at `develop`. For
  a change aimed at `staging`, add `-f base_ref=staging`; `-f api_ref=<ref>`
  picks another backend revision. Link the run in the pull request. A release
  pull request into `main` is merged only after a green full run on its head.
- **Nightly:** `e2e-stack.yml` runs the full stack every night at 02:00 UTC on
  the default branch (`develop`).
- **Paired pull requests:** after both review gates pass, start the shared run
  with `gh workflow run e2e-paired.yml --repo DFXswiss/app --ref develop -f app_pr=<app number>`
  (or `-f backend_pr=<backend number>`). A push to the backend side starts it
  through the pairing notifier (`repository_dispatch`).

These runs cannot start on a fork: `--ref` names a branch of this repository,
and the paired coordinator refuses an app head from a fork.

A pull request that adds or changes a website function must add or update the
real test of that function in this harness, and that test must have run. See
[Real tests](#real-tests). Opening the route, or injecting a finished session,
does not meet that rule.

Coverage of the route tree is enforced, not tracked by hand. The suite reads the
route definitions out of `src/App.tsx` and fails if a route is claimed by no test
file or by more than one, and — on a full run (`E2E_FULL_RUN=1`, which CI sets
whenever it brings the stack up) — if a route
was never actually opened by any test. The browser records every navigation it
makes, and the gate compares that recording against the route list, so a claim
pointing at a file that never visits the route does not satisfy it. Adding a route
therefore means adding a claim in `e2e-stack/specs/registry/` and a test that
navigates there. The ownership half — one claim per route, and every claim
naming an existing suite — needs no stack, so the lint job runs it on every pull
request (step `Check route ownership`); a route added without its claim fails
there (#1686, #1699, #1717, #1719). The navigation half runs only when the stack
comes up (a run started by hand, the nightly run, or a verified paired run); PR
CI does not enforce it. Opening a
route satisfies only this route gate. It does not satisfy
[Real tests](#real-tests). A green check on a run that records `mode=none` does
not satisfy that rule either; a paired run enforces the same full-run route
gate in the coordinator.

Run locally:

```
npm run e2e:stack
```

Details: [`e2e-stack/README.md`](e2e-stack/README.md).

### The passkey wallet in the harness

The harness also runs the passkey wallet's backend: [DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api)
with its own Postgres, its migrations and its sync service. The sync service reads a Bitcoin regtest chain
(bitcoind and electrs, as in wallet-api's regtest profile) and takes its prices from a mock of the price
source. A gateway forwards `<api>/v1/wallet/*` to wallet-api and every other path to the DFX API, as
front-api does in the deployed environments. The browser uses a Chromium virtual authenticator with the PRF
extension, so registration and login are real WebAuthn ceremonies. A change to a passkey wallet function
therefore gets its real test in this harness like any other website function
(`e2e-stack/specs/passkey-wallet.spec.ts` and the fixtures in `e2e-stack/specs/fixtures/passkey-wallet.ts`,
`wallet-api.ts` and `regtest.ts`).

wallet-api is built from the commit pinned in `e2e-stack/wallet-api.ref`. A pull request that needs a
wallet-api change pins the head commit of its wallet-api pull request there, so a full run of its branch
(see [Starting the long runs by hand](#starting-the-long-runs-by-hand)) tests both together.
Before that app pull request is merged, the pin moves to the merged commit on wallet-api's `develop`. A full
run of `develop` or `main` (the nightly run, and the run a release needs) and a run with `base_ref=main` fail
while the pin is not on wallet-api's `develop`. A manual run of the Full-stack
E2E workflow can name another ref with `wallet_api_ref`, for example `refs/pull/<n>/head` (not in a run of
`develop` or `main` or with `base_ref=main`).

A paused answer is not a run of the function. When the harness switches a
product off, every case of that product ends at HTTP 503 `TRANSACTIONS_PAUSED`
and proves only the paused state; switch the product on in `DISABLED_PROCESSES`
of the api service in `e2e-stack/compose.yml` (it overrides the value in
`e2e-stack/env/api.env`) and let its cases fail when the answer is paused, and
keep one separate case that pauses it on purpose (#1677, #1698). Assert the
paused state on the status and the `code`, not on the wording of the message:
the API sends one shared message for every product (#1687). A product the
harness cannot switch on — swap today, which the API's `loc` environment keeps
off through a feature flag — is the exception: its cases accept the unavailable
answer only with an entry in the reality declaration of
`docs/test-architecture.md` that says what a green run of them does not prove.

### Paired backend and app pull requests

A feature that needs one backend pull request and one app pull request is
declared as a pair in code. Add `e2e-companion.json` at the root of each pull
request's repository:

```json
{ "repository": "DFXswiss/backend", "pull_request": 6140, "app_pull_request": 1685 }
```

The app file names `DFXswiss/backend` and, as `app_pull_request`, its own app
pull request. The backend file names `DFXswiss/app` and contains exactly
`repository` and `pull_request`. Every number must be a positive integer. The
file is active when the pull request's own diff changes it, including `added`,
`modified`, `renamed`, `copied`, and `changed` rows. A row with status
`removed` or `unchanged` is inactive. An unchanged copy inherited from
`develop` does not pair anything, and deleting it removes the pairing.

The coordinator marks the pair invalid while the open app pull request's file
does not name that pull request as `app_pull_request`. A file on `develop`
therefore names a pull request that is already merged, or, if it was merged
before this rule, has no `app_pull_request`. Neither equals a file that names
its own open app pull request, so a rebase or a merge of the base keeps that
file in the diff (#1685). A merged app
side is read at its merge commit; a file merged there without
`app_pull_request` stays valid. On a conflict with another pointer on
`develop`, keep this pull request's companion.

Both companion files must be active and name each other's pull request. Both
pull requests must target `develop`. Every **open** side's exact head must
carry its own repository's complete A38 review state before any paired code
runs; each repository is evaluated with its own pinned guard checkout and the
guard identity from `.github/e2e-pairing/guard-identities.json`. The selected
first-review comment must name exactly that head. A companion merged into
`develop` is resolved through its immutable merge commit, not through moving
`develop`. The remaining open side is then re-resolved, re-reviewed and
re-attested against the companion's merge commit. A companion closed without
merge, or merged into `main` or any other base, makes the pair invalid and the
other open side receives a `failure` status.

The one shared run happens in
[`.github/workflows/e2e-paired.yml`](.github/workflows/e2e-paired.yml) on an
ephemeral GitHub-hosted `ubuntu-latest` runner. Its resolve and publish jobs
use a dedicated GitHub App token, while the job that executes the app and
backend heads has only `contents: read` and no App credential. The backend
read-only deploy key is used in exactly one fetch step, with an explicit
per-command `GIT_SSH_COMMAND`, and is removed before any pull-request-controlled
file runs. Because that job holds the deploy key, an open app pull request of a
pair must come from a branch of `DFXswiss/app`: the job refuses an app head from
a fork before it checks anything of it out, and the pair then receives a
`failure` status. Before the shared run, the App posts `pending` on every open head
with a description naming both full heads and the run:
`pair app#<A>@<app head> backend#<B>@<backend head> running <run id>`. Each
`<app head>` and `<backend head>` must be exactly 40 lowercase hex characters;
a short prefix is not an attestation. A result is the same description with
`run` instead of `running`, posted as a commit status `Full-stack E2E (paired)`
on every open head of the pair. The whole description stays below GitHub's
140-character limit.
The app-side `verify-attestation` runs in the app's `pull_request` workflow
without a token for the private backend repository. It binds the exact app
head, the app pull request, the backend pull request number, and the newest App
status on that app head; it cannot read the backend head. The backend side
(DFXswiss/backend#6154, `scripts/e2e-pairing` `verify-attestation`) binds both
exact heads. When the backend head moves, the backend notifier dispatches to
the coordinator, which re-resolves and replaces the App status on the app head
(`pending` or `failure`), so the app-side check then fails. The local
`Full-stack E2E` job accepts only a terminal `success`; a `pending` running
marker is not an attestation. The coordinator polls the local run every 30
seconds for at most 60 minutes after posting the result, then reruns its
`Full-stack E2E` job once the run has completed. If the deadline passes, it
warns and leaves the coordinator status posted. The local check never falls
back to an older success and never matches by wildcard. The result is therefore
one run of both exact heads, not two independent stacks.

Only `workflow_dispatch` and `repository_dispatch` start a shared run; the
schedule only reconciles. A pull-request event or a comment never starts one,
because no run started by a pull request may take 10 minutes or more. No
workflow uses `pull_request_target`, which GitHub restricts on public
repositories. Two signals with no permissions, no secret, no checkout and one
`echo` start the coordinator on `workflow_run` with the default-branch
definition. The `pull_request` signal
[`.github/workflows/e2e-paired-pr-event.yml`](.github/workflows/e2e-paired-pr-event.yml)
(an app pull request into `develop` that is opened, pushed, reopened or closed)
takes its definition from the merge commit with the base, so it covers every
pull request that merges cleanly, also a branch opened before the push signal
existed. The push signal
[`.github/workflows/e2e-paired-push-event.yml`](.github/workflows/e2e-paired-push-event.yml)
(a push to any branch but `develop` and `main`) takes its definition from the
pushed commit, so it covers a push to a branch that carries it, also during a
merge conflict. GitHub runs no `pull_request` workflow while a pull request has
a merge conflict. A push that both signals report invalidates twice. That never
produces a false green: the second invalidation posts the same `pending`
statuses again, and at most it cancels a companion's local run that the first
one restarted, so that check ends cancelled until the next run or the
reconcile repairs it. A
push to a head branch the push signal ignores (`main`) is reported by the
`pull_request` signal alone. Every push or event GitHub starts no workflow for,
for example a pull request with a merge conflict whose branch lacks the push
signal, a commit with a skip instruction such as `[skip ci]`, or a push made
with `GITHUB_TOKEN`, waits for the 30-minute reconcile, which then repairs the
companion's statuses; until then a companion's green `Full-stack E2E (paired)`
status can stay. The coordinator (`cli.mjs
resolve-event`) resolves the pull request through the API from the signal
run's head branch and head commit, never from the run's `pull_requests` list
or its artifacts. It takes the previous head of a push from the run name only
as a lookup hint, which can at most post `pending`. A fork pull request never
reaches the job that holds the App token. The event of a pull request from this
repository only invalidates (the signal at most 1 minute, the coordinator's
resolve job at most 8), and it does not wait: it posts every
status first (the previous companion's included), then reruns the local
`Full-stack E2E` jobs whose runs have already completed. A companion's local run
that is still in progress is cancelled (one API call with the pairing App's
token, no waiting), so its unfinished `Full-stack E2E` job ends as cancelled
instead of staying green. When the coordinator later reruns a local run (after
the new shared run publishes, or in the reconcile), a run that did not succeed,
such as one cancelled here or one where only the lint job failed, is rerun as a
whole, so `Build and test` runs again and `Full-stack E2E` reads the current
status. Rerunning only `Full-stack E2E` would be skipped behind a cancelled or
failed part of `Build and test` (a skipped check counts as passing), and rerunning only
the failed and cancelled jobs would keep a `Full-stack E2E` success from before
the invalidation. Only a successful run gets its single `Full-stack E2E` job
rerun. The pull request's own new run is left alone: its `Full-stack E2E` job has
not run yet and reads the new `pending` status. The scheduled reconcile does
not touch a fresh `pending` status. A stale green status cannot be reused; the new head
needs a new run started by hand
(see [Starting the long runs by hand](#starting-the-long-runs-by-hand)). A
backend `repository_dispatch` follows the same invalidation path as an app
push, using the dispatch's `before` head as a hint to find the previous
companion at that SHA, and then starts the shared run. A run is cancelled only
after the re-resolved heads prove that a head of the pair moved; a dispatch
does not cancel unconditionally. If both pull requests are open, merge order is
free for merges into `develop`: after one side merges into `develop`, a
maintainer starts the remaining side's run by hand; it resolves against that
side's merge commit and is re-run and re-attested. A side
closed without merging, or merged into `main` or any other base, fails the pair
closed. A pair whose both sides are already merged is not run.
The coordinator also reconciles every open paired pull request in both
repositories every 30 minutes, on any base, and repairs divergent and stale
pending statuses. It catches a retarget away from `develop` and any lost
notification. After an invalidation it also reruns the local required
`Full-stack E2E` jobs, and it replaces a running marker whose shared run ended
without a result with a terminal `failure`, then reruns those local jobs so a
later trigger can start a new shared run.
Reconcile leaves a stale review-gate pending only when every open head carries
that marker; otherwise it posts `pending`, reruns the local jobs of the open
sides, and publishes the gate result. A close-path inspection error and an
internal review-gate error are failures, never review-pending verdicts. The
resolve job sets up Node 24 before any CLI step, and a final cleanup step fails
closed after an earlier failure before the CLI runs.

Administrators provision the GitHub App on `DFXswiss/app` and
`DFXswiss/backend` with commit-status read/write, Actions read/write, Contents
read/write, Pull requests read, Issues read, and Metadata read. Both
repositories need the variables `E2E_PAIR_APP_CLIENT_ID` and
`E2E_PAIR_APP_SLUG`. The private key is **not** a repository secret: in
`DFXswiss/app`, create the GitHub Actions environment `e2e-pairing` with a
deployment-branch policy limited to `develop`, and store
`E2E_PAIR_APP_PRIVATE_KEY` as an environment secret there. The `resolve` and
`publish` jobs declare `environment: e2e-pairing`, so no pull-request workflow
— including a same-repository pull request that edits a workflow — can read the
key. No `A38_GUARD_APP_SLUG` variable is used. Contributors cannot provision or
bypass this App.
