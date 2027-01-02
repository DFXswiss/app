# Contributing

This repository works by the [A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md), which is defined
only there and is binding here. This file holds the facts of this repository: its commands, checks, workflows, lists,
product rules and its deviations from the method.

## Hard rule: every event reaches the user in under one second, event-based

This rule binds every change in this repository. Nothing is exempt from it without the decision that point 7 describes.

1. **Instant experience.** The user never waits for news. A new transaction, a changed status, a balance, a message,
   an approval: anything that alters what the user sees appears in the open app within one second of the moment our
   systems are able to know of it.
2. **Events from end to end.** Every link of the chain pushes. The source announces the event (a subscription, a
   stream, a webhook, a database notification), the service forwards it immediately, and the app takes it from a
   connection it keeps open (server-sent events or a WebSocket, for example) and displays it.
3. **No timer as the path.** Real events, such as a new transaction or a status change, must not arrive in the system
   or at the user through a cron job, a timer or a polling loop. Checking once a minute does not meet the rule, and
   checking more often does not either where the source can send an event.
4. **Reload compares for real.** The user may request the current state whenever they want. A reload starts a fresh
   comparison with the source immediately instead of merely returning the last stored state, and the app shows that
   the comparison is in progress until its result has arrived.
5. **Reconnect and catch up.** When the open connection breaks, it is re-established without any action of the user,
   and everything missed in between is delivered immediately.
6. **Periodic comparison only as a safety net.** A periodic comparison is allowed solely as an extra that detects lost
   events. It is no substitute for the event path, no user may depend on it, and each event it detects is logged as a
   defect of the event path.
7. **No silent exception for a source without events.** If a source provably provides no events, the pull request
   states the source, the evidence and the fastest way that remains, and the owner decides before the merge.
8. **Violations are defects, old and new.** Code that already breaks this rule is a defect awaiting repair and
   justifies nothing. A path that is added or changed and breaks the rule is a blocking defect in every review.

**What this means in this repository.** The app may hold an event stream only to an API it is allowed to call. It has
to display what arrives without delay, restore a broken stream and fetch what it missed. Today it opens one such stream,
wallet-api's `GET /v1/wallet/events` for the DFX Web Wallet, the third named exception of the
[Wallet client rule](#wallet-client-rule). On a reload the app has to order a fresh comparison from the API and show
that it is running; the API has to accept the order and answer immediately, compare with the source outside the
request, and deliver the result over the stream. The app does this for the Spark wallet only, and only with a
wallet-api that has the call (`POST /v1/wallet/spark/refresh`, DFXswiss/wallet-api#444, named by
`features.sparkRefresh` of its config). With an older wallet-api, and for everything else, a reload reads only what the
API stored last, which is a defect. This section loosens no other rule: the response times, the
[authority of the app](#the-app-holds-no-authority) and the list of allowed connections keep applying. That the stream
stays open is required here; its response time is bound as the response-time rule of this repository defines it. Where
another text of this repository describes an event that reaches the user through a timer or a poll, this section comes
first and that path is a known defect.

## Deviating from these guidelines

These guidelines are binding. How a deviation is declared and granted says rule 1 of the
[A38 quality rules](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#pull-request-quality-rules). No deviation
from [Complete test coverage is mandatory](#complete-test-coverage-is-mandatory) can be declared or granted.

## Heavy tests and response times

What a pull request and a release need of them says the
[A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#tests-result-lists-and-coverage)
alone. In this repository:

- The list of the heavy test runs is `docs/test-results.csv`, their definition `scripts/test-runs/runs.json`; change it
  with a heavy spec file (a Jest file belongs to a run by the beginning of its name), then run
  `node scripts/test-runs/list.js`. With `--commands` it prints the command of each run.
- Both lists are a CSV file with entries on top: a renewed row is a new file in `docs/test-results/` or
  `docs/response-times/`, never a change of the CSV file, so two pull requests never conflict there. Commit that file;
  only the scripts write and remove entries, and `--show` of `list.js` and of `update.js` prints a list with them
  ([why](https://github.com/DFXswiss/agent/blob/develop/docs/platform/adr/3245-two-branches-never-conflict-in-a-result-list.md)).
- `node scripts/test-runs/start.js --list` names the due test runs, without `--list` it starts them, and with names only
  those. A run made in a test VM prints a line `test-run ...`; `--record <file>` enters it here. No heavy test run is a
  check of the CI ([Tests on demand](#tests-on-demand)).
- The full-stack runs (`e2e/...`) of one call share one stack: it is built and brought up once, each run executes its
  tests and its route gate against it, and it is torn down once at the end. The row of an `e2e` run holds the time of
  its tests alone; the build, start, checks, resets of the result volumes and teardown of the stack are the row
  `e2e/stack setup`, entered with every such call (alone: `node scripts/test-runs/start.js "e2e/stack setup"`). A stack
  that a run left broken (a container of it not running or unhealthy) is brought down and up again before the next run,
  as time of the setup. A test VM of 4 cores with 8 GiB cannot build the stack: the build of the frontend image runs out
  of memory there (tr-2d117dcde31a: JavaScript heap out of memory at about 2 GB; tr-3750fa34ebf9 with a 3 GB build heap:
  the kernel's out-of-memory killer ends the build), so a call with `e2e` runs needs a larger test VM (8 cores with
  16 GiB built and ran it with one app build after the other, as `e2e-stack/scripts/lib.sh` does there,
  tr-5ea3379e34d7; two at once ran out of memory, tr-6c7c96c4c7ae). On a smaller one the call ends with every run as no test ran and a red
  `e2e/stack setup` line, never with a green row.
- A visual run (`visual/...`) needs a test VM of 8 cores with 16 GiB. The dev server and the browsers of these runs used
  up to 10.4 GiB there (tr-ba659ddda081). On 4 cores with 8 GiB the dev server can stop during the run
  (tr-149ba42beae2, tr-c5468a6004ed): every later test then fails with `net::ERR_CONNECTION_REFUSED` before it compares
  a picture, so such a red result says nothing about a screen and is no reason to renew a baseline.
- `node scripts/test-runs/touched.js origin/develop` names the test runs a branch touches that have no newer green result
  than its base and none of the branch itself. `topics` in `runs.json` says which code a run belongs to; code in no
  topic is only named. PR CI runs it on a pull request into `develop` (step `Judge the rows of the touched test runs`)
  together with `check.js --base-ref <commit>` below. Their verdict is the commit status `heavy test rows`, which is no
  light check: a heavy run starts only after green light checks
  ([the order of the runs](https://github.com/DFXswiss/agent/blob/develop/images/harness/topics/run-order.md)), so a
  missing or red row never turns a light check red. The status is red until every test run the change touches or brings
  has a newer row that passed or is ignored, and it holds Ready and the merge through the Hub of agent.dfx.swiss. A list
  that cannot be judged turns `Lint and Markdown format` red.
- `node scripts/test-runs/check.js` judges the list for the release, as `release gate / test runs`; it starts nothing.
  The two security scans, `security/code scanning` (CodeQL) and `security/npm audit`, are runs of this list like every
  other: a green row says that the scan ended, not that it found nothing (**Limits** in
  [Test and review protocol](#test-and-review-protocol)). The scan with CodeQL needs a test VM of 4 cores with 8 GiB.
- A test of the software and the measurement of the response times are kept apart. No test of a test run, light or
  heavy, and no shared setup, fixture or helper fails because a request, a page, a statement or other work took longer
  than a time bound, so no row of `docs/test-results.csv` is red for a time. The response time rule is judged only by
  the measurement below and its list `docs/response-times.csv`; `e2e-stack/specs/response-times.spec.ts` belongs to that
  measurement and to no test run. A limit that only ends the wait for something that does not come (the timeout of a
  test, a step or a poll) judges no speed and stays.
- The endpoints are the pages of the router in `src/App.tsx`, their list is `docs/response-times.csv`: one row per page
  with its last time, `ignored_until`, its maximum in milliseconds (`max_ms`) and the reason of a maximum above the
  default (`max_reason`, a text without a comma). The default is `DEFAULT_MAX_MS` in `scripts/test-runs/entries.js`, and
  a page the router adds gets it by itself. Another maximum is written by hand into the CSV file, in the pull request
  that needs it, with its reason in the same row; an entry in `docs/response-times/` names neither, and no measurement
  changes them. Both `check.js` and `update.js --check` are red on a row without a maximum and on one above the default
  without a reason; a time over the maximum of its row is named, not red.
- `node scripts/response-times/measure.js --list` names the due pages, without `--list` it measures them, and with page
  names only those ([how](e2e-stack/README.md#measuring-the-load-time-of-a-page)).
- `node scripts/response-times/check.js` judges the list for the release, as `release gate / response times`, and
  `node scripts/response-times/touched.js --base-ref <commit>` the pages a pull request touches, in its light checks.
- The light checks judge both lists with these two `check.js` as well (step `Check the lists of the release gate` of
  `Lint and Markdown format`). On `develop` every row that would hold the release is red, so the check of `develop`
  stays red until the row is renewed or ignored. On a pull request into `develop`, with `--base-ref <commit>`, only what
  the change itself brings is red: a row it removes, breaks or enters red, or a new run or page without a result, for a
  page in this step and for a test run in the status `heavy test rows`. A
  change of the two lists alone may enter a red run. The other rows are named in the log.
- `node scripts/test-runs/list.js --ignore "<run>" <time>` and
  `node scripts/response-times/update.js --ignore <page> <time>` ignore a row until that time (`2027-01-10T00:00:00Z`),
  `--unignore` with the name ends it. When a row may be ignored says the rule linked above.
- `.agent/measuring.json` tells the nightly measuring run of agent.dfx.swiss how to renew both lists. It names only the
  commands above, with `--into-file`, because that run alone writes the CSV files; a change of their output or of what
  they need changes it and `scripts/measuring-setup.sh` as well. Every run of `runs.json` therefore starts in a VM with
  its own command; what runs only on GitHub gets no row.

## Complete test coverage is mandatory

Which tests a change must bring say rules 2 and 3 of the
[A38 quality rules](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#pull-request-quality-rules). The bar of
this repository is below and under [Coverage](#coverage); it takes precedence over any softer wording elsewhere in this
repository's documentation. A function without complete tests is not done.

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
- The tests and the `ci` run are **self-contained**. They have no dependency on
  any server, hosted API or other running service. Never call `api.dfx.swiss`,
  the DEV or STG API or any other deployed environment; everything runs locally.
  The one exception is the run mode for dev, stg or prd
  (`e2e-stack/playwright.environments.config.ts`): it runs only the spec files
  that `e2e-stack/test-environments.json` switches on for that environment,
  sends only the requests on the versioned allowed list
  (`e2e-stack/allowed-requests.json`), and an environment is switched on only by
  owner decision in a reviewed pull request; see
  [Test environments](docs/test-environments.md). This is the upper limit: the
  list of an environment may never name more than this.
  - **stg:** reads only.
  - **prd:** reads and one write, the sign-in of prd's own dedicated test
    customer (owner decision of 2026-12-31). Everything else on prd stays reads
    only.
  - **dev:** reads, the sign-in of dev's own dedicated test customer (owner
    decision of 2026-12-31) and the writes of three tests: the passkey wallet,
    which registers at most one fresh wallet per run (at most seven an hour)
    that the tests of the DFX Web Wallet's functions share, the key pair login,
    which opens a new customer on every run, and the company sign-in of the
    WalletPartner dashboard, which stores one `ip_log` row per sign-in (owner
    decisions and order of 2026-12-27, the functions of the wallet by owner
    order of 2026-12-28); see
    [The passkey wallet on dev](docs/test-environments.md#the-passkey-wallet-on-dev),
    [The DFX Web Wallet on dev](docs/test-environments.md#the-dfx-web-wallet-on-dev),
    [The key pair login on dev](docs/test-environments.md#the-key-pair-login-on-dev)
    and [The company sign-in on dev](docs/test-environments.md#the-company-sign-in-on-dev).

  The sign-in of the dedicated test customer, on prd and on dev alike:
  - It is `POST /v1/auth/signIn` of that environment's own dedicated test
    customer and of nobody else. It carries only the address and the signature
    of that customer and gives read access to nobody else's data.
  - A run makes at most one attempt. A failed attempt counts, and there is no
    retry.
  - Only the test itself sends it, never a page.
  - It is never a registration: `POST /v1/auth` and `POST /v1/auth/signUp` stay
    forbidden on prd, and for this customer on dev.
  - It leaves behind one `ip_log` row, the change log row of that insert where
    the change log triggers are installed, and, only from an IP on the API's
    block list, the lasting mark `hasIpRisk` on that account. A login event is
    sent to the fraud screening provider where it is configured: its delivery is
    attempted once, and a failed delivery can store an error row.

  From its merge this rule takes precedence over the stricter sentences of
  `docs/test-environments.md`. Until the pull request that adds the sign-in also
  changes that document and the lists, the lists stay as they are and name no
  such sign-in. The section on the dedicated test customer follows in
  `docs/test-environments.md` with that pull request.

- A new end-to-end test that only reads and needs no test data is written as a
  **shared** test in `e2e-stack/specs/shared/` from the start, so the same test
  runs in `ci` and can be switched on for dev, stg and prd; see
  [Shared and ci-only spec files](docs/test-environments.md#shared-and-ci-only-spec-files).
  Each shared test names its dashboard group and label; see
  [Topics of the shared tests](docs/test-environments.md#topics-of-the-shared-tests).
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

The [branch flow](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#branch-flow) and the rules of
[feature switches](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches) are those of the A38
method. The facts of this repository:

- Development, deployment and switching a feature on are separate steps.
- A feature that depends on the backend has no switch in this app (see [A feature switch exists only
  once](#a-feature-switch-exists-only-once)). The switch of a feature that lives entirely in the app is defined in the
  versioned feature configuration files below.
- A feature can be merged and deployed safely while it is off, and existing behaviour does not change by accident.
- An app pull request never waits for the backend (see [No app pull request waits for the
  backend](#no-app-pull-request-waits-for-the-backend)).
- `develop` deploys
  only Develop, `staging` deploys only Staging, and `main` is the branch of Production. Today Develop and Staging
  deploy automatically after the merge, with no manual step and no approval between the merge and the rollout.
  Planned: a two-key gate for all environments, Develop and Staging included (owner decision 2026-12-12). Production is rolled out only after two valid approvals from whitelisted keys (owner decision 2026-12-14); a merge into `main` is
  not the production rollout (see [Production rollout](#production-rollout)).
- An agent develops and tests locally; once its pull request is merged into `develop` (see [Who merges](#who-merges))
  it tests the feature on Develop, and once the release pull request `develop` -> `staging` is merged it tests on
  Staging that the feature is really off and that the existing functions still work. It goes to the next stage only after successful tests and then reports to a person that the
  change is ready for Production. Only a person merges into `main`, and Production is rolled out only after the two
  approvals.
- An activation changes the line of the switch in
  `stg.json` and in `prd.json` together; it is then merged into `develop`, reaches `staging` through the release pull
  request, is tested on Staging, and a person merges the release pull request into `main`; the feature is on in
  Production once that commit is rolled out there after the two approvals.
- Emergency exception: a process or a feature may be switched **off** at runtime without a pull request, through an
  operational kill switch that can only switch off, and later back to the value of its file. Whoever does so opens
  the config pull request that follows it up. Switching a feature **on** beyond its file is never possible without a
  pull request. This app has no such kill switch today.

### Who merges

Who merges and on which conditions says the A38 method,
[Ready and who merges](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#ready-and-who-merges). The facts of
this repository:

- the production branch is `main`;
- every required check is green: a check that is red, ends in an error, is cancelled or is absent is not green, and a
  skipped check is no green evidence (see the [CI start rule](#ci-start-rule)). GitHub counts a skipped check as
  passing;
- for a pull request into `develop`: which reviews it needs says [A38](#a38); the light checks of the final head
  must have run and ended with `success`, and the Hub's check run `agent/approval` on that head is green. The release
  pull request into `staging` carries only commits that passed this in their own pull requests into `develop`; A38
  does not apply to it (`.github/pr-guard.json` excludes `staging`), and it is merged with a merge commit only after
  the changes it carries passed their tests on Develop;
- a release pull request, into `staging` or into `main`, gets no review records and no `agent/approval`
  (`.github/pr-guard.json` excludes both branches). Its checks are the checks of the push runs of its head (DEV CI/CD and PR CI for
  `develop`, STG CI/CD for `staging`, see [Default CI budget](#default-ci-budget)), `Release source branch` and, for the
  release pull request into `main`, the statuses of the release gate `release gate`;
- `develop` reaches `staging` only through the release pull request; a direct push or a local merge into `staging` is
  not allowed.

Not settled by the rule yet: the technical enforcement through GitHub permissions and CI checks, and the test procedure
for a deactivation.

### Feature configuration

The feature switches of this app are in `src/config/features/`, one file per environment: `dev.json` (Develop),
`stg.json` (Staging), `prd.json` (Production) and `loc.json` (local development and Jest). Never add a switch here for a
feature that depends on the backend: see [A feature switch exists only once](#a-feature-switch-exists-only-once), with
`internalPages` as its one named exception. A new
switch is on in `loc.json`, like in `dev.json`. `src/config/feature-flags.ts` names the switches and reads the file of the environment
the build chose. `scripts/build.sh` and `scripts/build-widget.sh` choose it with the environment they build for
(`dev`, `stg`, `loc`, and `prd` for `prod`, no argument or any other argument) and pass it as `REACT_APP_FEATURE_ENV`.
The deploy workflows, the deploy by hand and a local `npm run build`, `build:dev` or `build:stg` build through
these scripts. Without that variable only a development run and Jest use `loc.json` (`npm start` and every other local
start, also those against a hosted API, and Jest); every other build uses `prd.json`, for example an app that bundles
the npm package `@dfx.swiss/services-react`.

The end-to-end and visual suites never build with the file of an environment, and the full-stack suite does so only when
a run is started with the switch set `prd` ([The switch set of a run](#the-switch-set-of-a-run)). By default all of them
build with the test switch set `src/config/features/test.json`, which is owned by those tests and is no environment that ships: every switch
is on in it, so these suites test every feature, and a case that needs a feature off switches it off itself (for
example the handbook overrides of the portfolio and of `realunitCustomerExport` below). The Playwright configurations
(`playwright.config.ts` for the visual gate and the handbook, `playwright.local.config.ts`,
`playwright.synpress.config.ts`) start the development server with `REACT_APP_FEATURE_ENV=test`, and the harness images
(`e2e-stack/images/frontend/Dockerfile`, `e2e-stack/images/frontend-widget/Dockerfile`) build `frontend`,
`frontend-widget` and the hosted STG and DEV builds (`frontend-stg`, `frontend-dev`, with the API and public URL of
`scripts/build.sh stg` and `dev`) with it. A full-stack case that depends on a switch reads it from that set
(`e2e-stack/specs/fixtures/feature-switches.ts`). `scripts/build.sh` and `scripts/build-widget.sh` never select it, so
no deploy builds it. Their assertions and visual baselines describe the test switch set, so switching a feature in
`dev.json`, `stg.json`, `prd.json` or `loc.json` changes none of them. A new switch gets its line, `true`, in `test.json`
in the pull request that adds it, like in every other file.

Every file sets every switch to `true` or `false`, and nothing else. The switches are one list,
`FEATURE_FLAG_NAMES`, and the key set is the type `Record<Feature, boolean>` over it: a missing switch, an unknown
switch or a value other than `true` or `false` fails the type check of the build. The same cases fail
`src/__tests__/feature-flags.test.ts`, and the app refuses to load such a file. That test also refuses a switch
written twice in one file and an unknown environment name, and checks that `stg.json` equals `prd.json` (`loc.json`
is excluded); the two always switch together, one line in each. It checks `test.json` like the other files and that
every switch is on in it. A build whose environment has no file stops. Code reads a switch only through
`FeatureFlags` of `src/config/feature-flags.ts`, never a file directly. Secrets and connection settings (for example
the API address) are not feature switches: they stay in the build environment. No test pins the value of a switch
(see [Switch pull requests](#switch-pull-requests)). A feature switch releases UI code and grants nothing: it never
decides a role, access, an entitlement, eligibility, a fee or a limit, and never mirrors a server switch to decide what
the server decides (see [Feature switches grant nothing](#feature-switches-grant-nothing)).

#### Staging and Production have identical feature switches

The rule is in the [A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches). In this
repository:

- No allowlist, no test exception, no second file, no override that switches a feature on and no environment variable
  that sets a feature switch. The emergency switch-off at runtime (Emergency exception under [Development and release
  workflow](#development-and-release-workflow)) is no difference of the files and stays as written there: it only
  switches off, and its follow-up configuration pull request changes `stg.json` and `prd.json` together.
- Enforced by the test "keeps the feature switches of Staging and Production identical" in
  `src/__tests__/feature-flags.test.ts`. It compares the whole key set and every value of the two files, names no
  switch (a new switch is compared without a change of the test) and fails with every differing switch and both values.
  It runs in the job `Build and test` of the light checks (`.github/workflows/pr.yml`): it is listed in
  `scripts/checks/jest-fs-tests.txt`, so every reduced run of that job runs it. The
  deploy workflows of Develop and Staging run no Jest ([Default CI budget](#default-ci-budget)); the whole suite runs
  in the deploy by hand (see
  [When the PRD workflow cannot run](#when-the-prd-workflow-cannot-run)); `prd.yml` is disabled (see [Production
  rollout](#production-rollout)).

Interpretation, by the session that wrote this rule down (the owner may correct it): the rule holds for the versioned
configuration files at every commit of every branch, so `stg.json` equals `prd.json` in every switch. The only
difference left is one in time: for the versioned files between the deployment of `staging` and a person's merge of
the release into `main`, for the running Production until that commit is rolled out after the two approvals (see
[Production rollout](#production-rollout)), and for an emergency switch-off until its follow-up configuration pull
request. A difference between `stg.json` and `prd.json` themselves is a bug and is fixed in a pull request of its own:
because Production is live, the fix normally sets the Staging value to the Production value; where that would switch a
feature on or off that no person ordered, or where the Production value is the mistaken one, a person decides which
value is right.

Functions that the page host or the URL flag switch on outside these files are not covered by the test; where they
make Staging show what Production does not, that is a bug under this rule as well (see the page host under
[The DFX feature configuration model](#the-dfx-feature-configuration-model)).

#### Switching a feature on or off is a one-line change

The rule is rule 6 of the
[A38 quality rules](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#pull-request-quality-rules). The versioned
configuration files of this repository are `src/config/features/<env>.json`.

Every unit test that depends on a switch sets it itself, so the Jest suite passes whatever the files in
`src/config/features/` hold; `src/__tests__/feature-flags.test.ts` checks only their structure, that `stg.json` equals
`prd.json` (an activation or deactivation is the switch line in each of the two), and how the build picks one. The
end-to-end, visual and full-stack suites build with the test switch set `test.json`, never with the file of an
environment (see [Feature configuration](#feature-configuration)), so their cases and visual baselines do not change
with a switch either. The one exception is a local full-stack run with the switch set `prd` (see
[The switch set of a run](#the-switch-set-of-a-run)); it decides no pull request and no release.

#### Switch pull requests

Rule 6 above applies to every per-environment switch of this repository: the feature switches in `src/config/features/`
and any comparable on/off value per environment. In this repository:

- Tests may make any check whose result does not depend on the value of a switch, for example: one file per environment, every switch in every file, only `true`
  or `false`, an unknown or duplicate switch refused (`FEATURE_FLAG_NAMES`, `Record<Feature, boolean>`), an unknown
  environment refused, the mapping of each environment to its file including the build fallback, and dependencies
  between switches or files (for example `stg.json` equals `prd.json`, which switch together, one line in each). Where
  a value must be guarded, the review guards it, not a copy in a test. A unit test sets the switch it needs itself and
  never relies on the value `loc.json` gives Jest.
- End-to-end, visual and full-stack tests build with the test switch set `test.json` (every switch on), never with
  the file of an environment, except a full-stack run started with the switch set `prd`; a case that needs a feature
  off switches it off itself. A switch pull request never needs to change one of them or a visual baseline.
- Describing in a document what a switch does, and what each of its
  positions does, is fine. No rule of this repository requires a statement of a position to be kept up to date: one
  that a switch makes stale is a bug of its own and no defect of the switch pull request.

#### The DFX feature configuration model

The general rules of a feature switch are in the A38 method,
[Feature switches](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches). This
model holds what this repository adds to them; points 5 and 7 name only the local part:

1. One versioned file per environment (`dev`, `stg`, `prd`, and `loc` for local runs and tests where a repository needs
   one) that holds only non-secret boolean switches; secrets and connection settings stay in environment variables.
2. The key set is a type (`Record<Feature, boolean>` over one list of features), so a missing or extra key fails the
   build; a test checks that every file has exactly the keys and only booleans, and that an unknown environment name
   is refused.
3. The environment is selected once (at build time for a browser app); a missing or unknown value fails hard and never
   falls back to a permissive default.
4. Code reads a switch only through one accessor, never the file directly.
5. What a switched-off feature does and which positions the tests cover says the method. Here it also has no route,
   no menu entry and no request to its backend endpoint, and its observers and logs are off.
6. Runtime overrides may only switch further off, never on.
7. The value of a new switch in each environment and that `stg` equals `prd` are rules of the method. Here the `loc`
   file is excluded from both, and a test checks the equality.

In this app the model covers the switches in the files; a feature that depends on the backend gets none there (see [A
feature switch exists only once](#a-feature-switch-exists-only-once)).

This app meets points 1 and 2. It meets points 4, 6 and 7 for the switches in the files, and point 5 as follows. The
nine runtime overrides can only switch off, never on: `window.__dfxHandbookPortfolioOff` (`passkey-desk.tsx`)
switches the portfolio off (wallet-api's feature `portfolioHistory`, below), and `window.__dfxHandbookCustomerExportOff` (`realunit-compliance.screen.tsx`)
switches `realunitCustomerExport` off, both read only outside production builds, for the handbook and the visual gate;
`window.__dfxWalletEntryPointsOff` (`src/hooks/feature-flag.hook.ts`) switches `walletEntryPoints` off, read only
outside production builds and in a build of the test switch set `test.json`, which no deploy builds, so the visual
gate, the handbook and the full-stack harness show the entry points as a build with the switch off has them;
`window.__dfxWalletPasskeyOnOpenOff` (`passkeyOnOpen` in `src/components/home/wallet/passkey-opening.ts`) switches
`walletPasskeyOnOpen` off under the same condition, so a full-stack case runs the wallet as a build with the switch off;
`window.__dfxWalletPasskeyTilePromptOff` (`passkeyTilePromptOn` in `src/components/home/wallet/passkey-login-start.ts`)
switches `walletPasskeyTilePrompt` off under the same condition; `window.__dfxWalletExpertModeOff` (`expertModeOn`
in `src/components/home/wallet/passkey-network-mode.ts`) switches `walletExpertMode` off under the same condition;
`window.__dfxWalletBuyFlowOff` (`walletBuyFlowOn` in `src/config/feature-flags.ts`) switches `walletBuyFlow` off under
the same condition, so the visual gate and a full-stack case show `/wallet/buy` as a build with the switch off has it;
`window.__dfxWalletSupportOff` (`walletSupportEntryOn` in `src/components/home/wallet/passkey-support-switch.ts`)
takes the settings entry of `walletSupport` away under the same condition, so the visual gate shows the settings as a
build with the switch off has them; the routes of the support pages follow the switch alone;
and `window.__dfxWalletSellFlowOff` (`walletSellFlowOn` in `src/components/home/wallet/passkey-sell-switch.ts`)
switches `walletSellFlow` off under the same condition, so the visual gate and a full-stack case run `/wallet/sell` as a
build with the switch off has it.
`window.__dfxHandbookSpark` (see Spark below) shows a given Spark session and switches nothing.

- `serviceNotice`: the service notice renders nothing when it is off, it has no route, menu entry or backend request of
  its own, and `src/__tests__/service-notice-banner.test.tsx` tests both positions.
- `hardwareWallets`: while it is off, `/wallet/hardware` answers 404 like an unknown path (`featureRoute` in
  `src/App.tsx`), so neither the screen nor a device SDK loads and no wallet-api request is made, and the wallet
  settings show no entry; `src/__tests__/app-routes.test.tsx` and `src/__tests__/passkey-wallet-dialogs.test.tsx` test
  both positions. With DFXswiss/app#2665, wallet-api decides what the page offers while the switch is on: its features
  `walletManagement` (the page itself) and `hardwareWallets` (the proof and the send of a device account) and the fields
  of [the list of signals](#no-app-pull-request-waits-for-the-backend); that change also adds each state to
  `docs/hardware-wallets.md`.
- `rootLoginRedirect`: when it is off, the root shows the home screen for every visitor; it has no route, menu entry or
  request of its own. For a visitor who is not signed in, Back on the first page of `/login`, `/login/wallet` or
  `/connect` opens the home screen at `/`; a signed-in visitor on `/connect` goes back to the redirect target or
  `/account`. `src/__tests__/root-route.test.tsx` tests both positions, and `src/__tests__/home-screen.test.tsx` tests
  Back with the home-screen state.
- `passwordWallet`: when it is off, a DFX Web Wallet session without keys gets the old answer "This passkey did not
  unlock the wallet" without the app asking `GET /v1/wallet/seed`, a registration does not ask wallet-api for a
  password account, and no password step shows; `src/__tests__/connect-passkey.test.tsx` tests both positions. When
  the app has it on and wallet-api has its own switch `passwordWallet` off (for example a local run against Staging),
  wallet-api answers the seed read with 403 `WalletFeatureDisabled` and the app keeps the old answer as well. Point 5
  is not met for one request: `WalletApiAuth.login` of `@dfx.swiss/wallet` reads `GET /v1/wallet/seed` after every
  login with PRF output, whatever the position of this switch, and the package has no option to leave it out.
- `walletBusinessHistory`: when it is off, the DFX Web Wallet shows its Bitcoin history and transaction page and asks
  wallet-api for none of `GET /v1/wallet/dfx-link`, `PUT /v1/wallet/dfx-link`, `GET /v1/wallet/history`,
  `GET /v1/wallet/history/:id`, the receipt of an entry or the CoinTracking export, and asks the DFX API for no history
  credential at the DFX login; no export button shows. The same holds while the installed
  `@dfx.swiss/react` offers no history calls. When wallet-api has its switch `dfxHistory` off, it answers
  `GET /v1/wallet/history` and `GET /v1/wallet/history/:id` with 403 `WalletFeatureDisabled`, and the wallet then shows
  its Bitcoin history and transaction page. When only its switch `businessReceipts` is off, the history, the entry page
  and the receipt and export buttons show, and a receipt or export answered with 403 `WalletFeatureDisabled` shows as
  a failed download. `src/__tests__/passkey-business-history.test.tsx` and
  `src/__tests__/passkey-business-detail.test.tsx` test both positions.
- `walletExit`: when it is off, the DFX Web Wallet settings have no row "Open your wallet outside DFX" (its place is
  the group "Export", which still shows its other entries, "Export recovery phrase" and, with the merged history, the
  CoinTracking exports) and the sheet cannot open; it has no route and no backend request of its own (the data are
  derived on the device). With `walletGlassDesign` on, the row is "Open in another app" next to "Recovery words" and
  opens the page `/wallet/other-app`; with `walletExit` off that address leads to the wallet home.
  `src/__tests__/passkey-desk.test.tsx` and `src/__tests__/passkey-wallet-dialogs.test.tsx` test both positions.
- `walletCreateOnError`: when it is off, the error card of a failed passkey login shows only "Try again", without
  "Create a new wallet" under it; the button opens the existing welcome step and has no route and no backend request
  of its own, and `src/__tests__/connect-passkey.test.tsx` tests both positions.
- `walletPasskeyTilePrompt` (product owner order of 2026-12-17, replaced for the click on the tile by the order of
  2026-12-26): it has no effect any more. It decided whether a click on the Passkey tile of `/login` handed `/wallet` a
  one-time request in the history state (`src/components/home/wallet/passkey-login-start.ts`). The tile now opens
  `/login/passkey` in both positions (see [The passkey sign-in to DFX](#the-passkey-sign-in-to-dfx-loginpasskey)), so
  nothing sends that request. The switch, its values and the wallet's side of the request stay until an order removes
  them; `src/__tests__/home-screen.test.tsx` tests the tile in both positions, `src/__tests__/connect-passkey.test.tsx`
  and `src/__tests__/passkey-login-start.test.ts` the wallet's side.
- `debugQuery`: when it is off, the route `/support/debug` answers 404 like an unknown path (`featureRoute` in
  `src/App.tsx`), so the staff page never mounts and sends no request to `POST /v1/support/debug`, and the sitemap
  does not list it; `src/__tests__/app-routes.test.tsx` and `src/__tests__/sitemap-personal-iban.test.tsx` test both
  positions.
- `internalPages`: the staff pages, which are all routes behind `HardwareKeyGate` in `src/App.tsx`. While it is on, they
  work as the gate and the API decide. While it is off, each of them answers 404 like an unknown path (`featureRoute`),
  before the gate, the screen or a request of either starts, and nothing of the app leads there: `NavigationLink` shows
  no menu entry for them, and a redirect to one of them (the landing after the hardware-key proof, a stored return path,
  the `redirect` parameter) opens `/account` instead. The staff sign-in (`/hardware-key`, `/hardware-key/add`), `/staff-kyc-required` and every
  customer and partner page are the same in both positions. `/support/debug` needs `debugQuery` as well. One place ties
  the switch to the routes (`switchInternalPages` in `src/App.tsx`): it covers every route with the gate in its element,
  so a new staff route names no switch. The links and redirects know only an address; `src/config/internal-pages.ts`
  lists the addresses for them. `src/__tests__/app-routes.test.tsx` walks the route table in both positions and fails
  when a gated route is not covered or its address is not in that list. It is an app switch although the pages need the
  API: see the exception in [A feature switch exists only once](#a-feature-switch-exists-only-once).
- The staff sign-in with a YubiKey has no switch of this app, because it depends on the API
  ([A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches)). The API's switch `hardwareKeyLogin` decides
  whether the proof is required; the API serves its hardware-key routes (status, registration, sign-in and the
  administration of the keys) in both positions. So the routes `/hardware-key`, `/hardware-key/add` and
  `/admin/hardware-keys`, their menu entries ("Hardware keys" for Admin, "Staff sign-in" for a pending session, "Add a
  further YubiKey" for a staff session) and their sitemap entries are always there, and `HardwareKeyGate` opens a
  staff screen after the proof only while `GET /v1/auth/hardwareKey/status` answers `required` (or the role is in its
  `proofFor`, as Admin on `/admin/hardware-keys`, whose administration the API serves only to a proven session). The
  API mints a pending staff session (the pending account token, claim `hardwareKeyUser`) only while its switch is on;
  every page sends such a session to `/hardware-key`, right after the sign-in as well, except `/hardware-key` itself
  and every path below it (a page there may work with the first factor alone), and the staff sign-in opens the page
  the session wanted after the proof (from a sign-in page the page that sent the person to sign in, else the staff
  home of the role; never a page under `/hardware-key`) (`usePendingHardwareKeyRedirect`,
  `src/__tests__/pending-hardware-key-redirect.hook.test.tsx`). No screen asks
  the API for another token with a pending one (`usePendingHardwareKeySession`): neither `/connect`
  (`POST /v1/user/change`, a custody address) nor the Safe (custody address and switch), the address choice of
  `/account` or the swap quote (the SDK's `receiveFor` switches to the receiver address first), and the address guard
  sends a pending session to `/connect` no more. The API answers such a switch with a pending token again. Before, such a
  session looped between `/buy` and `/connect` on DEV.
  The sign-in of an account with a registered YubiKey
  offers only the confirmation (owner decision 2026-12-12); a further YubiKey (a replacement after a lost one, a second
  key) is added on `/hardware-key/add`, which the menu offers every staff session (the pending one of the first factor
  as well) and which the cancelled and wrong-key screens of the sign-in name for a YubiKey that is no key of this
  account (not for a revoked or rejected one, nor for one refused as registered already; the API answers a key of
  another account like an unknown one, so the link shows for it too and `/hardware-key/add` then says it is registered
  already). The sign-in adds no YubiKey by itself either: through the DFX YubiKey app, a
  plugged-in YubiKey of an account that has a key (also when its keys work only in the browser) ends on the wrong-key
  screen. Through the DFX YubiKey app the sign-in still registers only the first YubiKey of an account without a key and
  the account's own Pending key; in the browser it registers the first YubiKey and, for an account whose key works only
  through the app, its YubiKey for this browser ("Add your YubiKey", owner decision 2026-12-12).
- `walletManagement` (the wallet list and Add wallet: addresses, extended public keys, descriptors, private keys and
  recovery words, recognised from what is pasted, typed or scanned): when it is off, the session builds no
  `WalletManagement`, so the passkey settings show no Wallets entry, the wallets sheet cannot open and no request goes
  to wallet-api's `/v1/wallet/wallets` routes; `src/__tests__/wallet-client.test.ts`
  tests both positions of the session and `src/__tests__/passkey-desk.test.tsx` the entry with and without it. Point 5
  is not met for one request: a password change (`PasswordWallet.changePassword` of `@dfx.swiss/wallet`) reads
  `GET /v1/wallet/wallets` whatever the position of this switch, so that it never leaves out a private key wallet-api
  holds, unless wallet-api's config says that its own feature `walletManagement` is off.
  Whether this read stays is open (https://github.com/DFXswiss/app/issues/2115).
- The invitation flow has no switch in this repository: it follows the DFX API's service switches for invitation
  links and pending invites (DFXswiss/backend `src/config/environments/`), which `GET /v1/auth/invite/config` reports
  before any sign-in as `{ invitation, pendingInvite }` (`src/util/invite-switches.ts`, loaded once per page load by
  `src/contexts/app-handling.context.tsx` before init, which waits at most `INVITE_SWITCHES_TIMEOUT_MS` for it). While
  that answer is missing, comes too late or the request fails, both count as off and the switches delete nothing the
  app keeps of an invitation on the device (a stored `invite`, `dfx.srv.inviteKey`, `dfx.srv.deliveredInvite`); a
  change of the DFX session still ends it (SEC-275, below). `src/__tests__/invite-switches.test.ts` tests the unknown
  state.
- `invitation` off: the app reads no `invite` from the URL, the widget attributes or the stored
  parameters, so no sign-in sends it in place of `wallet` and the DFX Web Wallet does not sign in to DFX on its own;
  `src/__tests__/app-handling-context.test.tsx` (invitation link) and `src/__tests__/safe-storage.test.ts` (launch)
  test both positions. When it is on, an invitation belongs to the browser before the sign-in that carries it, never
  to an account (SEC-275): the stored `invite`, the key of a pending invite and the invite of the visit (a widget's in
  memory, without touching the host page's storage) end at every change of the DFX session after the start - the
  sign-in that carried it (it is used once), a switch to another account or address, and a logout or the end of the
  session. The session a launch link or widget brings itself (`session`) carried no invitation: when it opens, the
  invite that link or widget brought stays with its key for the sign-in that carries it (the DFX Web Wallet signs in
  for it over that session), and only what an earlier visit left ends; without an invite of its own, it ends all of
  it. A session that had already expired at the start counts as none: what an earlier visit stored ends at
  once (with its stored `wallet`, `refcode` and `recommendationCode`), and what this page load's own link brought stays
  through a failed first sign-in. A sign-in reads what it sends (`wallet`, the invite in its place, `refcode`,
  `recommendationCode` and the key) when it is sent; one that replaces a live session (the connect flow logs out and
  signs in at once, a mail sign-in or the DFX Web Wallet over another account's session) carries only what this page
  load's own link or widget brought, never what an earlier visit or the signed-in identity stored (`signInParams`,
  `inviteKeyForSignIn`). The DFX Web Wallet's sign-in over another account's session, and its renewal after a merge,
  goes without that session's bearer from the start (`withoutSession`, `src/components/home/wallet/passkey-dfx-account.ts`):
  with it, the DFX API adds an address it does not know yet to the account of that session. Only the customer's choice
  "Add to this account" sends it ([The account of a new wallet](#the-account-of-a-new-wallet)). After an expiry or a logout,
  a later sign-in carries none of it. These ends follow the change
  of the session, not the switches: they also happen while the switches are unknown.
  `src/__tests__/app-handling-invite-ends.test.tsx` tests it with `pendingInvite` in both positions,
  `src/__tests__/connect-invite-switch.test.tsx` through the real connect flow.
- `pendingInvite` (only together with `invitation`; DFXswiss/backend#6886):
  when it is on, the app sends the `invite` of a link or widget at once to `POST /v1/auth/invite` and keeps only the
  returned key in the `localStorage` key `dfx.srv.inviteKey` (a widget in memory only), never the invite; it removes
  `dfx.srv.deliveredInvite` and a stored `invite` of `dfx.srv.queryParams` at the start and stores no `invite` there.
  The key outlives a reload and a launch without any stored session token, but no change of the DFX session and no
  launch over a stored token, also an expired one (SEC-275, see `invitation`); a
  sign-in, also a mail sign-in (`POST /v1/auth/mail`), sends it as
  `inviteKey` (one that starts while the invite of its link is still being handed to the API waits for the key; a
  failed registration lets it go on) and the app deletes it after a successful one (after a mail link, at the next start, when the API reports
  the invite redeemed), and the DFX Web Wallet's invitation state is the answer of `GET /v1/auth/invite` (a redeemed,
  expired or unknown key is deleted). When it is off, the app sends neither request, keeps the invitation as
  `invitation` describes and removes a `dfx.srv.inviteKey` an earlier start stored (a widget leaves the host
  page's storage alone). `src/__tests__/app-handling-context.test.tsx`, `src/__tests__/wallet-context.test.tsx`,
  `src/__tests__/connect-mail-code.test.tsx`, `src/__tests__/connect-wrapper.test.tsx` and
  `src/__tests__/safe-storage.test.ts` test both positions.
- `pwaAppShell`: when it is off, a page registers no service worker and leaves the viewport as it is, and it and the
  worker that build serves remove the caches and a worker an earlier build left; see
  [Installable app](#installable-app). `src/__tests__/installable-app.test.ts` and
  `src/__tests__/app-shell-worker.test.ts` test both positions; `e2e-stack/specs/pwa-update.spec.ts` tests in a browser
  how a build with the switch off removes the worker of a build with it on (`e2e-stack/images/frontend-pages`).
- `realunitCustomerExport`: when it is off, `/realunit/compliance` shows no customer export panel and sends no
  request to `GET /v1/realunit/compliance/customers/export`; `src/__tests__/realunit-compliance-screen.test.tsx`
  renders the screen in both positions. The API has its own switch, the process `RealUnitCustomerExport`, off in its
  `stg` and `prd` environments: with the app switch on and that process off, the panel shows and the API refuses every
  download with HTTP 503 `TRANSACTIONS_PAUSED`, whose message the panel shows (`e2e-stack/specs/realunit.spec.ts`
  pauses the process on purpose). The handbook and the visual gate switch the panel off with
  `window.__dfxHandbookCustomerExportOff`.
- The RealUnit staff dashboard has no switch, role list or prerequisite of its own in this app: the API decides (see
  [RealUnit staff access comes from the API](#realunit-staff-access-comes-from-the-api)).
- `walletLoginResilience`: when it is on, the MetaMask tile of the login opens the browser wallet screen of
  `src/components/home/wallet/connect-injected.tsx`: the injected wallets are found by EIP-6963 (else
  `window.ethereum.providers`, else `window.ethereum`), several of them are chosen explicitly, the chosen one is kept in
  the memory of the tab for every later request of `useMetaMask` and chosen again after a reload only when it is the
  one wallet that shares the session address (`src/hooks/wallets/injected-provider.ts`, `injected-wallet-restore.hook.ts`;
  when several could be, every request is refused until the user chooses; while that restore runs, the wallet flags and
  events are those of `window.ethereum` and move to the restored wallet afterwards), each phase ends by its deadline, and
  the screen offers Cancel, Try again and Change wallet. The common connect path of every other wallet
  (`src/components/home/connect-base.tsx`: Ledger, Trezor, BitBox, WalletConnect, DFX Taro, Phantom, the Tron wallets
  and the command line) bounds its account step, logout and login steps by their deadlines (the account step of
  WalletConnect and DFX Taro ten minutes; that of Ledger, Trezor and BitBox, which ends with the user's choice of an
  address on DFX's own screen, has no deadline, as before), ends the attempt on Back, a new connect or the closing
  screen so that no late answer signs in, and shows Cancel under the signing hint. When it is off, the earlier
  MetaMask screen and the earlier
  common path run unchanged, every request goes to `window.ethereum` and nothing searches for wallets after a reload.
  Neither position has a backend request of its own. `src/__tests__/connect-metamask.test.tsx`,
  `connect-base.test.tsx`, `metamask-calls.hook.test.ts` and `injected-wallet-restore.hook.test.tsx` test both
  positions; `connect-wallet-rejection.test.tsx`, `connect-tron-wallets.test.tsx`, `connect-cli.test.tsx`,
  `connect-trezor.test.tsx` and `connect-invite-switch.test.tsx` pin the position off, and
  `e2e-stack/specs/wallet-login.spec.ts` runs the position on as `test.json` holds it.
- `walletLoginMetrics`: when it is on together with `walletLoginResilience`, the browser wallet screen sends one
  privacy-safe record per login attempt to `POST /v1/telemetry/wallet-login` (`src/util/wallet-login/wallet-login-metrics.ts`;
  answered by DFXswiss/front-api while its own switch of the same name is on, and ignored in every other answer). When
  it is off, or `walletLoginResilience` is off, no such request is sent. `src/__tests__/connect-injected.test.tsx` tests
  both positions; `e2e-stack/specs/wallet-login-metrics.spec.ts` runs the position on.
- `walletTradePages`: when it is off, the DFX Web Wallet's Bank purchase and To bank tiles (Buy and Sell of the choice pages in the glass
  design) keep the earlier hand-off:
  after the DFX sign-in they push the app's `/buy` and `/sell`, and `/wallet/buy` and `/wallet/sell` replace
  themselves with them after their sign-in, so the wallet's own buy and sell pages show no form. Neither position has
  a backend request of its own beyond the DFX sign-in and the forms' existing requests;
  `src/__tests__/passkey-desk.test.tsx` tests both positions.
- `walletBuyFlow` (only together with `walletTradePages`): when it is on, `/wallet/buy` shows the wallet's own bank
  purchase (`src/components/home/wallet-buy/`) in two steps and a confirmation: the amount with the exchange rate,
  whose details open in place, then the bank transfer as details or as the payment QR code, then "Purchase confirmed".
  The page fills the screen without scrolling (`FitScreen` of `src/components/home/wallet-trade-kit/`, checked by
  `e2e/wallet-buy-flow.spec.ts` on ten sizes from 320×568 upright to 1440×900, among them 667×375 and 844×390 held
  across). One exception: where even the compact density step does not fit, at any
  window size and orientation, the content area scrolls instead of cutting anything off; the limit is measured, not a
  fixed height. The document never scrolls, and the title bar and the primary action stay in sight. The one exception
  on the ten sizes: on step 2, when the unknown result of an earlier attempt stands next
  to the message of a paused buy, the content area may scroll on 320×568, 667×375 and 844×390, under the same rules.
  The spec checks this emergency scroll for every state on 568, 640 and 740 × 320, 667×250, 568×300, 400×321, 360×330, 430×360,
  480×360, 568×321 and 640×360. Verification, a limit, missing data and the restrictions of the account show a notice
  without a button; the notices of the personal IBAN keep their choice on the page
  ("Continue without personal IBAN"), and none of them opens a page of the app. The wallet buy takes the Bank Frick
  choice and the notice of the name screening from the capabilities of `GET /v2/user` (`canRequestPersonalIban`,
  `screeningNoticeRequired`) and reads a refused quote and a confirmation by their status and code, never their text (a
  missing value: no Bank Frick choice, no notice); both wait for that user under one deadline of the running session,
  after which neither counts for it. It asks Bank Frick only for the currencies where `GET /v1/fiat` reports
  `personalIbanAvailable`, as on the buy page (`personalIbanCurrencies`). When the API still refuses a quote that asked
  for a personal IBAN, it asks once again without one and shows a general hint while that answer is no personal IBAN.
  The estimate of `buyPriceEstimate` is asked together with the quote and shows only for the verification
  error that asks for it. The transfer offers only the payment
  targets the API answers, among them the collection account a quote names next to a personal IBAN ("Show collection
  IBAN", kept over Back and Continue to transfer), no collection IBAN of its own. The code of the page loads as
  soon as `/wallet/buy` is the page, alongside the desk's requests (`WalletBuyPreload` of
  `src/components/home/wallet-trade.tsx`). The frame of the page's sign-in states comes with that code, so the wallet
  requests neither the flow nor `wallet-trade-kit` (its fit code and style sheet) while the switch is off; the sale's
  frame comes with the sale's code the same way (`walletSellFlow`). When that code cannot be loaded, the page stays
  in the wallet: a sign-in state shows without its frame, the flow's place says that DFX could not be reached, and Try
  again requests the code again (`src/__tests__/wallet-trade-code-failed.test.tsx`). When it is
  off, `/wallet/buy` frames the app's buy form as before. Neither
  position has a route or a backend request of its own: both ask the DFX API's buy quote (`PUT /v1/buy/paymentInfos`
  and its exact price), the estimate of `buyPriceEstimate` (`PUT /v1/buy/quote`) and the confirmation
  (`PUT /v1/buy/paymentInfos/:id/confirm`). `src/__tests__/wallet-trade.test.tsx` and
  `src/__tests__/passkey-desk.test.tsx` test both positions. The position off is switched off at runtime with
  `window.__dfxWalletBuyFlowOff` (above) for its visual case (`e2e/wallet-buy-flow.spec.ts`, "wallet buy page with
  walletBuyFlow off") and its full-stack case (`e2e-stack/specs/passkey-wallet.spec.ts`, PW-TR-022).
- `walletSellFlow` (only together with `walletTradePages`): when it is on, `/wallet/sell` shows the wallet's own bank
  sale (`src/components/home/wallet-sell/`) in two steps and a confirmation: the amount with what the wallet can spend,
  the payout currency, the payout account, whose menu opens at its row, and the exchange rate, whose details open in
  place; then the review of the sale with "Sell now", the one action that pays it from the wallet; then the
  confirmation, whose title is the payment's state at wallet-api. A signed payment whose submit got no answer is kept
  and shows only its order and "Try again", as on the app's sell form. The page fills the screen without scrolling
  (`FitScreen` of `src/components/home/wallet-trade-kit/`, checked by `e2e/wallet-sell-flow.spec.ts` on the ten sizes
  of the wallet buy); where even the compact density step does not fit, the content area scrolls instead of cutting
  anything off, which the spec checks for every state on the eleven low sizes of the wallet buy. Verification, a
  limit, missing data and the restrictions of the account show a notice without a button, and none of them opens a
  page of the app. The notice of the name screening on the review comes from the capability `screeningNoticeRequired`
  of `GET /v2/user`, never from a KYC level (a missing value: no notice), and the confirmation promises a mail only
  where that user has an e-mail address. The code of the page loads as soon as `/wallet/sell` is the page
  (`WalletBuyPreload` of `src/components/home/wallet-trade.tsx`, which loads the code of either page). When it is off, `/wallet/sell` frames the app's
  sell form as before. Both positions run the same logic (`src/hooks/sell-shared.hook.ts`: the lists, the quote with
  its exact price, what an answer means, the balance and the payment from the wallet), and neither has a route of its
  own: both ask the DFX API's sell quote (`PUT /v1/sell/paymentInfos` and its exact price) and the account's bank
  accounts, and pay through wallet-api. The one request only the position on sends is the confirmation's read of the
  payment's state at wallet-api (`loadPasskeyPaymentStatus`, the read of the wallet's transaction page); a payment it
  names as refused, not sent or cancelled shows that state alone, without the payout. `window.__dfxWalletSellFlowOff` switches it off at runtime,
  never on (above). `src/__tests__/wallet-trade.test.tsx` and `src/__tests__/wallet-trade-sell-switch.test.ts` test
  both positions; `e2e/wallet-sell-bank-account-dialog.spec.ts`, `e2e/wallet-trade-unavailable.spec.ts` and the
  full-stack cases named "switch walletSellFlow off" run the position off with that override.
- `ultra`: when it is off, `/wallet/ultra` answers 404 like an undeclared path (`featureRoute` in `src/App.tsx`) and the
  wallet settings show no DFX Ultra entry; `src/__tests__/app-routes.test.tsx` and
  `src/__tests__/passkey-desk.test.tsx` test both positions.
- `walletNewEntry`: when it is on, `/wallet/new` (with or without `?invite=`) opens the welcome step of a new DFX Web
  Wallet at once, without a login or a passkey prompt before Create wallet, and asks first about a wallet already on the
  device. When it is off, `/wallet/new` answers 404 like an undeclared path (`featureRoute` in `src/App.tsx`), no screen
  or request runs for it, and `/wallet` is the same in both positions. Neither position has a backend request of its
  own; `src/__tests__/app-routes.test.tsx`, `src/__tests__/connect-passkey-new-entry.test.tsx` and
  `src/__tests__/wallet-entry.test.tsx` test both positions.
- `walletReload` (a reload keeps the open DFX Web Wallet, see [Reload of the DFX Web Wallet](#reload-of-the-dfx-web-wallet)):
  when it is off, nothing is kept, `/wallet` starts no restore and loads nothing of the wallet for it, no request goes
  to `POST /v1/wallet/session/reload-secret`, and an entry an earlier build kept is removed at the start of the app;
  `src/__tests__/passkey-reload.test.ts` and `src/__tests__/connect-passkey.test.tsx` test both positions. When the
  app has it on and wallet-api has its switch `sessionReloadSecret` off (for example the full-stack harness, whose
  wallet-api runs `loc`), the secret is refused with 403 and only a password wallet is kept; a wallet whose seed comes
  from the passkey asks for the passkey after a reload, as before. Point 5 is not met for one request: a DFX logout in
  a browser that kept an entry still ends that session with `POST /v1/wallet/logout` while the switch is off.
- `walletPasskeyOnOpen` (every opening of the app or the website asks for the passkey, see
  [Reload of the DFX Web Wallet](#reload-of-the-dfx-web-wallet)): when it is on, only the reload of the tab that held
  the open wallet opens the entry `walletReload` keeps; every other load (a new, reopened or restored tab, a reopened
  browser, the installed app started again, a link into the wallet, Back from another site) removes that entry and ends
  its session at the start of the app unless a tab of this browser holds the wallet, opens nothing of it and shows the
  passkey sign-in, and a page that goes into the back/forward cache locks the open wallet first. The tab keeps the time
  of its `pagehide` in its sessionStorage for that (`dfx.wallet.reload.tab.v1`). When it is off, nothing of this runs
  and `walletReload` behaves as described there. With `walletReload` off nothing is kept, so there is no entry to remove
  or reopen, but a page that goes into the back/forward cache still locks the open wallet and leaves the password step
  (`installWalletGuards` in `passkey-guard.ts` and `connect-passkey.tsx` depend only on this switch), so Back from
  another site asks for the passkey as well. It has no route, menu entry or backend request of its own (the session it ends is ended with
  `POST /v1/wallet/logout`, as every lock does; a sign-out wallet-api did not take is held in the page's memory and
  sent again once the browser is online or a session opens on the page). `src/__tests__/passkey-opening.test.ts`,
  `src/__tests__/passkey-reload.test.ts`, `src/__tests__/passkey-guard.test.ts` and
  `src/__tests__/connect-passkey.test.tsx` test both positions, and `e2e-stack/specs/passkey-open.spec.ts` runs every
  way of opening with it on (the back/forward cache cases in `e2e-stack/specs/passkey-open-bfcache.spec.ts`), also while wallet-api cannot be reached, and a reopened tab and Back from
  another site with it off (as the switch set of the run has it, or by `window.__dfxWalletPasskeyOnOpenOff`). `e2e-stack/specs/passkey-reload.spec.ts`,
  `e2e-stack/specs/passkey-reload-pages.spec.ts` and `e2e-stack/specs/passkey-load-reload-pages.spec.ts` test
  `walletReload` with the switch as the switch set of the run has it; a step that is an opening with the switch on (a
  load of a wallet page, a new tab, a reload whose restore got no answer) runs in each position the run can reach
  (`onOpenPositions` and `setOnOpen` in `e2e-stack/specs/fixtures/passkey-open.ts`): with the test switch set in both,
  the position off with the same switch-off, else in the position of the set alone.
- `walletCustomFee` (a custom fee rate on "Check the payment"): when it is off, the fee choice is Fast, Normal and Slow
  as before, with no Custom option and no field, and every send prepares with one of wallet-api's rates; when it is
  on, Custom opens a field for a whole number of sat/vB, its hint shows wallet-api's bounds (`custom` of `GET fees`,
  wallet-api feature `customFeeRate`), and Apply prepares again with `feeRateSatPerVb`. The app checks no bound
  (wallet-api's 422 `FeeRateOutOfRange` and its sentence decide), and a sell keeps `normal`. Neither position has a
  route or a request of its own; `src/__tests__/passkey-custom-fee.test.tsx` tests both positions. When the app has it
  on and wallet-api has `customFeeRate` off, Custom shows no hint and wallet-api takes any rate from 1 to 1000.
- `walletUltraFee` (Ultra, Fast preselected and no Slow on "Check the payment"): when it is off, the fee choice is Fast,
  Normal and Slow with Normal preselected as before, with Custom as `walletCustomFee` says, and no warning for a high
  fee. When it is on, the choice is Ultra, Fast (preselected), Normal and Custom. Ultra shows wallet-api's next-block
  rate (`nextBlock` of `GET fees`, wallet-api feature `nextBlockFee`) and prepares with it as `feeRateSatPerVb`; the app
  adds no factor of its own. While wallet-api sends no such rate (its feature off, an older wallet-api, no mempool
  histogram yet, or the fees could not be loaded) Ultra is not shown and Fast stays preselected. A payment prepared at a
  custom rate whose fee is more than a tenth of the amount, or whose rate is above twice the highest rate offered
  (Ultra, else Fast) and above 10 sat/vB, shows a warning and can be confirmed only after the box "I have checked the
  network fee and want to pay it." is ticked; it is never refused for it. Neither position has a route or a request of
  its own; `src/__tests__/passkey-ultra-fee.test.tsx` tests both positions, and the other send panel tests run with it
  off.
- `walletBitcoinCancel` (Cancel payment of an unconfirmed outgoing payment, wallet-api `bitcoinCancel`): Cancel payment
  is only on the payment's transaction page, which a tap on the payment's row in the history opens; the home screen
  shows none in either position. When it is off, the transaction page shows no Cancel
  payment, also for a row wallet-api answers `cancellable`, and no request goes to
  `POST /v1/wallet/bitcoin/:blockchain/outgoing/:txid/cancel`; the state wallet-api reports for a cancellation made
  while it was on (`cancellation`, status `replaced`) is still shown. `src/__tests__/passkey-outgoing.test.tsx` and
  `src/__tests__/passkey-cancel-payment.test.tsx` test both positions.
- `walletSeedImport` (imported BIP39 seeds, M-03 part B, wallet-api `/v1/wallet/imported-seeds`): when it is off, the
  session builds no `ImportedWallets` (neither after a PRF sign-in nor after the password of a password account), so
  the passkey settings show no "Imported wallets" row, the sheet cannot open, "Block passkey" checks no imported wallet
  and shows its sheet as before, and no request goes to wallet-api's imported-seed routes.
  `src/__tests__/wallet-client.test.ts`, `src/__tests__/passkey-imports-sheet.test.tsx` and
  `src/__tests__/passkey-desk.test.tsx` test both positions. The full-stack specs `e2e-stack/specs/passkey-imports.spec.ts`
  and `e2e-stack/specs/passkey-imports-password.spec.ts` (and `e2e-stack/specs/passkey-password-once.spec.ts`, which
  also needs `walletManagement`) follow this switch in the switch set of the run (see
  [Feature configuration](#feature-configuration)): while it is off they prove that the settings show no "Imported wallets"
  row, and the first two also that nothing reaches the imported-seed routes. Point 5 is not met for one request: a
  password change (`PasswordWallet.changePassword` of `@dfx.swiss/wallet`) reads `GET /v1/wallet/imported-seeds`
  whatever the position of this switch, and the package has no option to leave it out.
- The pre-computed portfolio of the passkey desk has no switch in this app, because it depends on wallet-api
  ([A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches)). It follows
  wallet-api's feature `portfolioHistory` alone, read from `features` of `GET /v1/wallet/config`
  (`isWalletFeatureEnabled` of `src/components/home/wallet/passkey-wallet-feature-switch.ts`, the one reader of wallet-api's
  features). While that answer has it
  off or names no `features`, or before it arrives, the desk shows the balance chart and the wallet rows and asks
  wallet-api for none of `GET /v1/wallet/portfolio`, `/portfolio/history` and `/assets`; a portfolio read answered with
  403 `WalletFeatureDisabled` shows the balance chart as well, and without `assetList` the desk leaves out the asset list
  and keeps the wallet rows. The asset list has one row per entry of `holdings` of `GET /v1/wallet/portfolio`, the
  balance of an asset over all its networks: wallet-api sums, names, orders and filters, the app does none of it and
  names a network only in the details of a row (`holdingRows` of `passkey-portfolio.ts`). An answer without `holdings`
  shows "Assets not available" and keeps the total and the chart.
  `src/__tests__/passkey-desk.test.tsx` tests both positions. The handbook override above
  switches it off at runtime outside production builds, so the visual gate keeps the balance chart of a wallet-api with
  the feature off; a production build ignores it.
- The wallet's own Lightning address on the Receive screen (Spark family, wallet-api
  `GET /v1/wallet/spark/lightning-address`) has no switch in this app either, for the same reason. It follows
  wallet-api's feature `lightningAddress`, read with `isWalletFeatureEnabled` from `features` of `GET /v1/wallet/config`:
  while that answer has it on, the desk passes the Receive panel a reader of the address; while it has it off or names
  no `features`, or before it arrives, the panel gets no reader. The reader (`wallet-client.ts`) asks
  `WalletApi.sparkLightningAddress` only in an environment for which `LIGHTNING_ADDRESS_DOMAINS` of `@dfx.swiss/wallet`
  pins an address domain, and shows a registered address only when it equals `lightningAddressOf` of the device's Spark
  identity on that domain; without a pinned domain the address stays off, nothing of it shows and no request is sent.
  `src/__tests__/passkey-desk.test.tsx` tests the feature on, off and not reported, `src/__tests__/wallet-client.test.ts`
  an environment with and without a pinned domain.
- `walletOnchainIcon` (a small chain marks what is on the blockchain itself, so that it can later be told apart from
  other layers such as Lightning or Spark): when it is on, the DFX Web Wallet shows a chain icon, named and titled
  "On-chain", beside the network of an expanded asset row's receive address (not beside the Spark address), beside the
  title of a history row of the wallet's own blockchain transactions (every row of the Bitcoin history, and the sent,
  received and self-transfer rows of the merged history), and beside the network line of a Bitcoin transaction page. The
  glass design (`walletGlassDesign`) names the kinds of Bitcoin only on Receive: its asset and history rows show no icon.
  When it is off, none shows, as before. It has no route, menu entry or backend request of its own;
  `src/__tests__/passkey-onchain-icon.test.tsx`, `src/__tests__/passkey-asset-list.test.tsx`,
  `src/__tests__/passkey-wallet-history.test.tsx` and `src/__tests__/passkey-tx-detail.test.tsx` test both positions.
- `walletDataCentral` (wallet data off the device, owner decision of 2026-12-12): when it is on, the names of watch-only
  wallets come from wallet-api and go to it (`POST /v1/wallet/wallets/:id/name` right after the create and on a rename
  in the wallets sheet, `name` of the list; wallet-api's switch `walletNames`), and the display currency is read with
  `GET /v1/wallet/settings` and saved with `POST /v1/wallet/settings` (switch `walletSettings`); the desk shows CHF until
  that answer. While wallet-api has `walletSettings` off (403 `WalletFeatureDisabled`) or a save fails, a choice stays in
  the memory of the tab; while it has `walletNames` off, a new wallet is added without its name and the sheet says that
  names are not available yet. Every wallet screen builds its client first (`wallet-client.ts`), which deletes
  `dfx.wallet.labels.v1`, `dfx.wallet.currency` and every `<credential key>.legacy-<timestamp>` copy without uploading
  them, and the cleanup of the earlier app's passkey entries writes no copy. When it is off, the names and the currency
  stay on the device and that cleanup keeps its copy, as before, and no request goes to the settings route or carries a
  name. `src/__tests__/wallet-client.test.ts`, `src/__tests__/passkey-cache-legacy.test.ts`,
  `src/__tests__/passkey-wallets-sheet.test.tsx` and `src/__tests__/passkey-desk.test.tsx` test both positions.
- `walletOfflineView` (owner decision of 2026-12-12: offline, the wallet shows its last state with "Last synchronized
  on"): when it is off, the desk keeps no display copy, shows no offline view and behaves as before, and a display copy
  an earlier build kept (`wallet-display-cache` / `current` in the IndexedDB store `dfx-wallet`) is removed at the
  start of the app. That key is removed unless both switches are on and a valid reload entry of the copy's account
  exists: at the start of the app where the reload marker exists, otherwise when the wallet entry (`/wallet` and its
  subpages) loads, before a restore could read it, so a copy left without its entry does not stay and a visitor who
  never opens the wallet loads nothing of it. When it is on, the desk keeps the state it showed after each successful
  load from wallet-api (in memory, and beside the reload entry of `walletReload` while that switch is on), with the
  history list the home page shows: the merged history's rows without their entry ids while that list shows
  (`walletBusinessHistory`), with `ownTitle` set to true if the title names the kind and false otherwise (version 2
  rows saved without the flag show their stored title in both designs), the Bitcoin rows while the Bitcoin
  history shows, and no history while the merged history loads its first page or failed; and while the browser is
  offline or wallet-api cannot be reached it shows that state read-only with the time of the sync and
  sends nothing (a send page that shows a payment of the session, being submitted or with its outcome such as "The
  payment may have been sent." and its Try again, and a trade page whose form runs or keeps a payment stay as they
  are; the wallet's own bank purchase stays as well while it holds a transfer (step 2, or step 1 with a held transfer
  whose result is unknown), so its bank details stay in sight and can be copied, "I have transferred" offline gives an
  unknown result for exactly that quote, and back online the same quote is confirmed; while a sell payment of the session whose submission got no answer is kept, also after its page was left, the
  sell page stays too, and so do the send pages, which lead to it with "To bank" (Sell in the glass design), while the browser is online; a trade
  page keeps showing the result
  of a payment its form ran until it is left; when the hold of a trade page's form ends while wallet-api counted as
  unreachable and the browser is online, the desk loads the wallet again, as after its own send, so the offline view
  ends once wallet-api answers); the offline view of a kept wallet ends when its entry becomes idle, 15 minutes after
  the user's last activity with the open wallet before the reload (SEC-260, "Reload of the DFX Web Wallet"; the view
  holds no open wallet, so nothing done in it counts as activity), then
  clears that entry's reload marker at once and removes only that entry, and it ends when another tab signs out; a
  password wallet keeps
  and shows its copy like a PRF wallet while "Keep the wallet unlocked on this device" is kept; without it a reload
  needs the password step, nothing is written to the device, a copy written before goes at the next sync or sweep, and
  no copy shows after a reload. It has no route and no backend request of its own.
  `src/__tests__/passkey-offline.test.tsx` (the desk and the copy in memory) and `src/__tests__/passkey-reload.test.ts`
  (the copy on the device) test both positions, `src/__tests__/connect-passkey.test.tsx` the offline view after a
  restore, `src/__tests__/passkey-guard.test.ts` and `src/__tests__/passkey-lock.test.ts` its lock, and
  `e2e-stack/specs/passkey-offline.spec.ts`, `e2e-stack/specs/passkey-offline-read-only.spec.ts`,
  `e2e-stack/specs/passkey-offline-kept.spec.ts`, `e2e-stack/specs/passkey-offline-password.spec.ts` and
  `e2e-stack/specs/passkey-reload.spec.ts` test it switched on.
- `walletOpaqueTxIds` (opaque transaction links): only while it is on and wallet-api's `GET /v1/wallet/config` answers
  `features.opaqueHistoryIds: true` does a transaction open as `/wallet/tx/<historyId>`, wallet-api's opaque id of its
  history entry (`h-` and 22 base64url characters), from the history (also the rows of payments wallet-api still sends
  or could not send) and the transaction page,
  which then finds its row only by that id. A row or payment without a `historyId` is shown without a page link, so its
  transaction page with Cancel payment is not reachable from it and no URL holds its txid; the cancel request itself still names the
  txid to wallet-api, as its route asks. A `/wallet/tx/<txid>` link opens no transaction page: the wallet home
  replaces it in the browser history. The page still shows the txid and links it to the block explorer. When either
  switch is off, a transaction opens as `/wallet/tx/<txid>` as before. While the merged history is shown
  (`walletBusinessHistory` and wallet-api's `dfxHistory` on) a history row opens the merged entry under its opaque id,
  while a tap on the row of a payment wallet-api still sends or could not send opens the payment's Bitcoin page (with
  Cancel payment) under the same id; the tab forgets that tap once the page is left, and the history row of a payment
  wallet-api no longer lists as such (confirmed or cancelled) opens its merged entry. It has
  no route, menu entry or backend request of its own (it reads the config the wallet reads anyway);
  `src/__tests__/passkey-bitcoin.test.ts`, `src/__tests__/passkey-desk.test.tsx`,
  `src/__tests__/passkey-tx-detail.test.tsx` and `src/__tests__/connect-passkey.test.tsx` test both positions. The full
  stack runs it on the isolated loc build against wallet-api of DEV's profile (`e2e-stack/specs/passkey-tx-links.spec.ts`,
  `e2e-stack/specs/passkey-cancel.spec.ts`); the cases read the switches from the switch set of the run and follow them,
  with the merged history or the Bitcoin history, whichever the build shows.
  The history the build does not show under opaque links is a limit of the harness, covered by the unit tests only.
- `walletFiatValues` (values in the display currency in the send flow, from wallet-api's feature `fiatValues`): when it
  is off, the send page shows the amount step, "Check the payment" and "Payment sent" in BTC or sats only (the unit of
  `walletBtcAmount`), as before, sends no request to `GET /v1/wallet/prices/btc/value`, and the review keeps no `fiat`
  of the prepare answer; `src/__tests__/passkey-fiat-value.test.tsx` and `src/__tests__/passkey-desk.test.tsx` test
  both positions. When the app has it on and wallet-api has `fiatValues` off, the value route answers 403 and prepare
  sends no `fiat`, so nothing is shown.
- `walletBtcAmount`: when it is off, the amount step of the DFX Web Wallet send flow takes sats only, as before, and
  review and result show sats. When it is on, the amount field has a unit button BTC / sats (BTC first) and review and
  result show the unit the user chose. Either way the app sends wallet-api only the whole sats (or `max`), so the
  switch has no route, menu entry or backend request of its own; `src/__tests__/passkey-send-amount-unit.test.tsx`
  tests both positions, and `src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-send-scan.test.tsx`
  run with it off.
- `walletFiatAmount` (only together with `walletBtcAmount` and `walletFiatValues`): when it is on, the unit button of
  the amount step also offers CHF, EUR and USD (the display currency first, each only once wallet-api's value route
  answered its price of one bitcoin). A fiat amount shows the BTC it sends, is turned into whole sats once at Continue,
  and review, a change of the fee and Try again keep those sats. The amount step also refuses more than the balance in
  every unit. The send form of the glass design (`walletGlassDesign`) offers only BTC and the display currency, no sats
  and no further currency. When `walletFiatAmount` is off, the unit button switches BTC and sats only and the amount step asks for no price, as
  before; `src/__tests__/passkey-fiat-amount.test.tsx` tests both positions, and
  `src/__tests__/passkey-send-amount-unit.test.tsx` and `src/__tests__/passkey-fiat-value.test.tsx` run with it off.
- `languageFromAccount` (the language of the app comes from the DFX account, owner decision of 2026-12-12): when it is
  on, the language is the `lang` link parameter of the current visit when the app offers it, else the language of the
  signed-in DFX account, else the browser's. A choice while signed in updates the account (`PUT /v2/user`) and applies;
  a choice before sign-in applies only on that page. The app neither reads nor writes `dfx.srv.language`, keeps no
  `lang` in `dfx.srv.queryParams` and lets the i18next detector cache nothing (`i18nextLng`), and it removes such a
  value an earlier build left at the start. The standalone app alone removes `i18nextLng` (`boot-standalone.ts`): the
  widget and the library run on the host page's origin, where that key may belong to the host page's own i18next, and
  leave it alone (SEC-076). When it is off, the app keeps the language there as before. It has no route, menu entry or
  backend request of its own; `src/__tests__/settings-context-coverage.test.tsx`, `src/__tests__/store.hook.test.ts`,
  `src/__tests__/translations-setup.test.ts` and `src/__tests__/app-handling-context.test.tsx` test both positions,
  `src/__tests__/boot-standalone.test.ts` and `src/__tests__/app-widget-rerender.test.tsx` the standalone and the widget
  start, and `e2e-stack/specs/cross-cutting.spec.ts` (Language switching) tests it on.
- `lastPasskeyWarning` (measure M-05): when it is off, the block-passkey sheet opens as the one without M-05: no
  warning for the last passkey, no button to the recovery words, no `GET /v1/wallet/credentials` when the sheet opens,
  and the block sends no `confirmLast`. It is switched on in `stg.json` and `prd.json` no later than wallet-api's
  switch `lastPasskeyConfirmation`: with that one on and this one off, a block of the last passkey is refused with 409
  `LastCredential`, and the sheet then shows the warning with the button to the recovery words, asks again, and the
  confirmed block sends `confirmLast`. `src/__tests__/passkey-desk.test.tsx` tests both positions, the refusal while
  the switch is off included.
- `optionalMails`: the Emails section of `/settings` is not rendered when it is off, so nothing calls
  `/v1/mailPreference`, and `src/__tests__/settings-danger-zone.test.tsx` tests both positions.
- `complianceCustomerBankData`: when it is off, the BankData Review tab of the compliance review lists only bank data
  in `ManualReview` (not of type `Ident`), as before, so a customer-entered row of type `User` without status offers
  no decision and no request to `PUT /v1/bankData/:id` is made for it; it has no route, menu entry or request of its
  own. `src/__tests__/bank-data-panel.test.tsx` tests both positions.
- `complianceBankDataReReview`: when it is on, the BankData Review tab of the compliance review also lists the
  bank data rows Compliance rejected (`Failed` with `approved` and `manualApproved` false, not of type `Ident`; a row
  the automatic verification failed is not listed) read only, each with the action "Erneut prüfen". After a
  confirmation it sends `PUT /v1/bankData/:id` with `{ "status": "ManualReview" }` alone, so the row is pending again
  and is approved or rejected as usual; `approved` and `manualApproved` stay as they are, and no payment is reset.
  When it is off, the tab lists no rejected row and makes no such request. It has no route or menu entry of its own;
  `src/__tests__/bank-data-panel.test.tsx` tests both positions and `src/__tests__/compliance-review-screen.test.tsx`
  the request.
- The list of every history API key on the CoinTracking screen of `/tx` has no switch in this app: it follows the DFX
  API switch `historyApiKeyList` (DFXswiss/backend#7225) through the capability `canManageHistoryApiKeys` of
  `GET /v2/user` (`src/util/cointracking-key-list-capability.util.ts`), read like `canViewPartnerCustomerOverview`.
  While the API reports it `true`, the screen lists the account key and each old key of a wallet address
  (`GET /v1/user/apiKeys/CT`), with its wallet, filter and last use, and a delete per key that asks for a confirmation
  and deletes exactly that key (`DELETE /v1/user/apiKeys/CT/account` or
  `DELETE /v1/user/apiKeys/CT/addresses/:address`); a key of a wallet can only be viewed and deleted, and generating a key and the import filter stay as before. While
  the user has not arrived or failed to load, or the capability is `false`, missing (an older API) or no boolean, the
  screen shows the one key of `keyCT` with its delete (`DELETE /v1/user/apiKey/CT`) as before and makes no request to
  the list. `src/__tests__/cointracking-key-list-capability.util.test.ts` and `src/__tests__/cointracking.test.tsx` test
  every position, and `e2e-stack/specs/transactions.spec.ts` the list and the delete while the harness's API reports
  it on.
- `walletEntryPoints` (the entry points of the DFX Web Wallet in the main app): when it is on, the menu entry Wallet,
  the home Wallet tile, the passkey login tile of `/login` and the DFX Web Wallet tile of the wallet selection show to every
  visitor of the standalone app without the URL flag `?feature=Passkey`; when it is off, they show as before, only with
  that flag (the DFX Web Wallet tile also on the Develop, Staging and local hosts). In a frame of another site, the widget
  and the React library they never show, in either position. It has no route and no backend request of its own: the
  entries are links to `/wallet`, which every position opens, except the passkey login tile, a link to `/login/passkey`,
  and what the wallet offers there follows its own switches. `/wallet` opens the passkey prompt itself from each entry;
  `/login/passkey` signs in to the DFX account and shows no wallet. With an
  integrator's return (`redirect-uri`) none of the four entries shows, in either position, since the wallet never
  returns there (`src/__tests__/home-screen.test.tsx`, `src/__tests__/navigation.test.tsx`). `src/__tests__/feature-flag.test.ts`, `src/__tests__/navigation.test.tsx` and
  `src/__tests__/wallet-ungated.test.tsx` test both positions, and `e2e-stack/specs/wallet-entry-points.spec.ts` runs
  in both positions (off with `window.__dfxWalletEntryPointsOff`): it opens `/wallet` by a direct link and uses each
  entry point, without the flag while the switch is on and with `?feature=Passkey` while it is off, creates a wallet
  from each, and checks that with the switch off a visitor without the flag sees no entry. The switch gates these four
  entries and nothing else. The wallet selection of the login (`/login` -> Crypto wallet, and `/login/wallet`) does not
  show the DFX Web Wallet tile in either position; every other wallet selection whose tile list holds `dfx-passkey-wallet` shows it as this switch says
  (`src/__tests__/home-screen.test.tsx`).
- `walletLiveUpdates` (live updates of the open DFX Web Wallet): when it is off, the wallet sends no request to
  `GET /v1/wallet/events`, and no event, no focus and no return of the tab starts the shared loads of the wallet (the
  account with its outgoing payments, the history, the portfolio and the transaction pages). When it is on, the open
  wallet runs these loads again in the background when the window gets the focus or the tab becomes visible, and, while
  wallet-api's `GET /v1/wallet/config` answers `features.liveUpdates: true` (DFXswiss/wallet-api#171), it reads
  wallet-api's event stream while the tab is visible and runs them on every event (`ready`, `changed`) except a `changed`
  that names only the kind `spark`, with a load every 60 seconds only while the stream is down
  (`passkey-live.ts`, `src/util/wallet-event-stream.ts`, the third named exception of the
  [Wallet client rule](#wallet-client-rule)). A stream that worked for more than 30 seconds is opened again at once when
  it ends. A shared background load keeps what the screens show until its answer is in and shows no failure: one that
  cannot reach wallet-api does not start the offline view of `walletOfflineView` either, so a sheet open on the desk
  stays (a load the visitor starts, such as Reload data, does), and one that succeeds ends it. While the browser is
  offline the stream is closed and this switch starts no retry, poll or shared load; back online the stream opens again
  and the screens load once. A config
  that cannot be read opens the stream at once, so that the page is never without events (a wallet-api with the feature
  off refuses it with 403), and is read again like a stream that failed (1 s, 2 s, 4 s ... up to 30 s, with jitter, only
  while the tab is visible and the browser online); its answer keeps the stream or, without `features.liveUpdates`, ends
  it. A config refused with 401 or 403 is not read again and opens no stream.
  The switch has no route and no menu entry; `src/__tests__/passkey-live.test.tsx` tests both positions, and
  `src/__tests__/passkey-desk.test.tsx`, `src/__tests__/passkey-tx-detail.test.tsx`,
  `src/__tests__/passkey-business-detail.test.tsx` and `src/__tests__/passkey-business-history.test.tsx` the background
  loads, `src/__tests__/passkey-spark-live.test.tsx`, `src/__tests__/passkey-spark-package.test.tsx` and
  `src/__tests__/passkey-spark-refresh.test.ts` the Spark part, and
  `e2e/passkey-spark-live.spec.ts` records its time from the event to the screen.
  `e2e-stack/specs/passkey-wallet.spec.ts` shows a payment unconfirmed and then confirmed without a page reload.
  Under the [hard rule on events](#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based) an open wallet
  that runs without the stream is a defect. The load every 60 seconds is a safety net that no page may depend on, and a
  change it finds before an event did is logged as a defect of the event path (point 6, `noteNews`). The background
  loads on focus and on the tab's return start before the config answers; its answer only opens or ends the stream and
  drops no pending load. The timed reads of the Spark wallet that stand in for events do not yet meet point 6 of that
  rule and are a defect under point 8: they run in place of the stream while there is none, so the user depends on them,
  and no event they find is logged. These are the wallet every 15 seconds, an open invoice every 5 seconds, and the
  state every second while a comparison runs.
  The Spark wallet (`passkey-spark-live.ts`, `passkey-spark-refresh.ts`) follows the stream where there is one, and works
  without it, so also with this switch off:
  - Events: one that names the kind `spark` reads the Spark data without the debounce of the other kinds; so do `ready`
    and a `changed` whose kinds cannot be read. One that names only `spark` reads nothing else.
  - Periodic fallback: without an open stream (this switch off included), or with a wallet-api that does not answer
    `features.sparkRefresh: true`, the wallet is read every 15 seconds while its Spark session runs, and an open invoice
    every 5 seconds. The same holds, whatever the config said before, once the route of the comparison is missing (404)
    or the state names no `refresh` (wallet-api was rolled back). With an open stream and a wallet-api that offers the
    comparison, neither of these periodic reads runs.
  - Timed reads that remain with an open stream: while the Spark session runs, a failed read of the wallet is repeated
    after 1 second, then after twice the time before, up to 15 seconds, until one succeeds; the read of an open invoice
    that did not arrive is repeated after 5 seconds; and an open invoice is read by the clock after its end, which no
    event announces.
  - Pages of the payments: a read of the wallet waits for the newest page only. An older page that was read to its end
    before is answered at once from the memory of the open Spark session, moved by what the newest page brought, and
    read again behind that answer, one request per page at a time; where it then says something else, the wallet is
    read once more. A page never read to its end is waited for. Nothing of this is stored on the device.
  - Failures: a read without an answer counts as failed after 15 seconds. A failed background read is not said; a first
    read that failed and a failed action of the visitor are.
  - Comparison with the Spark network (`POST /v1/wallet/spark/refresh`): it is there in both positions of this switch,
    whenever the wallet has its Spark session and wallet-api offers it. It starts by itself when the Spark session starts
    to run, and when the tab becomes visible or online while the session runs. Without an open stream the state alone is
    read every second while the session runs, until the comparison has ended or is given up, except while the page is
    hidden or offline; what the comparison brought is then read.
  - Starts of a comparison: one the visitor asks for shares the comparison that runs or is already being asked for, and
    is sent otherwise, however recent the last one is. Automatic starts are at least 10 seconds apart per account and
    page, and with an open stream there is none while a comparison runs or within 10 seconds of the end of one the page
    followed. This floor counts starts, not requests: a request answered with 409 is sent once more after 1 second. It
    does not by itself keep the account within the limit wallet-api sets for all its devices, since every page has a
    floor of its own and a comparison the visitor asks for has none.
- `buyPriceEstimate` (price on the buy page while verification is required): when it is on and the account's quote is
  refused with a quote error that verification, personal data, a limit request, a recommendation or an email lifts
  (`ESTIMATE_QUOTE_ERRORS` in `src/hooks/buy-estimate.hook.ts`), the buy page still shows "You get about", the rate and
  the fee details next to the unchanged notice and its button. Both a refusal (HTTP 400, for example `KycRequired` of a
  bank transfer below KYC 50) and an answer of the account's quote with such an error show the answer of the public
  quote `PUT /v1/buy/quote` for the same pair and amount, asked without a token, so with the standard fee and never
  the account's own or a special fee; the account's quote then asks no exact price. The price is display only: no
  payment details show and nothing can be confirmed. When it is off, no request goes to the public quote: a refusal
  shows the notice without amount and rate, and an answer with such an error shows its own amount in "You get about"
  without rate and fees. It has no route and no menu entry; `src/__tests__/buy-price-estimate.test.tsx` tests both
  positions.
- `walletSettingsGroups` (owner order of 2026-12-15): when it is on, the groups Security and Help of the DFX Web Wallet
  settings start closed and open in place like Export and the danger zone (a heading button with `aria-expanded`), and,
  while `walletSupport` is off, a visible Support row above them opens the DFX FAQ on docs.dfx.swiss in the app language
  in a new tab (`passkeySupportUrl`; another site, since the wallet links nothing of the main app). When it is off,
  Security and Help are open groups with plain headings and there is no FAQ row. In both positions, without
  `walletGlassDesign`, Display and Wallets stay open,
  Export (the recovery phrase, Open your wallet outside DFX and the CoinTracking exports) and the danger zone start
  closed, there is no group Advanced, Security shows only while it has an entry, and Sign out is a tile of its own at
  the very bottom (owner order of 2026-12-15, #2090). With `walletGlassDesign` on, Wallet and support stays
  open, and Display, the row Expert mode (under Advanced, while expert mode is offered), Security, Export, Help and
  Danger zone start closed and fold whatever this switch says. It has no route and no backend request of
  its own; `src/__tests__/passkey-settings-sheet.test.tsx` and `src/__tests__/passkey-desk.test.tsx` test both
  positions, and the end-to-end and full-stack specs open a group before they use one of its entries
  (`openSettingsGroup` in `e2e/helpers/passkey-wallet.ts` and `e2e-stack/specs/fixtures/passkey-wallet.ts`). With
  `walletSupport` on, the Support row is "Contact support" to the wallet's own support pages in both positions (so with
  this switch off there is then a Support row as well), and the FAQ moves onto those pages.
- `walletSupport` (support tickets in the DFX Web Wallet, owner decision of 2026-12-17; its only switch is in
  this app): when it is on, the group Support of the wallet settings shows "Contact
  support" / "Write us a ticket" in both positions of `walletSettingsGroups`, which opens the wallet's support pages
  `/wallet/support` (a new ticket, the FAQ on docs.dfx.swiss, the account's tickets), `/wallet/support/new` and
  `/wallet/support/ticket` (see [The wallet is a product of its own](#the-wallet-is-a-product-of-its-own)). They sign in
  to DFX with the wallet's login address on arrival, like `/wallet/buy` and `/wallet/sell`, and send `GET support/issue`,
  `GET support/issue/:uid`, `POST support/issue`, its messages and attachments and the first e-mail address of the
  account through the SDK. When it is off, `/wallet/support` and its two pages answer 404 like an unknown path
  (`featureRoute` in `src/App.tsx`), the settings show no entry (with `walletSettingsGroups` on, the FAQ row as before),
  and no request of the support goes out; `src/__tests__/app-routes.test.tsx`, `src/__tests__/passkey-settings-sheet.test.tsx`
  and `src/__tests__/passkey-desk.test.tsx` test both positions, and `e2e-stack/specs/wallet-support.spec.ts` follows
  it in the switch set of the run: the pages while it is on, no entry, no page and no request while it is off. The runtime override `window.__dfxWalletSupportOff` (above) takes
  only its settings entry away.
- `walletPullToRefresh` (reload of the DFX Web Wallet home in the installed app, which has no browser bar and no reload
  of its own): when it is on and the wallet runs as an installed app (display mode `standalone`, or
  `navigator.standalone` of Safari on iOS; followed when the display mode changes), the header of the wallet home has a
  button "Reload wallet" beside Settings, and a pull down at the top of the home reloads as well, with an indicator
  while it pulls and while it reloads (`passkey-pull-refresh.ts`, `passkey-pull-indicator.tsx`). A browser tab shows
  neither in either position. Both run the reload of "Reload data" in the settings (`run` and `reloadWallet` of
  `passkey-desk.tsx`): config, account with its outgoing payments and history, portfolio and registry, and the merged
  history. A pull only starts while the layout's scroll box (`.dfx-wallet-scroll`) and every box under the finger are
  at their top, ends when its first move goes more sideways or up than down, stops the scroll only while it pulls, and
  is ignored while a run or a payment of the desk holds it, a sheet is open, the browser is offline or the desk shows
  its offline view (`walletOfflineView` with a kept copy; without a copy an unreachable wallet-api leaves the normal
  home, where a pull reloads like the button); while pulling is possible, that scroll box keeps its overscroll to itself
  (`overscroll-behavior-y: contain`), and its earlier value comes back after. When it is off, the header has no such
  button, no touch is followed and the overscroll stays as it was. It has no route and no request of its own;
  `src/__tests__/passkey-pull-refresh.test.tsx` and `src/__tests__/passkey-desk.test.tsx` test both positions,
  `src/__tests__/passkey-offline.test.tsx` the offline view, and `e2e/passkey-pull-refresh.spec.ts` tests the button
  and a pull in the installed app and their absence in a tab.
- `walletAssetIcons` (icons in "Your assets" of the DFX Web Wallet): when it is on, each asset row starts with the icon
  the app's asset selectors show for the asset's symbol (`DfxAssetIcon` of `@dfx.swiss/react-components`; a fiat balance the
  icon of its currency, an asset without an icon a neutral circle), a subtitle that only repeats the name (compared
  without case and outer spaces) is left out, and the expanded row of native BTC on a Bitcoin network shows the Bitcoin
  icon in place of the label over the address, with that label as its accessible name. Every other row keeps the label
  of its address family there (for example "Ethereum & EVM" for an EVM token, whose address all EVM chains share). When
  it is off, the rows show as before. In the glass design (`walletGlassDesign`) a repeated subtitle is hidden in both
  positions, and an expanded row always says "Address". It has no route, menu entry or backend request of its own;
  `src/__tests__/passkey-asset-list.test.tsx` tests both positions.
- Spark and Lightning in the DFX Web Wallet (the device session, the Lightning balance, receiving and paying) have no
  switch in this app, because they depend on wallet-api
  ([A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches)). They follow wallet-api's spark family alone (its switch
  `walletFamilies.spark`, read as `families.spark` of `GET /v1/wallet/config`). While that answer has the family off,
  or before it arrives, the wallet offers no Spark family (no Lightning choice on Receive, nothing of Lightning on the
  home, no section Lightning payments in the History), builds no `SparkDeviceSession`, sends no request to
  `/v1/wallet/spark/*` and does not load the Breez signer module, and `login`, `register` and the address sync of
  `@dfx.swiss/wallet` register no Spark address, as the package does for every family that is off.
  `src/__tests__/passkey-spark.test.tsx`, `src/__tests__/passkey-spark-switch.test.tsx` (against the real packages, with
  the Breez module and `fetch` recorded), `src/__tests__/wallet-client.test.ts` and `src/__tests__/passkey-desk.test.tsx`
  test both positions of the family. The handbook override `window.__dfxHandbookSpark` (`passkey-spark.tsx`, read only outside production builds, for
  the handbook and the visual gate) shows a given Spark session instead of the device's own; it cannot switch Spark on.
  From `GET /v1/wallet/config` the Spark session reads the family and the network (`sparkNetwork`; absent means
  mainnet). The package checks the network for the build (`sparkNetworkOf`) and refuses one it does not know or does
  not allow there; the wallet then builds no session and sends nothing. The SSP and the Spark operators are the pins
  of the package for that network; the wallet takes neither from a server.
  Paying a Lightning invoice or a Spark address from the send page also needs wallet-api's destination check (below);
  without the spark family the page shows such a destination as unsupported and starts nothing.
- The passkey confirmation of a Lightning payment has no switch of its own here: it follows wallet-api's
  `transactionPasskeyConfirmation` (`features.transactionPasskeyConfirmation` of `GET /v1/wallet/config`), the same
  feature that asks the passkey for a Bitcoin payment through the package's `TransactionConfirmer` (`gatedSend` of
  `wallet-client.ts`, unchanged). While wallet-api reports it on, the Spark session gets the package's
  `sparkSendConfirmer` of `WalletApiAuth` (`confirmTransaction`): the click on the confirming button of a Lightning
  payment (`passkey-spark-send.tsx`) calls `wallet.confirmSend()`, whose first statement opens the passkey prompt
  (`navigator.credentials.get`) with the challenge wallet-api bound to the destination, the amount, the fee and the
  request of that payment, with nothing awaited before it; wallet-api refuses the signature of a send without that
  confirmation. While it is off, nothing is asked and `POST /v1/wallet/spark/send/:id/confirm/begin` is not called;
  after the click the package still sends `POST /v1/wallet/spark/send/:id/confirm`, with an empty body. A PRF session
  and a password session confirm with the passkey of the session alike. An e-mail account has no passkey: its Spark session gets the
  package's `emailSparkSendConfirmer`, so the confirming click asks the wallet password (the prompt of
  `passkey-confirm-password.tsx`, checked on the device, asked again after a wrong one) and its key signs the challenge
  bound to the send, as for a Bitcoin payment. The send page then names the wallet password, never the passkey, on the
  confirm step, while the confirmation is asked and in its failures. `src/__tests__/passkey-spark-send.test.tsx`,
  `src/__tests__/passkey-spark-send-email.test.tsx` and `src/__tests__/wallet-client.test.ts` test both positions.
- The destination check of the send page has no switch in these files: it follows wallet-api's own switch
  (`features.destinationCheck` of `GET /v1/wallet/config`). While wallet-api
  reports it on, the scanned, pasted or typed text goes to `POST /v1/wallet/destination` and its answer decides the
  path. While it is off, or the config names no features, the send page takes the text as the Bitcoin destination
  unchanged, as before, and sends no request to that route. `src/__tests__/passkey-send-destination.test.tsx` and
  `src/__tests__/passkey-desk.test.tsx` test both positions.
- OpenCryptoPay has no switch in these files: it follows wallet-api's feature `openCryptoPay` (`features.openCryptoPay`
  of `GET /v1/wallet/config`), and it needs the destination check above, whose answer names such a link
  (`openCryptoPay: true`). While both are on, the send page opens its own view for the link
  (`passkey-open-crypto-pay.tsx`): merchant, amount, time left and every way to pay the link offers and this wallet
  serves, Lightning and Bitcoin on-chain. The view asks wallet-api only (`/v1/wallet/open-crypto-pay/*`). Lightning is
  the Lightning send of the page on the lookup wallet-api made, with the device's own check of the invoice (D1)
  unchanged. Bitcoin on-chain is signed as every Bitcoin payment (`gatedSend`), and the provider of the link broadcasts
  it, never this device; the device cannot compare its address and amount with the DFX API, since the wallet client rule
  names no exception for it. The app stores no payment: after a reload the transaction page of an on-chain payment that
  is still on its way opens the view again by the `openCryptoPayId` of wallet-api's account answer
  (`src/__tests__/passkey-tx-detail.test.tsx`), and a failed read of the config counts as off there. While the feature
  is off, nothing of it shows, no request goes to its routes and a payment link goes where the destination check sends
  it, as before. A PRF, a password and an e-mail account pay alike; only the confirmation of the gate differs.
  `src/__tests__/passkey-desk.test.tsx` and `src/__tests__/passkey-send-destination.test.tsx` test both positions,
  `src/__tests__/passkey-open-crypto-pay-send.test.ts` and `src/__tests__/wallet-client-before-sign.test.ts` the kinds
  of account, and `e2e-stack/specs/passkey-open-crypto-pay.spec.ts` runs both positions against wallet-api in the
  harness; its two paying cases wait for a method the services of the harness offer (`docs/test-architecture.md`).
- `walletReferral` (the referral link and the invitations of the account page in the DFX Web Wallet): when it is on, the
  DFX Web Wallet settings show the row Recommendations right below the passkey tile, for every kind of account, and it
  opens `/wallet/referral`, which signs in to the DFX API the way the trade pages do and shows the referral and
  recommendation system of `/account` (`src/components/home/wallet-referral.tsx`, handed in by `connect-wrapper.tsx`)
  only over the wallet's own DFX session. When it is off, `/wallet/referral` answers 404 like an unknown path
  (`featureRoute` in `src/App.tsx`), the settings show no row, and no request goes to `GET /v2/user/ref` or the
  `recommendation` routes from the wallet. `src/__tests__/app-routes.test.tsx`, `src/__tests__/passkey-desk.test.tsx`
  and `src/__tests__/passkey-settings-sheet.test.tsx` test both positions, and `e2e-stack/specs/passkey-referral.spec.ts`
  follows it in the switch set of the run.
- `walletGlassDesign` (standalone `/wallet` and its subpages, including sign-in): the home dock has Receive, Scan and Send.
  Scan opens Send directly. Send shows the camera on networks that support sending and a notice otherwise.
  Where a bank trade is offered, Receive and Send open a page with a choice first (`/wallet/receive/choice` with Receive
  and Buy, `/wallet/send/choice` with Send, Sell, Scan QR code and the disabled Send to a contact); Send on that page
  opens the form at `/wallet/send/address`. The settings open
  `/wallet/wallets`, `/wallet/words`, `/wallet/other-app` and `/wallet/block-passkey` as pages instead of sheets. A wallet
  known to be empty and unused shows a welcome view on `/wallet`.
  The history is folded behind the one line History and unfolds in place with every row; it is closed on arrival and
  stays open on the way back from a transaction, which only the memory of the page knows (`passkey-history-fold.tsx`).
  A row has its kind below the date or in its place when the date is missing.
  The kind is Receive, Send, Buy, Sell, Payment or Swap. Bank deposits (including unassigned ones), bank payouts,
  referral rewards, transfers to yourself, Waystone change and welcome grants show their own title once instead.
  Settings offers Glass effect under Display. Turning it off keeps layout, sizes, edges and shadows with opaque
  surfaces; outlines are drawn only for increased contrast and forced colours. The app root and the
  body share the design so the payment confirmation sheet beside the router follows it too. With the feature off or
  outside the standalone wallet, the existing controls and history apply, with no Glass effect row, storage read or
  glass listeners. With the feature off the six pages answer 404 like an unknown path (`featureRoute` in `src/App.tsx`,
  `WALLET_PAGE_SWITCHES` of `passkey-wallet-routes.ts`). Neither position adds a backend route; with the feature on,
  Send everything also asks the value route of `walletFiatValues` for the balance.
  `src/__tests__/app-routes.test.tsx` tests the six routes in both positions, `src/__tests__/layout.test.tsx` and
  `src/__tests__/passkey-wallet-actions.test.tsx` test both designs, `src/__tests__/passkey-glass-choice.test.tsx` the
  display preferences and the switch, and `e2e-stack/specs/passkey-wallet.spec.ts` follows the build's switches.
- `walletKyc` (identity verification in the DFX Web Wallet, the owner's decision of 2026-12-17): when it is on, the
  route `/wallet/kyc` is a wallet page titled "Verify identity" with the wallet's own Back at the top left. It signs in
  to the DFX API with the wallet's own login address like `/wallet/buy` and `/wallet/sell`, and then frames the app's
  KYC flow (`src/screens/kyc.screen.tsx` with its `wallet` mode, through `src/components/home/wallet-kyc.tsx`), not a
  second one. The page that opens it names itself as the return target in the URL (`?return=buy`, `walletKycPath` and
  `walletKycReturn` of `passkey-wallet-routes.ts`; only the names of the wallet pages count, anything else returns to
  `/wallet`); Back and the completion of the last open step return there, and the contact step sends this page as the
  return page of the merge confirmation mail. A return page whose own switch is off (`/wallet/ultra` while `ultra` is
  off) is never the way back: Back and the completion return to `/wallet` instead, also when the browser history holds
  that page as the one that opened this one (`WALLET_PAGE_SWITCHES` of `passkey-wallet-routes.ts`). Inside the page nothing leads into the main app: see
  [The wallet is a product of its own](#the-wallet-is-a-product-of-its-own). The DFX API asks for a strict two-factor
  authentication before it continues past the identification (the financial data). The product owner decided on
  2026-12-17 that the mail address the customer gives in the contact step is that second factor, with no change of the
  API: for an account with a mail address that is no staff account and has a wallet address, the API sends a mail code
  and logs its verification as strict (`tfa.service.ts`, `setup` and `verify`). The page shows the app's two-factor
  screen (`src/screens/tfa.screen.tsx`, its `wallet` mode) in place, and the verified code continues the flow with the
  step that asked for it. An account without a mail address does not reach that step, because the contact step comes
  first in the API's order of steps. The authenticator app is the factor of staff accounts only; the wallet does not
  set it up and shows a hint without a way out instead (`WALLET_TFA_APP_HINT`). Back inside a step, the mail hint or
  the consent returns to the overview of the page, as on `/kyc`, and only then leaves it: the flow registers that Back
  with the frame of the page (`setBack` of `SendPageStepContext`), as the support pages do. The consent of a client that
  Back left stays dismissed for the rest of the visit, so the page can be left without granting it; the next visit of
  the page asks again. Every step of the flow
  works there, the tax residence declaration included. The page shows in every mode of the wallet, Testnet included,
  like `/wallet/referral` and `/wallet/support`, because it holds the DFX account and no chain data. The code of the
  flow is requested beside the sign-in on arrival (`kycCode`, `preloadWalletKyc`), as the support code is, so no load
  waits for the other ([The response time rule](docs/response-time-rule.md)). When it is off, `/wallet/kyc` answers like
  an unknown path (`featureRoute` in `App.tsx`). No wallet page links it yet; the hint "Identity needed" of the wallet's
  buy and sell pages gets its button in their own pull requests. `src/__tests__/kyc-screen-wallet.test.tsx`,
  `src/__tests__/tfa-screen-wallet.test.tsx`, `src/__tests__/passkey-desk.test.tsx` ("the KYC page"),
  `src/__tests__/wallet-kyc.test.tsx`, `src/__tests__/wallet-kyc-code.test.ts`, `src/__tests__/connect-wrapper.test.tsx`
  and `src/__tests__/passkey-wallet-routes.test.ts` test the page, `src/__tests__/app-routes.test.tsx` the route in
  both positions of the switch, and `e2e-stack/specs/passkey-kyc.spec.ts` runs it for a PRF and a password account.
- `sparPlaceDetails` (the owner's order of 2026-12-26): when it is on, the SPAR map on `/pl` asks the OpenCryptoPay
  place API for `shopType=SPAR` and shows the address and the description of a shop in its popup, and the address in
  the name of its pin. When it is off, the map asks for `shopName=SPAR` and shows neither. The place API belongs to
  OpenCryptoPay, not to the DFX API or wallet-api, so the switch is in this app.
  `src/__tests__/spar-place-map.test.tsx` tests both positions, and the SPAR case of
  `e2e-stack/specs/payment-links.spec.ts` follows it in the switch set of the run.
- `paymentPageQrByDevice`: when it is on, the payer's device decides where `/pl` shows the QR code of a payment. A
  desktop shows it large with the sentence to scan it; a phone or tablet leads to the wallet choice and keeps the code in
  the payment details. The device is read from its pointer (`(pointer: coarse)`) in one place, `src/hooks/device.hook.ts`,
  never from the user agent. `displayQr` of the API makes the code large on every device, and an absent value counts as
  `false`; so the setting on `/routes` is called "Always show QR code". The code encodes the OpenCryptoPay link, so a
  payment in another standard shows none, and without a payment the sentence for the counter names none. When it is off,
  `displayQr` alone decides whether the code is large, the page always asks to scan it, and the setting is called
  "Display QR code". The switch changes only how the app shows what the API already sends, so it is in this app.
  `src/__tests__/payment-link.screen.test.tsx` and `src/__tests__/payment-routes.screen.test.tsx` test both positions, and
  the QR code cases of `e2e-stack/specs/payment-links.spec.ts` follow it in the switch set of the run.
- `invoicePayerMode` (the page `/invoice` for the person who pays an invoice): when it is on, `/invoice` with `pay` set
  to `1`, `true` or `yes`, the link of the QR code on a paper invoice (`/invoice?recipient=<route>&pay=1`), speaks to
  the payer: the merchant of the link as text, the invoice number and the amount to type in, and the way on to `/pl`,
  which gets the parameters of the checked payment and no other one of the opened link. When it is off, or `pay` has
  another value or is missing, `/invoice` is the merchant's page that creates a link. It only changes how the app shows
  the two calls the page makes in both positions, so the switch is in this app.
  `src/__tests__/invoice-payer-mode.test.tsx` tests both positions, and the payer cases of
  `e2e-stack/specs/payment-links.spec.ts` follow it in the switch set of the run.

Point 7 holds in the files themselves: `stg.json` equals `prd.json` in every switch, by the interpretation of [Staging
and Production have identical feature switches](#staging-and-production-have-identical-feature-switches) at every
commit; Staging may run a newer commit of the same files until the release reaches Production, never different values.
The functions that the URL flag and the page host decide (below) are not in the files: the URL flag misses points 4, 5
and 6, the page host points 4, 5, 6 and 7. The deviations below are open; those that make Staging differ from Production
are open bugs. Each is fixed in a pull request of its own, and changing what a person can see needs the owner's order.

- Point 3: a build without a feature environment does not fail. Without `REACT_APP_FEATURE_ENV`, a development run and
  Jest use `loc.json` and every other build uses `prd.json`, and `scripts/build.sh` and `scripts/build-widget.sh`
  build any argument they do not know as Production. For a build the fallback is the most restrictive file, not a
  permissive one, but it is a fallback; only a development run and Jest fall back to `loc.json`. An unknown value of
  `REACT_APP_FEATURE_ENV` is refused only when the app loads, not by the build: a build that sets it to an unknown
  value outside the two scripts completes and then fails on every page load. Recommendation: let the build scripts
  refuse an unknown argument, check `REACT_APP_FEATURE_ENV` before the bundler runs, and decide whether an app that
  bundles `@dfx.swiss/services-react` names its environment instead of getting `prd.json`.
- Points 4, 5 and 6, the URL flag: while the switch `walletEntryPoints` is off, the passkey entry points follow the URL
  flag `?feature=Passkey` (`src/hooks/feature-flag.hook.ts`); in either position they never show when the app is
  embedded or framed. With the switch off, the passkey login tile, the home Wallet tile and the menu entry Wallet show
  only with the flag, on every host. `useFeatureFlags` of that hook is a second accessor beside `FeatureFlags`, and
  the URL flag switches a feature on at runtime, outside the files. Neither gates `/wallet`: `/wallet` and its
  subpages open the DFX Web Wallet on every host without them. Recommendation: once `walletEntryPoints` is on in every
  file, remove the URL flag, so that the entry points follow the switch alone.
- Points 4, 5, 6 and 7, the page host: outside a frame and while `walletEntryPoints` is off, the DFX Web Wallet tile of
  the wallet selection (outside the login's selection, which never shows it) shows without
  the URL flag on the Develop, Staging and local hosts (`openOnTestNetwork` in
  `src/hooks/feature-tree.hook.ts`, host list
  in `src/util/test-network.ts`) and on every other host, Production included, only with the URL flag. The simulated
  bank payment and payout show only on the Develop, Staging and local hosts (`src/util/test-network.ts`). These host
  checks switch functions on at runtime outside the files, and they make Staging show what Production does not: under
  [Staging and Production have identical feature switches](#staging-and-production-have-identical-feature-switches)
  both are open bugs, not tolerated deviations, each fixed in a pull request of its own, and the test of that rule does
  not see them because they are not in the files. For the DFX Web Wallet tile a person decides whether Staging stops
  counting as a test network host for it or both environments show it; the simulated bank payment and payout need a
  decision of the owner whether they are a property of the test environment (with the API of that environment
  deciding) or a feature that Staging no longer shows either.
- The DFX Web Wallet chooses its environment (relying party and wallet-api environment) in `walletEnvForHost`
  (`src/components/home/wallet/passkey-host.ts`). That is environment wiring, not a feature switch, and no deviation.
- Spark is allowed only behind its switch (see [Wallet client rule](#wallet-client-rule)): wallet-api's spark family
  (`walletFamilies.spark`); this app has no switch of its own for it (see Spark above).

#### A feature switch exists only once

The rule is in the [A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches). In this
repository:

- **Forbidden:** a switch in `src/config/features/` for a feature that depends on the backend (the DFX API or
  wallet-api).
- The backend that holds the switch of a feature of the DFX Web Wallet is wallet-api. The app reads the state the API
  reports live, at runtime, never a copy made at build time or a guess.
- A feature that lives entirely in the app, and only such a feature, may have its switch in the app, in
  `src/config/features/` ([A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches)).
- Review: a new app switch for a feature that depends on the backend blocks the merge.
- **The one exception:** `internalPages`. It decides only whether this frontend offers the staff pages. The API keeps
  serving them to another frontend, so a switch of the API would take them away there as well. The switch grants
  nothing: with it on, the API and the hardware-key gate still decide who opens a page. It is no precedent for another
  app switch.
- Existing app switches that break this rule are debt; each is removed only by an order of its own.

Interpretation, by the session that wrote this down (the owner may correct it): a feature depends on the backend when it
needs something of the backend to work, for example a route, a field of an answer, a stored setting or a backend switch,
also when the backend offered it before the feature. A feature that only changes how the app shows or handles what it
has anyway, for example an icon, lives entirely in the app.

For wallet-api the state is `features` of `GET /v1/wallet/config`, read with `isWalletFeatureEnabled` of
`src/components/home/wallet/passkey-wallet-feature-switch.ts`, the one reader of wallet-api's features, where only a switch
the answer names itself as `true` is on and an absent switch (an older wallet-api) counts as off. Unit tests set that answer themselves and cover both positions; the
full-stack specs read the switch from the harness's wallet-api, as `e2e-stack/specs/fixtures/wallet-api.ts` does.
Where a switch of the DFX API decides what the API hands out (a KYC step, an error, review entries), that data is the
state the app follows: the app shows the feature wherever the data carries it and asks nothing else, and unit tests
cover API data with and without the feature.

- wallet-api `transactionPasskeyConfirmation` (the passkey confirmation of every transaction, the owner's order of
  2026-12-15; see [Password wallets are equal to PRF wallets](#password-wallets-are-equal-to-prf-wallets) for a
  password wallet). Every `BitcoinSend` of `wallet-client.ts` carries the one gate of `passkey-transaction-gate.ts`,
  which `@dfx.swiss/wallet` runs after the customer confirmed the final review and before it signs: a send from the desk
  or from an imported wallet, a sale to DFX, the replacement that cancels a payment, and the speed-up of wallet-api's
  `bitcoinSpeedUp` (the faster version of a payment and the child that pays for an incoming payment,
  `passkey-speed-up.tsx`, through the same `BitcoinSend` as Cancel payment). These are all the transactions the DFX Web
  Wallet signs: the DFX Ultra page and the hardware wallets page send nothing, Spark and EVM only receive,
  and the DFX login signature (`LoginAutoSigner`, the DFX login text only) moves no value. DFXswiss/app#2665 adds one:
  the payment of a device account on `/wallet/hardware`, which a BitBox02 signs (`deviceSend` of `wallet-client.ts`, a
  `BitcoinSend` with the same gate, for a passkey session and for an e-mail session). It has no key ring, so its check
  before the signature is that the same session is still open and the browser is online. Named exception: the
  experimental Waystone regtest live wallet of `/wallet/waystone` (wallet-api's switch `waystoneRegtest`,
  `WaystoneLiveWallet` of `@dfx.swiss/wallet`) signs only with disposable regtest keys the package makes and keeps in
  the tab's memory, never with a key of the wallet; it moves no value (regtest coins of wallet-api's faucet) and never
  runs in production. It therefore has no `BitcoinSend` and no `confirmTransactionWithPasskey`. A new screen that signs value
  signs through a `BitcoinSend` of `wallet-client.ts`, or, on another rail, calls `confirmTransactionWithPasskey` before
  it signs and sends the confirmation to a wallet-api route that checks it. An e-mail account has no passkey: its
  sends carry the password gate instead (`emailTransactionGate`, see
  [E-mail and password account](#e-mail-and-password-account-wallet-api-feature-emailpasswordlogin)), on the same
  state of the switch; a new rail asks it for its password with the package's `emailPasswordConfirmer` or, for a
  confirmation that is not a payment, `confirmWithPassword`. Every such `BitcoinSend` also carries the app's check
  between that confirmation and the signature (`beforeSign` of DFXswiss/packages#405, `openSessionCheck` of
  `wallet-client.ts`): it signs only while the session the send was built for is still open in this tab and its key
  ring is not wiped. It asks wallet-api nothing; the package re-checks the prepare itself (`prepare-changed`). A new
  flow that signs through a `BitcoinSend` of `wallet-client.ts` gets both, and shows the texts of `sign-check-refused`
  and `prepare-changed` (`passkey-error-text.ts`, or its own words as Cancel payment does).
  A prepared Bitcoin payment has no time limit: no page counts one down, ends a review after a time or reads the
  device's clock or `expiresAt` for it. Only an answer that it can no longer be sent ends it (`prepareEnded` of
  `passkey-submit.ts`: 410 `PrepareExpired`, 404 `PrepareNotFound`, the package's `prepare-expired`). Nothing was sent
  then, and the page prepares the same payment again, once, and shows it with what changed for a new confirmation; it
  never sends the new one without that, and never prepares again while the outcome of a submit is unknown
  (`submit-unknown`) or for 409 `PaymentUnresolved`, `PrepareAlreadySubmitted`, `OpenCryptoPayUnresolved`,
  `OpenCryptoPayNotRecoverable`, `AccountSyncPending` or `TooManyAddresses` (an address of the payment is not synced: the
  page shows wallet-api's sentence, and Try again of a signed payment submits exactly that one again), nor for 503
  `ChainSyncStale` (the chain data is not current: the same signed payment is offered again). 409 `PaymentSpedUp` and
  `PaymentCancelled` of a submit are final: the payment was made by a faster version, or cancelled. `PaymentUnresolved`
  with `reason` `alreadySent` (DFXswiss/wallet-api#430: the prepare built exactly a transaction that was sent before) is
  final too: every page shows its own sentence (`passkeyAlreadySent`), and none waits for it or prepares again by itself.
  The send page then offers no other fee, no other amount and no Try again (`refusalRemedy` `sent`), as each would be a
  second payment: only a speed-up or a cancellation changes the payment that is out.
  422 `BroadcastRejected` with `reason` `refusedAfterSent` (the network had taken the transaction and now refuses it, so it
  may still be confirmed) never leads to a second payment either (`passkeyRefusedAfterSent`; a send, a sale and a payment
  of an imported wallet show it as sent with an open outcome, see below); Cancel payment and Speed up say it in their own
  words and read wallet-api's status again, never that the cancellation or speed-up was not sent.
  After one of these two reasons, `PaymentSpedUp` or `PrepareAlreadySubmitted` (`paymentAlreadyOut`) a page of a sale
  offers neither a second payment of that order, also
  not after Back and Continue (`useSellPayment` remembers the order), nor its deposit address. The view of a payment link
  then offers only Back, no new offer and no other way to pay, also when the link is read again in this tab
  (`keepOpenCryptoPayOut`), until wallet-api names the state of that payment. The gate hands these
  refusals of `confirm/begin`, and `SpendLockBusy`, on as they are
  (`NOT_THE_PASSKEY`): none of them is a failure of the passkey. A submit answered with `queued` or `broadcast` and
  `alreadySubmitted` is a sent payment, also when another prepare queued the identical transaction. wallet-api's `reason`
  (`superseded`, `inputsSpent`, `feeTooLow`) adds a sentence on the cause (`endedNote`); without one, or for a reason the
  app does not know, the page says only that the payment was prepared again. A send, a sale and a payment of
  an imported wallet are never prepared again for a refusal of the node (422 `BroadcastRejected`, whatever its `reason`)
  nor for `PaymentSpedUp`: a refusal does not prove that no node has the payment, and a new one may spend other coins. They
  are shown as sent with an open outcome, or kept as unknown where wallet-api names no row of them (`checkedSubmit`). Only
  the first submit of a cancellation or a speed-up, which spend the coins of the payment they replace, and of a payment
  request that wallet-api then still names as unpaid read `BroadcastRejected` with `feeTooLow` or `inputsSpent` as the end
  of the prepared payment (`sendEnded`); Try again never does. The package (DFXswiss/packages#451) asks for a second
  confirmation when wallet-api refuses the first one, and keeps the signed payment when that one is declined
  (`confirmation-failed`); it also keeps a payment that 409 `PaymentUnresolved` or `AccountSyncPending` stopped before the
  signature. `gatedSend` gives both up on wallet-api (`giveUpUnsent`), and never the other payment that
  `PaymentUnresolved` names; the page shows the reason, as after a declined first confirmation. The package also reports
  the end of the quote of a payment request (410 `OpenCryptoPayExpired`) as `prepare-expired`, with wallet-api's refusal
  as its `cause`: the code of the refusal decides, and such a payment is never prepared again, only started anew. A sale
  asks the DFX API for its quote again at the confirmation, by the side the customer entered (`SaleAsked` of
  `sell-failure.ts`), and pays only when it equals what the page shows at that click: asset, network, amount, deposit
  address, payout, its currency and the account it goes to. `/sell`, `/wallet/sell`, `/sell/info` and the fiat balance
  all take the shown values from `shownSale` and compare with `compareSale`; a new sale page does too. A new amount or
  payout, also a better one, is shown for a new confirmation. A quote that differs in anything else is never adopted:
  nothing is sent and the page goes back to the entry.
  - How the gate reads the switch: when a payment reaches it, from the last config answer this tab saw for the session
    (the desk and the transaction page hand over the config they load anyway, `rememberWalletConfig`), else from its
    own `GET /v1/wallet/config`. Not loaded yet: the gate loads it before anything is signed. Not loadable: the gate
    confirms nothing, the package releases the prepared payment and signs nothing, and the page shows "Your passkey
    could not confirm this. Nothing was sent. Please try again."; the next payment loads it again.
  - Remaining trust: the app's reading of the config decides whether a ceremony is asked; wallet-api's check at submit
    is the only enforcement. When the app reads the feature as off while wallet-api has it on (a kept state that is
    stale, or a forged or faulty answer; an absent switch counts as off), the device signs without a ceremony and
    submits, and wallet-api refuses the submit (see "The switch changes while the tab is open" below): nothing is queued.
  - Off (or absent): the gate answers no confirmation, nothing else happens: no ceremony, no begin request, no field at
    submit, the payment goes as before. A session without its passkey pays as before.
  - On: the gate asks wallet-api for a challenge bound to the prepared payment and the txid the package computed from
    the PSBT it checked (`POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/confirm/begin`); the package runs the
    ceremony only when that challenge is bound to exactly this prepareId and txid, pinned to the passkey that opened the
    session (`credentialId` of the session, which `@dfx.swiss/wallet` names at every sign-in), and signs only that PSBT.
    The assertion goes with the submit. A cancelled or failed ceremony signs nothing, the package releases the prepared
    payment and the page shows "Not confirmed with your passkey. Nothing was sent." or "Your passkey could not confirm
    this. Nothing was sent. Please try again."; a session that does not know its passkey (kept over a reload by an
    earlier version of the app) refuses every payment with "Nothing was sent. To confirm payments, sign out and open
    your wallet again with your passkey."; a retry of a payment signed already sends the same confirmation again and
    asks no second ceremony.
  - The switch changes while the tab is open: switched off after the gate read it as on, wallet-api refuses the begin
    (403 `WalletFeatureDisabled`, the package's `confirmation-unavailable`): the gate fails closed as above and forgets
    the state, so the next payment reads it again and goes as before. Switched on after the tab read it as off,
    wallet-api refuses the submit with 403 `TransactionConfirmationRequired` (nothing queued, the package releases the
    payment) and the client forgets the state, so the next payment confirms. The desk, the imported wallet sheet and
    the wallet's sell page show wallet-api's sentence "Please confirm this payment. Nothing was sent.", and for a
    confirmation it refuses at submit (400 `TransactionConfirmationInvalid`) "The confirmation of this payment is not
    valid. Nothing was sent."; the cancel page shows its own "The cancellation was not sent. The payment is still waiting
    for confirmation." for both, and the speed-up review "The speed-up was not sent. Nothing changed for this
    transaction.". After an earlier attempt of the payment lost its answer, no page shows these
    sentences: the payment may have been queued (`paymentFailure`, `passkey-submit.ts`).
  - The payment of a device account, which comes with DFXswiss/app#2665, confirms before the BitBox02 is asked to sign,
    as above; this whole item holds for that change. When wallet-api refuses that confirmation at the submit (400
    `TransactionConfirmationInvalid`, nothing queued), the send asks for a second one and submits the same signed payment
    with it. A second confirmation that is declined or fails releases nothing: the page shows its sentence with
    "Confirm again" and "Cancel", and "Cancel" or Back releases the prepared payment. This view no longer needs the record
    written before the refused submit then ("The device never stores wallet data", item 4). As the page shows the two
    buttons, it asks for the removal of its view from the record, which removes the record unless another view may have
    sent the payment, and does not wait for it, so both can be pressed while the removal is pending: the changes one tab
    asks for run in their order, and a submit after "Confirm again" goes out only once the record is written again with
    this view, after that removal. A removal that fails is not shown and leaves the record, so the signature can still
    be on the device while the page waits. The record then only holds payments off: "Confirm again" writes the same
    payment in its place, and the end of the send ("Cancel", Back, a lock, a sign-out, an offline browser) asks for the
    removal once more. When that fails too, or the record is gone without a removal of this view, wallet-api is asked for
    the outcome (item 4). Where another view may have sent the payment, or wallet-api does not say the outcome, this
    view, if it is still open, says "The payment may have been sent." instead of any sentence that nothing was sent, and
    neither offers a form nor prepares the payment again. A lock, a sign-out or an
    offline browser ends the send at once (`deviceSend` of `wallet-client.ts`): while the BitBox02 holds the request the
    page does not wait for it, closes its connection and drops whatever it answers later; while the second confirmation
    is open the page drops the signed payment from its memory. Unless the payment stays open as above, the page then shows the sentence of `sign-check-refused` or the offline sentence,
    and nothing was sent. It keeps that sentence only for the payment the lock or the lost internet ended (`closed` of
    `deviceSend`), and at most until a wallet is open and online again or the next payment starts. A payment given up
    with Back, and one whose submit had started, leave no such sentence. From the start of its submit until its outcome
    was seen, a payment keeps its view, also without internet, as the desk keeps its send page; a second one cannot be
    entered before. A signed payment that wallet-api ended (`prepareEnded`) when it is confirmed again is over: the page
    offers no "Confirm again" for it, prepares the same payment again, once, as above, and only a new confirmation and a
    new signature of the BitBox02 send that one.
  - wallet-api's `PrepareExpired` and `PrepareNotFound` at the begin of a confirmation are no failed ceremony: the passkey
    was not asked. The gate keeps the code on its error, so the page prepares the payment, the cancellation or the
    speed-up again, once, and shows it for a new confirmation, as above. Only when that one ends the same way does a page
    say so: a payment shows the sentence of a payment that can no longer be sent; Cancel payment, the cancellation of a
    sale and the speed-up show their own sentence, because the payment they replace is sent and waits.
  - `src/__tests__/wallet-client.test.ts` and `src/__tests__/passkey-transaction-gate.test.ts` test both positions, the
    absent switch and the config that is not loaded or cannot be loaded, and `src/__tests__/wallet-client-confirm.test.ts`
    the same for an e-mail session and that it never reaches the passkey ceremony; `src/__tests__/passkey-payment.test.ts` and
    `src/__tests__/passkey-cancel-payment.test.tsx` the payment flows, `src/__tests__/passkey-speed-up.test.tsx` the
    speed-up ("the passkey confirmation of every transaction"), and
    `e2e-stack/specs/passkey-transaction-confirmation.spec.ts` runs it against wallet-api in the harness in the position
    the harness's wallet-api has, as the speed-up specs (`e2e-stack/specs/passkey-speed-up*.spec.ts`) do for the
    speed-up.
- backend `kycTaxResidence` (the KYC step `TaxResidence`, the tax self-certification of the crypto AEOI / CARF,
  DFXswiss/backend#6927). The app has no switch for it and asks the API nothing to learn the switch's state: it follows
  what the API returns. The customer step and the quote gate are off while the backend's switch `kycTaxResidence` is
  off; TaxResidence records that exist from a time it was on stay visible to staff through the support endpoints, and
  staff can still decide them. While the switch is off, the API hands a customer no step `TaxResidence` and sends no
  error `TaxResidenceRequired`, so the customer sees nothing of the feature and the app sends none of the step's
  requests; staff see the review tab, and the row of the Pending Reviews overview, for every account whose data the
  API still returns with such a step.
  - KYC screen: the step `TaxResidence` the API hands out shows its form (tax residences whose TIN follows the level
    the country list gives per person type, `tinRequirement` in `src/util/tax-residence.ts`: Required a TIN, Optional a
    TIN or the tick "no TIN received", which the API sends to manual review, NotIssued neither; the date of birth where
    the API asks it, the classification and controlling persons of an organization) and asks `GET` and
    `PUT /v2/kyc/data/tax/:id`. The first tax residence is the country of the residence address when the API names it
    (`residenceCountry`) and no earlier self-certification does. The form shows and sends the confirmation unless the API
    answers `confirmationRequired` false: an API that does not name the field refuses a submission without it. The tick
    "no tax residence", which replaces the countries and TINs of the account or of a controlling person, shows only when
    the form info has `noTaxResidenceAllowed` `true` (absent counts as off, `isNoTaxResidenceAllowed` in `src/util/tax-residence-prefill.ts`). The FAQ below the form
    (`src/components/kyc-tax-residence-faq.tsx`) shows only when the country list has a state with `carfEnable` and
    `carfReciprocal` both `true` (`carfReceivingStates` in `src/util/country.util.ts`): the states that receive data
    from Switzerland are listed from it, never from a fixed text. `src/__tests__/kyc-tax-residence.test.tsx`,
    `src/__tests__/tax-residence-prefill.test.ts` and `src/__tests__/kyc-tax-residence-faq.test.tsx` test both with the
    fields on, off and absent.
  - Quotes: the error `TaxResidenceRequired` in the `error` field of the quote answer shows its hint with "Declare tax
    residence", which starts the step, on buy, buy-info, sell, sell-info and swap, on the DFX Web Wallet's `/wallet/buy`
    and `/wallet/sell`, and in the order forms of the Safe (`useOrder`).
  - Compliance: the review tab Steuerlicher Wohnsitz with the submitted self-certification shows only for an account
    that has a `TaxResidence` step (`onlyWithStep` in `compliance-review-configs.ts`), also when the URL names the tab;
    the Pending Reviews overview shows its row only when the API's summary names the step. An account can have several
    self-certifications in review, so an item of that row opens the tab on its own step (`?tab=taxResidence&step=<id>`,
    `stepFromUrl`): the tab then reviews exactly that step, and says so when the account has no such step; without the
    parameter it reviews the newest attempt, as every other tab does. The step update of a staff
    decision answers without a body, so the screen reads the step back before it writes the KYC log entry: the entry
    and the tab carry the status the API stored (or `Unconfirmed` when the read-back fails), and the status the clerk
    asked for where it is another one.
  - `src/__tests__/kyc-screen-steps-changes.test.tsx`, `src/__tests__/quote-error-hint.test.tsx`,
    `src/__tests__/order.hook.test.ts`, the quote tests of the buy, buy-info, sell, sell-info and swap screens,
    `src/__tests__/compliance-review-screen.test.tsx`, `src/__tests__/compliance-review-configs.test.ts` and
    `src/__tests__/pending-reviews-section.test.tsx` test API data with and without the feature;
    `src/__tests__/pending-review-navigation.test.tsx` opens an item of the overview through the navigation hook and
    a router and checks the address, the declaration shown and the step of the update;
    `src/__tests__/api-error.test.ts` checks that `getBuyQuoteErrorFromCode` reads no error from
    `TaxResidenceRequired`, which is no rejection code of a buy quote; `e2e-stack/specs/kyc-tax-residence.spec.ts`
    runs it against the harness's API and needs one with `kycTaxResidence` enabled (the API's configuration file,
    `src/config/environments/` of DFXswiss/backend) and the process `KycTaxResidence` permitted, which the harness
    switches on for that spec alone (`e2e-stack/README.md`, "Tax self-certification: permitted, off at runtime"). Its
    case of `/swap` and its three Safe cases need an API that serves swaps and the custody orders (the feature flags
    `swap`, `custody` and `custodyWalletLogin` with their processes) and are skipped, with the reason, against the
    harness's API, so those pages have no executed full-stack case of the hint.
- wallet-api `bitcoinSpeedUp` (speed up an unconfirmed Bitcoin transaction: a faster version of an outgoing payment, a
  child for an incoming one). Read with `isWalletFeatureEnabled` by `passkey-speed-up-state.ts` from the config the
  transaction page and the desk load; off, absent, not loaded or a failed read: nothing of the speed-up is offered.
  `src/__tests__/passkey-speed-up.test.tsx` covers both positions, the absent switch and a failed read;
  `e2e-stack/specs/passkey-speed-up-switch.spec.ts` follows the harness's wallet-api.
- DFX API `unassignedTxApprovalMail` (DFXswiss/backend#7140, the mail resend of an unassigned credit): the app has no
  switch of its own. `/compliance/bank-tx/unassigned` offers "Resend mail" only on a row whose `mailResendAllowed` of
  `GET /v1/bankTx/unassigned` is `true` (absent counts as off), and the confirmation calls
  `PUT /v1/bankTx/:id/unassignedMail`. `src/__tests__/compliance-bank-tx-unassigned.screen.test.tsx` tests both
  positions.

### Branches and environments

| Environment | Branch    | Workflow                    | Feature configuration          |
| ----------- | --------- | --------------------------- | ------------------------------ |
| Develop     | `develop` | `.github/workflows/dev.yml` | `src/config/features/dev.json` |
| Staging     | `staging` | `.github/workflows/stg.yml` | `src/config/features/stg.json` |
| Production  | `main`    | `.github/workflows/prd.yml` | `src/config/features/prd.json` |

The release path is `develop` -> `staging` -> `main`: a push to `develop`
deploys DEV and a push to `staging` deploys STG; `main` holds what may go to PRD, and PRD is rolled out only after two
valid approvals from whitelisted keys (see [Production rollout](#production-rollout)). `.github/workflows/auto-release-pr.yaml`
runs after every push to `develop` or `staging` (and by hand) and opens the release pull requests `develop` ->
`staging` and `staging` -> `main` whenever the head has commits the base lacks and no such pull request is open.
The check `Release source branch` runs only for the release pull requests
(head this repository's `develop` into `staging`, or its `staging` into `main`). Under the
[CI start rule](#ci-start-rule) its job is skipped on any other pull request into `staging` or `main`, without a
runner, and GitHub counts that skip as passing: such a pull request is not allowed, and nothing but this rule and the
reviewers keeps it out. That skip lets nothing pass as long as `Release source branch` is no required check: it is none
in `.github/pr-guard.json` and `.github/a38.json` (the CI start rule test fails if either makes it one), and this file
records no required check on `staging` or `main` (see the open point at the end of this section; the branch protection
itself can only be read by an admin). If an admin makes it a required check there, the owner decides on a narrow
exception first: the job runs, fail-closed and for a few seconds, for every pull request into `staging` or `main`.

In this repository each push to `develop` or `staging` deploys automatically today, with no manual step and no
approval between the merge and the rollout (planned: a two-key gate for all environments, see
[Production rollout](#production-rollout)); `staging` deploys Staging with the feature configuration of Production. A
push to `main` deploys nothing (see [Production rollout](#production-rollout)). The check `Release source branch`
(`.github/workflows/release-source-branch.yml`) also fails a pull request into `main` whose `staging` head carries a
non-merge commit that is neither on `main` nor on `develop` (a commit made on `staging`, or a squash or rebase merge of
the release into `staging`). The same check runs `scripts/release-ancestry.sh` on every release pull request: head
and base must have exactly one merge base, and a release into `main` fails when `main` has a commit outside the
`staging` head that is no release merge of `staging`. GitHub judges a pull request against one merge base, and with
two (for example after `staging` was recreated from `main` while releases still went `develop` -> `main`) it may
report a conflict for content that merges cleanly (#1854). GitHub starts no `pull_request` run while it reports a pull
request as conflicting, so in that state the check has no run (a missing required check blocks the merge; it does not
pass). The signal then is `auto-release-pr.yaml`: it runs the same script on every push to `develop` or `staging`,
before it handles a pair, and its run fails loudly when the script does not hold. The repair the script prints is a
merge commit built locally
(`git merge origin/main` on a branch of `staging`, merged into `staging` through a pull request), because a pull
request between the two branches on GitHub shows the same false conflict; `bash scripts/release-ancestry.test.sh`
tests the script. A38 does not apply to the release pull requests (`.github/pr-guard.json` excludes
`staging` and `main`). Not in place yet, an open point for an admin of the repository: branch protection of
`staging` (today none) and the required check `Release source branch` on `staging` and `main` (today `main` requires
no check), both without force pushes. Until then, nothing but this rule keeps other heads out of `staging` and
`main`. A second open point for an admin, of the [Test and review protocol](#test-and-review-protocol): the required
checks of `main` `release gate` (a commit status, never skipped, source GitHub Actions, beside `Release source
branch`), and the repository variable `A38_RELEASE_RECORDERS`; no
ruleset "Require workflows to pass" with the release gate, whose run ends green while the gate is pending.

### Production rollout

Production is rolled out only after exactly two valid approvals from whitelisted keys (owner decision 2026-12-14).
Nothing requires the two approvals to come from two different devices or two different persons. A merge into `main`
by a person is not the production rollout; nothing goes live with the merge.

Today Develop and Staging deploy automatically from `develop` and `staging`, without an approval. Planned: Develop and
Staging also need two key approvals; a two-key gate for all environments is designed and built in a task of its own
(owner decision 2026-12-12).

The workflow `PRD CI/CD` (`.github/workflows/prd.yml`) is disabled on GitHub, so a push to `main` starts no deploy;
its file is unchanged. The deploy by hand ([When the PRD workflow cannot run](#when-the-prd-workflow-cannot-run)) is a
production rollout as well and needs the same two approvals before `publish`.

Open point: no tool for the two approvals exists yet. Without both approvals, Production of this app is not
rolled out. Until the tool exists, it is rolled out only by hand, after the two approvals.

## Pull requests

### Pull request text

Every pull request text starts with a short summary in English and the same summary in German, at most four sentences
per language. Both blocks are required, also in a draft and in a pull request that changes only Markdown. The sections
`## Production impact` and `## Depends on / conflicts with` follow where they apply, then the full explanation in
`<details>`.

- `EN:` comes first, then a blank line, then `DE:`. Each label starts its line, once, in bold or plain, with its text
  behind it or on the next line.
- The `DE:` block says the same as the `EN:` block in natural German with correct umlauts, not word for word.
- A pull request without both blocks is not ready. The task that owns the pull request adds a missing block on the spot;
  it is no review finding, and it alone holds no merge.

The same rule in the two lines the pull request text checks read:

Visible summary: at most four sentences of English, then at most four sentences of German, labeled `EN:` / `DE:` on their own lines.
Required summary: both `EN:` and `DE:`, in every pull request, also a Markdown-only one and a draft.

```
**EN:** <what the change does, in plain sentences>

**DE:** <the same in German>
```

### No app pull request waits for the backend

Binding, without exception: the app follows the API, and the API signals which features are available. A feature may be missing in the
API because its feature switch is off or because the API is not on the newest version yet; whatever the reason, the app
follows the API. A dependency by which the app may be merged only once the backend is ready is completely forbidden.

- **Forbidden:** an app pull request that may be merged, or an app that may be deployed, only once the backend (the DFX
  API or wallet-api) is ready. No pull request text, review, task or rule demands such an order, in words or in fact.
  "Merge after <pull request of another repository>", "backend first", "after the backend is deployed" and the like are
  forbidden.
- An app pull request and a backend pull request are each mergeable and deployable on their own, in any order.
- The API signals which features are available. The app follows that signal, always and at runtime.
- The reason a feature is missing does not matter: its switch in the backend is off, or the API is not on the newest
  version yet. The app treats both the same way, as not available. It does not guess the reason, does not report it and
  shows no error for it: no load error, no broken page, no change of existing behaviour.
- An API that does not know a feature sends no signal for it. A missing signal means not available, exactly like a
  signal that says off (the same as for a switch, see the A38 method,
  [Feature switches](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches)). The API side signals every new feature that the app uses.
- The backend changes its API for the app in use only additively: a new backend works with the old app, and a removal
  or a breaking change comes only once no app in use needs the old form. A backend pull request therefore never waits
  for an app pull request either.
- The checks and tests of an app pull request are green against the current `develop` of the backend repositories and
  cover both states: the backend does not offer the feature yet, and it offers it (below). No test is skipped silently.
- Review: such a dependency is a merge blocker. Its fix removes the dependency; waiting for the other pull request is no
  fix.
- Naming a companion pull request of another repository for information is allowed.
- Existing code that breaks this rule is debt and is changed only by an order of its own.

Forbidden: `Merge order: after DFXswiss/backend#1234`. Right: `Merge order: none – the KYC screen shows the new step only
when the API hands it out; DFXswiss/backend#1234 adds it (companion, for information)`.

How the API signals availability today:

- wallet-api, fields of an `xpub` wallet of `GET /v1/wallet/wallets`, which `/wallet/hardware` reads with
  DFXswiss/app#2665: `receive` (with `receiveMissing` beside it) and `used` of each address row for the receive address
  that follows the payments, and `device` (`{ bound }`), beside the feature `hardwareWallets`, for the proof with the
  BitBox02 and, with `wpkh` in `spendableScriptTypes`, the send. A missing field means that this wallet-api does not
  offer the function: without `receive` the page shows the address of index 0, as it does without that change, without
  `device` it offers no proof and no send, in both cases without an error and without a request to a route of that
  function.
- wallet-api: `features` of `GET /v1/wallet/config`, read only with `isWalletFeatureEnabled`
  (`src/components/home/wallet/passkey-wallet-feature-switch.ts`, passed on by `passkey-wallet-features.ts`). Only a
  switch the answer names as `true` is on; an absent `features` or switch (an older wallet-api), a config not loaded yet
  and a failed load are off.
- DFX API: it has no general list of features. It signals availability through fields of the answers the app loads
  anyway, and these are the forms that count: the `capabilities` of every UserV2 answer (`GET /v2/user`), the
  `permissions` of `GET support/:id` and the `walletTypes` of `GET auth/signMessage`, read by fail-closed readers such
  as `src/util/realunit-capability.util.ts`, `src/util/staff-action-capability.util.ts` and
  `src/util/wallet-type-capability.util.ts`, where a missing or malformed field grants nothing; and the data itself (a
  KYC step the API hands out, an error code of a quote answer, review entries), where the app shows the feature only
  where the data carries it. A new feature of the DFX API that the app uses comes with such a field. A 404 is no signal:
  a route the API does not have or has switched off answers 404 (`e2e-stack/README.md`, "Switches"), which a call cannot
  tell from a missing record, so the app reads availability from a field before it calls the feature's routes.

How the tests cover both states:

- Unit tests set the API's answer themselves and cover the feature available, off and absent (for wallet-api a
  `features` without the switch, for the DFX API an answer without the field or the data), as
  `src/__tests__/realunit-access.test.tsx` and `src/__tests__/passkey-speed-up.test.tsx` do.
- A [full-stack run](#tests-on-demand) takes the backends from the checkouts beside this repository (`E2E_API_REPO`,
  `E2E_WALLET_API_REPO`, `E2E_FRONT_API_REPO`). The evidence for an app pull request is a run with all of them at the
  head of `develop`; a run with a backend at the head of a pull request may be made in addition and is no evidence for
  the merge.
- A full-stack case reads the position from the harness's backend and checks the app in the position it finds: for
  wallet-api with `walletApiFeatures` of `e2e-stack/specs/fixtures/wallet-api.ts` and `followWalletApiFeature` of
  `e2e-stack/specs/fixtures/follow-switch.ts`, as `passkey-cancel.spec.ts` (one
  passkey confirmation when `transactionPasskeyConfirmation` is on, none when it is off) and
  `passkey-speed-up-switch.spec.ts` (its on case checks the off position when the harness answers off) do. A case that
  can run only in the available position is skipped with its reason and records the position (`test.skip` with the
  reason and an annotation `switch`, as `followFeature` of `e2e-stack/specs/spark-lightning.spec.ts` does); the state
  without the feature is then checked by a case that runs. A case that fails because the harness's backend lacks the
  feature breaks this rule.

### A task opens only the pull requests of its job

The rule is in the [A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#draft-and-lifecycle). In this
repository a violation of the response time rule beside a task's job is documented, not repaired: in
`docs/response-time-inventory.md` in the pull request of the task's job when that pull request is in this repository and
its scope allows a document change, otherwise (another repository, or a switch pull request that changes only its switch
lines) in the task's answer. What holds for a call or page of the job itself says
[Every page and every API call within its maximum response
time](#every-page-and-every-api-call-within-its-maximum-response-time).

### CI start rule

The rule is in the A38 method,
[Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks).
How the workflows of this repository keep it:

1. Here the rule covers every run that takes a runner on a pull request: the light checks, the control and signal
   workflows (`Release source branch`, notices) and the platform's CI controller. The label
   `ci` does not lift this. The Hub of agent.dfx.swiss reads the review records without a runner of this repository: it judges A38 with
   its check run `agent/approval` and starts the light checks (see [The gate](#the-gate)).
2. A draft is treated like any other pull request. The label `ci` is no condition of the gate.
3. No heavy check runs in the CI: no workflow of this repository runs one for a pull request or a branch, neither
   automatically nor by hand. A check of the CI may only judge whether the result rows of the heavy test runs meet the
   criteria. The heavy test runs take place outside the CI, in the nightly measuring run of agent.dfx.swiss
   (`.agent/measuring.json`) and with `node scripts/test-runs/start.js`, which enters their rows. The security
   scans (CodeQL and `npm audit`) are such test runs. The visual baselines are made outside the CI too (see
   [Updating baselines](#updating-baselines)).
4. That a newer commit cancels the runs of the older one says the A38 method,
   [Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks).
   On a release pull request a newer commit here cancels the older run of `Release source branch`, but never a running
   release gate (`release-gate-main.yml`): that runs to its end (see [What runs where](#what-runs-where)). The
   limits of this in this repository (skip instructions in a commit message, the trailer `skip-checks: true` included;
   the close of a conflicted pull request; a release pull request that a newer commit leaves conflicted; a branch from before this rule until `develop` is merged into it) are all
   listed under [The gate](#the-gate) and [What runs where](#what-runs-where).
5. The deploy workflows keep their serialization.

The exceptions from this rule are in the A38 method,
[Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks).

**Release pull requests** are the exception of the A38 method that the workflows of this repository keep.
Here it holds for the release pull requests `develop` -> `staging` and `staging` -> `main` that
`auto-release-pr.yaml` opens from this repository's own branches. They get no review records in this repository and
keep these checks automatically: the checks of the push runs of their head (DEV CI/CD and PR CI for `develop`, STG CI/CD for `staging`, see [Default CI budget](#default-ci-budget)), `Release source branch` and, for the release pull request into `main`, the statuses of the release gate `release gate`, and nothing else. The release gate runs
when that pull request opens or gets a commit, and when a person re-runs it, for seconds and without a checkout, and its
job checks through the API that the pull request is the release pull request before it sets anything (see
[Test and review protocol](#test-and-review-protocol)).

**Pull requests of measuring runs** exist for this repository as well (`.agent/measuring.json`). The Hub of
agent.dfx.swiss starts their light checks, and those of a pull request no task leads, without a Review 1 as the A38
method says; no workflow of this repository starts them.

What a **Review 1 record for the head** is says the A38 method,
[Review records](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#review-records). A bot's association counts for nothing: no comment counts as a Review 1,
whatever its author, also not one of `dfx-agent[bot]`. The Review 1 record carries its facts in clear, so nothing in
this repository parses the JSON of a review.

#### Default CI budget

The budget is in the A38 method,
[Start and budget of the checks](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks).
How each automatic event of this repository stays within the budget (how to count: [docs/ci-runner-budget.md](docs/ci-runner-budget.md)):

- **A pull request into `develop`** gets the light checks of PR CI from the Hub after Review 1, or without one when it
  is of a measuring run or no task leads it ([CI start rule](#ci-start-rule)):
  `Lint and Markdown format` (eslint and the checks that take seconds) and `Build and test` (the type check of the app build,
  `scripts/checks/type-check.sh`, and Jest in its scope, the whole suite where the scope asks for it). It builds
  nothing: both builds take longer than the budget leaves beside a whole Jest suite, and they run on `develop`, before
  any release pull request. The release gate tests and the PRD deploy test are heavy test runs; a change of their code
  renews their row ([Heavy tests and response times](#heavy-tests-and-response-times)). GitHub counts no check run of a
  dispatch for a pull request, so PR CI also sets two commit statuses on the head, first `pending`, at the end the
  result: `PR CI / Lint and Markdown format (workflow_dispatch)` and `PR CI / Build and test (workflow_dispatch)`.
  Before them it sets `heavy test rows`, which is no light check
  ([Heavy tests and response times](#heavy-tests-and-response-times)); when that status could not be set, the one of
  `Lint and Markdown format` stays `pending`: re-run the job `Report the light checks`.
- **A push to `develop`** runs the light checks of PR CI again, beside its deploy workflow (`dev.yml`) and
  `auto-release-pr.yaml`, and the release pull request whose head it moved runs `Release source branch`. The results are
  the check runs of the push, `Lint and Markdown format` and `Build and test`. Jest runs in the scope of what changed
  since the newest earlier commit of `develop` whose `Build and test` passed (`scripts/checks/last-tested.sh`), so the
  changes of a cancelled or red run stay in the scope. The app build of `dev.yml` checks the types of the same commit.
  A push that needs the whole Jest suite can pass the budget; what each part takes says
  [docs/ci-runner-budget.md](docs/ci-runner-budget.md#a-push-to-develop-with-an-open-release-pr).
- **The result of the head of `develop`.** A newer push cancels the PR CI run of the older one, whose checks stay
  `cancelled`; the newer run judges a head that contains the older commit, so only the current head needs a result.
  When the run of the current head is cancelled or red for a reason outside the code, re-run it. A re-run judges the
  same rows of the two lists again, so one that is red for a row stays red: renew or ignore the row in a pull request,
  whose merge is a new head with a run of its own. When the push started no run, dispatch the light checks on `develop`;
  that run sets the two commit statuses above on the head and runs the whole Jest suite:

  ```sh
  # The newest run of develop, and its re-run
  gh run list --workflow pr.yml --branch develop --event push --limit 1
  gh run rerun <run id>
  # Without a run of the push
  gh workflow run pr.yml --ref develop -f head=$(git ls-remote origin refs/heads/develop | cut -f1) -f base=develop
  ```

- **A push to `staging`** runs its deploy workflow (`stg.yml`) and `auto-release-pr.yaml`, and the release pull request
  whose head it moved runs `Release source branch`. PR CI does not run on it: its tree is that of the head of `develop`
  it was merged from. The deploy workflows lint and build in one job `Lint and build` (one install without scripts) and
  deploy only when it passed.
- **A release pull request** runs no PR CI of its own: it shows the checks of the push runs of its head. `Release source branch`
  fails it when the merge GitHub would make has another tree than the head.
- **A push to `main`** tests and builds nothing again: its `Build and test` passes only with evidence
  (`scripts/checks/release-evidence.sh`): a release merge whose tree equals its second parent on `staging`, whose
  newest `release gate` status by GitHub Actions is `success`. Without it the job fails, and no run in the CI makes up
  for it. The release gate judges no merged pull request, so a re-run of the job stays red: the next release pull
  request merged with a green release gate brings a head of `main` with evidence.

#### The gate

The gate of the Hub of agent.dfx.swiss starts the light checks; no workflow of this repository does. It checks out
nothing and runs no code of the pull request. When the Hub stored a Review 1 record as above for the current head
without a merge blocker, it checks that the pull request is open, its head branch is in this repository, its base is
`develop`, and its head branch is none of `develop`, `staging` or `main`; the label `ci` is no condition. Then it
starts every light workflow on the head branch with the inputs `pr`, `head` and `base`. A pull request of a measuring
run and one no task leads need no such record ([CI start rule](#ci-start-rule)). The command is:

```sh
gh workflow run pr.yml --repo DFXswiss/app --ref <head branch> -f pr=<number> -f head=<head sha> -f base=develop
```

The Hub dispatches exactly the workflows that `lifecycle.light_workflows` of `.github/pr-guard.json` lists, `.github/workflows/pr.yml` and no other, and passes exactly the inputs each declares among `pr`, `head` and `base`.
A person with write access may still start them by hand with the `gh workflow run` command above.

A light job on a dispatch fails closed when the branch moved: when a newer commit reached the branch between the
gate's check and its dispatch (`inputs.head` is no longer `github.sha`), the first step of every light job, the summary
job included, fails before any checkout ("the branch moved after the gate's check; the new head needs its own
dispatch"). It does not end skipped, because a skipped required check counts as passed. The accepted cost of that race
is a runner for seconds.

Whether a review stays valid at a new head is decided only by
[the central rule of DFXswiss/agent](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#review-records).
A row of `docs/test-results.csv` or `docs/response-times.csv` the branch renewed before it took `develop` in stays
renewed when the newer row of `develop` replaced it.

The Hub also judges A38 with its check run `agent/approval` (see [A38](#a38)). The former workflows `a38-guard.yml` (`dfx pr guard`),
`a38-pr-event.yml` (`a38 pr event`) and `ci-after-review-1.yml` (`ci after review 1`) are removed: the CI start rule
test fails when one comes back, when a workflow carries one of their names and when a `workflow_run` lists one.

**Where the workflows run from.** The light runs the Hub dispatches run from the head branch's files, and the
cancellers (`push`, and `pull_request` `closed`) run from the files of the event's commit (the pushed commit, or the
closed pull request's last merge commit), not from the default branch; a branch from before this rule therefore has
no cancellers of its own. Such a branch carries no cancellers and the group names from before this rule until
`develop` is merged into it once; until then neither a newer commit nor the close of its pull request cancels a run
that a person started there by hand, and the Hub dispatches nothing for it.

**Back-merges.** A pull request from `develop`, `staging` or `main` into `develop` gets no dispatch from the Hub, in any
case of the branch name: its run would join the push group of that branch and cancel its push run, and its close, keyed
by the pull request number, would not cancel it. A person starts its CI by hand when it needs one.

**Workflow changes of the pull request itself.** The rule holds for the workflow files as they are on `develop`; a pull
request's own changes to workflow files take effect before Review 1. A commit that adds or changes a workflow with a
`push` or `pull_request` trigger can start a runner on that commit, before any review. The failing first step of a
dispatched light run holds only while the tip of the branch keeps that step: a dispatch runs the workflow file of the
branch's tip, so a newer commit that changes or removes the step is not stopped by it. Changes to workflow files
therefore need a person's review.

**How to start CI on a pull request:**

- Give the Review 1 record for the head. That starts the light checks: the Hub dispatches them.
- On a draft the Review 1 record starts the light checks as on any other pull request; the label `ci` is no condition of
  the gate and starts nothing. There is on purpose no
  workflow trigger for it: a `labeled` trigger would take a runner whenever the label comes before Review 1, and a
  schedule would run all day.
- A person (anyone with write access) can run a light workflow by hand:

  ```sh
  gh workflow run pr.yml --repo DFXswiss/app --ref <head branch> -f pr=<number> -f head=$(git rev-parse origin/<head branch>) -f base=develop
  ```

  A light workflow run by hand checks nothing but that `head` is the tip of the branch; it is the way to start CI
  without Review 1, and only a person decides that. `base` is required.

**Branches from before this rule:** The Hub dispatches a light workflow only with the inputs `pr`, `head` and `base`.
A branch created before this rule carries the old `pr.yml`, whose `workflow_dispatch` declares `pr_number` and
`base_ref` but no `head`: no light run may start there, because it would run without the head check, in a group no
canceller reaches, with the whole Jest suite. GitHub refuses a dispatch with an input the file does not declare, so no
light run is dispatched for such a head. Check runs belong to the commit, not to the pull request: a run of the same
commit from elsewhere (a push of `develop`, another pull request) can show on it. For this rule only a run dispatched
by the Hub or started by a person for that head counts. The remedy, by the owner's order for such branches, is to merge
`develop` into the branch once (an exception to "merge the base only on a conflict"); the branch then carries the new
`pr.yml`.

**Fork pull requests:** GitHub cannot dispatch a workflow on a branch of another repository, so the Hub starts nothing
for them. Never push a fork's head to a branch of this repository and dispatch it: that would run
the fork's workflows and scripts with this repository's secrets. A person with write access takes the change into a
branch of this repository by a new commit, and only after a review confirmed that no `.github/` change and no workflow
or script change of the fork is taken over unreviewed. That pull request then gets its CI through the Hub like any
other.

#### What runs where

| Workflow                                              | Kind      | On a pull request                                                                                                                                                                           |
| ----------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr.yml` (PR CI)                                      | light     | dispatched by the Hub (CI start rule) or by a person; no `pull_request` trigger (a release pull request shows the checks of the push runs of its head); also `push` of `develop` and `main` |
| `light-cancel-pr-ci.yml` (`cancel light PR CI`)       | canceller | `push` of any other branch and a closed pull request; cancels the light run of that branch, its job is always skipped (no runner)                                                           |
| `release-source-branch.yml` (`Release source branch`) | control   | only the release pull requests                                                                                                                                                              |
| `release-gate-main.yml` (`release gate`)              | control   | only the release pull request into `main`, when it opens or gets a commit; sets the commit statuses `release gate` and `release gate / <item>` (no checkout, seconds)                       |
| `auto-release-pr.yaml`                                | control   | never; `push` of `develop` and `staging`                                                                                                                                                    |
| `dev.yml`, `stg.yml`                                  | deploy    | never; `push` of their branch (one job `Lint and build`, then the deploy); their checks are the checks of the release pull request of that head                                             |
| `prd.yml`, `handbook-deploy.yaml`                     | deploy    | never; disabled on GitHub, start on no push (see [Production rollout](#production-rollout))                                                                                                 |

The former `ci-on-ready.yaml` (a notice on ready for review) is removed: it took a runner on a pull request and had
nothing left to say.

[docs/ci-workflows.md](docs/ci-workflows.md) lists every workflow file, what starts it automatically on `main`,
`staging` and `develop`, and its measured mean runtime; the lint step `Check the CI workflow table` fails when a workflow file and the table differ.

**Light checks** (`.github/workflows/pr.yml`, PR CI; each normally under 5 minutes, without service container,
database, browser or Docker):

| Job                        | What it runs                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Lint and Markdown format` | ESLint, translation catalogs, visual baseline setup, the shell of container jobs, deploy environments, handbook metadata, Markdown format, route ownership, handbook deep links, the CI start rule, the CI budget scripts, the Jest test scope, the CI workflow table, the touched test runs, the load times of the touched pages, the two lists of the release gate |
| `Build and test`           | the required check: the type check and Jest in its scope (the whole suite, where the scope asks for it, up to 222 s), one install (up to 87 s); on a push to `main` with release evidence nothing                                                                                                                                                                    |

On a dispatch into `develop` two more jobs, `Announce the light checks` and `Report the light checks`, set the commit
statuses of the two, and the second one also `heavy test rows` (see [Default CI budget](#default-ci-budget)). They check out nothing and run nothing of the pull
request, and no other job of PR CI may write statuses.

They run on a dispatch for the tip of its branch and on every push to `develop` and `main`; a push of `staging` is
checked by its deploy workflow, and a release pull request shows the checks of the push runs of its head. `labeled` and `ready_for_review` start nothing. PR CI has no `pull_request`
trigger; a pull request into `staging` or `main` that is no release pull request is not allowed, and the Hub starts
nothing for it. GitHub's expressions compare strings case-insensitively, so
a branch of this repository named `Develop` into `staging` (or `Staging` into `main`) passes the job condition. On every
`pull_request` run the first step of every light job therefore compares head branch, base branch and head repository
again in bash, case-sensitively (exactly `develop` into `staging` or `staging` into `main`, head in this repository),
and fails before any checkout otherwise; that costs a runner for seconds, only for such a pull request. The first step
of `Release source branch` compares the same way and fails such a pull request too. A case-variant head therefore costs
only the seconds of the failing first steps.

**Branch names.** No branch may be named like `develop`, `staging` or `main` in another case (`Develop`, `MAIN`, ...):
GitHub would treat it as the release branch in every expression. No two branches may differ only in case (`fix/A` and
`fix/a`): GitHub's concurrency group names are case-insensitive, so both branches would share their light
group, and a push of one would cancel the runs of the other.

**A newer commit, or closing the pull request, cancels the older run,** but never a running release
gate (item 4 of the [CI start rule](#ci-start-rule)), and within its limits: skip
instructions in a commit message (the trailer `skip-checks: true` included), the close of a conflicted pull request
and a release pull request that a newer commit leaves conflicted (all below), and a branch from before this rule until
`develop` is merged into it (**Where the workflows run from** above). The
light runs share one concurrency group per
head branch,
`light-pr-ci-${{ github.event_name == 'pull_request' && format('pr:{0}', github.event.pull_request.number) || github.ref_name }}`
(a release pull request run is keyed by its number, so it never cancels the push run of `develop` or `staging`).

In PR CI each job has a group of its own (`light-<run id>-<job>`), so the light checks run side by side. A job that calls
another workflow would have none: it would hold the group its called jobs wait for.

The canceller (`light-cancel-pr-ci.yml` for the light checks) takes no runner. It runs on a
push of every branch but `develop`, `staging` and `main` (their push runs share the group) and on a closed pull
request, in exactly the group its target has for that branch, with `cancel-in-progress: true`. Only a closed pull
request into `develop` from another branch of this repository is keyed by its head branch (the Hub dispatches only for
those). Every other closed pull request (into `staging` or `main`, a release pull request, a head `develop`, `staging`
or `main`, a fork) is keyed by its number (`pr:<number>`): closing it cancels its own runs, which use that key (a
release pull request's light run), and never a run of a branch of this repository, so never a push run of `develop`,
`staging` or `main`. The control run of a release pull request (`Release source branch`) takes seconds and is not
cancelled by its close; a newer event of the same pull request cancels it, unless the pull request is conflicted
(below). The
canceller's only job is skipped by `if: github.event_name != 'push' && github.event_name != 'pull_request'` (false on
both of its triggers) and takes no runner, and its name `cancel older run` is no required check name (a skipped
required check counts as passing). The deploy workflows keep their own serialized groups. A commit message with
`[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` or the trailer `skip-checks: true` (also
`skip-checks:true`) skips the `push` workflows of that push, the cancellers included, so the older run of that branch
keeps running. In the head commit of a pull request such an instruction also skips its `pull_request` runs, the close
canceller included, so closing that pull request cancels nothing. These markers and trailers must not be used in this
repository. Closing a pull request that has a merge conflict starts no `pull_request` run at all, so its close
cancels nothing; a later push of the branch or a newer run by hand in the same group still cancels the older run.
GitHub also starts no `pull_request` run while a pull request has a merge conflict: when a newer commit on `develop` or
`staging` leaves a release pull request conflicted, no `synchronize` run joins its groups (PR CI
`light-pr-ci-pr:<number>`, `Release source branch`), so the older run goes on to its end and its check
runs stay on the old head. No workflow cancels it: a push canceller on those groups would race the new `pull_request`
run once the conflict is resolved.

No group key can collide with a branch: the keys of a pull request are `pr:<number>` (`light-pr-ci-pr:<number>`),
and a git branch name can never contain `:`, so no push or dispatch on a branch enters such a group. Group names compare
case-insensitively, so branches that differ only in case share their groups; that is why such branch names are not
allowed (**Branch names** above).

**What still runs before Review 1:** no check, build, test or signal run of a pull request outside the exceptions
of the [CI start rule](#ci-start-rule). No workflow of this
repository runs on a comment of the review process: the Hub of agent.dfx.swiss reads the review records and the
`local_ci` record without a runner of this repository.

The runs that are no pull-request runs go on:

- on a push to `develop` or `staging`: the deploy of that branch (`dev.yml`, `stg.yml`: one job `Lint and build`
  with a 9-minute limit, then a deploy with a 3-minute limit) and `auto-release-pr.yaml` (under 30 seconds); on a push
  to `develop` also the light checks of PR CI; on a push to `main`: PR CI for that commit, which tests and builds nothing again and passes only with evidence
  ([Default CI budget](#default-ci-budget)); `prd.yml`, the deploy of `main`, and `handbook-deploy.yaml`, the
  handbook deploy of `develop`, are disabled on GitHub and start on no push (see [Production rollout](#production-rollout));
- a push of a branch and a closed pull request start the canceller, which takes no runner.

**No heavy check is a workflow** (see [Tests on demand](#tests-on-demand)): the full-stack E2E, the visual regression,
the handbook image with its container smoke, the release gate tests, the PRD deploy test and the security scans run
outside the CI, and so is the making of the visual baselines ([Updating baselines](#updating-baselines)).

**Control workflows** build and test nothing: `release-source-branch.yml`, `auto-release-pr.yaml` (one run at a time with
`cancel-in-progress: false`, so two pushes never open two release pull requests), `release-gate-main.yml` (one
judgement at a time for all release pull requests in a job-level group with `cancel-in-progress: false` and no workflow-level
group; see [Test and review protocol](#test-and-review-protocol)).

**Deploy workflows** (`dev.yml`, `stg.yml`, `prd.yml`, `handbook-deploy.yaml`) build and publish, and install
packages without a dependency audit like every other workflow. `prd.yml` names its actions by commit, with the version
as a comment, and one exact Wrangler version; `scripts/deploy-prd-by-hand.sh` names the same one, which its test
compares, so whoever raises the version changes both. Each keeps
its own repository-wide group per environment, in which a newer push cancels the older run (newest push wins, so an
older deploy never goes live after a newer one).

**Merging.** A required check that is skipped is no green evidence: GitHub counts it as passing, the Hub does not. A pull request is merged only when its newest light checks on the final head ended with `success`, which needs a
Review 1 record for that head, draft or not, an exception of the [CI start rule](#ci-start-rule), or a light run a
person started by hand.

`scripts/checks/ci-start-rule.test.mjs` enforces the rule in the lint job. It parses every workflow and fails when

- a job can take a runner on a pull-request event (`pull_request`, `pull_request_target`, `pull_request_review`,
  `pull_request_review_comment`, `issue_comment`, or `workflow_run` of a workflow that runs on one of these) of an
  ordinary pull request: every such job must carry exactly the release pull request condition (the light gate, or the
  release condition alone for `Release source branch`), exactly the condition of the release gate's job, exactly
  the condition of a canceller, or `if: false`;
- a light workflow has another trigger than `push` of exactly `develop` and `main` and `workflow_dispatch` with the inputs `pr`,
  `head` and `base` (no `pull_request`: see [Default CI budget](#default-ci-budget)), or a light job lacks exactly the light gate, has `continue-on-error`, or does not start with
  exactly the step that fails a dispatch whose branch moved and a `pull_request` run that is no release pull request
  when compared case-sensitively (exactly the keys `name`, `if`, `env` and `run`: no
  `continue-on-error`, `shell`, `timeout-minutes` or `working-directory` that could let it pass; its whole `run` text is
  pinned exactly, so an early `exit 0` on `GITHUB_ACTIONS` or `RUNNER_OS`, a conditional `exit 1` or a case-insensitive
  comparison fails; its behaviour is proven by running it with bash for `Develop`, `Staging`, a fork and the exact
  release pull requests, and the same for the first step of `Release source branch`), or a light
  job runs on anything but exactly `ubuntu-latest`, or a light job of a workflow without a summary job (PR CI has none: its two jobs `lint` and `build`
  are both required checks) has `needs`, or when the light
  workflow or a light job has `defaults` (a `shell: 'true {0}'` there would neutralise that step), or the workflow `env`
  is not exactly `NODE_VERSION: '24.x'`, or a light job has an `env` of its own (an inherited `BASH_ENV`, `ENV`,
  `SHELLOPTS`, `BASHOPTS`, `BASH_FUNC_*` or `PATH` would change what bash runs), or has a later step
  whose `if:` could run after a failed first step. The rule is syntactic and holds for every event: a value with `${{` is
  allowed only when it is exactly `${{ … }}` with nothing before or after, and the value is not trimmed for that (GitHub
  splits every template out of a raw value, quotes or not, into `format(…)`: `success() && '${{ always() }}'`,
  `"${{ success() }} "`, `" ${{ success() }}"` or a block scalar with a trailing newline would run); inside it, and in a
  value without `${{`, any `${{` or `}}` is refused, and so are unbalanced parentheses or brackets; then, with function
  names in any case, an `if:` without a status function (`success()`, `failure()`,
  `always()`, `cancelled()`) is allowed, because GitHub adds `success() &&`; one with a status function is allowed only
  when it is exactly `success()` or a top-level conjunction whose first operand is exactly
  `success()` (`success() && …`, also `success() && (…)`). Everything else is refused, for example `always() == 1`,
  `failure() == '1'`, `success() == 0`, `!success()`, `success() || true`, `always() && github.ref == '…'` and
  `cancelled()`. A cleanup step that needs a status function would be allowed only as an exactly pinned exception, and
  there is none. PR CI has no summary job: `Build and test` is a job of its own with exactly the light gate;
- an automatically started job starts a workflow (`gh workflow run`, the dispatch API or `gh run rerun`), runs a heavy
  test run, a browser, a service container or a job container, or builds the app or the widget without being a deploy
  job. The test judges the commands of a step together with those of the package scripts and shell scripts it calls, up to
  five levels deep and from the directory it is in (`working-directory`, `cd`), with the hooks npm runs around a script
  and at an install (`prelint`, `postinstall`) unless `--ignore-scripts` leaves them out. A shell comment counts for
  nothing, so an option in one switches nothing off. The test reads commands as people usually write them and is no
  shell: it catches an oversight, not somebody who hides a command. It does not follow
  a name or a directory held in a variable, nor a script called through a program it does not know as a wrapper (it knows
  `timeout`, `env`, `sudo`, `xargs` and the others in `WRAPPER`), and it may misread nested quotes, a `#` in them and any
  other unusual spelling. Such a constructed spelling is a known limit and no defect of the test; the review of the
  workflow change covers it;
- a stable control workflow differs from its pinned content: every canceller, `Release source branch` and the release
  gate are pinned as whole files by the SHA-256 of their normalised text (LF line ends, no
  trailing blanks or trailing empty lines), so any change, one byte in a comment included, needs a visible update of
  the pin in the test; the light workflow `pr.yml` keeps its structural checks;
- any job condition, or the condition of a light job's first step, contains `${{` without being exactly one `${{ … }}`
  with nothing before or after it and no other template inside, checked on the raw value before any trimming (GitHub
  turns `"${{ … }} "`, `" ${{ … }}"` or a block scalar with a trailing newline into a string that is always true);
- this file lacks a pinned sentence: the rule items 1 to 5 (which runs the rule covers, the label
  `ci` does not lift it, `ci` is no condition, no heavy check in the CI, a newer commit
  cancels the older one but never a running release gate, deploys keep their serialization), the release exception, the bot rule (a bot's association
  counts for nothing), the draft rule (no label `ci` needed by the gate), the sentences on branches
  from before this rule and their remedy, on fork pull requests, on the runs on comments of the review process before
  Review 1, on the Review 1 record in clear, on the Hub and the release pull
  requests (the Hub reads the review records, the release pull requests keep their light checks), on the retired workflows, on where the
  workflows run from, on the cost of the dispatch race, on branch names that
  differ only in case, on the keying of a closed pull request, on skip markers, on conflicted pull requests (their
  close, and a release pull request that a newer commit leaves conflicted), on back-merges, on the pull request's own workflow changes, on the cost of a case-variant release head,
  on which runs count for a head or on the light workflows the Hub dispatches; or this section or the baseline update names a decision date; or this list omits
  one of these topics;
- the release gate `release-gate-main.yml` leaves its rule: it has another job than `evaluate`, or the condition of that
  job is not exactly the release pull request `staging` -> `main` of this repository, it starts on anything but
  `pull_request` into `main` (`opened`, `synchronize`, `reopened`), it has a workflow-level concurrency group, `evaluate`
  has another group than the one of all release pull requests or `cancel-in-progress: true`, its permissions are not exactly
  `permissions: {}`, and on `evaluate` `contents`, `issues` and `pull-requests`
  read and `statuses: write` (no right to read or change runs), it takes its recorders from
  anything but the repository variable `A38_RELEASE_RECORDERS`, it does not read its run number or the number of its event, it is not named
  `release gate` or a name of it or of its job or statuses holds the protocol's code name, it does not set exactly the
  status `release gate`, or it does not judge both lists
  (`release gate / test runs`, `release gate / response times`), or it reads the runs of a workflow; or anything but the release gate and the two status jobs of PR CI, each pinned as a whole, can write commit statuses, a workflow sets no top-level permissions, or a job of any workflow is named like a status of
  the gate (`release gate`, or `release gate / <item>`, in any case);
- in a workflow that a pull request or a comment starts (`pull_request`, `pull_request_target`, `issue_comment`), the
  `timeout-minutes` of the jobs along a chain of `needs` sum to more than 9 (a job without them counts GitHub's 360);
- a workflow's triggers are not exactly its allowlisted set (each event with its branches, branches-ignore, paths,
  types, workflows and cron; a new or widened trigger such as `push` of every branch fails), a workflow outside the list
  starts on anything but `workflow_dispatch` or `workflow_call`, or any workflow starts on `status`, `check_suite`,
  `check_run` or `merge_group`; or a retired workflow comes back (`a38-guard.yml`, `a38-pr-event.yml` or
  `ci-after-review-1.yml` as a file, `dfx pr guard`, `a38 pr event` or `ci after review 1` as a workflow name or in a
  `workflow_run` list);
- `.github/pr-guard.json` or `.github/a38.json` makes `Release source branch` a required check, or a canceller is
  missing from `lifecycle.ignored_workflows` of `.github/pr-guard.json` or from the exclusions of `.github/a38.json`,
  or `lifecycle.light_workflows` of `.github/pr-guard.json` is not exactly the light workflows (`.github/workflows/pr.yml`),
  or a `reason` in the exclusions of `.github/a38.json` has more than the 500 characters the A38 policy allows;
- a job of PR CI lacks exactly the group of its own, a matrix there lacks `max-parallel: 1`, or a job there that calls
  another workflow has a group;
- a workflow does heavy work, whatever starts it (a pull request, a push, a schedule, another workflow or a person):
  a job outside the light, control, canceller and deploy lists, a job that scans the code with CodeQL, an automatic job
  that runs a heavy test run or makes the visual baselines, a removed workflow that comes back as a file or by its name
  (`full-stack-e2e.yml`, `visual.yml`, `handbook-check.yaml`, `codeql.yml`, `pr-review-bot.yml`, `visual-update.yml` or
  one of their cancellers), or PR CI that can start without `base`;
- a canceller's group is not exactly the group of its target for a pushed branch and a closed pull request (checked by
  evaluating both for branches, forks and release pull requests), it lacks `cancel-in-progress: true`, its triggers are
  not exactly a push and `pull_request` `closed`, its job is not skipped by exactly that condition (or `if: false`), or
  a job of a canceller or any job with `if: false` carries a required check name;
- a light job uses a service container, a job container, Docker (also a
  `docker://<image>` step), a service started on the runner or a browser (any `playwright test` command but the route
  ownership gate `--project=coverage-gate --no-deps` alone), or builds the app or the widget; a job of any workflow,
  a deploy included, installs packages with npm without `--no-audit` (npm asks for a dependency audit otherwise, which
  is a heavy test run); a light job uses any action but exactly
  `actions/checkout@v7` and `actions/setup-node@v7` (local actions and `docker://` images included: an action's `pre:`
  hook runs before the fail-closed first step and could write `BASH_ENV` or `PATH` through `$GITHUB_ENV` or
  `$GITHUB_PATH`, or start a container); another workflow outside the control list has `schedule` or
  `workflow_run`; a condition reacts to a label other than `ci`; a deploy or serialized control workflow changes its
  pinned group or `cancel-in-progress`; a control step runs npm, npx, node, yarn, pnpm, make or Docker or uses an action
  outside its pinned list.

A new light, control, canceller or deploy job goes into that allowlist and into this section in the same pull
request.

### Every pull request is self-contained

A pull request lands complete or it does not land. What happens to the findings of a review, and to a bug found beside
the change, say rules 4 and 5 of the
[A38 quality rules](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#pull-request-quality-rules).

Complete means complete in this repository: a pull request never waits for a pull request of the backend (see [No app
pull request waits for the backend](#no-app-pull-request-waits-for-the-backend)).

### Releases into main

Which branch a pull request targets says the A38 method,
[Branch flow](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#branch-flow). `main` receives only the release
pull request `staging` -> `main` that the release automation opens (see
[Branches and environments](#branches-and-environments)). Any other pull
request into `main` is not allowed; its `Release source branch` job is skipped
under the [CI start rule](#ci-start-rule). Who merges into `main` says the A38 method,
[Ready and who merges](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#ready-and-who-merges)
(see [Who merges](#who-merges)). The merge is not the production rollout, which needs two valid approvals from
whitelisted keys (see [Production rollout](#production-rollout)).

### Staging

The `staging` branch deploys to [stg-app.dfx.swiss](https://stg-app.dfx.swiss).
Under the
[Development and release workflow](#development-and-release-workflow), `staging`
receives `develop`: once the change passed its tests on Develop, the release
pull request `develop` -> `staging` is merged when the conditions of
[Who merges](#who-merges) are met on its head, and the agent then tests on Staging. Do not merge other
branches into `staging`, and do not rebase or force-push it: Staging shows the
state of `develop` that is being tested for Production. The check
`Release source branch` runs only for the release pull request from this
repository's `develop`.

The release pull request `develop` -> `staging` runs no PR CI of its own: it
shows the checks of the push runs of its head (DEV CI/CD and PR CI for
`develop`), and `Release source branch` fails it when the tree of the merge
differs from the tree of its head (see [Default CI budget](#default-ci-budget)).
No full-stack run of
`staging` is a check of the CI: the rows of the full-stack runs in `docs/test-results.csv` are the evidence
(see [Tests on demand](#tests-on-demand)).

The Pages project `dfx-app-stg` and its custom domain must exist before the first
`staging` deploy runs.

| Branch    | URL                                            | Pages project | Workflow                    |
| --------- | ---------------------------------------------- | ------------- | --------------------------- |
| `develop` | [dev-app.dfx.swiss](https://dev-app.dfx.swiss) | `dfx-app-dev` | `.github/workflows/dev.yml` |
| `staging` | [stg-app.dfx.swiss](https://stg-app.dfx.swiss) | `dfx-app-stg` | `.github/workflows/stg.yml` |
| `main`    | [app.dfx.swiss](https://app.dfx.swiss)         | `dfx-app-prd` | `.github/workflows/prd.yml` |

Each deploy job runs only on the branch of its row, also when it is started by hand (`workflow_dispatch`), and
declares a GitHub Actions environment: `development`, `staging` and `production`; the handbook deploy
(`.github/workflows/handbook-deploy.yaml`, `develop`) uses `handbook`. Administrators keep the deploy secrets in
these environments, not at repository level, each with a deployment-branch policy limited to its branch. A
Cloudflare Pages token cannot be limited to one Pages project, so `dfx-app-prd` must live in a Cloudflare account of
its own: only `production` may hold a token of that account, and `staging` and `development` may hold tokens of the
other account only. Until the owner steps of the SEC-085 fix (#1761) are done, this split and the move of the secrets
are still pending.

DEV and STG are deliberately not subdomains of `app.dfx.swiss`. A WebAuthn relying-party ID may be the page
host or any parent domain of it, so code on a subdomain of `app.dfx.swiss` could request the production
passkey (`rpId: "app.dfx.swiss"`) and derive the production seed from its PRF output. No host that serves
app or handbook code may live under `app.dfx.swiss` other than PRD itself; the handbook therefore runs on
`handbook-app.dfx.swiss`. The retired hosts `dev.app.dfx.swiss` and `stg.app.dfx.swiss` serve no app code;
they only answer with a 301 redirect to the new host, keeping path and query. Passkeys created on the retired
hosts do not work on the new ones; test users create new passkeys on DEV and STG.

### When the PRD workflow cannot run

`PRD CI/CD` (`.github/workflows/prd.yml`) builds `main` and deploys it to the Cloudflare Pages project
`dfx-app-prd`. The workflow is disabled on GitHub (see [Production rollout](#production-rollout)). The script below
does the same steps by hand; a person with deploy rights on `dfx-app-prd` uses it only for a production rollout that
has the two valid approvals from whitelisted keys, and never as a way around them:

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
refuses to run. The test file is the heavy test run `tooling/prd deploy by hand`; no workflow runs it.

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

### npm audit findings

The heavy test run `security/npm audit` (`scripts/checks/npm-audit.sh`) runs
`npm audit` outside the CI, in the nightly measuring run and with
`node scripts/test-runs/start.js "security/npm audit"` (see [Tests on
demand](#tests-on-demand)); a run without a usable report fails, findings never
fail it. It reports the high and critical findings: the
count, and a table of the packages that carry the advisories (the first 60
packages, then the number of the rest), with their advisory ids, followed by the
direct dependencies that pull them in. A package counts when it has such an
advisory or depends on a package that has one, never above the severity
`npm audit` gives it, so the count equals npm's when nothing is excepted. The
column "In dependencies" says whether a high advisory of the package is also in
`npm audit --omit=dev`, the `dependencies` tree of `package.json`. That tree
includes build tooling such as `react-scripts`; it is not the browser bundle.
The report goes into the output of the run, which says so when there is no high
or critical finding. The audit reads the lock file with an empty cache of its
own. Advisory titles and reasons show without HTML, markdown formatting or
@-mentions (issue numbers and bare links may still link).
`scripts/checks/npm-audit-report.mjs` builds the report; the lint job tests it
at full coverage and checks the exceptions file, but runs no audit.

A finding is fixed, in this order of preference: by upgrading or removing the
dependency, by an `overrides` entry in `package.json` that keeps the dependent
package working, or by an accepted exception. An exception is an entry in
`.github/npm-audit-exceptions.json`:

```json
{
  "advisory": "GHSA-xxxx-xxxx-xxxx",
  "package": "the package that carries the advisory",
  "paths": ["node_modules/the-package"],
  "inDependencies": true,
  "reason": "why it is acceptable, for example where the code runs and why it is not reachable. Re-check by YYYY-MM-DD.",
  "decision": "who accepted it, and when"
}
```

`reason` ends with the date by which the entry is checked again: whether a fixed version exists now, and whether the
reason still holds.

`paths` lists the install paths `npm audit --json` names for the package (its
`nodes`; npm names them per package, not per advisory), as they were when the
exception was accepted. When the package gains an install path the entry does
not list, the advisory counts again and the report names the new path, because the
reason may not hold there. `inDependencies` says whether the advisory was
accepted while it is in the `dependencies` tree (`npm audit --omit=dev`). An
entry with `false` is accepted for dev tooling only: once the advisory shows in
that tree, or that report is unusable, it counts again and the report says why.
Only the owner accepts a high or critical
finding as an exception; the pull request that adds the entry names that
decision. The report leaves accepted advisories out of its count, lists them next
to the other findings, and names the entries that no longer match a finding,
so they can be removed. Each of these lists, the list of exceptions that do not
apply as recorded and the list of problems show their first 60 entries and then
the number of the rest. A file that does not fit this shape is reported, and
then none of its entries applies.

## Everything is written in English

What is written in English and how a rule is stated says the A38 method,
[Language](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#language). In this repository that covers
everything, also decision records and pull request texts; a rule also says what applies and to whom, names no speaker
and carries no verbatim sentence, and the reason and the date of a decision belong in the pull request that brings it,
not in the rule text. The only exceptions here are the
required `DE:` block of a pull request text ([Pull request text](#pull-request-text)); the user-facing texts of the app and their translations (the catalogs
in `src/translations/languages/` and the German labels of the staff and compliance screens, which a document names
literally where it refers to them); and the German texts of the handbook site, its titles and descriptions in
`scripts/handbook/metadata.json`, which are German by purpose.

## Internal content belongs in DFXswiss/intern

Internal work plans, roadmaps, audits and similar are documented only in the private repository [DFXswiss/intern](https://github.com/DFXswiss/intern). This repository contains only what belongs to it and describes only the current state: no history, no "planned"/roadmap/TODO content.

This section is the single allowed mention of a private repository in this repository.

## Local development against STG

Running the app on localhost against the hosted STG API (`npm run start:stg`) is allowed, including the DFX Web
Wallet; the STG wallet-api accepts `http://localhost:3001` as a second relying party with the RP ID `localhost`. The
steps and limits are in the README, [Developing against STG](README.md#developing-against-stg). Running localhost
against the production API is not allowed; tests never call a hosted environment, except the run mode for dev, stg
or prd that [What 100 % means](#what-100--means) names (see also [Test environments](docs/test-environments.md)).

## The app holds no authority

**The server decides and enforces; the app renders what the server returns and fails closed.** This is binding for the
whole app and every contributor, human or agent, ordered by the owner on 2026-12-17 after DFXswiss/app#2184. It makes
[Where the logic lives](#where-the-logic-lives) concrete for authority and takes precedence over softer wording
elsewhere in this file.

### What the app never decides

The app holds no authority over any of these, also not as a copy of a server rule, also not "only for the UI":

- **Roles and authorization:** who may see a screen, a menu entry, a tab or a button, or send a request. No list of
  roles, no comparison with `session.role`, no `UserRole.X` that decides what a person may do.
- **Entitlements and eligibility:** whether a person, account, wallet or partner may buy, sell, swap, pay, withdraw,
  verify, get an IBAN, use a product or reach a step. No KYC level threshold, no country or account-type rule, no "is
  this user allowed" derived on the device.
- **Business switches the server also holds:** a server function that is on or off for a person, a partner or an
  environment. The app does not keep a switch of its own that mirrors it, and never one of the same name.
- **Fees, prices, limits and amounts:** fee rates, fee shares, minimum and maximum amounts, volume limits, spreads.
- **Transaction and compliance policy:** AML decisions, risk, screening, the order or the outcome of a transaction, which
  status a transaction or an account may move to, which reason is required.
- **Secrets:** API keys, client secrets, signing keys of a service, credentials of a provider. Nothing the server needs
  to keep secret is ever in browser code or in a `REACT_APP_` variable.
- **Server orchestration:** the app does not run a sequence of server calls that together make one business operation
  (a change and its log entry, a step and its follow-up); the server offers one operation for it (see
  [Staff screens](#staff-screens), "One audited operation").

### The single authority

Each of these has exactly one authority: [DFXswiss/backend](https://github.com/DFXswiss/backend) for the app's own
screens, the staff, compliance and RealUnit dashboards, or [DFXswiss/front-api](https://github.com/DFXswiss/front-api)
where that service owns the function, and [DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api) for the wallet
(see [Where the logic lives](#where-the-logic-lives)). That service:

- **enforces every action** itself, on every request, whatever the app shows: a hidden button is never the protection;
- **returns capabilities** the way
  [`docs/api-capability-design.md` of DFXswiss/backend](https://github.com/DFXswiss/backend/blob/develop/docs/api-capability-design.md)
  describes: a boolean for an action the app may hide (`canEditName`), a struct with `available` and a
  `missingPrerequisite` for an action the app keeps visible and guides to (rule 1, 5 and 7 there), and typed error
  codes for refusals;
- **owns the switch** of a function that is on or off on the server, and returns its effect as a capability.

The app:

- renders the capabilities it receives and maps typed codes to UI ("if `missingPrerequisite` is `Email`, show the e-mail
  form"), never the rule behind them;
- **fails closed:** a capability that is missing, unknown, not loaded yet, or whose request failed counts as not
  available; the app never falls back to a role, a KYC level, a switch of its own or the text of an error message to
  decide;
- when a capability it needs does not exist yet, does not build the rule; the pull request states what the API must
  return (as [Where the logic lives](#where-the-logic-lives) asks) and the API change comes first.

### What stays in the app

These belong in the browser and are no authority:

- **Essential browser UI:** routing, layout, navigation, the state of forms and dialogs, loading and error states, the
  feature switch of a UI surface (below).
- **Accessibility:** focus, labels, keyboard use, contrast, reduced motion.
- **Localization:** translations, the language choice, plural forms.
- **Safe display formatting:** numbers, currencies, dates, addresses and amounts shown in the user's notation, from
  values the API returned.
- **Input UX:** masks, parsing of the shown notation, format hints and early checks (an IBAN checksum, a required field)
  that help the user before sending; the server validates again and its answer wins.
- **Device, wallet and passkey signing:** WebAuthn ceremonies, the seed, keys and the signature of a payment the server
  prepared (see [The device never stores wallet data](#the-device-never-stores-wallet-data)).
- **Secrets that must stay local:** the seed, private keys, PRF output, a wallet password and the keys derived from
  them. They never leave the device, as the wallet rules above say.
- **Errors of the device or of an injected wallet** (a cancelled passkey, a rejected wallet request), distinguished by
  their code or by an error class of the app, never by their text.

### Feature switches grant nothing

The feature switches of `src/config/features/` (see [Feature configuration](#feature-configuration)) stay as they are:
one line per environment, Staging equal to Production, on only after a person's order. They are **release switches of
UI code**: a switch decides whether the app ships a screen, an entry or a flow, nothing more.

- A switch may take away, never add. An existing app switch of a function that depends on the backend (no new one is
  added, see [A feature switch exists only once](#a-feature-switch-exists-only-once)) hides it when off, even when the
  API offers it; when on, the app shows the function only where the API's capability says it is available.
- A switch never grants or widens a role, access, a permission, an entitlement, eligibility, a fee or a limit, and no
  role list, guard or menu entry depends on a switch.
- A switch never mirrors a server switch to decide what the server decides. Where the server has a switch, the app reads
  its effect from the capability and has no switch of its own for that function, also not as a release switch of its UI
  (see [A feature switch exists only once](#a-feature-switch-exists-only-once)).

**Example, DFXswiss/app#2184:** the API admits the RealUnit role on its RealUnit staff routes through its service
switch `realUnitStaffRoleAccess`. The app had a switch of the same name that added `UserRole.REALUNIT` to a role list
of its own, which every RealUnit guard, menu entry, tab and the staff sign-in read, and #2184 switched it on. The app
thereby decided a role on its own, from a flag that mirrored the server's: the two could disagree, and switching the
app's copy was presented as switching access. The binding form, which the app now has, is a capability of the API for
the session (which RealUnit sections and actions it may use) that the guard, the menu, the tabs and the buttons render,
failing closed; the server's switch alone decides (see
[RealUnit staff access comes from the API](#realunit-staff-access-comes-from-the-api)). No mirrored UI flag is a way
around this: turning one on grants nothing, and turning one off is no security control.

### Existing code and its migration

The app still holds such authority in places. Every occurrence the check below finds is listed in
`scripts/checks/frontend-authority-debt.json`; authority in a shape the check does not find is debt as well, even
though the list does not name it. Among them: the remaining role checks of the hardware key sign-in and role
names used as data (labels, the VIP role of an account), KYC level thresholds, control flow on API error texts, and fee and amount
limits of the DFX Web Wallet and the onboarding fee. The staff and compliance screens show what the capabilities of
the API grant (see [Staff screens](#staff-screens)). Each entry is debt owed to the API, not a permission. It stays until a migration
task of its own replaces it with an API capability; that task removes the app's rule in the same pull request that
consumes the capability (rule 6 of the capability design). A pull request that changes such code other than removing
it declares that as a deviation and names the API work that replaces it, as
[Where the logic lives](#where-the-logic-lives) says. New code never adds to it.

### Enforcement

`scripts/checks/frontend-authority.mjs` checks the browser source under `src/` (tests, mocks, test fixtures,
declaration files and comments excluded) and fails on every finding that the debt list does not hold:

| Rule                      | Finds                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client-role-check`       | `UserRole.X`, a role compared with a text, `roles.includes(session.role)` and its variants                                                                  |
| `switch-gated-authority`  | a file that checks roles and reads `FeatureFlags.x` (the #2184 shape)                                                                                       |
| `authority-switch-name`   | a switch in `FEATURE_FLAG_NAMES` named for a role, access, a permission, admin or eligibility                                                               |
| `kyc-level-threshold`     | `kycLevel` or `kyc.level` (also with `!`, `as T`, `?? default`, `\|\| default`, `Number(…)`) ordered or equal to a value, or a constant named `…KYC_LEVEL…` |
| `error-text-control-flow` | `.message === '...'`, `.message.includes('...')` and the like                                                                                               |
| `fee-or-limit-constant`   | a numeric constant named with `FEE`, or with `MIN`/`MAX`/`LIMIT` and `AMOUNT`/`VOLUME`                                                                      |
| `secret-in-bundle`        | a `REACT_APP_` variable named for a secret, key, token or password, or a private key                                                                        |

- It runs in the job `Lint and Markdown format` of the light checks (`.github/workflows/pr.yml`, step "Check the
  frontend authority boundary"), together with its tests (`scripts/checks/frontend-authority.test.mjs`, at full
  coverage), which hold a positive and a negative case of every rule, the #2184 shape and the allowed browser UI above.
  Locally: `node scripts/checks/frontend-authority.mjs`, or with `--base-ref origin/develop` to compare the list with
  the base as well.
- The debt list matches the findings exactly: a finding above its count fails; a count above the findings fails as
  well, so the pull request that removes a finding lowers its entry.
- The debt list only shrinks, and the check enforces it for a pull request: the step fetches the pull request's base
  branch and runs with `--base-ref` set to the commit the branch forked from (`git merge-base`), which fails on every
  file, rule, text or count the list holds above that commit's list. Debt that the base paid after the fork point does
  not count against the branch, so no branch has to take in the base for it. A push run of `develop`, `staging` or
  `main` has no base and compares the findings with the list only. Moving existing
  authority to another file is a change of it and a declared deviation as above, and still fails the check.
- The check finds shapes, not intent. A finding that is really one of the allowed kinds above is fixed in the check (a
  narrower rule with a test of that case, in a pull request of its own), never with an entry in the debt list or a
  comment that silences it. A violation the check does not find is still a violation: the rules of this section bind,
  the check only catches the common shapes.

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

Spark is allowed in the wallet only through wallet-api and its sync service, behind wallet-api's spark family (owner
decision of 2026-12-11; the app has no switch of its own for it): its network traffic runs through wallet-api and its sync service, not from the device (see the
wallet client rule below). wallet-api may store the
Spark address and return destination checks and prices from its database. The LNURL lookup of a DFX payment link goes
through wallet-api, which answers from its database; only its sync service resolves it. The requests of the device
itself are the two exceptions of scan to pay (owner decisions D1 and D2 of 17.12.; see the wallet client rule below):
the direct check of a DFX payment link, and the pay request and invoice of a Lightning address or an LNURL-pay of a
third-party server, which the device fetches itself: the pay request from the scanned server, the invoice from the
callback that pay request names (the scanned host or another public https host).
A pull request that moves the seed or the private key off the device is incomplete; the one exception follows.

Imported seeds are the one exception, approved by the owner on 2026-12-07 for measure M-03 part B (encrypted seed
import; the product owner decided on 2026-12-04 that existing seeds can be added). An imported seed leaves the device
only as ciphertext made on the device by `@dfx.swiss/wallet`: the words, the BIP39 passphrase, the data key and the
key that wraps it (derived from the passkey's PRF output, or for a password account from its password,
`PasswordWallet.slotKey()`) never leave the device. wallet-api stores the ciphertext and
cannot decrypt it; it holds no key and no code for that. The encryption and the keyring of imported seeds live in
`@dfx.swiss/wallet`, not in this app. Words, passphrase, keys and the decrypted wallet name stay in the memory of the
tab: never in `localStorage`, `sessionStorage`, IndexedDB, a cookie, a URL, a log, an error report or analytics. A
pull request that sends any of them, or that decrypts or encrypts a seed in this app instead of the package, is
incomplete.

The app's own buy, sell, swap, KYC, and banking screens stay on the DFX API. For the wallet, only the DFX login, the
existing buy and sell flows, the order of a swap through DFX, the existing KYC flow, the orders of the EUR and CHF
balances, the invoice of a scanned DFX payment link (D1), and the support tickets of the signed-in DFX account with the
first e-mail address that a ticket needs may use the DFX API (the exceptions below); other banking is not part of it.

### The device never stores wallet data

**Every wallet datum lives centrally, in wallet-api or, for the DFX account, in the DFX API; the device keeps only what
a function strictly requires, each place with its reason.** This is binding:

- Everything is stored centrally, in the API database. The device is only the frontend and the private key manager,
  never storage.
- The language, the invitation links, the web app and the transaction IDs in the browser history are central as well.
- Reload without sign-in and keeping the wallet unlocked are device-specific and stay on the device.
- The test every place on the device passes: what strictly must be stored on the device is allowed, nothing else.
- Without internet the wallet keeps working and shows its last state, with a line that says when it was last
  synchronised.

1. Every wallet datum is stored centrally: in the database of wallet-api (balances, history, addresses, the wallet
   list, wallet names and labels, among them the names of watch-only wallets, transaction notes, the settings of the
   wallet such as its display currency, and every such datum added later), and for the DFX account in the DFX API (its
   language and an invitation that waits for the first sign-in). The DFX Web Wallet (this app and `@dfx.swiss/wallet`
   as the app uses it) reads it from there and writes it there.

2. The device is the frontend (rendering, collecting the user's intent, showing what the APIs return) and the manager
   of the private keys. This item and items 4 to 6 cover the DFX Web Wallet and its DFX account: the places pull
   request #1920 lists, among them the app-wide places the wallet shares (the DFX session, the link parameters, the
   language and the chunk reload time), and every place the wallet adds; the storage of the app's other screens is
   outside this rule. For the wallet, the device may keep something only when a function cannot work without it on the
   device, and every such place is named in item 4 with the reason "required, because …". Every other place is not
   allowed: not in `localStorage`, `sessionStorage`, IndexedDB, a cookie, Cache Storage, a service worker, the URL or
   history state of the browser, or any other store that outlives the page. A pull request that needs a new place adds
   it to item 4 with its reason; it is rejected when the function could work without it, for example because wallet-api
   or the DFX API can hold the datum.

3. The seed and the private keys stay on the device and never leave it; wallet-api holds of them only ciphertexts made
   on the device, without the key to them (see [Where the logic lives](#where-the-logic-lives)).

4. The places the device keeps, each required for the reason given, with exactly the content named and nothing more
   (a pull request that keeps more, keeps it longer or in another form, or uses a place for another function, is
   rejected):

   - The display's Glass effect (`localStorage` key `dfx.wallet.glass`): only `on` or `off`, no wallet datum or account
     identifier. Required, because the choice belongs to this display, including the sign-in screen before any server
     knows the visitor. With `walletGlassDesign` on, the standalone wallet reads it on its first render, when reduced
     transparency, increased contrast or forced colours change, on return from the browser cache and when another tab
     changes or clears it. Only operating the switch writes it. A saved choice applies across sign-outs until changed
     or cleared. If the browser refuses the write, the next of these reads, also after a reload, restores the last saved
     choice or, by default, the system preference. A blocked read counts as no choice: the system preference applies,
     and the switch still changes the effect until the next read.
   - The reload without signing in again ([Reload of the DFX Web Wallet](#reload-of-the-dfx-web-wallet), switch
     `walletReload`): the one entry `passkey-open-session` / `current` in the IndexedDB store `dfx-wallet`, the record
     `ReloadRecord` of `passkey-reload.ts` as it is today (its version, the wallet-api session token, the passkey id,
     the account id, its end, the mark of a password wallet, and for a PRF wallet the words encrypted twice as that
     section describes), the end time of that entry in the `localStorage` key `dfx.wallet.reload.v1`, and the time of
     the user's last activity with the kept wallet in the `localStorage` key `dfx.wallet.reload.active.v1` (a time,
     nothing else; written at the sign-in and on activity of the visible page that holds the entry, shared by every
     tab, so the entry ends 15 minutes after the last activity, SEC-260; it goes with the marker: it exists only together with a marker,
     and every path that clears the marker clears it in the same step, through the one function that removes the
     marker, unless a marker in the future names another entry that is still kept or the store holds another tab's
     entry, whose time it is). Required, because a
     reload must open the wallet before any server knows who the user is, and the owner decided that this function is
     specific to the device; the time of activity is required because the idle limit must hold also when no page of
     the wallet stays open.
   - The mark of the tab that held the open wallet (switch `walletPasskeyOnOpen`, sessionStorage key
     `dfx.wallet.reload.tab.v1`): the time of that tab's `pagehide` and the end time of the kept entry (the value of
     `dfx.wallet.reload.v1`), nothing else. Written at `pagehide` only while the tab holds the kept entry, read and
     removed when the app starts again. Required, because the browser does not tell a reload of the tab from a reopened,
     restored or duplicated tab in any other way the app can read, and only a reload of the same tab may open the kept
     entry without the passkey; it opens nothing by itself.
   - "Keep the wallet unlocked" of a password wallet: the entries `password-device-unlock` and
     `password-device-unlock-use` of the account in the same store, as `@dfx.swiss/wallet` 1.2.0-beta.4 writes them
     today, unchanged since 1.0.0-beta.29 (the non-extractable data key of the seed with its version, the id of the
     stored seed, its creation, its end, at most 7 days, and the time of its last use). Required, because the unlock is bound to this browser and a
     key that left it would unlock the seed anywhere.
   - The passkeys of this browser (`localStorage` key `dfx.wallet.credentials.v1.<rpId>`, for a STG or DEV build on
     localhost `dfx.wallet.credentials.v1.<env>.<rpId>`): the credential id, the RP ID, the state and the creation of
     each passkey, public data only. Required, because a registration must exclude the passkeys this browser already
     holds (`excludeCredentials`) before any session exists, and no server can name them before the sign-in.
   - The DFX session (`localStorage` keys `dfx.authenticationToken` and `dfx.srv.activeWallet`): the access token of
     the DFX API and the type of the wallet it belongs to. Required, because the sign-in to the DFX API must outlive a
     page load and only the device can hold its access credential; it holds no wallet datum, and a logout or a launch
     removes it.
   - The time of the last reload after a chunk-load error (`localStorage` key `dfx.chunkReloadAt`). Required, because
     the guard against an endless reload must outlive the reload it starts; it holds only that time. The reload after
     the main script of the build did not load (`public/boot-recovery.js`) is the same function at the start of the
     page: it reads and writes the same time in the same form, and keeps nothing else.
   - The link parameters of the app (`localStorage` key `dfx.srv.queryParams`) other than `invite`: the parameters of
     a link or partner integration (for example `wallet`, `refcode`, `blockchain` or the asset of a flow). Required,
     because the flow a link configures must outlive a reload and the sign-in, which may leave the page (a mail link, a
     KYC step); they hold no wallet datum, and a logout or a launch removes them as today.
   - The key of a pending invitation (`localStorage` key `dfx.srv.inviteKey`, DFX API switch `pendingInvite`): only the
     random key the DFX API returns for the invitation it keeps until the first sign-in, never the invitation itself.
     Required, because the invitation must be found again from the link to the first sign-in, before any account
     exists; the device deletes the key after the sign-in, and at the start while the switch is off, and whether the
     invitation was redeemed is an answer of the DFX API.
   - The app-shell cache of [Installable app](#installable-app) (Cache Storage `dfx-app-shell-<build>` and
     `dfx-app-static`, switch `pwaAppShell`): the files of the app's own build only, never an API answer. Required,
     because the web app must start without internet.
   - The records of the Lightning payments started on this device (`sendRecords` of the Spark session,
     `wallet-client.ts`; the IndexedDB store `dfx-wallet` of `createDefaultKeyValueStore`, as `@dfx.swiss/wallet`
     writes it: the index `spark-send-records` of the Spark identities with records, and per identity
     `spark-send-records:<identity>` one record per request id): the request as the device bound it to what was
     scanned (the scanned or typed text, the destination, the lookup id or the invoice the device fetched itself, the
     confirmed amount), the time of the user's last activity with it, and once the device signed a package of it the
     time of that signature and the send id. Required, because a payment that is taken up again (after a reload, from
     the list of unfinished payments) may be paid only as what the user scanned on this device, never as the row
     wallet-api lists, and a payment this device signed must never be signed again; wallet-api cannot hold this for
     the device, since the binding is what the device checks wallet-api's answers against. A record goes when its send
     is final, declined or refused, at the sign-out, at "Use another passkey" and when the passkey is blocked
     (`forgetSparkPayments`), an unsigned record of a send wallet-api no longer lists after a day, and every record at
     the latest 7 days after the last activity; not at the idle lock (the same wallet takes it up after the unlock).
   - With DFXswiss/app#2665, the payments of a device account whose submit has started and whose end the blockchain has
     not shown (`passkey-hardware-kept.ts`; the IndexedDB store `dfx-wallet`, namespace `hardware-kept-payment`, one
     record per device account under its wallet id with the list of these payments). Of each payment it holds what a
     repeated submit needs: the blockchain, `prepareId`, `expiresAt`, `psbt` and `txid` of the prepared payment, the
     signed transaction (`hex`) with its txid, and, where the payment was confirmed, that confirmation (the challenge id
     with the passkey's answer or, for an e-mail account, the signature of its confirmation key). It also holds what the
     screen shows: of the entry the recipient, the amount (or that it is the maximum), the chosen fee rate and the unit;
     of the review the recipient, the amount, the fee, the fee rate, the change amount and, with `walletFiatValues`,
     wallet-api's fiat values of the amount and the fee. And it names the send views whose submit of the payment may have
     arrived: a random name per view, made when the view opens, which says nothing of the wallet, the account or the
     device; and whether the payment was written back only for its outcome (`outcomeOnly`). Nothing else: no private key and no session token; of the account's public keys only what the PSBT and the
     signed transaction carry. Required, because only this device holds the signed transaction: while it is not known to
     be on the network, a second payment could spend other coins and pay the recipient twice, so Send of that account
     shows this payment and no form, and only this transaction can be submitted again. A refusal of the network is no
     end: the transaction may have reached another node before, and a block can still hold it.
     - A payment is written before its submit. One that cannot be written is not submitted, and none is written while
       another payment of the account is neither on the network nor at its end.
     - Several tabs can hold the same payment. A view enters itself in the record before it submits. "Try again" of a
       payment that was refused for now writes the record again first. "Try again" of a payment that may have been sent
       needs the record. Once the record is gone, nothing is submitted, because another tab may have sent the next
       payment since: wallet-api is asked for the outcome, which also ends a payment it never received. While the record
       cannot be read or changed, nothing is submitted either, and the payment stays as it was.
     - A payment is shown as refused, and the form comes back, only with proof that it was not sent and cannot be: this
       view removed the record as the last view in it, in a transaction that completed; or it never wrote the record; or
       wallet-api answers that it never takes the payment. A record that is gone, names no view or cannot be changed is
       no proof, as another tab may have removed it because a block holds the payment. wallet-api is asked for the
       outcome then, and while it does not say, the view says "The payment may have been sent." and follows the account.
       A record that still names another view is no proof either, whether it named this view or not: nothing is asked
       then, the record stays with that view, and this view says "The payment may have been sent." and follows the
       account.
     - A payment that stays open and whose record is gone is written back before wallet-api is asked, only for its
       outcome: it holds the next payment off and is never submitted again, "Try again" asks for the outcome. A record
       that is there stays as it is. While the device cannot write it, the tab remembers it in its memory and writes it
       with the next change; until then it reads no payments, so Send shows no form.
     - What a failure of a view's submit does to the record depends on what it proves. An answer that ends the payment
       for every tab removes the record: the prepared payment ended or is unknown to wallet-api, its signed transaction
       never arrived, is not valid or is not the one of this payment, or it was cancelled in a block. A refusal that is
       not final, a refused confirmation and an end before the submit prove only that this view sent nothing: they
       remove this view, and the record stays while another view is left in it; this view then says "The payment may have
       been sent." and offers no new payment. They remove nothing once an earlier submit of this view had no answer, or
       when the view opened on a payment that may have been sent. After any other final refusal the record stays and
       wallet-api is asked for the outcome, as every further submit would only meet the same refusal. A refusal of the
       network leaves the outcome open and the record in place.
     - Only IndexedDB counts as written: it keeps the record over a reload and a closed tab and shares it between the
       tabs of this browser. Where the browser has no IndexedDB, `createDefaultKeyValueStore` keeps its data in the
       memory of the tab. That holds a second payment off only in that tab and only until a reload; after one, or in
       another tab, a second payment could be prepared while the first can still be confirmed. So that memory is never a
       place for this record: without IndexedDB, or while it cannot be read, Send of a device account shows a sentence
       and no form, and no payment is prepared, signed or submitted. What the browser itself deletes (cleared site data,
       the end of a private window) is lost, and another browser does not know the record.
     - Its removal is asked for when the account answer shows the payment in a block or replaced, when wallet-api answers
       that it is confirmed or gives an answer that ends it for every tab, and when the account is removed in this
       browser. It is also asked for, unless another view may have sent the payment, when wallet-api does not take the
       submit for now, when it refused the confirmation at the submit and the second one is declined or fails (the next
       submit writes the record again), and when the send ends before that submit went out. A removal in another browser
       leaves the record here. It is not asked for because the payment was sent or the network refused it, and, once its
       submit went out, not with Back, a lock, a sign-out, a closed tab or a reload.
     - A removal that fails, or that the closed tab no longer ran, leaves the record, and the page does not say so. Where
       the removal had to prove that nothing was sent, the outcome is asked as above. A record that stays can only hold a payment off, never let a second one through: while the payment is not known to be on the network,
       a view that is still open refuses the next payment, Send opens on the kept one and shows no form, "Try again" can
       submit only this same transaction, and an answer of wallet-api that ends it for every tab asks for the removal
       again. So does every account answer that shows it in a block or replaced.
     - Every write and every removal reads the record and changes it in one transaction of IndexedDB, which the browser
       runs alone over all its tabs, so a tab never removes or replaces a payment another tab wrote in between, and a
       refusal in one tab and "Try again" in another come one after the other.
   - The pairing of this browser with the BitBox02 devices (`localStorage` key `bitbox02Config`, written by the maker's
     library, for `/wallet/hardware` `@bitboxswiss/bitbox-api` and for the BitBox02 sign-in of the main app
     `bitbox-api`, in the same form): `{"app_static_privkey": number[32] | null, "device_static_pubkeys": number[32][]}`,
     that is the private key of this browser for the encrypted channel to a device, and the public channel key of each
     BitBox02 it has paired with. It holds no wallet datum: neither key belongs to a wallet or signs a payment, and the
     entry names no account, address or fingerprint. Required, because without it every connection asks the user to
     compare the pairing code again, and only this browser can prove to the device that it is the one it paired with (the
     owner's decision of 2026-12-29). Nothing removes it, because both functions share it.
   - The display cache of the wallet offline (item 5).
   - The browser history of the wallet: the wallet paths (for example `/wallet/receive`), the history state
     `walletParent`, and `/wallet/tx/<id>` with the opaque id wallet-api gives the history entry, which does not reveal
     the transaction id. These are no wallet data. A link the user opens on another site (a block explorer such as
     mempool.space) is no storage of this app.
   - The history state `passkeyLogin` of `/wallet` (switch `walletPasskeyTilePrompt`, `passkey-login-start.ts`): only
     `true`, a one-time request to open the passkey prompt also after a lock or a sign-out of the wallet in this tab and
     with an invitation; no wallet datum. Nothing writes it since the Passkey tile of `/login` opens `/login/passkey`
     (order of 2026-12-26); the wallet still removes one it finds in an entry of an earlier version of the app before a
     prompt can start. Which openings of `/wallet` and `/login/passkey` had their prompt already is kept in memory only,
     by the router's key of the history entry (`passkey-login-start.ts`).
   - The history state `payment` of `/wallet/tx/<id>` (written by `openPayment` of `passkey-desk.tsx` for a payment that
     wallet-api still sends or could not send): only `true`, the mark that the page is the Bitcoin transaction page; no
     wallet datum. `connect-passkey.tsx` reads it once and replaces the entry without it, so Back, Forward or a reload
     find none. Required, because the page must know from its first render that the row was a payment of this wallet,
     and the id alone (the opaque id of the merged history) does not say so.

5. The wallet works offline with the last state it received from wallet-api, as a display cache only: one entry for
   the open wallet in the IndexedDB store `dfx-wallet`, with exactly what the wallet shows from wallet-api answers and
   the time of that sync (of the history, only the list that shows: the merged history or the Bitcoin history, never
   both, and no transaction or entry id); no key, seed, session token or input of the user. Offline it shows that state read-only with
   a visible line `Zuletzt synchronisiert am <date and time>` in every language of the app, and nothing can be
   changed or sent. wallet-api stays the only source of truth: every successful sync replaces the entry, and it is
   deleted on logout and lock and whenever the lock rules or the end of the reload entry close the wallet, so a locked
   wallet shows nothing. It exists only while the wallet is open on this device.

6. Not required, so removed from the device:

   - the archived copies of the earlier app's passkey entries (`<credential key>.legacy-<timestamp>`): no function
     reads them; the archive is no longer written and the existing copies are deleted;
   - the names of watch-only wallets (`dfx.wallet.labels.v1`) and the display currency (`dfx.wallet.currency`): they
     move to wallet-api, and the values on devices are deleted without upload;
   - the language (`dfx.srv.language`): before the sign-in the browser language applies and nothing is stored; after
     it the language of the DFX account (the DFX API user, `PUT /v2/user`) is the source;
   - the invitation (`invite` in `dfx.srv.queryParams`) and the record of delivered invitations
     (`dfx.srv.deliveredInvite`): the DFX API keeps the pending invitation and answers whether it was redeemed;
   - the transaction id in the URL (`/wallet/tx/<txid>`): the opaque history id replaces it.

   Each removal, and the display cache of item 5, comes with its pull request and feature switch; until the switch is
   on in an environment, the old place stays there as a known violation, and no pull request adds another one. The pull
   requests:

   - archive, names and currency: #1930 (switch `walletDataCentral`), on DFXswiss/wallet-api#145 (switches
     `walletSettings`, `walletNames`) and DFXswiss/packages#334;
   - language: #1927 (switch `languageFromAccount`);
   - invitation: #1933 (DFX API switch `pendingInvite`), on DFXswiss/backend#6886;
   - transaction id: #1931 (switch `walletOpaqueTxIds`), on DFXswiss/wallet-api#146 (switch `opaqueHistoryIds`) and
     DFXswiss/packages#334;
   - offline display cache (item 5): #1928 (switch `walletOfflineView`).

7. A pull request that stores a new wallet datum on the device is incomplete: instead, it states in its body what
   wallet-api must store and which endpoint reads and writes it, as [Where the logic lives](#where-the-logic-lives)
   asks for logic.

8. Where another section of this file or a document of wallet-api says that the client keeps a wallet datum on the
   device, this rule comes first and that text is out of date.

### Balances by asset, never by blockchain

**The portfolio overview of the DFX Web Wallet shows one row per asset, never a row, group, section or subtotal per
blockchain.** This is binding for every asset and every network family, whatever the position of any feature switch. The
app shows the balances and values as wallet-api answers them by asset; it never sums or groups holdings itself (see
[Where the logic lives](#where-the-logic-lives)). The network is shown where the user acts or checks: in Send, in
Receive, in the details of an asset and in a transaction. The full rule is in the
[README.md](https://github.com/DFXswiss/wallet-api/blob/develop/README.md#balances-by-asset-never-by-blockchain) of
DFXswiss/wallet-api, part "Portfolio", "Balances by asset, never by blockchain".

### Wallet client rule

**The DFX Web Wallet talks to wallet-api only.** This is binding and comes before the other sections of this file.
The rule, decided by the owner on 2026-12-01:

1. The DFX Web Wallet (this app and `@dfx.swiss/wallet`) talks to wallet-api only. The client calls no other service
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
sell flows run against it. The owner's order for the EUR and CHF balances (section 8 of the wallet requirements)
extends it to their orders
(deposit, buy from the balance, sell into the balance, payout; `/wallet/fiat-balance`, `src/screens/fiat-balance.screen.tsx`):
the wallet signs in the same way and opens that page outside the wallet files, which places the order on the DFX API.
The balances themselves come only from wallet-api (`GET /v1/wallet/fiat`). The owner's order of 2026-12-17 extends it,
as narrowly, to the support tickets of the signed-in DFX account (`/wallet/support`, `/wallet/support/new`,
`/wallet/support/ticket`, switch `walletSupport`; of `@dfx.swiss/react` the list, a ticket's messages, a new message
and its attachment through `useSupportChatContext`, a new ticket through `useSupportChat().createIssue`) and to the
first e-mail address of that account (`useUser().updateMail` and `useUser().getUser` to read the account), because
the DFX API takes a ticket only from an account with one: the wallet signs in the same way and
frames those pages, which live
outside the wallet files (`src/components/wallet-support/`, handed to the wallet by `src/components/home/wallet-support.tsx`).
The owner's decision of 2026-12-17 extends it, as narrowly, to the app's
existing KYC flow on the wallet's own page `/wallet/kyc` (switch `walletKyc`): the wallet signs in the same way, and
the flow (`src/screens/kyc.screen.tsx`, framed through `src/components/home/wallet-kyc.tsx` outside the wallet files)
runs on the DFX API.
The owner's decision of 2026-12-30 extends it, as narrowly, to the swap through DFX: only through the same DFX login,
and only to place a swap order at the DFX API; the wallet pays the deposit through wallet-api. The architecture rule of
DFXswiss/wallet-api (`docs/architecture-rule.md`) sets its exact extent.
Nothing else: no other banking, and wallet data (balances, history, prices, fees, the blocklist)
never comes through the DFX API, only from wallet-api. With the same DFX login the wallet may ask
the DFX API for the read-only history credential of the user's DFX account (`POST /v1/historyGrant`) and hand only
that credential to wallet-api (`PUT /v1/wallet/dfx-link`; the owner's order of 2026-12-08, wallet-api's
`docs/architecture-rule.md`); a grant wallet-api did not store is revoked at once (`DELETE /v1/historyGrant/:id`).
The grant happens once, at that existing DFX login, while wallet-api has no link of the wallet (`linkDfxAccountAtLogin` in
`passkey-business.ts`, `sessionHistoryGrant` in `passkey-dfx-account.ts`): no second login and no consent screen of its own.
The wallet never reads the DFX history itself; wallet-api's sync service does.

There is a second named exception, for the hardware wallets and drawn as narrowly: Trezor Connect. It is allowed only
inside the separate device transport module `src/hardware/`, where the Trezor signer of `@dfx.swiss/wallet/hardware`
loads it. Trezor Connect runs every call in Trezor Suite (the desktop app, or Suite Web in a popup), which talks to the
device, and makes its own backend calls for the device flow. Nothing else: the wallet files may not load it, and wallet data (accounts, addresses,
balances, history, prepared payments) still comes only from wallet-api. The signer hands Trezor Connect every previous
transaction of a payment (`refTxs`), so it fetches no wallet data to sign.

A third exception, for the live updates of the DFX Web Wallet (switch `walletLiveUpdates`), is drawn as narrowly and
declared in pull request #2026 for the owner's decision: wallet-api's event route `GET <api>/v1/wallet/events`
(DFXswiss/wallet-api#171) answers server-sent events, which `EventSource` cannot read with the session token in a
header, and `WalletApi` of `@dfx.swiss/core` has no streaming call yet. The one module `src/util/wallet-event-stream.ts`
reads that route with `fetch` and a `ReadableStream`: it takes no URL, reaches only that route of wallet-api, sends only
the wallet session token in the `Authorization` header (never in the URL) and hands the wallet only the names and data
of the events. The wallet files may import only `openWalletEventStream` and `WalletStreamRefused` from it (the test's
allowlist names them). It goes away once `WalletApi` offers the stream.

The Waystone regtest experiment (wallet-api's switch `waystoneRegtest`, DFXswiss/wallet-api#210 and
DFXswiss/packages#376) is no exception: it talks to wallet-api only, and its experimental offline signing demo
(`runWaystoneOfflineDemo`, synthetic keys and assumed values, no Waystone) makes no request at all. The pins
(`@dfx.swiss/wallet` 1.2.0-beta.4, `@dfx.swiss/core` 1.2.0-beta.3, `@dfx.swiss/react` 1.14.0-beta.3) contain
DFXswiss/packages#376, so the one module `src/util/waystone-experiment.ts` imports the class `WaystoneRegtestExperiment`,
the demo and their types from `@dfx.swiss/wallet` by name. It keeps the page out of production (build and page) and
answers "not available in this app version" only where the session's client lacks the calls `waystoneRegtestPrepare`
and `waystoneRegtestVerify`. The wallet files may import only the names of that module that the test's allowlist names;
the module loads nothing but the wallet package, the page's environment, wallet-api's switches and the name of the
build's environment, uses no network global, and hands the experiment only the two wallet-api calls of the session (the
same test checks it). The app takes all of it from `@dfx.swiss/wallet` only: the P2MR logic lives in
`@dfx.swiss/waystone`, which the wallet package depends on; the app never imports that package and does not list it in
its `package.json`. The live regtest wallet of the same page (`WaystoneLiveWallet`, keys made by the package and kept in
the tab's memory until the page is left) is imported the same way and reaches wallet-api only through its five calls `waystoneLiveAddress`, `waystoneLiveFaucet`,
`waystoneLiveAccount`, `waystoneLivePrepare` and `waystoneLiveSubmit`; wallet-api hands its payments to its regtest
node. The live account answer names the mode of the path (`mode`, DFXswiss/wallet-api#211): `isolated`, the regtest
node of the environment with its faucet, or `shared`, the public experimental Waystone network on DEV without a faucet.
The page links a block explorer only for a txid or block hash of 64 hexadecimal characters, and only where wallet-api
names one that fits the mode: `http://127.0.0.1:<port>/` in the isolated mode, exactly `https://waystone.info/` (the
explorer of the experimental Waystone network) in the shared mode, none without a known mode. It renders the faucet
button only in the isolated mode and only where the answer's `faucet.available` is exactly `true` (anything else: no
button and the general note); the shared mode shows the note that test coins on the shared Waystone network come
only from the operator, and a missing or unknown mode shows no faucet and a general note. The section is labelled
"EXPERIMENTAL – no value".

Spark is allowed in the wallet only through wallet-api and its sync service (owner decision of 2026-12-11; it replaces
the earlier rule that Spark is not allowed in the wallet). The app imports no Breez package: the device only signs, every Spark
and Lightning request goes to wallet-api (`/v1/wallet/spark/*`), and only its sync service talks to the Spark
operators and Breez. The wallet reaches no other host but for the device's own requests of scan to pay named below
(owner decisions D1 and D2 of 17.12.). Spark stays behind wallet-api's spark family
(`walletFamilies.spark` of wallet-api). Spark code in the wallet files is not exempt from the check below.

A fourth named exception, the device's own requests of scan to pay, was decided by the owner on 2026-12-17 (D1 and
D2; the second exception of wallet-api's architecture rule and of rule 8 of its REVIEW.md; wallet-api
`docs/spark-scan-to-pay.md`, section 3). D1 is the direct check: once the user has confirmed, the device itself
fetches the invoice from the DFX API, with the host from its own fixed list and the host and link id from the scanned
text, and it signs only when the invoice matches exactly. D2 covers a Lightning address or an LNURL-pay of any host:
the device itself fetches the pay request and the invoice from the scanned host and pays exactly that invoice. For D1,
after the user's yes and before it signs, the device asks the DFX API itself for the
invoice of the scanned payment link and signs only exactly the invoice of the package. `@dfx.swiss/wallet` chooses the URL (its own host list per environment, host and link id from
the scanned text, never from a server answer) and checks the answer; the app only sends that one GET:
`passkey-lnurl-direct.ts` is the only wallet file that may use `fetch` (by its bare name), without cookie, login,
redirect or referrer, with a time and a size limit, and `wallet-client.ts` hands it to the Spark session as
`lnurlDirectCheck`. When the request gets no answer (offline, a server whose CORS does not allow it), nothing is signed
and the send page says so. For a Lightning address or an LNURL-pay of any other server (owner decision D2 of 17.12.,
reversed flow) wallet-api only classifies the scanned text (`resolver` `device`) and asks nothing there: the same
file sends the device's two GETs: the pay request to the server named in the scanned text and, once the user entered
the amount, the invoice request to the callback that pay request names, with only the amount (`sparkLnurl` of `wallet-client.ts`, through
`fetchSparkLnurlPayRequest` and `fetchSparkLnurlInvoice` of the package, which refuses every server that is not a
public name over https on the default port and checks the invoice). Since `@dfx.swiss/wallet` `2.0.0-beta.5`
(DFXswiss/packages#399) that callback may be on the scanned host or on another public host, as LUD-06 allows: Wallet
of Satoshi answers on `walletofsatoshi.com` with a callback on `livingroomofsatoshi.com`; a local host of `loc` is a
callback only on the pay request's own origin. Both servers must allow the request by CORS, else nothing is signed. The send pays exactly that invoice
(`send({ lnurlInvoice })`), and the package signs only a package that pays it.

The device pays the destination that was scanned, not the one wallet-api names. `passkey-scanned-destination.ts` (its
only `@dfx.swiss/wallet` names are `bindSparkScannedDestination`, which reads and compares, and `decodeBolt11` and
`bolt11ExpiresAt`, which read when the scanned invoice runs out; none of them sends anything) binds
wallet-api's destination answer to the scanned text: the package reads the text on the device, and an answer that
names another invoice, Spark or Bitcoin address, pay request or amount is refused with `DESTINATION_NOT_SCANNED`.
The path of a payment and the receiver the page shows (in full) come from the device's read; the send carries the
scanned text, and the package checks it again before anything is created (`scanned` of the Spark send). The
on-chain address and amount of a BIP-21 code are the device's own. The device's GET (`passkey-lnurl-direct.ts`) reads
the answer as a stream and stops at its limit of 64 KiB. A payment taken up again (the unfinished payments, or a payment that
ended open) is bound to the record the package stored on this device when the user started it (`sendRecords` of the
Spark session, the page's one device store in `wallet-client.ts`, per wallet identity), never to wallet-api's row;
a payment this device holds no record of is listed decline-only, with `SPARK_OPEN_UNBOUND` and "Scan the code
again". A payment the device signed a package of is marked in its record before the signature and never signed
again (`spark-send-signed`): the page offers no "Try again" for it, only "Scan the code again" with the warning that
the earlier payment may still complete (`PASSKEY_ERROR_SEND_SIGNED`), and a row the package lists with
`deviceSigned` shows the same warning (`SPARK_OPEN_SIGNED`). The records go at the sign-out, at "Use another passkey"
and when the passkey is blocked (`forgetSparkPayments`), not at the idle lock, and at the latest a week after their
last activity. The merchant confirmation of scan to pay shows only what the device verified: the sats first, then the
fiat amount of the bound invoice text ("Amount in the invoice text") and the host of the scanned code; never the
merchant name, fiat amount or host of wallet-api's offer.

A payment whose amount the scanned code fixes is prepared by itself once per scan, and only with a package that has
`cancelSend`. Leaving the view of a scan in any way (Back, the page header, Home, another page) calls `cancelSend()`
and then `declineSend()`, whatever the page shows and whoever started the payment: the package decides by its own
state, so what waits for the user's yes ends unsigned, and a confirmation that still stands is never ended. When the
confirmation ran out and the wallet asks again, leaving declines that new offer. An older unsigned payment of the same
invoice that the session goes on with ends the same way; left before its offer, it may end up closed or stay open, and
no code tracks which. The view of the unfinished payments has no scan: a payment left there while it is prepared stays,
and Back at its offer declines it.

**Release note: the package versions.** This code needs the `@dfx.swiss/core`, `@dfx.swiss/react` and
`@dfx.swiss/wallet` of DFXswiss/packages#380. `package.json` pins exactly the versions published from the develop
branch of DFXswiss/packages after that pull request was merged: `@dfx.swiss/core` `2.0.0-beta.1`, `@dfx.swiss/react`
`2.0.0-beta.1` and `@dfx.swiss/wallet` `2.0.0-beta.2` (with its dependency `@dfx.swiss/waystone` `0.2.0-beta.4`), whose
`gitHead` is the publish commit `6b57230` directly on the merge `2993317` of DFXswiss/packages#380. Nothing is published
from a feature branch.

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
`BitcoinSend`, `CredentialCache`, `PasskeyCeremonies`, `PasswordWallet`, `WalletApiAuth`, `rpIdFor`,
`walletApiBitcoinNetwork`, `WalletManagement`, `ImportedWallets` for the imported seeds of M-03 part B and
`EmailPasswordWallet` for the e-mail account of wallet-api's feature `emailPasswordLogin`, both on the same `WalletApi`), the device store of a password wallet (`createDefaultKeyValueStore`), the Spark session of the device on that same `WalletApi` and the check of the Spark network wallet-api names
(`SparkDeviceSession`, `sparkNetworkOf`; wallet-api's spark family), the passkey confirmation of its
sends (`sparkSendConfirmer` of `WalletApiAuth`), `passkey-spark.tsx` the screen state of that session
(`useSparkWallet` of `@dfx.swiss/react`), the key ring of the words a reload
kept (`KeyRing`, see [Reload of the DFX Web Wallet](#reload-of-the-dfx-web-wallet)), `passkey-guard.ts` the guards of
the open wallet (`IdleLock`, `TabLock`: a timer, activity and visibility events and a Web Lock of this browser, no
service), the name of the environment the build chose (`FEATURE_ENVIRONMENT`, for the runtime switch-offs of
`passkey-opening.ts`, `passkey-login-start.ts` and `passkey-network-mode.ts` and the settings entry of `walletSupport`
in `passkey-support-switch.ts`, for the hosted test chain of
`passkey-network-mode.ts`, and for the Bitcoin Onchain label of a local chain in `passkey-desk.tsx`), and
`passkey-dfx-account.ts` what the DFX login and its history grant need (`useAuthContext`, `useSessionContext`,
`WalletType`, `useWalletContext`, `useApi`, and for the account of a new wallet `useLoginAddress` and
`AddToAccountRefused`), and, with DFXswiss/app#2665, `passkey-hardware-api.ts` the two checks of a receive address
(`walletReceiveAddress`, which derives the address again and compares it, and `hardwareCanShowAddress`: both compute
only and send nothing). The hardware wallet screens (`passkey-hardware-*`) may also import the named exports of the
device transport module `src/hardware/` (`openDeviceTransport`, `closeDeviceTransport`, `deviceError`,
`DeviceTransportError`, `DEVICE_ERROR_TEXT`, `accountKey`, with DFXswiss/app#2665 `holdsAccount`, and the platform
check of `platform-support.ts`), and the wallet files read a feature switch through `FeatureFlags`. That module is device transport only: its signers open the
browser's connection to a Ledger, Trezor or BitBox02 and read no wallet data; the same test checks that it loads only
the hardware signers of `@dfx.swiss/wallet` (`@dfx.swiss/wallet/hardware` and its subpaths `ledger`, `ledger-ble`,
`trezor`, `bitbox02`, which load their device SDK themselves) and its own files and uses no network global. The Trezor
signer is the named Trezor Connect exception above; its entry in the test's allowlist says so, and the wallet files may
not import it. These per-file names stay in their file: they may not be re-exported (`export { X } from`), and
in the file they may only be called, constructed, have a member read (`new DfxHttpClient(…)`, `useWalletContext()`,
`WalletType.PASSKEY`) or stand right of `instanceof`; any other use (`export { X }`, `const Y = X`, `{ X }`,
`return X`, `X.bind(…)`, `X.prototype`, `Object.values(X)`) fails. `WalletApi` itself may be imported only in
`wallet-client.ts`. Of other npm packages it allows only `react`, `react-router-dom`, `bignumber.js`,
`@dfx.swiss/react-components` and `jsqr` (a pure QR decoding function over camera pixels, used only by
`passkey-qr-decoder.ts`, the one QR reader of the import and the send page, where the browser has no `BarcodeDetector`
that reads QR codes); any other package fails. Type-only imports are free. `import()` and `require` may load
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
what a call looks like it should return. Three corrections after the DFX Web
Wallet moved to wallet-api came from such assumptions (#1709, #1710 and #1714 on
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

<a id="passkey-wallet-permanent-rp-id-and-frozen-derivations"></a>

## DFX Web Wallet: permanent RP ID and frozen derivations

**Both rules below are binding, approved by the owner on 2026-12-11, and every review checks them.** The seed of a PRF
wallet exists nowhere but in the PRF output of its passkey, and that output depends on the RP ID and on every input of
the derivation. Changing either makes every wallet of an environment unreachable, on every device and in every later
client (browser extension, Android, iOS, desktop). The same rules are in the CONTRIBUTING.md of DFXswiss/wallet-api and
DFXswiss/packages. A change of them needs the owner's decision, written into this section.

### The WebAuthn RP ID is permanent

1. The RP IDs are `app.dfx.swiss` (PRD), `stg-app.dfx.swiss` (STG) and `dev-app.dfx.swiss` (DEV) (DFXswiss/packages
   `packages/wallet/src/config/environment.ts:13-27`; DFXswiss/wallet-api `src/config/relying-party.ts:8-13`). This app
   takes them from the package only: `walletEnvForHost` (`src/components/home/wallet/passkey-host.ts:75-90`) maps the
   page host onto an environment and `rpIdFor` (`wallet-client.ts:110-113`) gives its RP ID. They never change. A
   passkey is bound to its RP ID for good, and the seed of a PRF wallet comes from the PRF output of that passkey
   (DFXswiss/packages `packages/wallet/src/derivation/v1.ts:12-48`), so a new RP ID would orphan every passkey and every
   wallet of its environment. `localhost` (a local run, see
   [Local development against STG](#local-development-against-stg)) holds no customer wallet.
2. `dfx.swiss` is never an RP ID, and neither is any other parent of `app.dfx.swiss`: a page may request a ceremony for
   its own host or any registrable parent of it, so with `dfx.swiss` every subdomain of DFX could request the PRF output
   and derive the seed.
3. The domain `app.dfx.swiss` is never given up, let lapse or put to another use. No code of a third party is ever
   hosted under it (no third-party script, widget or page served from it), and no other host that serves code lives
   below it (see [Staging](#staging)). Its host must always be able to serve static files under `/.well-known/` with
   status 200, without a redirect and as `application/json`: later clients prove there that they belong to the RP ID
   (`assetlinks.json` for Android, `apple-app-site-association` for iOS and macOS, `webauthn` for related origins). In
   this app Cloudflare Pages serves a file of `public/` as it is; a path without a file gets the app shell (status 200,
   `text/html`) through the last rule of `public/_redirects` (`/* /index.html 200`), so a missing `assetlinks.json`
   would look like an answer. A path listed in `public/_routes.json` goes through `functions/[[path]].js`, which answers
   404 instead of the app shell. Today only `security.txt` is under `/.well-known/` and listed
   (`src/__tests__/security-txt.test.ts`); a new file under `/.well-known/` comes with its entry in `_routes.json`, an
   entry in `public/_headers` that sets `Content-Type: application/json` where Pages does not derive it from the name
   (`apple-app-site-association` and `webauthn` have no extension), and a test like that one that also checks the
   content type. No change to `_redirects`, `_headers` or the Pages setup may redirect or shadow `/.well-known/`.
4. Later clients join through the same RP ID, never through a new one: a browser extension with a host permission for
   the RP ID's host, an Android app through Digital Asset Links, an iOS or macOS app through Associated Domains, another
   web origin through Related Origin Requests. Each signs in with the same passkey and derives the same seed. A pull
   request that adds a second RP ID for an existing environment is rejected.

### Frozen derivations and formats

5. Version 1 of the following is frozen. Changing an input, a constant, an order or an encoding changes or breaks every
   wallet or every stored secret. The derivations live in `@dfx.swiss/wallet` (DFXswiss/packages); this app only calls
   them and changes none of their inputs:
   - Seed derivation v1 (DFXswiss/packages `packages/wallet/src/derivation/v1.ts:12-24`, `:32-48`, `:75-77`): PRF input
     (`prf.eval.first`) is SHA-256 of the UTF-8 label `dfx.swiss/passkey-seed/prf/v1`; HKDF-SHA-256 over the 32-byte
     PRF output with salt `dfx.swiss/passkey-seed/hkdf/v1` and info `bip39-entropy-128` gives 16 bytes of entropy, 12
     English BIP-39 words, with the empty BIP-39 passphrase; pinned by the known-answer vectors of
     `packages/wallet/src/__tests__/fixtures/derivation-v1.json`.
   - The key of a `passkey-prf` slot of an encrypted secret (DFXswiss/packages
     `packages/wallet/src/encrypted-secret/encrypted-secret.ts:33-36` and `deriveSlotKey`): PRF input
     (`prf.eval.second`) is SHA-256 of `dfx.swiss/encrypted-secret/prf/v1`; HKDF-SHA-256 with salt
     `dfx.swiss/encrypted-secret/kek/v1` and info `passkey-prf|<wallet account id>|<credential id>`.
   - Envelope v1 (DFXswiss/packages `packages/wallet/src/encrypted-secret/encrypted-secret.ts:7-36`, `payloadAad`
     and `slotAad`): a random 256-bit data key, AES-256-GCM with a 12-byte nonce and a 128-bit tag, and these associated
     data of the payload and of a slot:

     ```text
     dfx.swiss/encrypted-secret|v1|payload|<purpose>|<wallet account>|<secret id>
     dfx.swiss/encrypted-secret|v1|slot|<purpose>|<wallet account>|<secret id>|<slot id>|<kind>|<binding>
     ```

     The binding of a `passphrase` slot is its Argon2id parameters as JSON without white space, fields in exactly the
     order `name, version, memoryKiB, iterations, parallelism, salt` (`encrypted-secret.ts:56-64`, `checkPassphraseKdf`,
     `passphraseKdfText`); the password key is Argon2id version 0x13 with one lane over the password in Unicode NFKC
     as UTF-8 (`passphrase.ts:34-49`).

   - The payload of a password wallet's seed (DFXswiss/packages
     `packages/wallet/src/password-wallet/password-wallet.ts:91-129`): the UTF-8 JSON
     `{ t: 'wallet-seed', v: 1, mnemonic, createdAt }`, 12 English words.
   - The derivation paths (DFXswiss/packages `packages/wallet/src/derivation/bitcoin-keys.ts:12-17`, `:44-47`,
     `evm-keys.ts:9-13`, `keyring.ts:99-103`, `spark-keys.ts:10`): Bitcoin BIP-84 `m/84'/0'/0'` on mainnet
     (`m/84'/1'/0'` on testnet4 and regtest) with receive chain 0 and change chain 1; EVM `m/44'/60'/0'/0/i`; the Spark
     identity `m/8797555'/1'/0'`. The wallet exit page ("Open in another app",
     `src/components/home/wallet/passkey-exit.ts`) tells the user the Bitcoin and EVM paths.
6. Every input of a derivation, a key or an associated data is a constant that is the same on every platform, or an
   input of the user (the PRF output, the password) or an id wallet-api stores. Nothing specific to an origin, a host, a
   browser, an operating system, a device or an app build enters it: no origin or RP ID text, user agent, client data,
   authenticator data, credential public key, device id or local setting. This app passes no such value to the package
   as an input of a derivation, and passes no own Argon2id parameters (it builds `PasswordWallet` with the package's
   defaults, `wallet-client.ts:168-174`).
7. A change comes only as a new version beside the old one, in the package, with known-answer vectors of its own; old
   versions stay readable forever. A PRF wallet of v1 stays on v1; moving it would need a new seed and a transfer of its
   coins, which only the owner decides.
8. A new `passphrase` slot asks for at most 256 MiB of Argon2id memory (DFXswiss/packages
   `PASSPHRASE_KDF_NEW_SLOT_MAX_MEMORY_KIB`; DFXswiss/wallet-api `MAX_KDF_MEMORY_KIB`), because phones and browser
   extensions run Argon2id in one JavaScript thread and must unlock what a desktop set up; the defaults are 64 MiB and 3
   passes. Raising the ceiling needs the owner's decision.
9. A pull request that changes anything listed in 5 to 8 other than by a new version beside it is rejected; reviews
   report it as a defect.

## Launch state

A launch is a standalone page load whose URL brings login credentials:
`?session=`, or `?address=` together with `&signature=`. Before React starts,
such a load clears what an earlier visit stored — the session token, the active
wallet, the stored parameters except a non-empty invitation (`invite`, which outlives a
launch while the DFX API has invitation links on and keeps no pending invites, or has not answered yet, and no
session token is stored at all, so that the launch's own sign-in carries it and then ends it; a stored token, also an
expired one, or a switch to another account through the gate ends it together with the key of a pending invite,
whatever the switches say, SEC-275) and the
redirect target — and only then stores
what it brings itself (`src/util/boot-standalone.ts`, `src/util/url-login.ts`).
A load that brings only `redirect-uri` is not a launch: it replaces the stored
redirect target and keeps the session.

- A link never replaces a session of another account without the user's
  confirmation. With such a session, the load clears nothing, removes the
  link's parameters from the URL and asks to keep the current account or to
  switch; switching clears the stored login and loads the link again (SEC-083).
- A malformed or expired `session` never clears an existing session. A link of
  the same account keeps the session it replaced until the API has accepted
  the link: a failed sign-in or a `session` the API answers with 401 restores
  it, and that link is never tried again in the page.
- A visitor without a session is still signed in by a link without a
  question; binding a link to the party that started the login needs the
  backend (SEC-083).

- A redirect target never outlives the launch it came with. A target that
  survives into a later launch hands that launch's order to the wrong wallet
  (#1689).
- A launch signature signs in once, for its launch, and is not kept anywhere.
  It is never sent again: a session that the API rejects, also after an account
  merge, ends with a logout like every other rejected session, and the visitor
  signs in fresh (SEC-084; this replaces the renewal of #1700).
- A wallet login signs the single-use challenge `GET auth/signMessage` returns
  and sends it back unchanged with the signature; only an API that issues no
  challenge gets the static message signed (SEC-084). Two exceptions sign the
  static message and send no challenge: the DFX Web Wallet, until
  `LoginAutoSigner` of `@dfx.swiss/wallet` accepts the challenge, and a
  custodial Lightning address (LNURL, LNDHUB or a Lightning address, not a
  node id LNNID), whose signature the API compares with the one stored at
  sign-up, made over the static message (`signsStaticMessage`).
- The command-line login loads a new challenge at the expiry of the shown one
  and after a failed sign-in, clears the signature field when the text
  changes, and ignores the answer of a superseded sign-message request.
- Test both: a launch after one with a target, and the return after the change
  that invalidates the session.

## The passkey prompt of `/wallet`

Whoever opens `/wallet` (typed address, link, bookmark, installed app, tile or menu entry) and would see the resting
login card gets the passkey prompt at once, without a click on Log in (owner decision of 2026-12-26,
`connect-passkey.tsx` and `passkey-login-start.ts`). No switch belongs to it. Behind the prompt stands the preparing
view with Cancel; the sign-in is the one of Log in, and only this start asks `@dfx.swiss/wallet` to go without a click
(`login(undefined, { withoutUserActivation: true })`). Creating a passkey and confirming a transaction always need one.

- One prompt per opening. An opening is one history entry, kept in the memory of the tab: Cancel, Back and Forward
  return to the same opening and open no second prompt; a reload, a new tab or a new navigation to `/wallet` is an
  opening of its own.
- A dismissed or refused prompt (`NotAllowedError`, `AbortError`, `ceremony-cancelled`, `user-activation-missing`)
  ends on the choice "Do you already have a DFX Web Wallet?" with Log in with existing wallet, Create a new wallet and, where
  offered, Use e-mail and password; its way back is "Back to DFX". A browser does not say whether the visitor dismissed
  the prompt or it refused one without a click, so both end alike. Other errors show their own card, whose Back leads
  to the choice.
- A browser without passkey support gets no error of a start it did not ask for. Where the platform check names it
  (`no-webauthn`, `no-prf`) no start runs, and the notice "This browser has no passkey support" offers Use e-mail and
  password where wallet-api offers it. A browser that reports passkeys but has no authenticator it can use answers the
  request at once with `NotSupportedError` and shows nothing: this start then ends on the choice too. The capabilities
  of the browser cannot tell it beforehand, since a device without a passkey of its own may still take a security key.
- No prompt opens by itself after a lock (inactivity, another tab) or a sign-out of the wallet in this tab, also one
  without a sentence on the card (a DFX logout, Use another passkey, Block passkey; `walletClosedInTab`), while a
  session is restored or the wallet is open, in this tab or another, for an e-mail account of this tab, on a platform
  view (no passkey support, in-app browser, system too old, wrong host), on `/wallet/new` and the pages below
  `/wallet`, and for a page that came with an invitation. A background tab waits until it is visible.
- The login card shows in those cases, after Use another passkey and Block passkey, and when a passkey did not unlock
  the wallet, with Log in or Unlock and no "Create a new wallet"; a new wallet starts on the choice, on the error card
  or on `/wallet/new`.

`src/__tests__/connect-passkey.test.tsx` tests each case, `e2e/passkey-login.spec.ts` opens `/wallet` directly.

## The passkey sign-in to DFX (`/login/passkey`)

`/login/passkey` signs in to the DFX account with a passkey, beside `/login/mail` and `/login/wallet` (order of
2026-12-26, which replaces the order of 2026-12-17 for the click on the tile). It has no switch.

- **Entries.** The Passkey tile of `/login` opens it and never `/wallet`. With a fresh sign-in target of
  `LOGIN_RETURN_PATHS` (`src/util/login-return.ts`) DFX Web Wallet of a wallet selection opens it too; without one that
  tile, like the home tile, the menu entry and a link, opens `/wallet`. A typed address, a reload and a bookmark open the
  page itself.
- **Prompt.** It opens by itself, once per opening, the same way as on `/wallet` (`loginStart` of `connect-passkey.tsx`;
  there is no second start). Unlike `/wallet` it opens also after a lock or a sign-out of this tab and with an
  invitation, since the page was opened for the passkey sign-in. A wallet already open in this tab, or kept for a reload,
  signs in without a prompt. An e-mail account of this tab gets its e-mail step first; "Use a passkey instead" there
  opens the prompt.
- **After the passkey.** The page shows no wallet, only the DFX sign-in with the wallet's login address
  (`passkey-login-account.tsx`). Over the DFX session of another account it asks first
  ([The account of a new wallet](#the-account-of-a-new-wallet)). Then the tab goes on where every
  login leads: the page that sent the visitor to sign in, else `/buy` (`passkeyLoginTarget`). An expired target counts as none,
  also one that expires while the page asks or signs in. Like the DFX login of the open wallet it links the DFX account
  to the wallet once (`linkAfterDfxLogin` of `passkey-login-link.ts`), without holding up the way on.
- **Staying on the page.** A dismissed or refused prompt and Cancel end on the choice "Do you already have a DFX Web
  Wallet?", other failures on their card with Try again. The arrow of the app header, at the top left of every view, leads to
  `/login`; the sign-in target stays. No step of the page draws a second arrow in its card.
- **Not offered.** In a frame of another site the page shows the note that the passkey sign-in does not open there, with a
  link to `/login/passkey` in its own tab; with an integrator's `redirect-uri` it shows the other ways to sign in.

## The account of a new wallet

Every DFX sign-in of the wallet over the live DFX session of another account asks first. By default the question is
"Switch your DFX login?": Continue opens the wallet's own account without that session. The customer chooses the account
instead ("Which DFX account should this wallet use?", `passkey-account-choice-sheet.tsx`) when all of this holds:

- `GET /v2/user` answers the literal `capabilities.canAddLoginAddress: true` for the open session
  (`src/util/login-address.util.ts`). While the SDK still loads that user, the wallet waits and shows its busy state
  (`accountLoaded`); it sends no request of its own and sets no timer. A missing or malformed field, a failed load or a
  session another tab stored, whose user this tab never loads, means the default question. The app checks no role.
- The DFX API does not know the wallet's login address: `POST /v1/auth/addressStatus` with the login text signed on the
  device (`isAddressKnown`, `src/hooks/login-address.hook.ts`), sent by the bridge `src/hooks/sign-in-challenge.hook.ts`
  with the SDK's `addressStatus` (`useAuth` of `@dfx.swiss/react`). It goes without the session, opens none and runs
  only when the first condition holds. When it fails, the sign-in fails with Try again; it never goes on into a
  separate account.
- It is no renewal after an account merge and no invitation is due.

Neither option is preselected, and the open account is named only masked, whatever the length and form of its mail or
login address (`accountHint`): never in full, because the device may be shared. "Open a separate account" is the default
sign-in. "Add to this account" sends `POST /v1/auth` with the token and the `accountId` the customer saw
(`addToAccount` in `src/hooks/sign-in-challenge.hook.ts`, over the SDK's `authenticate`), only while that session is
still the open one, never repeated without it, and accepts only a session of that account. When it is refused, nothing
else is sent: the wallet says why and asks again as things stand then. An account the DFX API refused is not offered
again for that session.

After an add that failed for any reason, a wallet DFX still does not know opens a separate account only after a click
that names it ("Open a separate account" with the reason, `passkey-separate-account-sheet.tsx`), also when no session is
left and at a later action or Try again. A failure that says nothing about the account (no connection, a rate limit, 409
`ACCOUNT_UPDATE_IN_PROGRESS`) offers the same account again while its session is open. Only the memory of the page load holds this, until the wallet signed in or the customer
cancelled. `passkey-account-question.ts` decides what the desk and `/login/passkey` ask.

`src/__tests__/passkey-replace-session.test.tsx` and `src/__tests__/passkey-login-account.test.tsx` test each case,
`e2e-stack/specs/wallet-entry-points.spec.ts` follows the position of the DFX API (`followAccountChoice`).

## The wallet is a product of its own

`/wallet` and every path below it lead nowhere into the main app (owner decision of 2026-12-10). On these paths the
app shows no header, logo link or menu of the main app (`isWalletArea` in `passkey-wallet-routes.ts`, used by
`src/components/layout.tsx`), the error page offers "Back to wallet" instead of Support, Cancel of a running passkey
ceremony starts the DFX Web Wallet over instead of showing the home grid (so Cancel shows there only while a ceremony
runs, not on a screen that would only show itself again), the Back of a sign-in card returns in place to the view the
sign-in rests on, the login card or, after a prompt `/wallet` opened by itself, the choice (see
[Navigation: the way back](#navigation-the-way-back)), and the logo of the wallet card links to `/wallet`.
`src/__tests__/wallet-no-main-app-links.test.ts` reads every wallet UI file and fails on a link or navigation that may
leave `/wallet`. Its `ALLOWED_EXITS` names each remaining exit with its reason: the Buy and Sell hand-off to `/buy`
and `/sell`, only while the switch `walletTradePages` is off (with it on, the tiles open the wallet's own pages
`/wallet/buy` and `/wallet/sell`), and other sites the check cannot read from a variable: the block explorer, the
exit guide on docs.dfx.swiss of "Open in another app", the DFX FAQ on docs.dfx.swiss of the settings'
FAQ row and of the support list, an attachment of a support message as a `blob:` URL of the page, the regtest block explorer that wallet-api names on `http://127.0.0.1:<port>/` for the live regtest
wallet of the Waystone experiment (switch `waystoneRegtest`, never in production) and the `https://waystone.info/`
explorer of the experimental Waystone network, which wallet-api names in its shared mode on DEV for the same wallet;
and "Back to DFX", the way back at the top left of the views of the wallet's sign-in that would otherwise
have no way out of `/wallet` at all (the platform check, a browser without passkey support, an in-app browser, an
operating system too old, a host that is not the passkey host, the login card with its notices: signed out,
revoked, locked, and the choice where it stands in the login card's place), which opens the root of the main app, which follows `rootLoginRedirect` (no page the customer
cannot get out of: a decision of
2026-12-15 under the owner's mandate, reversible by the owner). The screens after the login card (another tab that
holds the wallet, the choice after a dismissed passkey prompt, the unknown passkey and the error card) follow the
navigation rule of the sign-in instead (decision of 2026-12-15 under the owner's mandate, reversible by the owner): their Back at the top left returns in place (no new start of the wallet) to the login card, or to the choice after a prompt `/wallet` opened by itself, whose "Back
to DFX" then leads out, so every view has a way out in at most two steps. A running passkey ceremony keeps its Cancel, the welcome
and password steps their Back, and the open wallet has no way into the main app. With an integrator's return (`redirect-uri`) the app
offers no entry into the wallet at all (home Wallet tile, menu entry Wallet, DFX Web Wallet of the wallet selection,
passkey tile of `/login`), since the wallet never returns there. A `/wallet` link typed by hand with a `redirect-uri`
still opens the wallet, and its "Back to DFX" keeps the partner's return of that visit, so `/` then shows the way
back to the partner. `/login/passkey` is a page of the main app and no wallet page: after its DFX sign-in the tab goes
on where every login leads (`passkey-login-account.tsx`, see
[The passkey sign-in to DFX](#the-passkey-sign-in-to-dfx-loginpasskey)). The wallet on its own pages (`/wallet`) never
takes that exit, also while a sign-in target waits. A new exit into the main app needs the owner's decision.

The buy and sell forms on `/wallet/buy` and `/wallet/sell` are the app's own forms (`src/screens/buy.screen.tsx`,
`src/screens/sell.screen.tsx`, framed through `src/components/home/wallet-trade.tsx`), outside the wallet folder this
check reads. They keep the links of those forms into the app, a declared exception (pull request #1879, open for the
owner's decision whether the wallet gets entries of its own): the KYC steps and the support issue of a quote error
(`src/components/quote-error-hint.tsx`), "I am already verified with DFX" (`/link`), the sign-in after an expired
session (`/login`), the personal IBAN of a buy (`/buy/personal-iban`), missing personal data of a sell (`/profile`),
and the support issue and `/connect` of adding a bank account (`src/components/payment/add-bank-account.tsx`).
With the switch `walletBuyFlow` on, `/wallet/buy` shows the wallet's own bank purchase instead
(`src/components/home/wallet-buy/`, also outside the wallet folder). It keeps none of these exceptions:
verification, a limit, missing data and the restrictions of the account are explained in a notice of
its own without a button, and the main button stays off; the notices of the personal IBAN keep their choice on the page
("Continue without personal IBAN"). None of them opens a page of the app: the page opens neither
the KYC steps, `/profile` nor a support issue; a refused DFX login locks the wallet, which signs in again, instead of `/login`.
It decides no KYC level itself: the Bank Frick choice and the notice of the name screening come from the capabilities
of `GET /v2/user` (`canRequestPersonalIban`, `screeningNoticeRequired`; a missing value means no Bank Frick choice and
no notice; both under one deadline bound to the running session, after which neither counts for it, also when the
user answers later). It asks Bank Frick only for the currencies where `GET /v1/fiat` reports `personalIbanAvailable`,
as on the buy page (`personalIbanCurrencies`; REVIEW.md, "The app holds no authority"). A refused quote and a confirmation are read by their status and the typed code of the API
(`KycRequired`, `EmailRequired`, `RecommendationRequired`, `PaymentMethodNotAllowed`;
`TRANSACTION_REQUEST_ALREADY_CONFIRMED`, `TRANSACTIONS_PAUSED`), never by their text; any other refusal shows the API's
message as it came, except where DFX could not be reached (no answer, status 0, or a server fault of 500 and above): the
page then says so in its own words ("DFX could not be reached", "Your wallet is fine. Try again in a moment.").
When the API refuses a quote that asked for a personal IBAN (400 to 499 except 401, with any code
or none), the wallet buy asks once again without a personal IBAN and shows a general hint that the payment details show
the IBAN DFX offers instead, as long as that answer is no personal IBAN (`isPersonalIban`
not `true`); a refusal of that second request reads as above, so it falls back only once. Only `isPersonalIban: true`
makes a quote without remittance info payable. The transfer shows only the payment targets the API answers (the IBAN of the quote, the
collection account the quote names next to a personal IBAN, and the other provider's quote): "Show collection IBAN"
shows that account with the same remittance info, a second click leads back, and the choice stays over Back and
Continue to transfer; it offers no collection IBAN of its own (REVIEW.md, "The app holds no authority").
A buy at DFX is not binding: a buy that gets no transfer drops out after the API's waiting days (7,
`txRequestWaitingExpiryDays`). So no text of the wallet buy calls a step or the confirmation binding or "not binding
yet": no sentence under "Continue to transfer", "I have transferred" or "Check again".
With the switch `walletSellFlow` on, `/wallet/sell` shows the wallet's own bank sale instead
(`src/components/home/wallet-sell/`, also outside the wallet folder). It keeps none of these exceptions either (owner
decision of 2026-12-17): verification, a limit, missing data and the restrictions of the account show a notice without
a button, by the quote's own code and never by a KYC level, and the button of the step stays off; a refused DFX login
shows "Back to wallet", and the wallet signs in again; "Add bank account" opens a dialog on the page with the IBAN
form (`AddBankAccount` with `withoutExits`), whose refusals of a multi-account IBAN and of an account without a wallet
name their cause without the link to the support issue or to `/connect`. A refusal that is no coded reason shows the
API's message as it came, except where DFX could not be reached, as for the wallet buy.
The same decision keeps the fees out of the line under the exchange rate (only the opened details list them, with their
total) and shows the recipient of the transfer in five lines that are copied one by one (recipient, address, postal
code, city, country; a line without a value is left out).

The support of the wallet has pages of its own (owner decision of 2026-12-17, switch `walletSupport`): Settings ›
Support › "Contact support" opens `/wallet/support` with a new ticket, the DFX FAQ on docs.dfx.swiss and the tickets of
the wallet's DFX account; `/wallet/support/new` creates a ticket (with the first e-mail address of the account on the
same page when it has none) and `/wallet/support/ticket` is its chat. No link of these pages leads into the main app.
They live outside the wallet folder (`src/components/wallet-support/`), and `wallet-no-main-app-links.test.ts` reads
them as well: their only declared exits are the FAQ on docs.dfx.swiss and an attachment, which a click saves from a `blob:` URL of
the page. The chosen ticket and the draft of a message live only in the memory of the page, never in the URL, the
history state or a store of the device; `/wallet/support/ticket` opened without one (a reload, a link) gives way to
`/wallet/support`. The mail the DFX API sends when the support answers still links the chat of the main app
(`/support/chat/<uid>`); a link into the wallet needs a change of the DFX API (see the pull request of these pages).

Whether the wallet gets entries of its own is decided for KYC (the owner's decision of 2026-12-17: the wallet's buy and
sell flows have no exits into the main app, and identity verification, the confirmation mail included, happens inside
the wallet): `/wallet/kyc` (switch `walletKyc`) frames the app's KYC flow in its `wallet` mode, and that mode leads
nowhere into the main app. Where the flow on `/kyc` leaves the page, the wallet page stays in place: the sign-in guard
to `/login`, the KYC code and wallet address of the URL or of sessionStorage with their prompts (another account's link,
"sign out and connect that wallet"), the partner return `kyc-redirect`, the two-factor page `/2fa` (the same screen in
place, with the mail code; a hint without a way out for an authenticator app, the factor of staff accounts), the hand-over of a merged account to `?code=` (the wallet's DFX session ends; that DFX logout locks the
passkey wallet, the customer opens it again with the passkey, and the wallet then signs in again with its own address), the limit request `/support/issue` after the last step (none; Continue returns to the wallet
page instead), and the link of the change notice of the financial data to `/support/issue` (plain text instead). The
links to other sites stay: the terms and conditions of the financial data, the document templates of the file steps,
and the identification provider inside the page. The confirmation mail of an account merge returns to the wallet page
(`return-url`, sent as `redirectUri` with the contact data); its link opens `/account-merge`, the confirmation page of
the app that every merge mail opens. The hint of the buy and sell pages links to `/wallet/kyc` in their own pull
requests once this page is merged.

## Password wallets are equal to PRF wallets

**A password wallet is a full DFX Web Wallet.** This is binding, decided by the owner on 2026-12-11, and every review
checks it: a password-protected wallet is equal in every respect to a passkey wallet. The two differ only in what
signs: the PRF module, which unlocks the key material, where the passkey has PRF, and the password where it has none.
The same rule is in the CONTRIBUTING.md of DFXswiss/wallet-api and DFXswiss/packages (`@dfx.swiss/wallet`).

1. An account of the DFX Web Wallet keeps its seed in one of two ways (wallet-api `seedProtection`): `prf`, derived from
   the PRF output of the passkey, or `password`, a ciphertext opened with the personal password (switch
   `passwordWallet`). The two differ in one thing only: the factor that unlocks the secrets. Every feature, screen,
   route, settings entry and capability of the wallet is there for both alike, behind the same switch.
2. Where a feature needs a key to encrypt, open or sign (the wallet seed, imported seeds, imported private keys, every
   later secret), the key derived from the password (`PasswordWallet.slotKey()`, a `passphrase` slot) takes the role
   that the PRF slot key (a `passkey-prf` slot) has for an account with PRF. Where a PRF account confirms with its
   passkey, a password account enters its password, as the recovery words already do. When the key a feature needs is
   not in memory (for example after "Keep the wallet unlocked on this device", which keeps no password key), the
   feature asks for the factor; it does not disappear.
3. In this app, each way to open a password wallet carries what its PRF counterpart carries: a session the password
   opens (`openWithPassword` and `openFromDevice` in `wallet-client.ts`) carries everything a session of a PRF sign-in
   (`open()`) carries, the further wallets (`wallets`) included, and a restored password session (`passkey-reload.ts`)
   carries what a restored PRF session carries. `open.password` decides only which factor a screen asks for and shows
   the screens of the password itself; it never hides another feature. Texts of a feature name the factor of the
   account: a password account never reads that its passkey cannot do something.
4. A violation is anything that leaves a password account with less than a PRF account: a feature, screen, route,
   menu or settings entry that depends on PRF, on the slot key, on the login state `unlocked`, on
   `seedProtection === 'prf'` or on a `passkey-prf` slot without the same path for a password account; a feature
   hidden, disabled or refused for a password account, also through an error that names PRF; and a step where a
   password account has to enter its factor while a PRF account does not need its own.
5. Allowed differences are only those of the factor itself: registering as a password account, setting, entering and
   changing the password, "Keep the wallet unlocked on this device", and the password field where a PRF account sees
   the passkey prompt. Any other difference needs a decision of the owner, written into this section.

   Every transaction is confirmed with the passkey; for a passkey without PRF the passkey alone is enough. So the
   passkey confirmation of a transaction
   (wallet-api's switch `transactionPasskeyConfirmation`, `passkey-transaction-gate.ts`) is the same passkey ceremony for a password account as
   for a PRF account: a password account does not enter its password for it while the wallet is open. This differs from
   item 2 ("Where a PRF account confirms with its passkey, a password account enters its password") for this
   confirmation only; the ceremony opens no secret and uses no PRF output (any PRF output an authenticator returns is
   wiped at once and never sent), and a password account's texts name its passkey because the passkey is the factor
   here.

   Decision of the owner of 2026-12-15 for e-mail accounts: an account of an e-mail address and a password has no
   passkey, so it confirms a transaction with its wallet password where a passkey account uses the passkey ceremony
   above, and its settings show no passkey entries (no passkey status, "Use another passkey" or Block passkey). See
   [E-mail and password account](#e-mail-and-password-account-wallet-api-feature-emailpasswordlogin).

6. A pull request that adds or changes a wallet feature states in its body how a password account gets it, or that the
   feature needs no key and no login state. Its tests run the feature with a PRF session and with a password session.
   A screen that differs between the two (a password field instead of a passkey prompt) has a baseline for each (see
   [DFX Web Wallet coverage](#dfx-web-wallet-coverage)).
7. Reviews report every violation as a defect, also one that a change only keeps or copies. The violations that existed
   when this rule was written are listed in pull request #1906. They are fixed in pull requests of their own, and the
   sections of this file that describe them ([Reload of the DFX Web Wallet](#reload-of-the-dfx-web-wallet)) describe
   today's state, not an exception. No new one may be added; a pull request that changes such a place brings it in
   line or declares the deviation (see [Deviating from these guidelines](#deviating-from-these-guidelines)).

## E-mail and password account (wallet-api feature `emailPasswordLogin`)

The wallet of an e-mail address and a password, without a passkey (DFXswiss/app#2065 on DFXswiss/wallet-api#183 and
DFXswiss/packages#356), is a wallet-api feature, and this app has no switch of its own for it
([A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#feature-switches)). The app reads wallet-api's effective state from `features.emailPasswordLogin` of the public
`GET /v1/wallet/config` (`isLoadedWalletFeatureEnabled` in `src/components/home/wallet/passkey-wallet-features.ts`,
which answers through `isWalletFeatureEnabled` from the config it loads once per page and keeps in the tab's memory,
since the sign-in screens have no config of their own); wallet-api reports it true only while its e-mail routes work. It builds
on the app's password wallet (switch `passwordWallet`), because an e-mail account is a password account.

- While wallet-api offers it: the passkey login of `/wallet` and the welcome step offer "Use e-mail and password",
  which opens a login step (address, password) and a create step (address, password, repeat, wallet name). The wallet
  package (`EmailPasswordWallet`) derives the login proof and the seed's password key on the device and sends only the
  proof to `POST /v1/wallet/email/prelogin`, `/register` and `/login`; the session that opens is a password wallet's
  session. Lock, idle lock and Sign out show the login step again, a reload keeps the wallet as it keeps a password
  wallet (the reload entry is unchanged; wallet-api listing no passkey for the session, while it lists revoked ones
  too, names the account), and the settings of such an account show "Change password" through
  `POST /v1/wallet/email/password` and Sign out, without the passkey status, "Use another passkey" and Block passkey.
  The device keeps neither the address nor the password.
- Payment confirmation (wallet-api#176, packages#358, packages#356): where a passkey account confirms a payment with
  its passkey, an e-mail account has none (`transactionConfirmation` and `deviceConfirmation` of `@dfx.swiss/wallet`
  answer `credential-required`). So wherever the transaction gate of DFXswiss/app#2035 asks a passkey session for its
  passkey (a send from the desk or an imported wallet, a sale, the replacement that cancels a payment, the speed-up of
  an outgoing or an incoming payment: every
  `BitcoinSend` of `wallet-client.ts`), an e-mail session gets the password gate instead (owner decision of
  2026-12-15): `transactionGate` gives it `emailTransactionGate`, and it never reaches the passkey ceremony. That gate
  reads wallet-api's feature `transactionPasskeyConfirmation` for each payment from the same state as the passkey gate
  (`transactionConfirmationOn` of `passkey-transaction-gate.ts`: the last config this tab saw for the session, else
  `GET /v1/wallet/config`) and answers no confirmation while it is off, so the payment goes out as before, without a
  prompt. While the state cannot be read it fails closed: "The payment cannot be confirmed right now. Nothing was sent.
  Please try again in a moment.", the payment is released, and the next payment reads the config again; a refusal that
  says the feature is off now forgets the kept state, as for the passkey gate. An e-mail user never reads "confirm
  with your passkey" (owner decision of 2026-12-15): every failure of the e-mail gate and every refused submit of an
  e-mail session is marked (`markPasswordConfirmation` of `passkey-error-text.ts`, put on by `emailTransactionGate` and
  `gatedSend`), and a marked error whose code's text speaks of the passkey (the package's `confirmation-mismatch`,
  `confirmation-required`, `confirmation-unavailable`, `confirmation-failed`, `credential-required`, wallet-api's
  `TransactionConfirmationRequired` and `TransactionConfirmationInvalid`) shows "The payment could not be confirmed.
  Nothing was sent. Please try again.", which also replaces wallet-api's own sentence of such a refusal. The codes
  stay, so the retry of a kept payment and the state of the switch work as for a passkey session, and a passkey
  session keeps the sentences of the section above. While the
  feature is on it confirms through `emailPasswordConfirmer` of `@dfx.swiss/wallet`
  (packages#356, from `1.1.0-beta.2`) with the session's password wallet: the gate begins the confirmation (`confirm/begin`), asks
  the wallet password through the prompt (`src/components/home/wallet/passkey-confirm-password.tsx`, request in
  `passkey-confirm-request.ts`; mounted once by `App.tsx` through `passkey-confirm-host.tsx`, so a sale from `/sell`
  asks through it as well as a send from the wallet, and it loads only once a request is open), checks it against the seed's password slot on the device, signs the challenge with an
  Ed25519 key it derives from the password and answers `{ challengeId, signature }`. The package asks once per run: a
  wrong password (`slot-auth-failed`) rejects the run with nothing signed, and the wallet client runs it again with a
  new challenge and the refusal on the prompt. Closing the prompt (X, Escape, a click beside it), a lock, a sign-out or
  another sign-in (a subscription on the open session, `cancelConfirmationOnSessionEnd`) cancels it, and the gate's rejection releases the prepared payment, nothing signed. On 409 `ConfirmationKeyMissing`
  (`isConfirmationKeyMissing` of `@dfx.swiss/core`) the wallet client asks for the password (and the address when the
  tab knows none, again after 401 `EmailLoginFailed`), signs the account in again, which sends the key, ends that
  extra session at once and confirms once more with that password, once per payment; a sign-in into another account
  than the open one ends as well and is asked again as a wrong address or password (`wallet-client.ts`,
  `emailConfirmation`). The passkey confirmation of DFXswiss/app#2035 asks only for payments, so the package's
  `confirmWithPassword` (for a confirmation that is not a payment) has no place in the wallet yet. The passkey on every
  opening (DFXswiss/app#2033, switch `walletPasskeyOnOpen`) asks no passkey of an e-mail account either: it opens through
  its e-mail login step (see "E-mail accounts" in [Passkey on every opening](#passkey-on-every-opening)).
- Before the config is in, when it fails or does not name the feature, and while the feature or the app's
  `passwordWallet` is off: nothing of it shows, the wallet client builds no e-mail account and no request goes to the
  e-mail routes. A failed load of the config is tried again while a screen reads it (after 1, 2, 4, 8, 16 and then
  every 30 seconds, and at once when the browser is online again), so a mounted screen shows the feature once
  wallet-api answers; a call of the wallet client loads a config that is not in yet before it refuses.
- Tests: `src/__tests__/passkey-wallet-features.test.ts` (the config and its retry),
  `src/__tests__/passkey-confirm-host.test.tsx` (the prompt in App, cancelled by a lock), `src/__tests__/passkey-email.test.tsx`,
  `src/__tests__/connect-passkey-email.test.tsx` and `src/__tests__/wallet-client-email.test.ts` (both states of the
  feature through the config answer), `src/__tests__/passkey-reload.test.ts`, `src/__tests__/passkey-email-screens.test.tsx`
  and `src/__tests__/passkey-desk.test.tsx` (the screens of such an account), `e2e/passkey-email.spec.ts` (the steps
  with answers of its own, the config included) and `e2e-stack/specs/passkey-email.spec.ts` (the account against
  wallet-api of DEV's profile; the spec follows the app's `passwordWallet` and that wallet-api's `emailPasswordLogin` and,
  while either is off, proves that the login offers no e-mail account).

## Installable app

The wallet is installable as an app (Add to Home Screen, Install app). `/wallet` and its subpages are served from
`wallet.html` with `public/wallet-manifest.json` (start URL `/wallet`, `display: standalone`, white theme and
background like the wallet page, icons of 192 and 512 pixels and a maskable one), and with the tags Safari on iOS
reads when the page is added to the home screen (`scripts/wallet-html.js`: open without the browser bar, default status
bar, name "DFX Web Wallet"). Every page uses the opaque `public/icons/apple-touch-icon.png`, because iOS fills a transparent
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
  split file no page loaded yet fails to open until the network is back. Offline, the start page does not wait for
  the languages of the DFX API, and the app's own loads of the start (languages, countries, info banner,
  `src/hooks/retried-load.hook.ts`) run again by themselves once the browser is online, without a reload. The next start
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

With the switch off (its value per environment is in `src/config/features/`), a page registers nothing and keeps its viewport, and the worker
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

The full-stack harness tests this in a browser: `e2e-stack/specs/pwa-shell.spec.ts` (install, offline start and
viewport, on the harness's nginx), `e2e-stack/specs/pwa-update.spec.ts` (the update from one build to the next, a
next build whose worker cannot keep its shell, and the removal of the worker by a build with the switch off) and
`e2e-stack/specs/pwa-main-app.spec.ts` (the main app, its sign-in and sign-out, a frame and the installed wallet app
under the worker). The last two run on `frontend-pages`, which serves the builds with `public/_headers`,
`public/_redirects`, `public/_routes.json` and `functions/` (`e2e-stack/README.md`; what that runtime does not prove is
in `docs/test-architecture.md`).

## Compliance AML UI

Manual `amlCheck = Pass` is **Admin-only**. The Compliance UI hides Pass for non-Admin roles
(`canManuallySetAmlPass`); the API is the source of truth and rejects Pass fail-closed for
Compliance and lower. Prefer Fail or Reset so the automatic AML pipeline can re-decide.
`canManuallySetAmlPass` is a capability the API returns for the session; the app reads it and decides no role itself
([The app holds no authority](#the-app-holds-no-authority)).

## Staff screens

- **No role checks.** A staff page, menu link or action is shown from what the API returns, never
  from the session's role: the staff capabilities of `GET /v2/user` (pages, menu links and the
  actions of the session) and the permissions of `GET /v1/support/:id` (the actions on that
  account), read through `src/util/staff-action-capability.util.ts`, which fails closed. The API
  decides every role there, SuperAdmin included, by the same guard as the endpoint the page or
  action uses. A new staff action without such a field states in its pull request what the API must
  return (see [Where the logic lives](#where-the-logic-lives)). This is the rule of
  [The app holds no authority](#the-app-holds-no-authority) for staff screens.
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

### RealUnit staff access comes from the API

Who opens the RealUnit staff dashboard (`/realunit`), which section tabs and menu entry a session sees, where the staff
sign-in lands and who confirms a payment, awards a manual prize or manages the transfer cost limits is decided by the
API alone. The API returns it in the capabilities of every `GET /v2/user` answer (DFXswiss/backend
`src/shared/auth/realunit-staff-capabilities.ts`, computed with the same predicates as the guards of its routes,
including its switches `realUnitStaffDashboard` and `realUnitStaffRoleAccess` and the staff KYC clearance):
`realUnitStaffDashboard` and `realUnitQuotes` (`{ available, missingPrerequisite? }`), `canConfirmRealUnitPayment`,
`canGrantRealUnitManualPrize` and `canManageRealUnitTransferCostLimits`. This app keeps no role list, switch or
prerequisite of its own for it.

- `src/util/realunit-capability.util.ts` reads the five fields; a missing or malformed value (an older API) grants
  nothing. `src/hooks/realunit-access.hook.ts` adds the state of the load: `loading` until the user of this very
  session has answered (`isSettled` of `SessionUserProvider`, so no answer of an earlier session decides), `loggedOut`,
  `ready`; a failed load is `ready` with nothing granted.
- Every `/realunit` route renders through `RealunitAccessGate` in its layout `RealunitWorkspace`
  (`src/components/realunit/workspace.tsx`, area `dashboard`, or `quotes` for the pending transactions under
  `/realunit/quotes`): a spinner while loading, the screen once granted, `/staff-kyc-required` when only the staff
  KYC clearance is missing (`missingPrerequisite: StaffKyc`), else the root (`/`) without remembering the page. The
  menu entry shows a granted dashboard and one held back only by that clearance; the tabs, the payment confirmation
  and the manual prize show only what is granted, and the treasury shows the transfer cost limits as "Not available",
  without a request for them, while they are not. The staff sign-in (`/hardware-key`) keeps the staff areas of the DFX
  roles (`STAFF_HOME`) and lands on `/realunit` only when the proven session's capabilities say so.
- The API's routes stay the authority: a screen shown by mistake still meets the route's 403. Since the app renders
  what the API grants, a session the API admits on these routes (also SuperAdmin) sees the dashboard.
- Rollout: no order between app and API (see [No app pull request waits for the
  backend](#no-app-pull-request-waits-for-the-backend)). In front of an API without these fields the reader grants
  nothing, as for any missing signal.
- Tests: `src/__tests__/realunit-access.test.tsx` (reader, hook and gate: loading, missing, stale, denied, prerequisite,
  granted), `session-user.context.test.tsx` (`isSettled`), `realunit-section-nav.test.tsx`, `navigation.test.tsx`,
  `hardware-key-screen.test.tsx`, `realunit-quote-detail.screen.test.tsx`, `realunit-referral-detail.screen.test.tsx`
  and `transfer-cost-limit-panel.test.tsx`. The full-stack cases in `e2e-stack/specs/realunit.spec.ts` and
  `e2e-stack/specs/hardware-key.spec.ts` run on the real answers of the e2e API, which grants the RealUnit role its
  areas; what that leaves unproven is listed in `docs/test-architecture.md`.

## Every page and every API call within its maximum response time

The rule is in the A38 method, [Response times](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#response-times).
In this repository it covers every page as well as every API call of app.dfx.swiss, and the noise of a runner is never
an excuse. The decision record is `docs/response-time-rule.md` (a path, not a link, for
the handbook build), the maxima of the calls and the measured figures are in `docs/response-time-inventory.md`.

- **Every endpoint has its own maximum.** The default is 500 ms, for a page, a call and a database statement; a
  statement behind an endpoint with a higher maximum may take as long as that endpoint. Every single request stays
  within the maximum of its endpoint; no average, no percentile, no timeout and no error answer makes up for one above
  it.
- **A higher maximum has a reason.** It stands with the maximum, in the same row, and names what the endpoint does that
  needs the time: a held wait, or a wait for a chain confirmation, each with a bound of its own. That it is slow today
  is no reason. That the answer is a whole file is none by itself, and an event stream is judged by its opening. The
  [hard rule on events](#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based) requires the open event
  stream of wallet-api; its response time is bound as the response-time rule of this repository defines it: 500 ms to
  the first event, by the measure wallet-api defines. The maximum of a page is in `docs/response-times.csv`. That of a
  call is defined, with its reason, in the list of the repository that serves it (its `docs/response-times.csv`; for a
  call of DFXswiss/backend no measurement can reach, its line in `scripts/response-times/requests.jsonl` there), and
  `docs/response-time-inventory.md` copies it; a difference is a defect of the copy.
- **Every API call within its maximum.** The calls are the requests this app sends to `api.dfx.swiss`, measured end to
  end at front-api, the server that receives them: from the request line and headers received to the last byte of the
  answer handed to the transport, every wait included, also the forwarding to the DFX backend or wallet-api and their
  work.
- **Every page within its maximum.** A signed-in visitor who opens a page inside the app sees its content within that
  time of the navigation, measured in the full-stack harness. A request a page waits for has the maximum of its own
  endpoint, the requests a page waits for run side by side, and the code a page needs is requested beside its data.
- **A violation is a product defect.** That one in this repository is documented and holds no merge says the method.
  A task that measures a violation documents it with its figures and its cause in the known violations of
  `docs/response-time-inventory.md` and reports it, as the section "A task opens only the pull requests of its job"
  says; it does not rebuild that call or page. The repair starts only when it is ordered, and is then a pull request of
  its own with the figures before and after (a figure only a held heavy run can deliver may be missing under the
  provisional point below; every figure a permitted run can deliver is supplied). A violation of a call or a page is
  never hidden, never excused, never explained with the noise of a test machine and never answered with a higher maximum
  whose only reason is the violation. The work is rebuilt in that ordered repair (an index, a figure kept up to date, a
  result prepared in the background, accept and return, a call to another system moved into a job).
- **Every review checks it.** A pull request that adds or changes a page or an API call the app makes measures it at
  a volume like production's (the rows of the tables it reads, as production has them) and records the figures, or
  enters it as not measured under the provisional point below; a measurement on an empty or small database is no
  proof.
- **A figure only a held heavy run can deliver (provisional).** As long as the owner holds the heavy runs (the heavy
  test runs of [Tests on demand](#tests-on-demand), among them the full-stack runs, and the heavy runs of
  DFXswiss/backend), a figure that only such a run can deliver may be missing. The pull request then enters the page or
  call in `docs/response-time-inventory.md`, section "Not measured while the heavy runs are held", as not measured, with
  the reason and the run that will deliver the figure; the missing figure does not block the merge and is no defect.
  Where a permitted run can deliver the figure, the pull request still measures it at a volume like production's, and a
  measurement on an empty or small database stays no proof. The provision lapses when the owner releases the heavy
  runs; the entries marked as not measured are then measured. It holds only in this repository and in
  DFXswiss/backend; agent, wallet-api and front-api keep the rule fully strict. The decision record is section 4 of
  `docs/response-time-rule.md`.

## Testing

### Real tests

Every function of the website is covered by a real test. A function without
that test is not done.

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
same pull request contains a real test of that function.
A pull request that adds a fake test, or that presents a fake test as the
coverage of a website function, is rejected. Removing a fake test is allowed.
The full-stack harness runs outside the CI (see [Tests on demand](#tests-on-demand)).
A function this pull request does not touch is not
an excuse to add a fake test, and a fake test that already exists does not
count as the real test of a function this pull request changes.

A unit test of pure logic may exist. It is not coverage of a website function,
and it must not stand in for the real test.

Replacing an external provider does not cover a website function. The
visitor's action still runs through this frontend, this service's API, and
this service's database.

### A38

This repository follows the [A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md); its reviews are
[review records](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#review-records). The facts of this
repository follow. The gate of the Hub of agent.dfx.swiss judges A38: its check
run `agent/approval` (the platform's GitHub App) on the head of a pull request replaces the status
`A38 / report (develop)` of the former guard. The guard's workflows `a38-guard.yml` (`dfx pr guard`) and `a38-pr-event.yml`
(`a38 pr event`) are removed, so no workflow of this repository runs on a comment of the review process (see
[CI start rule](#ci-start-rule)). Repo job selection: `.github/a38.json`. Target-branch applicability and the
lifecycle: `.github/pr-guard.json`, whose lifecycle sets no automatic Ready (`auto_ready` false) and whose
`workflow_approval` and `held_run_drain` are off (`enabled` false), because nothing approves or drains held fork runs
any more since the guard is gone; `workflow_approval.workflows` keeps its list.

**Which reviews a pull request needs.** A pull request into `develop` gets Review 1 and then Review 2. The exceptions,
which of the two Ready and a merge need, and who decides that, are in the A38 method,
[Which reviews Ready and a merge need](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#which-reviews-ready-and-a-merge-need).
The value of the organization's merge setting for this repository and a base is read on the page
`/o/<org>/settings/merge-rules` of agent.dfx.swiss or with `agent-platform repo merge-rule list --org <org>`; no
document of this repository repeats it. The list `one_review_authors` of `.github/pr-guard.json`
waives no review on the platform: neither the Hub's Ready nor its merge is decided by it. Only the local `agent` CLI
acts on it here: for an opener on the list, its task ledger and its coordinator can go on without Review 2.

This is a **public** repository. GitHub-hosted runners execute PR CI (lint,
formatting, the type check and Jest).
They run no heavy check ([CI start rule](#ci-start-rule)).
A38 does not replace those GitHub checks. The trusted `.github/pr-guard.json`
sets `"public_ci_on_github": true`, so a pull request needs no `local_ci`
record: the gate records the reason `public repository`, and the required
GitHub checks of `lifecycle.required_checks` must be green. `public_ci_on_github`
changes nothing about the reviews (above), and a pull request without conflict
stays required. A `local_ci` record that is given anyway only covers the light local jobs in
`.github/a38.json` (`npm run lint` and `npm run format:md:check`). Do not run
Jest, production builds, widget builds, handbook Docker, or full-stack E2E
locally for A38.

Held fork runs: GitHub holds the `pull_request` runs of a fork pull request
until someone approves them. Until the Hub releases held runs itself
(`release_held_runs`, DFXswiss/agent ADR-871 phase 2), a maintainer with write
access approves them with Approve and run workflows, and only after the review
records for the current head exist and confirm that the fork changes no
workflow, script or `.github/` file unreviewed.

### Test and review protocol

This is this repository's row of the
[A38 test and review protocol](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#test-and-review-protocol).

- **Stage 1, feature pull request into `develop`.** After the Review 1 record of the head, or without one for the
  exceptions of the [CI start rule](#ci-start-rule), the light checks of PR CI
  run (`Lint and Markdown format`, and `Build and test`: the type check and Jest; see
  [Default CI budget](#default-ci-budget)). `Build and test` runs every Jest test the change touches, selected fail-closed by the step "Determine test scope" of `pr.yml`: Jest
  `--findRelatedTests` on the changed files under `src/` and `functions/`, together with every test of
  `scripts/checks/jest-fs-tests.txt` (the tests that read files through fs, for example source files below `src/`,
  which Jest's module graph does not see; a missing, empty or unsafe list fails the job, and a change of the list runs
  the whole suite); the whole Jest suite for an empty change
  list, an infrastructure change (package manifests, the CRA and craco overrides, `pr.yml`, the build scripts,
  `src/setupTests.ts`, `src/__mocks__/`), a deleted or renamed source file, an unsafe path name and every changed path
  that no rule maps (for example `tsconfig.json`, `public/`, `scripts/` or a workflow). Only Markdown files at the root,
  `docs/`, `e2e/` and `e2e-stack/`, which no Jest test reads, run no Jest test when nothing under `src/` or
  `functions/` changes. A selector that cannot read the change list fails the job. `scripts/checks/jest-scope.test.mjs`
  runs that step on real git histories and proves each rule with a mutation; it also fails when a file under `src/` or
  `functions/` uses fs and is no test on that list, or the list names a file that does not exist or uses no fs. A
  touched test that is heavy (full-stack
  E2E, visual) never runs in the CI; its run takes place outside it after green light checks, and the commit status `heavy test rows` is red until
  its new row passed ([Heavy tests and response times](#heavy-tests-and-response-times)). After the merge the same light checks run on `develop`, where the step compares the push
  with the newest earlier commit that passed ([Default CI budget](#default-ci-budget)).
- **Stage 2, release pull request `develop` -> `staging`.** Only the checks of the push runs of its head (DEV CI/CD and
  PR CI) and `Release source branch` ([Default CI budget](#default-ci-budget)).
- **Stage 3, release pull request `staging` -> `main`.** Before every merge, on exactly its head: the list of the test
  runs and the list of the response times pass ([Heavy tests and response times](#heavy-tests-and-response-times));
  the release review (one review run of the diff between `main` and the head, posted on the release pull request
  without the A38 review marker, so it is no Review 1 or Review 2 comment); and the Cloudflare security review of the
  released range. A new head needs both again, and its lists are judged again.

- **Release records.** The release review and the Cloudflare security review are each recorded in a comment on the
  release pull request with one line, `kind` `release-review` or `cloudflare-security-review`, `result` `pass` or
  `fail`, and the full head SHA:

  ```text
  <!-- A38-RELEASE-RECORD:v1 {"kind":"release-review","head":"<40-character head SHA>","result":"pass"} -->
  ```

  A record counts only when all of this holds: its comment was never edited (`updated_at` equals `created_at`) and was
  not posted through a GitHub App (`performed_via_github_app` is null); its poster is a user account (type `User`)
  listed in the Actions repository variable `A38_RELEASE_RECORDERS` (a JSON array of logins or a comma-separated list;
  only an admin sets it, and no file of this repository lists recorders); and that account has write, maintain or admin
  permission on this repository. An unset, empty or malformed variable (one entry that is no login spoils it) lets no
  record count. Only comments of listed recorders are entries; a comment of anyone else counts for nothing, so no
  stranger can block a release on this public repository. A recorder's comment is a blocked entry for both kinds when
  it was edited or posted through an App, whatever it says now ("edited record - post a new record comment": the API
  shows no earlier body, so an edit may have removed or broken a `fail` record); when not every mention of the marker is
  an exact, well-formed record (no JSON object, an unknown kind, a result other than `pass` or `fail`, or a head that is
  no 40-character SHA: "malformed record - post a new record comment"); or when it holds a record together with the A38
  review marker `<!-- A38-REVIEW:v1 -->` ("record in a review comment - post a new record comment"; a release record
  belongs in a comment of its own). Otherwise each of its well-formed records for the head is a `pass` or `fail` entry
  of its kind; a well-formed record of another head is ignored. Per kind only each recorder's newest entry counts, so a
  recorder corrects their own record, or lifts their own block, with a newer clean record; another recorder's record
  never does. The kind passes only when no recorder's newest entry is `fail` or blocked and at least one is `pass`:
  post a new comment instead of editing one. Residuals: a
  `fail` record deleted by its recorder or by an account with issues write leaves no trace in the API, so any `pass`
  then counts; and an edit within the same second as the comment's creation is invisible (`updated_at` has a
  resolution of one second); the gate cannot see either.

- **Enforced by** the workflow `release-gate-main.yml`, named `release gate`: each item shows its own state,
  and no name of the gate (its workflow, its job and its statuses) carries the protocol's code name. It sets commit
  statuses on the head of the release pull request:
  - `release gate / test runs`: `success` or `failure` with the counts of `scripts/test-runs/check.js`; the whole report
    is in the log of the run.
  - `release gate / release review` and `release gate / Cloudflare security review`: `pending` "not recorded yet",
    `success` "recorded as passed", `failure` "recorded as failed" or the fixed reason of a blocked entry.
  - `release gate / response times`: `success` or `failure` with the counts of `scripts/response-times/check.js`
    ([Heavy tests and response times](#heavy-tests-and-response-times)); the whole report is in the log of the run.
  - `release gate`, the required status: `success` only when every item is `success`,
    `failure` naming the failed items when one is `failure`, `pending` naming the items it waits for
    otherwise, and `error` when a run stops on an error while it judges.
  - `Release gate (main)`, the status the gate set before `release gate`: no setting may require it any more, but a
    `success` of it left on the judged head could still read as a pass. So only when the judged head carries it as
    `success` the gate sets it once to `error` "replaced by release gate"; any other state of it stays as it is, so a
    pending or failed legacy status is never turned red.

  Every description is fixed text or the checked verdict of a script, at most the 140 characters GitHub keeps. The verdict
  is the status `release gate` alone, never the result of a run of the workflow: a green run says only that it judged
  without a failure or an error. While the gate is pending a run publishes the pending statuses (the overall one and
  one per item) and ends normally: it does not cancel itself, wait or fail, so a pending gate shows no
  red check on the release pull request, and the pending required status keeps the merge out. The job
  reads no run of a workflow and has no right to: a heavy result counts by its documented row alone. The run fails when the gate fails, when the head moved since the
  event, and when the pull request is closed, not into `main` or no release pull request by a case-sensitive
  comparison; a run that stops on an error sets `error` and fails. It takes at most 4 minutes and waits for at most one other run, so both together stay at 8 minutes or less.

  It runs like every other check: when the release pull request opens or is reopened, when a commit is pushed to it, and
  when a person re-runs it on GitHub. No timer, no comment and nothing else starts it. The two reviews are recorded after
  the push, so the first run of a head is pending, and the person who merges re-runs its newest run once both are
  recorded, and also when a record or anything else it judged changed since. The 72 hours and `ignored_until` count at
  the moment of the run. A run judges the head of its event only, one run at a time for all release pull requests, and a run whose pull request is closed or has another head by now sets no status.
  The workflow file of a run is that of the merge of `staging` into `main`, so of reviewed commits; the scripts that judge
  the lists come from the default branch, and the files of the head are data to them. It starts no test itself. The
  required check of `main` is the status `release gate`, never a job (no job of any workflow is named like one of the
  gate's statuses): a pull request into `main` that is no release pull request never gets the status and stays
  unmergeable. `scripts/checks/release-gate.test.mjs` runs its script against a stub
  of the GitHub API and proves each condition with a mutation. PR CI runs on no pull
  request, so only the status `release gate` keeps a pull request into `main` that is no release pull request out. Until an admin of the repository sets the settings below, the person who
  merges checks all of it on the head.

- **Forged statuses.** Any account that can push a branch to this repository can add a workflow on that branch (with a
  `pull_request` or `push` trigger) that posts the status `release gate` as `success` with the token of GitHub
  Actions, so with the same source as the gate. `scripts/checks/ci-start-rule.test.mjs` fails every workflow but the
  gate that can write commit statuses, apart from the two pinned status jobs of PR CI, but it sees only the files of the
  branch it runs on.
  A run of the gate is no defence against a forged status: it ends green while the gate is pending, so a ruleset
  "Require workflows to pass" with `.github/workflows/release-gate-main.yml` would pass a pending head and never
  carries the verdict, and nothing may rely on the success of a run of the gate for a release. Against a forged status
  only the rule that only a person merges into `main` holds: before merging, that person opens the link of the
  `release gate` status on the head, checks that it is a run of `.github/workflows/release-gate-main.yml` in this
  repository, and judges the head's item statuses, lists and records themselves. `Release source branch` does not
  close the gap either: its job runs only for the release pull requests and is skipped, so counts as passed, on every
  other pull request into `main` (see [Branches and environments](#branches-and-environments)). A branch of this
  repository named like `staging` in another case (`Staging`) runs the gate's job (GitHub's job conditions compare
  case-insensitively), whose script compares case-sensitively, fails that run and sets no status.
- **Admin settings of `main`** (an admin of the repository sets them; the A38 standard lists them per repository):
  the required checks `release gate` (the commit status, source GitHub Actions; it replaces `Release gate (main)`, which
  no setting requires any more) and `Release source branch`; a pull
  request before every merge, without bypass and without force pushes; and the repository variable
  `A38_RELEASE_RECORDERS` with the people who may record a release review or a Cloudflare security review. No ruleset
  "Require workflows to pass" with the gate's workflow and no required check named after its job: a run of the gate
  ends green while the gate is pending, so it carries no verdict.
  **Prerequisite before rollout:** as reported for #2213 (the branch protection itself can only be read by an admin),
  `main` requires only `Release source branch` today. Before this pending behaviour
  reaches `main`'s releases, an admin requires the status `release gate` with the source GitHub Actions on `main`
  beside `Release source branch` (and removes a ruleset "Require workflows to pass" with the gate's workflow, where one
  exists). Until then nothing technical holds a pending or failed head, and the person who merges checks the status
  `release gate` of the head and its items themselves; no one relies on a green run of the gate. The release
  automation opens the release pull request with `GITHUB_TOKEN`, and GitHub starts no run for such a pull request by
  itself: a person approves the held run, or closes the pull request and opens it again (event `reopened`). A commit that a
  person merges into `staging` afterwards starts the run of the new head by itself.
- **Limits.** The two security scans end green even with findings: `security/code scanning` and `security/npm audit`
  print them and fail only when the scan did not end or gave no list of results for a language, or `npm audit` gave no
  usable report. So a green row of one says that
  the scan was made and is fresh, not what it found. The release review reads what the newest run of each found, in its
  output or by a run on the head (`node scripts/test-runs/start.js "security/code scanning" "security/npm audit"`), and names
  both in the release-review record comment. The scan uploads no alert to GitHub. Changes to workflow files need a person's review (see [The gate](#the-gate)).

### Test architecture

[docs/test-architecture.md](docs/test-architecture.md) describes the test layers this repository owns, with
measured numbers for the current state, and points at the canonical
cross-repository description in `DFXswiss/backend`. Read it before adding a test
layer, moving a test between layers, or extending the full-stack harness. (The
handbook build points a link to another markdown document of the handbook to its
rendered page. A link to a missing document under `docs/` still fails its integrity
check; other spellings of a link are not checked yet, see #2256.)

Two obligations bind every pull request. They are rules of this file. They do
not follow from `docs/test-architecture.md`, and the reality-declaration
section there does not relax [Real tests](#real-tests).

- **A website function is not pushed down to a lower layer.** The lowest layer
  that can express it by replacing part of it is not coverage. A failure that
  is not a website function, and that is reachable against a real database,
  does not belong in a browser test. The processing chain behind the API is
  not testable from this repository, with one exception: one BitcoinRegtest
  BTC buy and one sell against CHF on the harness's own payment API
  (`api-payments` on `db-payments`; `e2e-stack/specs/buy-payment-chain.spec.ts`,
  `e2e-stack/specs/sell-payment-chain.spec.ts`; see the reality-declaration
  entry "The payment chain runs on an API of its own" in
  `docs/test-architecture.md`). Everything else of the chain belongs to the
  integration layer in `DFXswiss/backend`.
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

PR CI runs under the [CI start rule](#ci-start-rule): only after the Review 1
record for the current head, draft or not, or without one for the exceptions of that rule, started by
the Hub of agent.dfx.swiss, or by a person by hand. Held fork runs are approved
only as [A38](#a38) says: by a maintainer with write access after the review
records exist, until the Hub releases them itself. When the job runs for a pull request into `develop` (the
Hub passes the input `base`), Jest runs `--findRelatedTests` on changed files under `src/`
and `functions/`. A PR with no such files and no full-run trigger records
`mode=none` and skips the suite without failing. The whole Jest suite runs for unsafe path
characters, test/build infrastructure, and deleting or renaming files under
`src/` or `functions/`; no label changes the scope. A push of `develop` runs
Jest in the same scope, compared with the newest earlier commit that passed. A push of `main` runs no Jest
and no build: it passes only with evidence
([Default CI budget](#default-ci-budget)). Lint and Markdown formatting
(`format:md:check`) always run in full when the job runs; the
light checks build nothing and run the type check (`scripts/checks/type-check.sh`). A standard PR into `develop` must finish CI in under 10 minutes
wall-clock. In fact every run that a pull request or a pull-request comment
starts finishes in under 10 minutes: each of its jobs has `timeout-minutes` of
9 or less, and jobs that run one after another share those 9 minutes
(`scripts/checks/ci-start-rule.test.mjs` sums `timeout-minutes` along every chain of `needs` of a workflow a pull
request or a comment starts). PR CI
is two jobs, `Lint and Markdown format` and `Build and test` (9 each), each with one
install; both are required checks, so there is no summary job. Two jobs of seconds (2 each) set their commit statuses on
a dispatch into `develop`. No heavy
test run is a check of the CI (see [Tests on demand](#tests-on-demand)). The deploy workflows of
DEV and STG lint and build in one job `Lint and build` (9), then the deploy job publishes both builds (3; on STG it
also runs the smoke test, which waits at most 75 seconds). `prd.yml` keeps lint and test, the app build and the widget
build side by side (6 each), then its deploy (3). `prd.yml` is disabled on GitHub and starts on no
push (see [Production rollout](#production-rollout)). The limits are guards, not targets: measured on GitHub-hosted runners (job pages of 25 PR CI and 10
DEV CI/CD runs of 2026-12-18/19), `npm ci` took up to 87 s, the whole Jest suite up to 222 s, `build:dev` up to 129 s
and `widget:dev` up to 115 s. Waiting counts too: the limits bound the jobs at 9 minutes and leave
the tenth for the jobs to get their runners. A run never queues behind another run unless it
must: light runs (per head branch, and per release pull request) and all deploys
(DEV, STG, PRD and the handbook) cancel the older run of the same branch or pull
request instead of waiting for it, so an older deploy never goes live after a
newer one. Only the release pull-request job and the release gate keep one run at a time and wait
for the run in progress; each has a limit of 4, so waiting plus running stays at
8 minutes or less.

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

CI runs the Jest suite without a coverage gate; the Node suites of the
lint-job checks are enforced at 100 % lines, branches and functions.
The rule is still mandatory for every file (see
[Complete test coverage is mandatory](#complete-test-coverage-is-mandatory)) and
reviewers reject a pull request that leaves a touched file below 100 %: state
the per-file numbers in the pull-request description and let the reviewer check
them against the diff. Most files in this repository are far below the mark
today, so touching a long-neglected one means bringing that whole file up — plan
for it rather than discovering it in review.

### Visual regression tests (Playwright)

The Playwright specs under `e2e/` render the app and compare screenshots with
the committed baselines in `e2e/screenshots/baseline/`. The comparison is a heavy
test run outside the CI: the runs `visual/...` of `scripts/test-runs/runs.json`,
started with `node scripts/test-runs/start.js "visual/<name>"` (see
[Tests on demand](#tests-on-demand)). A difference or a missing baseline fails
the run. `node scripts/test-runs/list.js --commands` prints the command of each
run; started by hand in a checkout, it leaves in `test-results/` the
expected, actual and diff images. The lint job of the light checks (see
[CI start rule](#ci-start-rule)) still checks that every DFX Web Wallet state has its committed baseline.

#### One environment

Baselines are made and compared outside the CI, only in one pinned environment: the
official Playwright image (`mcr.microsoft.com/playwright`, the version of
`@playwright/test` in `package-lock.json`, pinned by digest) in its
`linux/arm64` variant. Their names end in `-chromium-linux.png`. A run on
macOS or in another image has no baselines to compare with; do not commit
screenshots taken outside the image. `scripts/visual/image.json` names it, for the visual runs and for
`scripts/visual/render.mjs`; `node scripts/checks/visual-image.mjs` (lint
job) keeps it on the version of the lock file. A new
Playwright version changes the image and every baseline in the same pull
request. The digest names a multi-architecture image; both use its `linux/arm64` variant
(`docker run --platform linux/arm64 …`). Both install with
`npm ci --ignore-scripts`: the image has no compiler for the native modules
without an arm64 build, and the dev server needs none of their install scripts.
In a job container a `run` step defaults to `sh`, not Bash: a step with Bash-only
syntax needs `shell: bash` (on the step or in the job's `defaults`), and
`node scripts/checks/container-shell.mjs` (lint job) fails on such a step
without it.

`playwright.config.ts` fixes everything else a screenshot depends on: viewport
1280×720 at device scale 1, locale `en-US`, time zone `Europe/Zurich`, light
colour scheme, disabled animations and a hidden caret (a spec that needs
`prefers-reduced-motion` sets it itself; the gate does not force it). The gate
reaches no deployed environment: the API address of the dev server is a closed
local port (`http://127.0.0.1:9`), its own address (`REACT_APP_PUBLIC_URL`, on
which the app builds its links) is the dev server (`http://localhost:3001`),
every request to another host fails at once, and each spec answers the API calls
it needs with `page.route`. Gate specs import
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
(a banner, the URL, the header): on a busy machine the loading page would
otherwise become the baseline.

#### What runs where

- **Gate** (project `chromium`): every spec directly under `e2e/` whose own
  source takes a screenshot, except the specs in
  `e2e/visual/live-backend-specs.json`. The runs `visual/...` of
  `scripts/test-runs/runs.json` hold these specs, each run a few of them. The only tolerance is
  Playwright's per-pixel colour threshold of 0.2 (written out in
  `playwright.config.ts`), which absorbs anti-aliasing noise: one pixel beyond
  it fails the check. A gate spec sets no tolerance of its own (`maxDiffPixels`,
  `maxDiffPixelRatio`, `threshold`, or its own `toHaveScreenshot`
  configuration), and the lint job refuses a gate spec that does. A colour
  change smaller than that threshold can pass, so check colours in the updated
  images as well.
- **Live backend** (project `local`, not in the gate): the specs listed in
  `e2e/visual/live-backend-specs.json`, each with its reason. They sign in
  against a running DFX API or read its database, so they cannot be
  deterministic in the gate. The one exception is `spar-place-map.spec.ts`: it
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

When your change affects the UI, make the baselines anew in your checkout, outside the CI, and commit them in your
pull request:

- `node scripts/visual/render.mjs a.spec.ts b.spec.ts` renders the named gate specs in the pinned image and changes
  only their baselines. That is enough only when your change touches no other screen; without names it renders every
  gate spec. The specs a pull request needs are the new or changed spec files of `e2e/` in its diff against `develop`
  (`git diff --name-only --diff-filter=AM origin/develop...HEAD -- 'e2e/*.spec.ts'`)
  and the specs whose comparison failed in its last visual run
  (the output of `node scripts/test-runs/start.js "visual/<name>"` names them).
- It needs Docker on an arm64 machine and refuses any other: under emulation pages render differently. A visual run
  asks for 8 cores and 16 GiB of memory, and so does this one.
- `--part 2/3` renders the second of three parts of the specs. The parts share no spec, so a full set that takes
  longer than a machine lives is made part by part, also on several machines.
- It writes the new and changed files into `e2e/screenshots/baseline/`, removes the ones no test takes any more and the
  macOS baselines of the rendered specs, and lists every file. Without names it also removes the baselines of a spec
  that is gone. A screenshot that the gate would still accept as its committed baseline
  keeps the committed file byte for byte (`scripts/visual/keep-matching.cjs` with Playwright's
  comparator at the gate's threshold), so a few pixels of noise between
  machines never rewrite the baseline of a screen you did not touch.
- The checkout changes only after the whole run succeeded and every new file is on the disk. A link in place of a
  baseline or of its directory, a rendered file that is no complete PNG and a new file whose name differs from another
  one only in case end the run without a change. Complete means: 8-bit RGB or RGBA as the browser writes it, every
  checksum right, and image data that unpacks to every row of the size it names. A
  spec that rendered nothing ends the run as well, so a spec whose tests were all skipped keeps its baselines. That protects a whole spec
  only: within a spec that rendered at least one screenshot, the baseline
  of a skipped test is removed like one no test takes any more.
- The script commits nothing. Commit the listed files, the removed ones included, with a signed commit in the checkout
  they were made in.
- The comparison on the new head stays the authority: the script makes
  baselines, it tests nothing. Compare the new head outside the CI with
  `node scripts/test-runs/start.js "visual/<name>"`.
- The author of a pull request from a fork runs the same script in the checkout of the fork.

Review the updated images in the pull-request diff: only the screens your
change touches may differ.

<a id="passkey-wallet-coverage"></a>

#### DFX Web Wallet coverage

Every user-visible state of the DFX Web Wallet (the files
`src/components/home/wallet/passkey-*.tsx` and `connect-passkey.tsx`, and every
route of `passkey-wallet-routes.ts`) has a baseline, listed in
`e2e/visual/passkey-catalog.json`. A state that no visitor can reach names the
reason instead (`unreachable`). `node scripts/checks/passkey-visual-catalog.mjs`
(lint job) fails when a UI file, a route or a state has no committed baseline,
or when a baseline of a catalogued spec (`passkey-login.spec.ts`, `passkey-wallet.spec.ts`,
`passkey-wallet-states.spec.ts`, `wallet-entry.spec.ts`, `passkey-imports.spec.ts`) belongs to no state. A screenshot
a spec no longer
takes disappears when `scripts/visual/render.mjs` next renders that spec, and its state then fails as not
committed. A new passkey screen or state therefore comes with a screenshot in
the spec that owns it (or in `e2e/passkey-wallet-states.spec.ts`) and a catalog
entry.

## Agent skills

Shared agent skills live under `skills/<name>/` and follow the open
[Agent Skills](https://agentskills.io) `SKILL.md` standard, so they are not tied to one tool. Point your
agent at `skills/`, or link a skill into your agent's own folder; the configuration of your agent stays
local. Keep the frontmatter to `name` and `description`, and name scripts by their path in the repository.

A skill is a short procedure and no second rule book: this file stays authoritative. A pull request that
changes what a skill describes updates the skill as well.

- `skills/synpress-e2e/`: run the MetaMask end-to-end tests by hand (pinned Chrome 126 and MetaMask
  11.9.1, headed, serial).
- `skills/visual-baselines/`: update the visual baselines after a UI change (see
  [Visual regression tests](#visual-regression-tests-playwright)).

<a id="no-forced-backup-in-the-passkey-wallet"></a>

## No forced backup in the DFX Web Wallet

Creating a DFX Web Wallet does **not** offer, require or chase a backup of the
recovery words. This is a deliberate business decision of the product owner,
not a bug. The user can start right away and is not patronised: whether to make
a first transaction of any size without a backup is solely the user's decision
and responsibility. The words stay available on request under Settings →
"Export recovery phrase" of the open wallet (with `walletGlassDesign` on,
"Recovery words" on the page `/wallet/words`), which opens
`passkey-words-sheet.tsx` and its warnings. The login screens of `/wallet` offer
no way to the words (owner decision of 2026-12-11).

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
2. DFX delivers bought coins to a DFX Web Wallet above an amount X only when the
   receiving wallet has a sufficient backup.

<a id="reload-of-the-passkey-wallet"></a>

## Reload of the DFX Web Wallet

A page reload of `/wallet`, or (while the switch `walletPasskeyOnOpen` is off) a new tab of the same browser while no
other tab holds the wallet, keeps the open DFX Web Wallet while its wallet-api session is valid, without a passkey
prompt (owner directive of 2026-12-10; the session lifetime stays 12 hours, owner decision of 2026-12-11). The new tab
is superseded by the owner's order of 2026-12-15 while `walletPasskeyOnOpen` is on (see
[Passkey on every opening](#passkey-on-every-opening) below). One open wallet per browser (measure M-07) comes
first: the restore claims the tab like every sign-in, so a new tab while another tab holds the wallet reopens nothing
and shows "Your wallet is open in another tab."; Use here there signs in with the passkey. The switch `walletReload` (its value per environment is in `src/config/features/`)
decides it: while it is off nothing is kept, `/wallet` starts no restore and shows Log in at once, and an entry an
earlier build kept is removed at the start of the app and its session ended. `src/components/home/wallet/passkey-reload.ts`
keeps one entry per browser in the wallet's IndexedDB store (`createDefaultKeyValueStore`, database `dfx-wallet`):

- the wallet-api session token with the passkey id and the account id, and when the entry ends: the `exp` of the token,
  at most 12 hours after the sign-in (wallet-api's session lifetime);
- for a wallet whose seed comes from the passkey (PRF): its words, encrypted twice with AES-256-GCM (owner decision A of
  2026-12-11): inside under the session's reload secret, which wallet-api hands out only while the session is live
  (`POST wallet/session/reload-secret`, `WalletApi.sessionReloadSecret`, wallet-api switch `sessionReloadSecret`) and
  which the page holds in memory only; outside under a key made for this session and kept as a non-extractable
  `CryptoKey` (no script can read its bytes). Without the secret (wallet-api's switch off, the session refused,
  wallet-api unreachable or slower than `RESTORE_CHECK_MS`) the words are not kept, and the next load asks for the
  passkey;
- for a password wallet: nothing of its seed. Its reload goes on as after its passkey sign-in: the data key the device
  kept ("Keep the wallet unlocked"), otherwise the password step.

Beside the entry, and only while it exists and the switch `walletOfflineView` is on (for a password wallet only while
"Keep the wallet unlocked on this device" is kept; without it nothing is written and a copy written before goes at
the next sync or sweep), the display copy of the offline view is kept in the same store (`wallet-display-cache` / `current`) and removed with the entry; without a valid entry
of its account it is removed at the start of the app (with a reload marker) or when the wallet entry loads. What it
holds and when it goes is in [The device never stores wallet data](#the-device-never-stores-wallet-data).

Never stored: the words or the seed in plaintext, the reload secret, a private key, the password, the PRF output. A
restore of a PRF wallet asks wallet-api for the secret after the token check; a refusal (a 4xx other than 408 and 429,
also 403 while wallet-api's switch is off) removes the entry, no answer keeps it. A reload opens the entry
only after wallet-api accepted its token (`GET wallet/credentials`); an entry that ended, does not open, or whose token
wallet-api refuses (a 4xx other than 408 and 429) is removed and the sign-in shows. When wallet-api cannot answer
(network, 5xx, 408, 429, or no answer within `RESTORE_CHECK_MS`, 8 seconds per step, because the HTTP client has no
timeout and the screen shows only a spinner while it waits) the entry stays and the sign-in shows. Each step of a
restore that waits for wallet-api has its own limit: the token check, the reload secret of a PRF wallet, and the
password part of a password wallet (seed state and device unlock together), so a restore waits at most 16 seconds; a
late answer of the password part counts as stale and opens nothing; the screen then only wipes what it opened and ends
no session, also when the restore is closed or its password step is left. Every lock removes the entry and ends its
session on wallet-api (`POST wallet/logout`, best effort): "Use another passkey", Block passkey, the idle lock and Sign
out of M-07, a DFX logout (`lockOpenPasskey`), also on a page that never opened the wallet (the sign-out is sent
without waiting for its answer, so a wallet-api that hangs holds up no later restore or keep); a lock during a restore
wins over it, and a newer sign-in replaces the entry. The lock of a tab whose wallet another tab took over removes only
the entry of its own session, so the entry the other tab may have kept stays. An entry is also removed when it ends: by a timer of the open page and at the next start of the app. The timer
of a session this page kept or restored removes only that session's entry and ends only that session, so a newer entry
another tab kept stays; the timer of the app start reads the end again when it fires and waits for a later one. The
localStorage key `dfx.wallet.reload.v1` holds only the end time of the entry, so a DFX logout and the start of the app
load nothing of the wallet in a browser that keeps no entry. A sign-out removes this page's marker at once, before its
queued removal runs, and a write still running for that session writes nothing (one that already reached the store
removes what it wrote and sets no marker): a page that ends right after the sign-out (a reload) may never run the
removal, and a restore opens no entry without its marker; it removes such an entry and ends its session. When the store
still holds the entry of another session (this session's own write never reached it), the queued removal gives that
entry its marker back, so it is not taken for signed out; a page that ends before that removal runs leaves that entry
without its marker, and the next restore then ends that session as well (fails closed). A lock also ends the session
this page kept when its entry had not been written yet. A lock
while the password part of a restore runs (the seed
state and the device unlock, after `restoreOpenPasskey` returned) wins as well: the screen compares `reloadRemovals()`
and opens nothing.

Not kept: the further wallets (switch `walletManagement`). They need the passkey's slot key, which comes from the
passkey sign-in and stays in memory only; keeping it would widen what a copied profile opens (below). A restored session
therefore has no `wallets`, and Settings offers "Manage wallets" again only after "Use another passkey" and a new
passkey sign-in.

Not kept either: the imported seeds (`imports`, M-03 part B), for the same reason; their key is the passkey's slot key or
the password key, both in memory only. Settings keeps the row "Imported wallets", and the screen asks for the factor
instead of refusing: a restored PRF session reads "Sign in with your passkey again to open your imported wallets.", and
a password session without the password key in memory (a restore, or "Keep the wallet unlocked on this device") asks
for the password, which brings the key back into the session's password wallet.

What remains: the browser's key and the ciphertext lie in the same IndexedDB entry, and a copy of the browser profile
holds both; it opens only the inner ciphertext. The words need the reload secret as well, which wallet-api hands out
only to the live session and erases at sign-out and revocation (wallet-api README, "Reload secret"). Whoever copies
the profile while the session is live and also holds its valid token can ask wallet-api for the secret until the
session ends, as they could use the token itself; once the session has ended, the copy opens nothing. wallet-api keeps
the secret of an expired session until the account's next call or sign-in, so a copy of wallet-api's database together
with a copy of the profile can still open the words in that window; neither copy alone can.

The kept token itself is the larger change: it lies in the IndexedDB entry in plaintext, as the session token of a
signed-in web app does. A script running on the app's origin (cross-site scripting, a malicious extension with access
to the page) can read it, ask wallet-api for the reload secret and use the browser's key: a non-extractable key cannot
be exported, but it can be used. While the session is live such a script opens the words of a PRF wallet as a reload
does, for up to 12 hours and on any page of the origin, also one that never opened the wallet, without the passkey. For
a password wallet the token together with the data key "Keep the wallet unlocked" kept opens the wallet the same way,
and so does a copy of the profile taken while the session is live. Without the feature such a script could only use
the wallet of a tab that has it open. Signing out ("Use another passkey", Sign out), Block passkey, the idle lock and a
DFX logout end this at once.

The idle lock after 15 minutes (decision E-07 of M-07) runs only while a page is open and visible. The kept entry has
the same limit, counted from the user's last activity, also when the page is hidden or no page holds its wallet open
(SEC-260). Activity is what the idle lock counts: `pointerdown`, `keydown`, `wheel` and `touchstart` on a visible page
(`document.hidden` false); an open page, a hidden tab, a timer, polling or the live stream are no activity. The page
that holds the open wallet of the entry writes the time of that activity to the localStorage key
`dfx.wallet.reload.active.v1` (at most every 30 seconds, `RELOAD_ACTIVE_STEP_MS`; only a time, no secret, shared by
every tab); a sign-in writes it too, a restore does not. Every page with an open wallet session, with or without a
kept entry and with `walletReload` on or off, sends wallet-api the activity signal (`POST wallet/session/activity`) once
when a sign-in opens the wallet and then on activity while the browser is online, at most every 30 seconds (the
offline view sends nothing); a restore sends none. It is the only
request besides the sign-in that wallet-api counts as use of the session. A
hidden, closed, discarded, frozen or crashed tab writes and sends nothing, so an entry whose user was last active at T is
idle at T + 15 minutes, whatever pages stayed open. A restore, the start of the app and the offline view treat an entry
whose last activity is 15 minutes (`RELOAD_IDLE_MS`) or more ago, or that has no such time (an entry of an earlier
build), as idle. They remove it before asking wallet-api anything, and the next load shows the sign-in; a restore that
finds the entry first also ends its session on wallet-api (the start of the app removes an idle entry without ending
its session, below). A page that started while another tab holds the entry removes it when it becomes idle,
unless the user was active in that tab meanwhile; activity after the limit does not make the entry live again. The start
of the app does not end the session of an idle entry: the stored time lags the user's last activity by up to 30 seconds,
so the tab that holds the open wallet may have its user back after a pause of 14:30 to 15:00, and that tab keeps a live
session (its own idle lock ends it; an entry whose 12 hours ended is removed with its session). wallet-api holds the
same limit on the reload secret (wallet-api README, "Reload secret": 15 minutes without the sign-in or an activity
signal erase it for good; until wallet-api has that limit, the signal answers 404 and is ignored). When wallet-api
refuses the secret (a 4xx other than 408 and 429), or the
secret it hands out does not open the entry, the restore removes the entry and also ends the session, whose token may
still be valid for other routes. The token itself stays valid on wallet-api for its other routes until it is ended or
its 12 hours pass; wallet-api has no idle expiry of the whole session.

A password wallet kept with "Keep the wallet unlocked" has no reload secret: the device keeps a data key, and the
ciphertext it opens comes from wallet-api (`GET wallet/seed`). The app's own idle check of the entry rests on the
browser's clock and storage only, so wallet-api holds the limit there too, for every session that has sent the activity
signal (this app sends it when the sign-in opens the wallet, before the session can go idle): once a request finds such
a session idle for 15 minutes, that route refuses it for good (401), also after later activity, and the restore removes
the entry, ends the session and shows Log in. Such a wallet therefore never reopens over a reload after the idle limit
without a new passkey sign-in, whatever the browser's clock or storage say, and it never opens while wallet-api cannot
be reached (the restore keeps the entry, shows at most the read-only offline view, and asks for the passkey). The cost
for honest users: after a real idle time of 15 minutes, also with the page open in the background, a password change,
an export of the words or an import with the password needs a new sign-in. wallet-api keeps the seed of a session that
never signalled (an app without the signal), so both rollout orders are safe; until this app and DFXswiss/wallet-api#182
(merged into wallet-api's `develop`) are both deployed, only the browser's clock and storage hold the 15 minutes for such
a wallet. `e2e-stack/specs/passkey-reload.spec.ts` tests the idle limit against wallet-api: the app alone, wallet-api
alone for a PRF wallet and for a password wallet kept unlocked, and activity within the limit. While `walletPasskeyOnOpen` is on, a later load that is not the reload of the tab that held the entry is an opening:
it removes the entry, ends its session and asks for the passkey (below). A change that keeps the
words in plaintext or under the browser's key alone, stores the reload secret, makes a key extractable, lets the entry
outlive the wallet-api session or its idle limit, or keeps it after a lock breaks this rule.

### Passkey on every opening

Every opening of the app or the website needs the passkey, also when the app was closed a minute ago. This rule is
newer than the directive of 2026-12-10 above and replaces it for the new tab: while the switch `walletPasskeyOnOpen` is on, a new tab
asks for the passkey. A reload of the same, still open tab is no opening and keeps the open wallet exactly as above,
under the directive of 2026-12-10 that this rule does not replace for it (the session lifetime stays 12 hours, owner
decision of 2026-12-11). While the switch is off, everything stays as the section above describes.

While it is on, every load of the app is an opening unless it is the reload of the tab that held the kept entry
(`src/components/home/wallet/passkey-opening.ts`, decided once when the app starts). It counts as that reload only when
all three hold, because no single value of the browser tells a reload from a reopened tab:

- the navigation timing of the load says `reload`;
- the previous document of the tab was of this origin and was unloaded right before (`unloadEventEnd` above 0; a new,
  duplicated or restored tab has no previous document);
- the tab wrote its mark at the `pagehide` of exactly the document this navigation replaced, while it held the kept
  entry (also in its password step or the offline view of that entry): the time of the mark, on the browser's
  performance timeline (`performance.timeOrigin` + `performance.now()`), lies between the start of this navigation
  (`performance.timeOrigin` of the new document) and the end of the unload of the document it replaced (`timeOrigin +
unloadEventEnd`), within `MARK_TOLERANCE_MS` (2 ms); and the mark names exactly the entry that is kept now. The mark is
  read and removed when the app starts. A mark written before this navigation started is an opening: a tab that left
  to another site, came back with Back (an opening whose script did not run and so did not take the mark) and was
  reloaded at once finds the mark of its first `pagehide`, which lies before the reload's navigation.

Measured in a work VM with Playwright 1.56.0 and its Chromium 141, on plain pages (`docs/test-architecture.md`): a
reload reports `reload` with an unload time above 0; a new page reports `navigate` without one; Back from another page
without the back/forward cache reports `back_forward` without one, while the pagehide mark of the page it left is
there (so the mark alone would not be enough); typing the same address reports `navigate`. Not measured: Firefox,
WebKit, a tab opened by a script, a duplicated tab and a browser's session restore. They are treated by the rule that
the stricter behaviour wins: a load that is not proven to be the reload of that tab is an opening and asks for the
passkey. The time of the mark against the reload's navigation was measured the same way (two runs of 20 reloads): the mark lay
2.3 to 6.5 ms after the start of the navigation and from 0.1 ms after to 0.7 ms before the end of the unload; the mark of a
tab that left, came back with Back without its script and was reloaded at once lay 20.5 to 26.4 ms before the start of
the reload's navigation (500 ms and more when the reload came later). With Playwright's clock installed, `Date.now()` is
fake and minutes ahead after `runFor`, which is why the mark uses the performance timeline, which the full-stack spec
answers with the real one.

What an opening does: at the start of the app it removes the kept entry, its display copy and its reload marker, and
ends its session on wallet-api `REPLACED_SESSION_DELAY_MS` later (Invariant B below), unless a tab of this browser
holds the wallet now (its Web Lock, one open wallet per browser, M-07); that tab's entry then stays for that tab and
opens nothing in the new one. The new tab shows "Your
wallet is open in another tab." while the other tab holds it, and its Use here is a passkey sign-in, not a restore; the
restore of an opening never opens the entry. That entry goes, with its session ended on wallet-api, when the new tab's
restore finds the wallet free (it claims the tab first), when a sign-in replaces it (`keepOpenPasskey` reads the stored
entry first and ends the session of another token `REPLACED_SESSION_DELAY_MS` later, as long as `MAX_LOCK_DELAY_MS` of
`passkey-guard.ts`, for example after the tab that held the wallet was closed and Use here signed in: the tab that held
it may still be open and in a payment that holds its lock off until the payment ends, at most that long, and such a tab
ends its own session at its deferred lock, so the payment never stops half way; the late sign-out then changes nothing.
The token waits in the signing-in page's memory only: a page closed before the delay ends leaves that session live on
wallet-api until it ends there, at most 12 hours after its sign-in, with its token nowhere on the device. A browser
without Web Locks counts no tab as holding the wallet, so the new tab's start already removed that entry and ends its
session after the delay, and a sign-in that still finds another session's entry ends it after the same delay, also while a tab may
still use it, whose requests wallet-api then refuses), at the next opening, with any lock, or when it ends. With the
switch off a sign-in replaces the entry without ending its session, as before.
A second reload made while the restore of the first reload is still running asks for the passkey: until the restore
opened the entry the tab does not hold it, so its `pagehide` writes no mark (the first reload's start took the one
before), and the second reload is an opening that removes the entry and ends its session. A page that goes into the back/forward cache locks the open wallet, the
offline view and the password step before the browser keeps it, removes the entry it kept and ends its session, and
counts as an opening from then on, so Back from another site shows the passkey sign-in whether the browser restores the
page from its cache or loads it again. A restore of the reload that still waits for wallet-api then (the token check,
the reload secret, or the password part of a password wallet) opens nothing either: that `pagehide` removes the entry
of the reload (its session ends only after the delay of Invariant B, once the page runs again; a page the browser
evicts from the cache sends nothing), counts a removal in every case, and the screen gives the restore up and its tab
claim back at once, so after Back neither the wallet, nor the offline view, nor the password step shows. A tab the
browser freezes and resumes is the same open page, not an opening: a restore that resumes there goes on as in an open
tab. A tab the browser discards fires no `pagehide` and writes no mark, so its next load is an opening. At an opening,
the browser may still report the Web Lock of a document that was just closed as held for a moment: the start asks for
the lock again `LOCK_RECHECKS` times, `LOCK_RECHECK_MS` apart (150 ms in all), and removes the entry once no tab holds
it; a lock still held after that leaves the entry to its tab (also one whose marker is no time in the future), and a
reload marker that changes meanwhile (a sign-in or a lock in a tab) ends the wait and leaves the store alone. The
removal of an opening takes only the entry whose marker the start saw: the marker goes at once while it is still that
value, and the queued step, which reads the store only after the wallet's files loaded, removes the stored entry only
when its end is that value and no other tab's marker was set meanwhile. A tab that signs in while the opening tab is
still loading therefore keeps its entry and its session, and its sign-in ends the session of the closed tab's entry it
replaces (`keepOpenPasskey`). If that tab locks again before its own entry was written, its sign-out removes the closed
tab's entry it had read before (only that one) and ends that session after the delay, as its sign-in would have; it
does not give that entry its marker back. A reload marker that is no time in the future (a localStorage that cannot be
read, a value that is no number, an end that passed) names no entry: the opening, at the start and in the restore,
removes the stored entry whatever its end only while no tab holds the wallet's Web Lock (the restore holds it itself,
so no other tab does), and never while another tab's marker in the future is set.

While the switch is on, every path of `passkey-reload.ts` that removes the stored entry or ends a session
(`forgetOpenPasskey`, `forgetEntryAt`, `forgetAtOpening`, `removeAgain`, `keepOpenPasskey`, `endReloadOfDocument`,
`markOnPageHide`, the removals of the restore, the held sign-outs and `endLater`) keeps the invariants A and B (Review 1
on `b258ce3c`, which found the second and third variant of the same defect after path-by-path fixes), and every path that
opens an entry or its display copy keeps C (Review 2 on `dfa12e69`):

- Invariant A, which entry: a path removes the stored entry only when it is the entry that path identified (by its
  token, or by the end it saw) or this page's own, and it reads the reload marker again after reading the store. A
  marker that is a time in the future and that this page did not set (neither the marker of the session it keeps nor
  the end of the entry its reload proves to be this tab's) means another tab keeps an entry now, and the store is left
  alone. Where the path cannot tell (the marker cannot be read at all, or the end it saw is no time in the future, or
  the entry is no record), it removes an entry it did not identify only while no tab holds the wallet's Web Lock.
  `keepOpenPasskey` reads the store before it writes: an entry it did not read first, or another tab's marker, leaves
  the store alone, and that session then keeps no entry. The one named exception: an entry that reached its idle end
  (SEC-260) is removed by whichever page sees it, also another tab's, as the idle limit demands ("A page that started
  while another tab holds the entry removes it when it becomes idle"). The page's timer reads the marker at the idle
  end, and the removal takes the stored entry only while its end and the marker read after the store are still that end
  and the entry is still idle; activity meanwhile or a new marker leaves it. No session ends there, so Invariant B is
  untouched. A page whose keep left another tab's entry in the store writes no time of activity for it on later
  activity; the sign-in itself writes the time once, before its keep knows whether it may write its entry.
- Invariant B, whose session: this page's own session (the one it kept or restored, the entry of its own reload that
  its offline view holds, or the entry of its own reload whose restore, under the tab's Web Lock and Invariant C,
  reached wallet-api and got its reload secret refused or one that does not open the entry) may end at once. Any other session ends only `REPLACED_SESSION_DELAY_MS` later
  (`endLater`), and not at all when that token is the stored entry once the delay is over (a tab keeps it and holds the
  wallet, maybe in a payment); a held sign-out is not sent again while its token is the stored entry either. The token
  waits in the page's memory only, so a page closed before the delay ends leaves that session live on wallet-api until
  it ends there (at most 12 hours after its sign-in); its entry is gone from the device already. This applies to the
  session of the closed tab that an opening removes as well: it ends two minutes after the opening, or, when the
  opening page is closed within those two minutes, when it ends on wallet-api. The delay stays also where the lock query
  of the opening already said that no tab holds the wallet: that is no proof that no payment runs, because a tab whose
  Web Lock Use here took keeps paying without it.
- Invariant C, what a reload opens: a reload opens only the entry this tab itself wrote, identified by its end in the
  store, the reload marker and the tab mark together. The restore (`restoreOpenPasskey`) and the offline copy
  (`restoreWalletDisplay`) open an entry only when its stored end equals the end the marker and the reload proof name;
  any other stored entry at a reload is an opening, removed under A and B, and the sign-in shows. A sign-in whose keep
  left the store alone or failed gives up its marker; it keeps its token and its end, and every reader of that end
  compares it with the marker, so its `pagehide` writes no mark for an entry it did not write; the token stays, so the
  lock of its open wallet still ends that session at once. A lock without a token in a page that keeps its own session
  clears only its own marker, and so does every lock without a token of a page that locked the session it held and holds
  none since (`lockedOwnSession`, a state that ends only when the page holds a session again, not a timer: the
  back/forward cache runs two `pagehide` listeners, `markOnPageHide` and the lock of `passkey-guard.ts`, with a
  microtask checkpoint between them): a marker in the future then stays with its entry and time, and that session is
  not ended. This is a limit: the entry is identified by its end
  alone, so an entry of another session with exactly the same end would pass the comparison. It cannot happen in
  practice: two entries share an end only when two sign-ins in one browser got tokens with the same expiry second (the
  end is the token's `exp`, in seconds); the later sign-in replaces the earlier entry and marker; a tab writes its mark
  only while the marker is the end of the session it still keeps, and a tab whose wallet another tab took locks and
  ends its own session first; and the restore runs only after the tab claim, so while the tab that signed in later
  still holds the wallet the reload shows "Your wallet is open in another tab." and opens nothing. It would take the
  `pagehide` of the reload to come before the lock of the first tab, and the second tab to be closed while that reload is
  under way (its mark must lie inside the reload's own navigation). A per-entry random value in the entry, the marker and the tab mark would close it, but
  would change the form of the marker, which the start of the app and a DFX logout read as a time; it is not made.
- The time of activity (`dfx.wallet.reload.active.v1`) exists only together with a marker: every path that clears the
  marker clears the time in the same step, unless a marker in the future of another kept entry remains after it, or
  the store holds another tab's entry, whose time it is (a sign-in that gave its marker up while another session's
  entry is stored). A removal that finds no entry at all clears both the same
  way. `setMarker` and `clearMarker` are the only writes of the marker, `clearMarker` applies the rule, and
  `src/__tests__/passkey-reload-marker.test.ts` parses `passkey-reload.ts` and `passkey-opening.ts` with the
  TypeScript compiler and fails on any node whose text is `localStorage` or `sessionStorage` (an identifier, a string
  literal or a template without substitutions) other than the storage of a direct call of its own method with its own
  key in an accessor function, on any computed access (`[…]`) on `window`, `globalThis` or `self`, on a removal of the
  time outside `clearMarker` or a write outside `keepOpenPasskey` and `noteActivity`, and on a `clearMarker('keep')`
  outside `keepOpenPasskey`.

The reload proof holds for one restore of the document. When the restore of the reload ends and the page holds nothing
of the entry (no open wallet, no password step, no offline view: wallet-api did not answer or answered 5xx, 408 or 429
and no display copy shows, Close or unmount while the restore ran, or `walletOfflineView` off), the entry of the reload
goes with its session, as at an opening, and any later restore in the same document (the wallet screen mounted again
after an in-app navigation, the sign-in opened again) is an opening; when another tab held the wallet, so the restore
did not ask for the entry, only the proof is spent. A restore that shows the offline view keeps the proof, so the
restore when the browser is back online or on Try again still opens the entry. Leaving the password step of a session
the reload reopened (Cancel, unmount) spends the proof as well; the entry stays for a reload of that tab, and the next
restore in the document removes it and ends its session as an opening. While the switch is off a later restore in the
same document opens the entry as before, without a time bound other than the end of the session (a behaviour of
`walletReload` this change does not alter). This is a limit: the proof is spent only by a restore, so a proven reload of
a page without the wallet screen (another page of the app) keeps the proof unspent until the first restore in that
document, also when the wallet screen opens only much later in it; the entry and its session stay meanwhile, bounded by
the end of the session. `e2e-stack/specs/passkey-open.spec.ts` runs the reload whose token check wallet-api answers
with 500 and the in-app return to the wallet afterwards.

The ways of opening, each with the passkey: a closed and reopened tab (also with its sessionStorage restored), a new tab,
a closed and reopened browser with its session restore, the installed app started again (also swiped away on a phone),
a link into the wallet in the same or a new tab, and Back from another site. The cases where the browser sets a limit:
a browser without the performance timeline (no `performance.timeOrigin` or no navigation timing) writes or proves no
mark, so its reload asks for the passkey; a browser without Web Locks counts no tab as holding the wallet, so
an opening there ends the session of a tab that may still hold the wallet, whose requests wallet-api then refuses; and
a reload whose restore could not reach wallet-api and shows no offline view does not hold the entry, so its `pagehide`
writes no mark and the next reload of that tab is an opening. In each case the customer sees the passkey sign-in.
Leaving the app without ending the page (the Home button of a phone, the app switcher, another tab) is no opening: the
page resumes with the wallet open, bounded only by the idle lock after 15 minutes. Whether the order should also cover a
return to a page that still runs (for example a lock once the page was hidden for longer than some seconds) is open, a
decision of the owner.
A page the browser evicts from the back/forward cache runs nothing after its `pagehide`: the marker is cleared at
once there, so nothing opens, but the queued removal never runs, so the entry stays in IndexedDB without its marker
until the next load of the wallet (whose restore removes it and ends its session) and the session stays live until it
ends on wallet-api (at most 12 hours after its sign-in). A sign-out sent at the `pagehide` itself would need a request
that outlives the page (`keepalive`), which the wallet client of `@dfx.swiss/core` does not send, and the wallet may
send no request of its own (Wallet client rule), so the sign-out stays in the queue.

An opening while wallet-api cannot be reached (an offline start, the installed app opened offline from the app-shell
worker, or wallet-api down) asks for the passkey in the same way: the entry, its display copy and its reload marker are
removed on the device at once, so the sign-in shows and never the offline view ("Last synchronized on"), for a PRF
wallet and a password wallet alike. Only the end of the session cannot happen then: the sign-out, sent once the delay
of Invariant B is over, reaches no wallet-api. While the switch is on, a sign-out that wallet-api did not take (no answer within
`RESTORE_CHECK_MS`, eight seconds, a network failure, a 5xx, 408 or 429; a refusal means the session is no longer live)
is held in the page's memory, never on the device, and sent again when the browser fires its online event and when a
session opens on the page (its sign-in shows that wallet-api answers again). The HTTP client has no timeout of its own,
so `endSession` in `passkey-reload.ts` bounds each sign-out with `RESTORE_CHECK_MS` while the switch is on; a late
answer of an attempt after that changes nothing. With the switch off the sign-out is not bounded and nothing is held,
as before. This is a limit: a page that is closed before either leaves the session live on
wallet-api until it ends (at most 12 hours after its sign-in, or earlier once wallet-api ends idle sessions, see
above). Its token is then nowhere on the device any more, so the device opens nothing with it; a copy of the browser
profile taken before the opening still holds it, as "What remains" above says. The app does not keep the token on the
device to end the session at a later start, because a token kept for that would be a live token on the device again,
which the opening is there to remove.

When the device part of that removal cannot run (the installed app opened offline before its app-shell worker kept the
wallet's files, so they cannot be loaded, or the store fails), only the reload marker goes at once. Until the removal
runs, the entry with its live token and its display copy stay in IndexedDB and the session stays live on wallet-api;
nothing of them opens, because a restore never opens an entry without its marker, and the sign-in shows. While the
switch is on the page remembers that failure in its memory only and runs the removal again, without the shortcut of a
missing marker, when the browser fires its online event and when a session opens on the page, under both invariants: it
never removes the entry of the session the page keeps, leaves the store alone while another tab's marker in the future
is set, removes only the entry the failed removal named, or, where it cannot tell (an unreadable marker, an end that
was no time in the future), an entry it did not name only while no tab holds the wallet's Web Lock; the session of a
removed entry ends after the delay. An entry another tab kept since the failed removal, whose tab may still be in a
payment, is therefore never ended at once: a sign-in on the page replaces it and ends it after the delay. The session
this page kept is held like a sign-out wallet-api did not take and ends at the same triggers; a token the failed
removal named of another session ends after the delay. A page closed before either leaves the
session live on wallet-api until it ends there (at most 12 hours after its sign-in), and the entry (its token dead once
the session ended) and its display copy (wallet data of the offline view) in IndexedDB until a later load of the wallet
whose files load removes them, however long that takes: its restore removes an entry without its marker and ends its
session, a sign-in replaces it and ends its session, and the wallet entry's sweep removes a copy without a valid
entry. Without the marker no start of the app and no timer touches them, because a start without a marker loads
nothing of the wallet. With the switch off nothing is retried, as before.

A password wallet (a passkey without PRF) follows the same rule (see
[Password wallets are equal to PRF wallets](#password-wallets-are-equal-to-prf-wallets)): an opening asks for the passkey
ceremony first, as for a PRF wallet. After the ceremony the password wallet goes on as after every passkey sign-in of a
password account: the data key "Keep the wallet unlocked on this device" kept opens it without the password, otherwise
its password step follows. A kept data key never opens the wallet without the ceremony: without the kept entry there
is no session to read the seed's ciphertext from wallet-api with, and the entry is removed at every opening. A reload
of the tab that held the wallet opens a password wallet as above (the data key, otherwise the password step).

What remains on the device between the closing and the next start of the app: the kept entry, its display copy and its
reload marker, because a closing tab cannot tell whether it is being reloaded or closed, and the tab's mark in its
sessionStorage (which the browser removes with the tab, or restores with it). The entry opens nothing by itself: only the
reload of that tab whose mark the document it replaced wrote during that reload opens it, and every other start of the app removes it first and ends its session
after the delay of Invariant B; until then what "What remains" above says applies to it unchanged (a script on the origin, a copy of the profile). The
data key of "Keep the wallet unlocked on this device" stays for its 7 days, as without the switch; it opens no wallet
without a session of a passkey sign-in. The app-shell cache holds no wallet data.

E-mail accounts (owner decision of 2026-12-15): an e-mail and password wallet account has no passkey; wherever a
passkey confirmation is required, also on opening, such an account confirms with its wallet password. While
`walletPasskeyOnOpen` is on, every opening of the app or the website therefore demands the account's own factor: the
passkey ceremony for a passkey account, the e-mail login with the password for an e-mail account. Nothing kept on the
device may open an e-mail account's wallet at an opening without the password: not the reload entry, not its display
copy, not the data key of "Keep the wallet unlocked on this device", nothing else the e-mail login keeps. The removal of
an opening does not look at the kind of account: it removes whatever reload entry is kept and ends its session, so an
e-mail session falls to the sign-in and its password like any other, and a kept data key opens nothing without a
session. A reload of the still open tab keeps an e-mail session like any other, by the same reload proof (it comes back
locked with `email`: with "Keep the wallet unlocked on this device" the kept data key opens it, otherwise it asks for
the password, "Enter the password of your e-mail wallet.").

The e-mail login (DFXswiss/app#2065) carries this case. An opening of `/wallet` removes the kept entry and starts the
passkey sign-in by itself (see [The passkey prompt of `/wallet`](#the-passkey-prompt-of-wallet)); a new tab keeps no
address and no mark of the account kind, by the rules of this section, so an e-mail account gets that prompt too,
dismisses it and chooses "Use e-mail and password" on the choice. An in-app Back or Forward is no opening. Inside a tab, an e-mail account goes
back to its e-mail login step and never to the passkey login (`connect-passkey.tsx`): after every lock of an open e-mail
session, also the lock without a sentence before the back/forward cache (`lockForBackForwardCache`), the e-mail step
shows with the address the tab knows; the password step of an e-mail session a reload reopened, which the same page
leaves when it goes into the back/forward cache, leaves to the e-mail step without an address (`rememberEmailAccount` of
the session's `email`). Its tests:

- `src/__tests__/passkey-reload.test.ts`, "switch walletPasskeyOnOpen": an opening removes the entry of an e-mail session
  and ends its session without a token check, and the restore of an opening returns no session for it; the reload of
  the tab that held it returns it locked with `email` set, as for every other reload.
- `src/__tests__/connect-passkey-email.test.tsx`, "the passkey on every opening": after an opening of an e-mail account
  kept unlocked on this device, the sign-in shows and the wallet opens only after the e-mail login with the password
  (the kept data key alone opens nothing, no passkey ceremony runs); the lock without a sentence and the back/forward
  cache lead an e-mail session to its e-mail step and a passkey session to the passkey login.
- `e2e-stack/specs/passkey-open.spec.ts`: an e-mail account kept unlocked, a closed and reopened tab asks for the e-mail
  login with the password (the entry gone from IndexedDB, its session ended on wallet-api), and a reload of the open tab
  keeps the wallet without the password.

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
baseline before. `node scripts/visual/render.mjs` (see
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
the lint job runs with the light checks (see [CI start rule](#ci-start-rule)). It fails when a screenshot group the
build renders has no `metadata.json` entry, when a spec under `e2e/` whose own
source calls `toHaveScreenshot` or `toMatchSnapshot` has none, when an entry
lacks a title or a description, and when an entry has no committed baselines.
The specs listed in its `KNOWN_ORPHANS` had no committed baseline when the check
was introduced. A spec that leaves the list never returns to it. Adding a new
spec to the list is a declared deviation that needs the reviewer's written
grant; a test pins the list, so the addition shows in the diff. Baselines of a
gate spec come from `scripts/visual/render.mjs`, which renders them in the pinned
image outside the CI, never from a screenshot taken outside that image. Whether every
changed screen and every visual variant has a baseline is still checked in
review: the check sees files, not screens.

## Terminology: no bare "Partner"

Owner requirement, effective immediately: the bare term "Partner" is prohibited, because it is too unspecific. Every
new or changed term uses a precise, clearly defined name instead, in code (identifiers, types, files, test names), in
documents, comments and pull request texts, and in UI texts and their translations. A reviewer treats a new or changed
bare "Partner" as a defect.

The two defined terms:

- **VipPartner** is the privileged role of the onboarding-fee dashboard (`/partner/onboarding-fee`: the customer list,
  the customer details, the commission, and assigning and removing an onboarding fee). The API issues it as the role
  value `VipPartner`; the app names it `VIP_PARTNER_ROLE` in `src/util/vip-partner-role.util.ts`, because `UserRole`
  of `@dfx.swiss/react` has no member for it yet. It is a role of its own, distinct from `VIP`. The former role
  value `Partner` is gone from the API, which refuses a session that carries it (DFXswiss/backend#7348).
- **WalletPartner** is a non-custodial wallet that collaborates with DFX (for example one that opens the app with its
  `wallet` parameter, embeds it, or hands its customer over through a redirect).

Do not conflate the two. A WalletPartner never gets the VipPartner dashboard or its operations, and no wallet
integration, embedding or `wallet` parameter is ever a reason to show, open or request the dashboard. Access to the
dashboard stays the API's decision, read from its capabilities (`canManagePartnerOnboardingFee`,
`canViewPartnerCustomerOverview`); the app grants nothing by role. A role check in the app may only narrow what is shown
(for example, customer names only for exactly `VipPartner`), never open a page or an operation.

### Compatibility constraints

Names that other systems or released clients read stay as they are until a pull request of their own, agreed with
their owners, renames them; an unrelated bulk rename of an API contract is not allowed. A pull request that touches
one of them keeps the name, uses a precise term around it, and says in its text that the name is legacy:

- the API routes `partner/customers`, `partner/customer`, `partner/commission` and `partner/onboardingFee`, the
  capabilities `canManagePartnerOnboardingFee`, `partnerOnboardingFeeAttributesToCaller` and
  `canViewPartnerCustomerOverview`;
- the route `/partner/onboarding-fee`, which `LOGIN_RETURN_PATHS`, the navigation, the sitemap, bookmarks and the
  sign-in return of the DFX Web Wallet use;
- the translation namespace `screens/partner`, whose keys the catalogs share;
- existing files, types and functions such as `src/components/partner/`, `PartnerCustomer`,
  `partner-onboarding-fee.screen.tsx` and `usePartnerOnboardingFeeGuard`, the handbook groups `partner-*` and their
  baselines, and the line `Customers and partners notice` of the pull request template, which open pull requests
  answer.

### Legacy uses to replace when they are next changed

The audit of 2026-12-17 found the bare term in about 30 source files under `src/`, in the end-to-end and full-stack
specs and in their documents. Besides the names above it means different things there, which a change replaces with
the precise term:

- the dashboard's caller (the role value `Partner` in synthetic sessions, "Partner-like caller" in tests): VipPartner where the dashboard role is meant;
- the site or wallet that embeds the app, passes `redirect-uri` or hides the receiving address (comments in
  `buy-info.screen.tsx`, `sell-info.screen.tsx`, `login-redirect.ts`, `link.screen.tsx`, `store.hook.ts`,
  `app-handling.context.tsx`, `receiving-address.tsx`, `installable-app.ts`, `connect-mail.tsx`,
  `account-merge.screen.tsx`): WalletPartner where it is a non-custodial wallet, otherwise a precise term such as
  "embedding site" or "integrator";
- the KYC provider of the redirect in `kyc.screen.tsx`: "KYC provider".

That makes three meanings, which is why the bare term is not allowed.

The legal entity names "General partnership (OHG)", "Limited partnership (KG)" and "Organization with partners" of the
KYC forms and the support issue type `PartnershipRequest` are other words with a fixed legal or API meaning; this rule
does not touch them.

## Translations

The catalogs in `src/translations/languages/` (German, French and Italian) carry
the same texts. A pull request that adds, renames or removes a text does so in
every catalog, with a real translation in each, and keeps the `{{placeholders}}`
of the text in every language (#1720, #1722, #1740).

The lint job enforces this with `node scripts/checks/translation-catalogs.mjs`:
it fails when a namespace of a catalog holds the same key twice (two pull
requests that add the same text merge without a conflict, and JSON keeps only
the last translation), when a catalog lacks a text another one has, when a
translation is empty or not a string, or when the placeholders of one text differ between the
languages or drop a placeholder of an English key. Run it locally before you
push a catalog change. Whether each text is really translated, and not copied
from another language, is still checked in review.

Each catalog is a chunk of its own that loads on demand (`languageCatalogs` in
`src/translations/index.ts`, #1181): app code loads catalogs only through
`languageCatalogs`. A static import from a module the entry chunk reaches puts
that catalog in the entry chunk again. English needs no catalog,
its keys are the texts. `LanguageGate` in `App.tsx` shows the loader until the
visitor's catalog is there, and a new language is added to `languageCatalogs`.

## Overlays

An overlay is anything that lies over the page: a dialog, a full-screen list, a
picker, a sheet, an image viewer. Every overlay keeps these five rules, and a
reviewer checks each of them for every overlay a pull request adds or changes:

1. **Opaque surface.** Nothing of the page behind shows through the overlay's
   content or runs into it; a dimmed backdrop around a dialog is fine, a
   transparent surface is not.
2. **A visible close or back control** on the overlay itself, at its top left
   (see [Navigation: the way back](#navigation-the-way-back)). The app's header
   is not enough: the DFX Web Wallet and an embedded widget show none.
3. **Escape closes it**, and so does a click on its backdrop where it has one.
   Closing returns to the page with its state intact.
4. **Checked on a mobile width** (390 px) as well as on the desktop width.
5. **A screenshot test** in the visual gate (see
   [Visual regression tests (Playwright)](#visual-regression-tests-playwright))
   shows it open, on both widths.

`src/components/modal.tsx` (`Modal`) owns rules 1 to 3, so an overlay goes
through it: its `onClose` is required, it draws the opaque surface (`dialog`:
a white card on a dimmed backdrop; `fullscreen`: a white page below the header),
the header row with an optional `title` and the close control, Escape and the
backdrop click. A `dialog` requires its accessible name (`label`); a
`fullscreen` overlay is announced as a dialog only with a `label`, otherwise as
part of the page the header names. A caller brings only its content;
`closable={false}` keeps the close control visible but inert while an action
must not be left. `src/__tests__/overlay-contract.test.ts` (unit tests) refuses
a hand-made overlay (`fixed inset-0`, `createPortal`, `aria-modal`) anywhere
else in `src/` unless it is listed there with the reason it cannot use `Modal`,
checks that each listed one still has a dialog role, Escape and a Close control,
and that every `Modal` has an `onClose` and every dialog a `label`.

The rule comes from the add-bank-account dialog of the wallet's sell page
(#1905): the `dialog` variant of `Modal` left the surface and the close control
to each caller, and that caller had neither, so the sell form showed through the
form and there was no way back. `e2e/wallet-sell-bank-account-dialog.spec.ts`
pins it open on both widths.

## Navigation: the way back

The top left takes the user back to what they did before; a "Close" button at the
bottom is not needed. A user is never left on a page they cannot get out of.
Binding for every page, sheet, dialog and overlay of the app, the DFX Web Wallet, KYC, the
compliance and staff pages and the widget build:

1. **One way back, at the top left.** Every page, sheet, dialog and overlay has
   exactly one way back in its header at the top left: a back arrow for a page
   or a step of a flow, an X for a sheet, dialog or overlay. It returns the user
   to what they did before.
2. **No Close at the bottom.** No separate "Close" / "Schliessen" button at the
   bottom whose only effect is the same as that control. Buttons that do
   something else stay: confirm, save, continue, a "Done" that completes an
   action, the Cancel of a running operation with an effect of its own, and the
   second choice of a decision (Cancel next to Confirm refund, Back next to
   Confirm and send).
3. **No screen without a way out.** The control at the top left is always
   present, visible without scrolling, reachable by keyboard (Escape closes a
   dialog) and by screen reader (it has an accessible name), and it works also
   when the page was opened directly by its URL or after a reload with no
   history before it: it then leads to the nearest parent page, never nowhere.
4. **The very top left, before anything else.** The way back stands at the very
   top left of its page, card, sheet, dialog or overlay and is the first element
   there: no title, logo, text or empty row stands above it, and nothing stands
   to its left. A title stands beside it on its right, or below it, never above
   it. A screen nested in a card that has its own header puts its way back into
   that header, not into its content. The rule comes from the sign-in on
   `/wallet`, where a back arrow stood in a row of its own below the card's
   title (owner order of 2026-12-26).

The shared controls keep the rule by construction, so a screen brings only its
content:

- **App header** (`src/components/navigation.tsx`): the back arrow at the left.
  Without a screen's own `onBack` it calls `useBackNavigation`
  (`src/hooks/back-navigation.hook.ts`): with a page of the app before it, it
  goes back one step; without one (opened by a link, typed in, reloaded as the
  first page of the tab, or reached by a redirect that replaced the first page,
  such as the removal of URL parameters) it replaces the page with the nearest parent path
  that the route table of `src/App.tsx` answers with a page of its own (never a
  path that only a "not found" catch-all such as `compliance/*` answers), and
  `/` at the latest. Which pages lie before is followed from the router's own
  navigations (`useTrackAppHistory` in the layout: a push is one page deeper, a
  replace keeps the depth, a pop returns to it, a page from before a reload
  takes the position the browser kept), never from the browser history alone,
  so a widget or the library (memory router) and a page whose URL parameters
  the app removed are judged right. A screen never uses `navigate(-1)` as its
  way back: in a tab opened on that page it leaves the app or does nothing.
- **`Modal`** (`src/components/modal.tsx`, see [Overlays](#overlays)): the X at
  the start of its header row, before the title.
- **`PasskeySheet`** (`src/components/home/wallet/passkey-sheet.tsx`): the X at
  the top left of every sheet of the DFX Web Wallet, next to the title, sticky
  while the sheet scrolls; Escape and a click beside the sheet close it too.
- **`PasskeyWalletPage`** (`passkey-wallet-page.tsx`): the back arrow of every
  subpage of the DFX Web Wallet (Receive, Send, Buy, Sell, Support, hardware wallets, and with
  `walletGlassDesign` on the two choice pages, the wallets, the recovery words, the other app and blocking the passkey). A step inside a page (the
  e-mail steps of a new support ticket) takes the arrow over and returns to the step before.
- **`PasskeyFlowFrame`** (`passkey-login-frame.tsx`): the steps of the wallet's
  sign-in take their way back as `back` and show it at the very top left. In
  the sign-in card of the standalone design (`AuthSurface` of
  `src/screens/home.screen.tsx`) the frame hands it to the card
  (`PasskeyFlowBackSlot`), which draws it as the first element of its header,
  before the card's title, with its arrow at the card's left content edge; it
  never stands in a row of its own below that title. Without the card the frame
  draws it first, before its content. On a
  wallet page (no app header) every screen after the login card has it: the
  welcome and password steps return to the step before, and the choice after a
  dismissed passkey prompt and the error, unknown-passkey and open-elsewhere
  cards return to the login card in place (no new start of the wallet, whose
  restore of a kept session would show the same card again). After a prompt
  `/wallet` opened by itself the choice stands in the login card's place: the
  other cards return to it. The login card, that choice and
  the platform screens (system too old, wrong host, blocked, in-app browser)
  lead "Back to DFX" (see
  [The wallet is a product of its own](#the-wallet-is-a-product-of-its-own)).
  On `/login/passkey` the arrow of the app header is their way back, and no step draws
  a second one: also the welcome, password and e-mail steps take no `back`
  there (the e-mail step keeps "Use a passkey instead" among its actions). The
  unlock step of a session a reload reopened offers "Use another passkey" there
  (an e-mail account: "Use a passkey instead") as an action below its form: the
  header's arrow keeps that session, so choosing Passkey again would only show
  the same step, while the action leaves it in place and opens the passkey prompt. Every other password step ends its
  session when the arrow removes it, so it offers no such action.

Allowed exceptions, each with its reason; the tests below refuse any other:

| Where                                                                                     | What                       | Why                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` (start page)                                                                          | no way back                | Nothing comes before it; the menu at the top right leads everywhere. With a partner redirect it shows the way back to the partner.                                                |
| `/wallet` (wallet home)                                                                   | no way back                | The start page of the open wallet, a product of its own; its login card leads "Back to DFX" (see [The wallet is a product of its own](#the-wallet-is-a-product-of-its-own)).      |
| `/pl`, `/pl/assign`, `/pl/result`                                                         | no way back                | The end point of a merchant QR code: no page of this app comes before it, and the payer returns with the wallet or browser that opened the link.                                  |
| `/pl/pos`                                                                                 | no way back                | The merchant's point-of-sale terminal: a way back would lead the customer at the counter out of the terminal.                                                                     |
| `headless=true` in a frame, a widget or with a partner redirect; embedded without a title | no header                  | The partner's frame or app draws the navigation; the buy and sell info pages show Close there (next row). `headless=true` in a tab of its own keeps the header with its way back. |
| `/buy/info`, `/sell/info`                                                                 | Close at the bottom        | Shown only in a frame, a widget or with a partner redirect: it hands the customer back to the partner app (`closeServices` CANCEL), which the way back of the app cannot.         |
| buy, sell, swap and Safe completion                                                       | Close at the bottom        | Completes the flow: sends the result to the partner app, or opens the account page.                                                                                               |
| side panel of the recommendation graph (`/compliance/recommendations/:id`)                | X at the panel's top right | A panel inside the page, not an overlay: the X folds it, the arrow of the header is the page's way back.                                                                          |
| Cancel payment panel (`passkey-cancel-payment.tsx`)                                       | Close after a failure      | Folds the panel inside the transaction page, whose arrow leaves it; with `walletGlassDesign` it closes the review, a page of its own, back to the transaction.                    |
| sign-in while the passkey prompt runs (`connect-passkey.tsx`), wallet creation            | Cancel at the bottom       | Gives the running passkey ceremony up (an operation with an effect of its own).                                                                                                   |
| views inside a sheet (wallets, imported wallets: password, details, add)                  | Back at the bottom         | Returns to the sheet's view before; the X at the top left closes the whole sheet.                                                                                                 |
| Back with its own target (personal IBAN, link, staff KYC required, error hints, warnings) | Back at the bottom         | Leads to the stored start of the flow (`goBack`), the account page or the step before, not to the page before in the history.                                                     |

Enforced by tests:

- `src/__tests__/app-routes.test.tsx`, "the way back of every route": every
  route of `src/App.tsx` (also a new one, the table is read, not copied) is
  opened directly by its URL with no history and must lead back to a parent page
  of its own, never to itself, an unknown path or a catch-all; with a page
  before it, it must lead back to that page. Explicit cases pin the parent of
  deep routes.
- `src/__tests__/navigation-rule.test.ts`: fails on a visible "Close" button (a
  button whose label or text is the translation key `Close`) outside the listed
  files with their reasons, on a screen that switches the way back of the header
  off (`backButton` other than `true`, or `noHeader`) outside the listed
  screens, when the header, `Modal`, `PasskeySheet`, `PasskeyFlowFrame` or the
  header of the sign-in card no longer puts its way back first, and on a screen
  that clears its URL parameters by a push instead of replacing its history
  entry (the pushed copy of the page would make its way back lead to the page
  itself).
- `src/__tests__/navigation.test.tsx` and `src/__tests__/modal.test.tsx`: the
  back arrow goes back with history and to the parent page without, and the X
  of `Modal` comes before its title.
- `src/__tests__/home-screen.test.tsx`, "the way back of a sign-in step in the
  auth card": the step's way back is the first element of the card's header,
  before its title, exactly once, with no row of its own below the title, and
  it follows the step's label and handler (a new handler under the same label
  keeps the same button and only the newest handler runs).
- `e2e/wallet-entry.spec.ts`, "/wallet sign-in: the way back at the very top
  left of the card" (visual gate): measured in the browser at 390 px and
  1280 px on the login card (also with the longest title, the French one), the
  error card, a blocked platform (also with the German title), the choice after
  a refused prompt and the welcome step, nothing of the card lies above the
  way back or to its left, the title does not touch it and its first line
  (also of a wrapped title) stands beside it on the right, its touch target is
  44 px, its focus ring - the wallet shell's 3 px ring, which the way back draws
  inside its touch target (`outline-offset: -3px`, as the rate details and the
  rows of a support card do), read with the button focused by the keyboard -
  lies inside the card's border, and its arrow stands at the card's left
  content edge.
- `src/__tests__/connect-passkey.test.tsx`, "outside a wallet page", and the
  unit tests of the welcome, password and e-mail steps: on `/login/passkey` the
  choice, welcome, password and e-mail steps draw no way back of their own, neither in
  the card's header nor inline; the e-mail step keeps "Use a passkey instead"
  among its actions.
- `src/__tests__/connect-passkey.test.tsx`, "ConnectPasskey after a reload":
  on `/login/passkey` the unlock step of a kept wallet offers "Use another passkey"
  (with `walletReload` and `passwordWallet` on, `walletPasskeyOnOpen` off), and the unlock step of a fresh sign-in and the set
  step after a registration do not.

## DESIGN.md is binding for every UI change

[DESIGN.md](DESIGN.md) is the one source of the app's design: its values, its
components with their states, its page patterns and its wording. This section
says only what it binds; the design rules themselves stand there.

- **A migrated page or component** follows it entirely. Which pages are migrated
  says the column `status` of `docs/page-inventory.csv`: `done`, and `pilot` from
  the pull request on that moves the page.
- **Every other UI change** follows it for what it adds or changes, as far as the
  present look of the page allows. It need not move the page, and it never takes
  a migrated page or a shared component away from `DESIGN.md`.
- **Renderings and pages with a look of their own** keep it: the widget, iframes,
  RealUnit, the VipPartner and the WalletPartner dashboard and the others in
  "Where this design applies" of `DESIGN.md`.
- **A rule that is missing or does not fit** is changed in `DESIGN.md` first, in
  the same pull request or an earlier one, and never solved in the page alone.
- **Tokens are generated.** Change the value in `DESIGN.md`, run
  `npm run design:tokens` and commit the result; never edit
  `src/styles/design-tokens.css` or `tailwind.design-tokens.js` by hand.
- **A new, moved or removed route** changes its row in
  `docs/page-inventory.csv`, and a pull request that migrates a page changes its
  status.

The lint job enforces what a script can see: `npm run design:lint` (the format of
`DESIGN.md` and the contrast of its colours), `npm run design:tokens:check` (the
generated files are current) and `npm run design:pages` (every route has its
row). Whether a page follows `DESIGN.md` is checked in review.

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

### Dark mode

A link with `?dark=1` or `?theme=dark` turns the standalone app dark
(`src/util/theme-url.ts`, `src/contexts/theme.context.tsx`): `html` and `body`
carry the class `dark`. `src/styles/dark-mode.css` gives the theme's colour
classes their dark value, so a screen built from theme colours needs nothing of
its own.

- A colour the theme does not define (an arbitrary value or an inline style) has
  no dark value: give it one with a `dark:` variant or `useThemeContext`. A
  component `/wallet` shows as well takes a rule in that file instead, because a
  `dark:` variant would reach the light wallet.
- A new light surface, dark text or line class needs its rule in that file.
- Exception: a migrated page (see
  [DESIGN.md is binding for every UI change](#designmd-is-binding-for-every-ui-change))
  uses the generated tokens, whose dark values come from `DESIGN.md`. It needs
  and gets no rule in that file and no `dark:` variant.
- A design that stays light carries `data-dfx-theme="light"` on its root, as
  `/wallet` and the WalletPartner dashboard do; a chart there takes `alwaysLight`.
- The widget is always light. Light mode never changes through these rules.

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

The full-stack harness under `e2e-stack/` runs the four services of the product
together: this frontend (app and widget), the DFX API with its Postgres,
[DFXswiss/front-api](https://github.com/DFXswiss/front-api) as the one public
HTTP entry in front of the backends, and
[DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api) with its own
Postgres, its sync service and a Bitcoin regtest chain. External providers are
mocked. Unlike the visual-regression gate under `e2e/` — see
[Visual regression tests (Playwright)](#visual-regression-tests-playwright)
above, which answers the API itself — this harness runs the real services and
real HTTP between them, driven by Playwright in Chromium.

Each spec file of the harness exists once; `e2e-stack/test-environments.json` says whether it runs in `ci`, `dev`,
`stg` and `prd`. What that means, when a test may run against dev, stg or prd, and what is planned:
[Test environments](docs/test-environments.md).

### Tests on demand

No heavy check runs in the CI. Pull request CI runs only the light checks (lint, Markdown format, the type check
and Jest in its scope), each job with a limit of 9 minutes or less (see [CI start rule](#ci-start-rule)). Of the heavy
test runs a check only judges whether their result rows meet the criteria (`heavy test rows` and `release gate`, see
[Heavy tests and response times](#heavy-tests-and-response-times)). No workflow starts such a run, neither on an event
nor by hand.

The heavy test runs, among them the full-stack E2E (`e2e/...`), the visual regression (`visual/...`), the handbook
image with its container smoke (`handbook image`) and the security scans with CodeQL and `npm audit` (`security/...`),
take place outside the CI:

- the nightly measuring run of agent.dfx.swiss renews the rows (`.agent/measuring.json`);
- `node scripts/test-runs/start.js "<run>"` runs one by name, for example in a test VM, and enters its row;
  `node scripts/test-runs/touched.js origin/develop` names the runs a branch needs, and only those run;
- `npm run e2e:stack -- specs/<file>` runs spec files of the full-stack harness without entering a row.

An agent starts one only as the
[A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#tests-result-lists-and-coverage) says. The
Review 1, draft, release, deployment, merge, secrets and feature switch rules still apply.

Before a heavy test run is started, the newest result of the same run without the change is checked. If it is red,
the run starts only when the fixes for its failures are in the exact commit to be tested: a fix merged into `develop`
that the branch does not contain is no fix, and neither is an open draft. Otherwise the run does not start; the fixes
go into the branch first. A run whose red result is known in advance proves nothing.

The visual baselines, which are files and no test, are made outside the CI as well: `node scripts/visual/render.mjs` (see
[Updating baselines](#updating-baselines)).

**A full-stack run** takes the backends from the checkouts beside this repository, or from the paths and images in
`E2E_API_REPO`, `E2E_WALLET_API_REPO`, `E2E_FRONT_API_REPO` and their `E2E_*_IMAGE`
([`e2e-stack/README.md`](e2e-stack/README.md#relationship-with-the-other-repositories)). Check out there the commits the
run is to prove: the heads of `develop`, or of a backend pull request in addition.

#### The switch set of a run

`E2E_SWITCH_SET` chooses the feature switches `e2e-stack/scripts/run.sh` builds the app with:

- `test` (the default): the test switch set `src/config/features/test.json`.
- `prd`: `src/config/features/prd.json` of the checkout. wallet-api of the loc app then runs STG's test
  profile: it has none of Production, and the A38 method keeps the switches of both equal.

A build with `prd` takes more from Production than the switches, because the app reads the name of the chosen file as its
environment: it ignores the runtime switch-offs of the tests (`window.__dfxWallet…Off`), offers no key pair login of DEV
and treats regtest as a hosted build does. front-api runs with its own test set in both sets (`FEATURE_ENV=test`, below),
whatever its `prd.json` holds.

The setup of the tests stops a run whose app images were built with another set. A row of `docs/test-results.csv` is a result with the set `test`: a run with `prd` is
entered nowhere, and `scripts/test-runs/start.js` starts none.

The cases read the position of a switch from the set of the run (`e2e-stack/specs/fixtures/feature-switches.ts`), never
from a copy. While a switch is off, some of them still fail or skip instead of proving what the switch then defines, so a
red case with `prd` is no proof of a defect of the app. A new or changed case follows its switch with `followSwitch`, or
`followWalletApiFeature` for a feature of wallet-api (`e2e-stack/specs/fixtures/follow-switch.ts`), and never skips.
What a case proves while its switch is off, for example that a route shows what the app shows for an unknown path, is in
`e2e-stack/specs/fixtures/switch-off.ts`.

`e2e-stack/scripts/switch-report.mjs` lists per switch how many cases ran in which position, from Playwright's JSON
report of a run over the whole suite. It fails when a case failed, ran a switch in another position than the set has,
or was skipped without a reason or while an app switch it follows is off, and when no case followed a switch in which
the two sets differ. A case skipped with a reason, such as a wallet-api without the feature or a shared case whose page
is switched off, is listed: it is no evidence. No workflow and no run of `runs.json` calls it.

Run the files in question with `prd`:

```
E2E_SWITCH_SET=prd npm run e2e:stack -- specs/smoke.spec.ts
```

A spec file directly in `e2e-stack/specs/` that has recovery words or a private key on its pages keeps no trace,
screenshot or video of a failure, and its steps name no such secret (`e2e-stack/specs/fixtures/no-recording.ts`). The
shared `e2e-stack/specs/shared/wallet-security.spec.ts` shows the words of a test wallet without value and keeps its
recordings.

A pull request that adds or changes a website function must add or update the
real test of that function in this harness. See
[Real tests](#real-tests). Opening the route, or injecting a finished session,
does not meet that rule.

Coverage of the route tree is enforced, not tracked by hand. The suite reads the
route definitions out of `src/App.tsx` and fails if a route is claimed by no test
file or by more than one, and if a route was never actually opened by any test:
after a run without a filter over the whole suite (`E2E_FULL_RUN=1`), and after a
run of whole spec files for the routes those files claim. The browser records every navigation it
makes, and the gate compares that recording against the route list, so a claim
pointing at a file that never visits the route does not satisfy it. Adding a route
therefore means adding a claim in `e2e-stack/specs/registry/` and a test that
navigates there. The ownership half — one claim per route, and every claim
naming an existing suite — needs no stack, so the lint job runs it with the light
checks (step `Check route ownership`; see [CI start rule](#ci-start-rule)); a route added without its claim fails
there (#1686, #1699, #1717, #1719). The same step loads every spec file of the harness that
`e2e-stack/test-environments.json` sets `"ci": true` (`playwright test --list`, no stack and no browser; that file names
every spec file once with the places `ci`, `dev`, `stg` and `prd`, see `e2e-stack/README.md`, "Where a test runs";
loading the config fails on a wrong line, and the light check also fails on a spec file without its line, which a run
takes as `ci` only with a notice), so a spec file Playwright refuses to load fails there instead of stopping every
full-stack run before its first test (as `test.use({ channel, launchOptions })` inside a describe group did in run
49740268281). It also runs the unit tests of the harness's own fixtures (`e2e-stack/specs/*.unit.spec.ts`, for example
the PDF text reader of the receipt cases), which need no stack, no browser and no page either. The navigation half runs
after a run of the whole suite over all its navigations, and after a run of whole spec files over theirs. Opening a route
satisfies only this route gate. It does not satisfy
[Real tests](#real-tests).

Run locally:

```
npm run e2e:stack
```

Details: [`e2e-stack/README.md`](e2e-stack/README.md).

<a id="the-passkey-wallet-in-the-harness"></a>

### The DFX Web Wallet in the harness

The harness also runs the DFX Web Wallet's backend: [DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api)
with its own Postgres, its migrations and its sync service. The sync service reads a Bitcoin regtest chain
(bitcoind and electrs, as in wallet-api's regtest profile) and takes its prices from a mock of the price
source. front-api forwards `<api>/v1/wallet/*` to wallet-api and every other path it does not answer itself
to the DFX API, as in the deployed environments. The browser uses a Chromium virtual authenticator with the PRF
extension, so registration and login are real WebAuthn ceremonies. A change to a DFX Web Wallet function
therefore gets its real test in this harness like any other website function
(`e2e-stack/specs/passkey-wallet.spec.ts`, `e2e-stack/specs/passkey-imports.spec.ts` for imported wallets, and
the fixtures in `e2e-stack/specs/fixtures/passkey-wallet.ts`,
`wallet-api.ts` and `regtest.ts`). The hosted relying parties are in the harness too: wallet-api in STG and DEV,
the app built with the API and public URL of STG and DEV and the test switch set `test.json` on
`stg-app.dfx.swiss` and `dev-app.dfx.swiss` over HTTPS inside the sandbox
network, and the same builds on `http://localhost` (`e2e-stack/specs/passkey-wallet-hosted.spec.ts`; since the owner
decision of 2026-12-20 (no hosted Regtest) the isolated loc build of DEV's profile, `frontend-locdev`, takes the cases
that ran on the DEV build for wallet-api's switches in DEV: `passkey-portfolio.spec.ts` (its Spark case; its cases of
the total need an account without a Spark holding and run on the loc pair), `passkey-reload.spec.ts`,
`passkey-open.spec.ts`, `passkey-open-bfcache.spec.ts`, `passkey-wallets.spec.ts`,
`passkey-wallets-scan.spec.ts`, `passkey-wallets-recognition.spec.ts`, `passkey-password-once.spec.ts`,
`passkey-password-manager.spec.ts`, `passkey-imports-password.spec.ts`, `passkey-custom-fee.spec.ts`,
`passkey-custom-fee-entry.spec.ts`, `passkey-fiat-values.spec.ts`, `passkey-fiat-values-bound.spec.ts`,
`passkey-cancel.spec.ts`, `passkey-cancel-fee-limit.spec.ts`, `passkey-tx-links.spec.ts`,
`passkey-password-wallet.spec.ts`,
`passkey-password-functions.spec.ts` (except its receive case, which runs on the loc pair),
`passkey-reload-pages.spec.ts`, `passkey-load-reload-pages.spec.ts`,
`passkey-business-history.spec.ts`, `passkey-business-history-cases.spec.ts`, `passkey-offline-kept.spec.ts`,
`passkey-offline-password.spec.ts`, the link case of `passkey-fiat-balances.spec.ts`, `offline-start.spec.ts`,
`passkey-email.spec.ts`, `passkey-transaction-confirmation.spec.ts`, whose case with STG's switches runs on
`frontend-locstg`, the Bitcoin case of `passkey-open-crypto-pay.spec.ts`, whose case with STG's switches runs on
`frontend-locstg` too, `passkey-btc-amount.spec.ts`, `passkey-fiat-values-cases.spec.ts`,
`passkey-custom-fee-cases.spec.ts` and `passkey-cancel-cases.spec.ts`, whose send flow is
`e2e-stack/specs/fixtures/passkey-send-flow.ts`, the password case of `passkey-spark-identity-proof.spec.ts`, the
password wallet cases of `passkey-last-passkey.spec.ts` and `passkey-exit.spec.ts`, and the password wallet case of
`wallet-entry-points.spec.ts`;
`e2e-stack/specs/fixtures/hosted-wallet.ts`; e2e-stack/README.md, "The hosted relying parties").
`passkey-unconfirmed-forward.spec.ts` and the five `passkey-speed-up*.spec.ts` run on the isolated loc build of DEV's
profile (`frontend-locdev` on `http://localhost:3005`, against `wallet-api-locdev`), and the off position of
`passkey-speed-up-switch.spec.ts` on the isolated loc build of STG's profile (`frontend-locstg` on
`http://localhost:3006`, against `wallet-api-locstg`); e2e-stack/README.md, "No hosted Regtest".

wallet-api, front-api and the API run at the commit their checkouts beside this repository are at, normally the
head of `develop` (see [Tests on demand](#tests-on-demand)). An app pull request and a
backend pull request of one change may also run together, with both checked out for one run; that run comes in
addition, because each pull request is green against the current `develop` of the other repositories (see [No app pull
request waits for the backend](#no-app-pull-request-waits-for-the-backend)).

front-api runs with its own switch set for test harnesses, `FEATURE_ENV=test` (its `config/features/test.json`, every
feature on), whenever the front-api commit under test ships it. A front-api commit from before that set existed (for
example its `staging` and `main` until its release carries it) refuses `test` at boot; the harness then starts it with
its set of local runs, `loc`, which there selects the same empty configuration, as no feature existed yet.
`e2e-stack/scripts/up.sh` reads which of the two the image holds (`e2e-stack/scripts/front-api-feature-env.sh`) and
stops when it holds neither; it never starts front-api with the file of a deployment (`dev`, `stg`, `prd`) or without
`FEATURE_ENV`. `scripts/checks/e2e-stack-front-api-feature-env.test.mjs` (a step of `Lint and Markdown format`) checks
that choice and its wiring.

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

Lightning and Spark of the DFX Web Wallet get their real test on the DEV pair of the harness, whose sync service runs
wallet-api's Spark simulator, a test double of wallet-api for isolated tests only (`wallet-sync-dev` with the
test-only start command `sync-hermetic` of wallet-api's build target `e2e`; e2e-stack/README.md, "Spark in DEV"):
`e2e-stack/specs/spark-lightning.spec.ts`, in the default project with every other spec, so a run of `Full-stack E2E`
runs it. The DEV build of the app scans, receives, pays and confirms as a visitor does; the simulator pays and
receives inside its own ledger, with the shapes of mainnet, and the harness runs no Spark network, Lightning node or
Breez key of its own. Each case follows wallet-api's switches in DEV: cases 1, 3 to 6 and 8 to 10 are skipped with their
reason while one they need is off, cases 2, 7 and 11 to 17 prove the off position instead (12 only for a wallet
package without `cancelSend`; it is skipped, as the app pins one that has it; the reality declaration names what each
proves in which position). What the cases leave out, and what a green run does not prove, is in the reality declaration of
`docs/test-architecture.md`. The OpenCryptoPay view of a payment link has its own spec on the same pair and on the
isolated loc builds, `e2e-stack/specs/passkey-open-crypto-pay.spec.ts`.
