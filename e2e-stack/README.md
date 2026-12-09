# Full-stack E2E harness

## What this is and what it's for

This harness runs the full application in one pass: the frontend, a real API, and a real Postgres database. A pull request is checked against the real interplay of those parts before merge, not only against unit-test mocks. The goal is confidence that screens, API contracts, and persistence still work together after a change.

## What is real and what is mocked

**Real**

- Postgres — freshly created, ephemeral, and schema-built via TypeORM's `synchronize` from
  the entities (not via the real migration chain — see below). The data directory is the named
  volume `e2e-db`, removed by `down -v`, because an anonymous volume is replaced when the
  container is recreated.
- The API
- The frontend
- wallet-api, the passkey wallet's backend, with its own Postgres (the real migration chain runs there),
  its sync service, and a gateway that forwards `/v1/wallet/*` to it as front-api does (see
  [wallet-api](#wallet-api) below)
- A Bitcoin regtest chain (Bitcoin Core and electrs) as the chain the wallet-api sync service reads and
  sends to; regtest is the network the passkey wallet uses on the `localhost` relying party

**Mocked**

- All external providers: banks, KYC/AML (for example SumSub, Dilisense, Scorechain), exchanges, blockchain nodes, pricing, storage, and similar outbound integrations
- The price source of the wallet-api sync service (CoinGecko behind DFXswiss/pricing-proxy): `images/price-mock`

Mocking happens on two levels at once:

1. The API runs with `ENVIRONMENT=loc` and mocks outbound calls itself.
2. The stack sits on a Docker network with `internal: true`, which has no route to the internet at all.

A test therefore cannot structurally reach any real payment provider or other external service, even if application code tried to.
Scorechain is mocked this way: see `SCORECHAIN_LOC_MOCK` in `env/api.env`.

A provider that is only switched off here — for example through
`DISABLED_PROCESSES=*` — is not mocked, and the functions that depend on it are
not covered. Such a provider gets a mock in the API's `loc` mode that simulates
every response form known from production. See "Complete test coverage is
mandatory" in CONTRIBUTING.md.

### Schema: synchronize, not migrations

Postgres schema is created via TypeORM's `synchronize: true` (`SQL_SYNCHRONIZE=true` in
`env/api.env`), directly from the API's entity definitions. The real migration chain does
**not** run here (`SQL_MIGRATE=false`) — a fresh database fails partway through it, because
one migration (`1784807670011-AddRealUnitWalletApp.js`) requires a seed row that the loc
seed step has not created yet at migration time. See `env/api.env` for the full account of
why `SQL_MIGRATE=true` was tried and reverted.

This means the harness does **not** exercise the migration chain and gives no assurance that
migrations apply cleanly to an existing database. Migrations are verified by the API
repository's own test suites, which run against a real Postgres instance there.

## Quickstart

One-shot run (bring the stack up, run the tests, tear everything down):

```bash
npm run e2e:stack
```

Manual exploration (leave the stack up, poke around, then tear down):

```bash
npm run e2e:stack:up
# … use the app …
npm run e2e:stack:down
```

After `e2e:stack:up`, the following host ports are available for debugging (override with env vars if needed):

| Service  | Env var             | Default host URL      |
| -------- | ------------------- | --------------------- |
| API      | `E2E_PORT_API`      | http://localhost:3000 |
| Frontend | `E2E_PORT_FRONTEND` | http://localhost:3001 |

Open `http://localhost:3001` (default `E2E_PORT_FRONTEND`) in a host browser to load the
frontend. The frontend's API base URL is baked into its JS bundle at build time
(`REACT_APP_API_URL`, default `http://localhost:3000`) — the **same** address works for a
host browser and for the browser running inside the `tests` container: on the host it hits
the published proxy port that forwards to the gateway; inside `tests` it hits the `socat`
loopback forwarder described below that relays to the same gateway. The gateway sends
`/v1/wallet/*` to wallet-api and every other path to the API. One address, two networks,
no branching needed.

That base URL is fixed at `http://localhost:3000` and cannot be changed from the outside:
`compose.yml` passes no `args` to the frontend build, so the image always gets the Dockerfile
default, and `up.sh` rebuilds the frontend image on every run, so an image you built by hand
with a different `--build-arg` is overwritten before the stack starts.

Overriding `E2E_PORT_API` therefore does not move the API for anyone but the host. The tests are
unaffected — they run inside the container network and reach the gateway through the `socat`
forwarder on `127.0.0.1:3000` described under "Writing tests", never through a published host
port. A host browser is affected: the bundle it loads still calls `http://localhost:3000`, which
no longer forwards to the gateway once you move the published port elsewhere. Leave `E2E_PORT_API`
at its default when you want to explore the app from a host browser; override it only to dodge a
port conflict when you are not doing so.

The browser inside the `tests` container opens the frontend at `http://frontend.e2e.test` (a
`sandbox` alias, because `@IsUrl()` rejects a host without a top-level domain), which does not
resolve on the host, so manual exploration stays on `http://localhost:3001`.

## Prerequisites

- Docker with Compose v2
- Node 20
- git, and internet access while `up.sh` fetches and builds DFXswiss/wallet-api the first time (the stack
  itself runs without it)
- Either:
  - the API repository checked out as a sibling directory (default `../api`, overridable via `E2E_API_REPO`), or
  - `E2E_API_IMAGE` set to a pre-built API image (skips building from a local checkout)

Relevant environment variables:

| Variable                | Role                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| `E2E_API_IMAGE`         | If set, use this pre-built API image instead of building one                                                    |
| `E2E_API_REPO`          | Path to a checked-out API repo; default `../api` (ignored when `E2E_API_IMAGE` is set)                          |
| `E2E_WALLET_API_IMAGE`  | If set, use this pre-built wallet-api image instead of building one                                             |
| `E2E_WALLET_API_REPO`   | Path to a checked-out DFXswiss/wallet-api; default: the commit in `wallet-api.ref`, fetched into `.cache/`      |
| `E2E_ELECTRS_IMAGE`     | If set, use this pre-built electrs image instead of building it from the wallet-api checkout (`docker/electrs`) |
| `E2E_LOOPBACK_UPSTREAM` | Where the tests container forwards the browser's `localhost:3000` (default `http://gateway:3000`)               |
| `E2E_PORT_API`          | Host port of the gateway (default `3000`): the API, and wallet-api for `/v1/wallet/*` — debugging only          |
| `E2E_PORT_FRONTEND`     | Host port for the frontend (default `3001`) — debugging only                                                    |
| `E2E_WIDGET_URL`        | Internal URL of the widget host (default `http://frontend-widget`)                                              |

## wallet-api

The passkey wallet talks to [DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api) below
`<api>/v1/wallet/` (`src/components/home/wallet/wallet-client.ts`). The harness runs it the way it runs in
the deployed environments, with every outside party replaced inside the `sandbox` network:

| Service       | What it is                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `gateway`     | front-api's role: `/v1/wallet` and below to `wallet-api`, every other path to `api` (`images/gateway`)       |
| `wallet-api`  | wallet-api with `ENVIRONMENT=loc`, relying party `localhost` on `http://localhost:3001`                      |
| `wallet-sync` | its sync service (same image, command `sync`), the only process that reaches electrs and the price source    |
| `wallet-db`   | Postgres of wallet-api with the roles `wallet_api` and `wallet_sync` and one login each (`images/wallet-db`) |
| `bitcoind`    | Bitcoin Core on regtest, the image and digest of wallet-api's `docker-compose.yml`                           |
| `electrs`     | romanz/electrs v0.12.1 from wallet-api's `docker/electrs`, the sync service's only chain source              |
| `price-mock`  | the price source, CoinGecko's `simple/price` and `market_chart` with fixed prices (`images/price-mock`)      |

wallet-api's entrypoint runs its real migration chain as the schema owner and then serves as the
`wallet_api` login, as on PRD. The sync service is healthy only when its `/health` says `ok`, so the tests
start once electrs has indexed the chain.

**Which wallet-api.** `scripts/up.sh` builds wallet-api and electrs from the commit in `wallet-api.ref`
(DFXswiss/wallet-api is public; the commit is fetched into `.cache/`), from `E2E_WALLET_API_REPO` when set,
or uses `E2E_WALLET_API_IMAGE` and `E2E_ELECTRS_IMAGE`. The first electrs build compiles Rust for several
minutes; Docker's layer cache keeps it afterwards. In CI the Full-stack E2E job builds both with the GitHub
Actions cache, which the E2E images workflow warms on every push to `develop`.

**Paired with a wallet-api pull request.** An app pull request that needs a wallet-api change sets
`wallet-api.ref` to the head commit of its wallet-api pull request; a full run of its branch then builds
exactly that commit. Before the app pull request is merged, the pin moves to the merged commit on
wallet-api's `develop`; a full run of `develop` or `main` (the nightly run, and the run a release needs) and a
run with `base_ref=main` fail while the pin is not on wallet-api's `develop`. A manual run of the Full-stack
E2E workflow takes `wallet_api_ref` (a branch, tag, commit or `refs/pull/<n>/head`) instead of the pin, except
in a run of `develop` or `main` or with `base_ref=main`.

**What is switched off, and why that is not a gap of the harness.** wallet-api's `loc` environment, like
every deployed one, offers Bitcoin only: Spark, Lightning and EVM answer 403 `WalletFamilyDisabled`, and
the LNURL and ENS lookups answer 403 `LookupDisabled` because wallet-api does not resolve them yet (step
7b of its sync migration plan). There is no LNURL server to mock until wallet-api's sync service contacts
one. The sync service's fee estimates come from regtest, which has none, so wallet-api answers its fallback
rates there.

### The hosted relying parties

`@dfx.swiss/wallet` uses the page host as relying party on `stg-app.dfx.swiss` and `dev-app.dfx.swiss`, and
`localhost` for a STG or DEV build served from `localhost` (README, "Developing against STG"); wallet-api in
STG and DEV accepts that second relying party through `PASSKEY_LOCAL_ORIGIN`. The harness runs both inside the
`sandbox` network (`specs/passkey-wallet-hosted.spec.ts`):

| Service                              | What it is                                                                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wallet-api-stg`, `wallet-api-dev`   | wallet-api with `ENVIRONMENT=stg` / `dev`, relying party `stg-app.dfx.swiss` / `dev-app.dfx.swiss` and `localhost` on `http://localhost:3002` / `:3003` |
| `wallet-sync-stg`, `wallet-sync-dev` | their sync services, on the same regtest chain and price mock as `wallet-sync`                                                                          |
| `wallet-db-stg`, `wallet-db-dev`     | their databases (`images/wallet-db`)                                                                                                                    |
| `gateway-stg`, `gateway-dev`         | front-api's role for `stg.api.dfx.swiss` / `dev.api.dfx.swiss` (`images/gateway`)                                                                       |
| `frontend-stg`, `frontend-dev`       | the app built as `scripts/build.sh stg` / `dev` builds it: hosted API URL, public URL and feature switches                                              |
| `tls-edge`                           | HTTPS for the four hosted names with a certificate authority made at its first start, per run (`images/tls-edge`)                                       |

The tests container trusts that authority (`images/playwright/entrypoint.sh`), and the hosted spec maps only
the four names onto `tls-edge` (`--host-resolver-rules`, `specs/fixtures/hosted-wallet.ts`): WebAuthn runs
only on a page whose certificate the browser trusts. `ensureLocalBuildPage('stg' | 'dev')` serves a build on
`http://localhost:3002` or `:3003`. That is the production build, not the development server of
`npm run start:stg` or `start:dev` (port 3001, `loc.json`); the relying party depends only on the page host, and
3001 is the `loc` app's port in this stack. The `page` fixture answers
every host outside the stack with an empty 200 (`isolateFromExternalHosts`); `allowHostedNames(page)` lets
the four hosted names through, since they resolve to `tls-edge`. `up.sh` builds both app images
from the checkout every time; there is no prebuilt image of them.

### Writing passkey wallet tests

- `fixtures/passkey-wallet.ts`: `installPrfAuthenticator(page)` adds the virtual authenticator (a
  platform authenticator with resident keys, user verification and PRF) and returns the device, whose
  passkeys a test can read, add, or clear. `openWallet`, `registerWallet`, `loginWallet`,
  `openReceiveAddress` and `openSendAmount` drive the screens. Do not combine it with `installVirtualPasskey`
  of `passkey-virtual-authenticator.ts`, which adds a fixed PRF result for the specs that never reach
  wallet-api.
- `fixtures/regtest.ts`: `payTo(address, sats)` pays from the funding wallet `e2e-funding` (up.sh mines its
  first 101 blocks), `mineBlocks(n)` confirms, `receiverAddress()` and `receivedSats(address)` give an
  address outside the wallet and what arrived there.
- `fixtures/wallet-api.ts`: reads wallet-api's database (`walletDb`, `walletAccountOfCredential`,
  `registeredAddresses`, `outgoingTransactions`), waits for the sync service (`waitForChainTip`,
  `waitForAccountSynced`, `waitForSyncJobError`), and switches the outside world:
  `whileWalletApiUnreachable(run)` makes the gateway's connection to wallet-api fail for the duration of
  `run` (the browser gets the gateway's 502 for a refused upstream connection), and
  `whilePriceSource('error' | 'malformed' | 'rate-limited', run)` changes the price source's answer
  (`setPriceMockMode` sets it without a callback). Switch back in a `finally`; the helpers that take a
  callback do it themselves.
- `fixtures/bip84.ts`: `regtestReceiveAddress(mnemonic, index)` computes a regtest receive address from
  recovery words without the app or `@dfx.swiss/wallet`, so a test can check exported words against the
  wallet it opened.

The desk loads the wallet when it opens and when the visitor chooses Settings › Reload data; it does not
poll. `reloadUntilShown(page, locator)` does what a visitor would do until a payment shows up. wallet-api
answers an address it has not synced since the account first asked about it as `syncing`, and `prepare`
refuses it with 409 `AccountSyncPending`; a test that is not about that state waits with
`waitForAccountSynced` before it sends.

A test starts from the screen. It may pay the wallet from the funding wallet and mine blocks as its
starting state; it does not write wallet-api's tables.

## Frontend widget service

The harness also builds a separate `frontend-widget` image: an isolated build of the widget/web-component entry point (`src/index-widget.tsx`, custom element `<dfx-services>`), which the normal frontend image does not exercise. It is reachable only on the internal Docker `sandbox` network at `http://frontend-widget` (default; overridable via `E2E_WIDGET_URL`). Like `frontend`, it publishes no host port.

`frontend-widget` is declared only in `compose.tests.yml`, as a dependency of the `tests` service — it is not part of `compose.yml`. That means `npm run e2e:stack:up` (which brings up only `compose.yml`) does **not** start it; only a full `npm run e2e:stack` / `docker compose ... run --rm tests` invocation does. If you are following "Manual exploration" above and expect to find `frontend-widget` running, you will not — bring up the `tests` service (or extend your manual `compose up` with `-f compose.tests.yml frontend-widget`) if you need it standalone.

Because the widget uses a closed shadow root (`shadow: 'closed'`), inspection from tests is limited to the outside view — custom element registration, element presence/size, and absence of uncaught exceptions. Shadow DOM internals are not reachable from outside the component by design.

## Writing tests

Specs live under `e2e-stack/specs/`.

Fixtures cover common setup needs such as signature login, email login, and database queries. For the authoritative, up-to-date list of fixtures (names, signatures, import paths), see `e2e-stack/specs/fixtures/` — that directory is the source of truth and may grow as the harness matures.

The harness does not use the `@dfx.swiss/react` SDK that `CONTRIBUTING.md` otherwise requires for API access: the SDK is a React hooks package built around the component lifecycle and cannot run outside a mounted component tree, while this code runs as plain Node.js in the Playwright test process. It builds requests with raw `fetch` instead. That reasoning covers the whole harness, and the harness uses it accordingly: raw `fetch` is called from 20 places across 13 files in the test process — `fixtures/api-client.ts`, `fixtures/auth.ts`, `fixtures/mail.ts`, `fixtures/regtest.ts` (bitcoind's JSON-RPC), `fixtures/wallet-api.ts` (wallet-api, its sync service's health and the control ports of the gateway and the price mock), `global.setup.ts`, `compliance.spec.ts`, `cross-cutting.spec.ts`, `kyc.spec.ts`, `kyc-continue-race.spec.ts`, `screen-sync.spec.ts`, `sell-swap.spec.ts` and `smoke.spec.ts`. `fixtures/api-client.ts` is the preferred entry point for authenticated calls, not the only permitted one; the exception to the SDK rule is scoped to `e2e-stack/` and does not extend to application code under `src/`.

The tests container starts a `socat`-based TCP forwarder on `127.0.0.1:3000` (override listen port with `E2E_LOOPBACK_PORT`, upstream with `E2E_LOOPBACK_UPSTREAM`, default `http://gateway:3000`; `E2E_API_URL` is the upstream only when `E2E_LOOPBACK_UPSTREAM` is unset) that relays to the gateway, which sends `/v1/wallet/*` to wallet-api and every other path to the real API service. Under `Environment.LOC` the API builds some URLs (notably KYC-step endpoints) as `http://localhost:3000/...` because it assumes frontend and API share a host; without the forwarder, the browser inside the Playwright container would hit itself and fail with `net::ERR_CONNECTION_REFUSED`.

The `/wallet` unlock-form cases and the payment simulation cases start a second forwarder on `127.0.0.1:3001` to the frontend. That page has to be the relying party `localhost`. The shared address `http://frontend.e2e.test` is a different host, and the ceremony form stays hidden there. The other specs keep using `http://frontend.e2e.test`.

### Encrypted columns

The API encrypts some columns at rest, for example `notification.data`, `support_log.message`,
`kyc_step.comment` and `support_message.fileUrl`; the authoritative list is
`src/shared/pii/pii-encrypted-columns.ts` in the backend repository. Check that list for every column
you match, because it grows. SQL returns `enc:v1:…` for the listed columns. Tests read such a
column only through `decryptPii` (`fixtures/pii.ts`) and never compare it in SQL — a `LIKE` or `=`
on it in a `WHERE` clause matches nothing (#1696): select the rows by unencrypted columns and compare the decrypted value in the test, waiting with
`waitForMatchingRow` (`fixtures/db.ts`) where needed. Values without the prefix are plaintext, so
fixtures may still insert plaintext. The key comes from `E2E_PII_ENCRYPTION_KEYS`, set in
`compose.tests.yml`, and must match `PII_ENCRYPTION_KEYS` in `env/api.env`.

### Sell on, swap off

The harness enables the sell request gate (`!Sell` in `DISABLED_PROCESSES` of the api service in
`compose.yml`, which overrides the value in `env/api.env`), so a sell case fails
on any refusal it does not assert itself, including HTTP 503 `TRANSACTIONS_PAUSED`. The wallet-AML
refusals, the `/sell/info` KYC and amount errors and the runtime pause each assert their own answer.

Swap stays off whatever `env/api.env` says: the API's `loc` environment sets the feature flag
`swap: false`, which forces the swap process off and leaves the swap routes unmounted, so a swap quote
or payment-info request (`POST /v1/swap`, `PUT /v1/swap/paymentInfos`) answers HTTP 404
(`Cannot PUT /v1/swap/paymentInfos`); with the flag on and the process off it would answer HTTP 503
`TRANSACTIONS_PAUSED`. `fixtures/paused.ts` holds the swap helpers: `createSwap` throws
`SwapUnavailableError` on either answer, `orSwapUnavailable` turns it into a value a test can branch
on, and `expectUnavailableQuoteOnScreen` checks that the swap screen shows the API's message and no
payment information (it also serves the sell case that pauses sell at runtime). A swap quote or
payment-info case asserts the answer it got and ends there; its other assertions run only once the API
serves swaps. The swap cases that only render the swap form or its asset lists do not depend on it.

### Switches

- The API reads its feature flags and service switches from its own `loc` environment configuration,
  not from `env/api.env`; a route switched off there answers HTTP 404 in the stack. Switch it on in
  the backend's `loc` configuration through the backend companion pull request. Do not add a
  variable for it to `env/api.env`: the API ignores it, and the test then runs against the switched-off
  route (#1685, #1686). A route whose backend guard also checks a process additionally needs
  `!<Process>` in `DISABLED_PROCESSES` here. The status code does not tell the two apart: the
  risk-status route answers 404 while `UserDataRiskStatus` is off (#1684), the `Buy` and `Sell`
  gates answer 503 `TRANSACTIONS_PAUSED` (#1686), so check the route's guard in the backend.
- `DISABLED_PROCESSES` is set for the api service in `compose.yml`; that value overrides the one in
  `env/api.env` as a whole, so it carries the full list (the platform that opens agent pull requests cannot
  commit `env/api.env`, which holds a throwaway test key). When you change it, update in the same pull request every
  place that names the enabled processes: its comment there, this README,
  `e2e-stack/docs/test-data.md`, and the root `docs/test-architecture.md` (search for
  `DISABLED_PROCESSES` and the process names). A stale list there claims a coverage the run does
  not have (#1684).
- A test reaches the outcome it asserts under the switches the stack actually runs with. A test that
  ends at a paused or switched-off answer does not test what its title says: move it to a path that
  is on, or switch the route on first (#1689). Use only input the API accepts; where the API serves
  the allowed values, take them from that endpoint instead of a hard-coded value (#1686).

## Relation to the existing suite under `e2e/`

The suite under `e2e/` is visual-regression testing (screenshot baselines). Its gate specs run on every pull request in `.github/workflows/visual.yml`, in one pinned Playwright image, and answer the API themselves; see "Visual regression tests (Playwright)" in CONTRIBUTING.md.

This harness checks function, not appearance. Draft pull requests run the
job after the three parts of Build and test. GitHub may hold fork runs as `action_required`.
Ready does not start CI. After a fresh A38 enforce pass, `dfx pr guard`
approves those waiting initial runs. In PR CI a pull request without a pair
records `mode=none` and does not bring the stack up, whatever its base or
labels: no run started by a pull request, a comment or a push may take 10
minutes or more. There is no selected/partial mode. The stack comes up in
every `workflow_dispatch` run (any `base_ref`) unless its `pr_number` names a
paired pull request, and every night at 02:00 UTC on `develop`; a release pull request
into `main` is merged only after such a run on its head (see "Starting the
long runs by hand" in CONTRIBUTING.md). A develop pull request that declares a
pair instead records
`mode=paired-attested`; the local job verifies the newest App status, and the
coordinator reruns the local job once the shared run posts its result. Both
suites exist side by side and serve different purposes.

## Paired app and backend pull requests

The app repository hosts the trusted coordinator in
[`.github/workflows/e2e-paired.yml`](../.github/workflows/e2e-paired.yml). It
uses `e2e-companion.json` in the root of each repository to pair one app pull
request with one backend pull request. The file is active only when that pull
request's own diff changes it, including `added`, `modified`, `renamed`,
`copied`, and `changed` rows; `removed` and `unchanged` are inactive. An open
app pull request's file also names that pull request as `app_pull_request`, so
it never equals a pointer left on `develop`. Both files
must name each other and both pull requests must target `develop`. Every open side must carry
its own repository's complete A38 review state at its exact head before the
coordinator runs any pull-request code. Each repository is checked with its
own pinned A38 checkout and the guard identity from
`.github/e2e-pairing/guard-identities.json`.

The coordinator runs once on an ephemeral GitHub-hosted `ubuntu-latest`
runner. Resolve and publish are privileged jobs that use a dedicated GitHub
App token on both repositories. Execution is a separate job with only
`contents: read`; it checks out both exact heads, verifies each unmerged head
against `refs/pull/<n>/head`, uses the backend deploy key only in the single
fetch step that removes it before any PR code runs, and then runs the same
stack steps as this workflow. Its checkout steps opt in with
`allow-unsafe-pr-checkout`: tooling pins `github.workflow_sha` (the
default-branch definition, never fork code), and the run job executes the
reviewed exact head without a write token and starts only after both review
gates pass. Before the run, the App posts `pending` on every
open head with a description naming both full heads and the run:
`pair app#<A>@<app head> backend#<B>@<backend head> running <run id>`. Each
head must be exactly 40 lowercase hex characters, so a 7-character prefix never
matches. The attestation replaces `running` with `run`; the full description
stays under GitHub's 140-character limit. The app-side `verify-attestation`
runs in the app's `pull_request` workflow without a token for the private
backend repository. It binds the exact app head, the app pull request, the
backend pull request number, and the newest App status on that app head; it
cannot read the backend head. The backend side (DFXswiss/backend#6154,
`scripts/e2e-pairing` `verify-attestation`) binds both exact heads. When the
backend head moves, the backend notifier dispatches to the coordinator, which
re-resolves and replaces the App status on the app head (`pending` or
`failure`), so the app-side check then fails. A `pending` running marker is not
an attestation. The coordinator polls that local run every 30 seconds for at
most 60 minutes after posting the result, then reruns its `Full-stack E2E` job
once the run has completed. After the deadline it warns without replacing the
posted status. It never falls back to an older success and never matches by
wildcard, so no second stack is started. The local stack scope checks the pair
first and records `mode=paired-attested`. The run job refuses an app head from
a fork before it checks anything of it out, because it holds the backend deploy
key.

Only `workflow_dispatch` and `repository_dispatch` start a shared run; the
schedule only reconciles. A pull-request event or a comment never starts one. A
push to the app side posts `pending` and invalidates the old result without
waiting: it reruns the local jobs whose runs have completed and cancels a
companion's local run that is still in progress, so that check ends as
cancelled instead of staying green (the pushed head's own run reads the new
`pending` status); a maintainer then starts the new run with
`gh workflow run e2e-paired.yml --ref develop -f app_pr=<number>`. Two
signals without permissions tell the coordinator about an app pull request.
The `pull_request` signal (`e2e-paired-pr-event.yml`: opened, synchronize,
reopened, closed) takes its definition from the merge commit with the base, so
it covers every pull request that merges cleanly, also a branch opened before
the push signal existed. The push signal (`e2e-paired-push-event.yml`) takes
its definition from the pushed commit, so it covers a push to a branch that
carries it, also during a merge conflict. GitHub runs no `pull_request`
workflow while a pull request has a merge conflict. A push that both signals
report invalidates twice. That never produces a false green: the second
invalidation posts the same `pending` statuses again, and at most it cancels a
companion's local run that the first one restarted, so that check ends
cancelled until the next run or the reconcile repairs it. Every push or event GitHub starts no workflow
for, for example a pull request with a merge conflict whose branch lacks the
push signal, a commit with a skip instruction such as `[skip ci]`, or a push
made with `GITHUB_TOKEN`, waits for the 30-minute reconcile, which then repairs
the companion's statuses. A backend
`repository_dispatch` takes the same invalidation path, using its `before` head
as a hint to find the previous companion at that SHA. The coordinator cancels
a run only after the re-resolved heads prove that a head of the pair moved.
Merge order is free for merges into `develop`: a merged companion is resolved
through its immutable merge commit, and the remaining open side is
re-resolved, re-reviewed and re-attested against the companion's merge
commit in a run a maintainer starts by hand. A companion closed without merge or merged into `main` or any other
base posts `failure` on the open companion. If both sides are merged,
nothing is run. A green paired run proves that the exact app and backend
heads started together against a real Postgres database and passed the full
suite and route gate. It does not prove external providers, money movement,
the migration chain, or a future merge result.
The coordinator also reconciles every open paired pull request in both
repositories every 30 minutes, on any base, and repairs divergent and stale
pending statuses. It catches a retarget away from `develop` and any lost
notification. After it invalidates a pair, it also reruns the local required
`Full-stack E2E` jobs so branch protection cannot keep seeing their previous
green result. A running marker whose shared run ended without a result is
replaced with a terminal `failure`, and the local jobs are rerun so a later
trigger can start a new shared run.
Reconcile leaves a stale review-gate pending only when every open head carries
that marker; otherwise it posts `pending`, reruns the local jobs of the open
sides, and publishes the gate result. A close-path inspection error and an
internal review-gate error are failures, never review-pending verdicts. The
resolve job sets up Node 24 before any CLI step, and a final cleanup step fails
closed after an earlier failure before the CLI runs.

Administrators install the pairing GitHub App on both repositories with commit
status read/write, Actions read/write, Contents read/write, Pull requests read,
Issues read, and Metadata read. The App is `dfx-e2e-pairing`; install it only on
`DFXswiss/app` and `DFXswiss/backend`, never on all repositories of the
organisation. Both repositories set `E2E_PAIR_APP_CLIENT_ID` and
`E2E_PAIR_APP_SLUG` as variables. The private key is **not** a repository
secret: in `DFXswiss/app`, create the GitHub Actions environment `e2e-pairing`
with a deployment-branch policy limited to `develop`, and store
`E2E_PAIR_APP_PRIVATE_KEY` as an environment secret there. The `resolve` and
`publish` jobs declare `environment: e2e-pairing`, so no pull-request workflow
— including a same-repository pull request that edits a workflow — can read it.
No `A38_GUARD_APP_SLUG` variable is used; the guard identity is the committed
per-repository map.

## Relationship with the API repository

Since wallet-api is part of the stack, the API repository's workflow, which runs this `up.sh`, also fetches
wallet-api at the pin and builds wallet-api and electrs (tagged per Compose project, `dfx-wallet-api:<project>`,
so parallel runs on one host do not collide). That workflow needs a budget like this repository's job (75
minutes) or passes prebuilt images in `E2E_WALLET_API_IMAGE` and `E2E_ELECTRS_IMAGE`.

The API repository has its own workflow that checks out this repository (`DFXswiss/app`)
to obtain `e2e-stack/`. Conversely, this harness builds the API image from a checked-out API
repo (`E2E_API_REPO`, default `../api`) or uses a pre-built image (`E2E_API_IMAGE`). The two
repos therefore depend on each other for full-stack CI: the harness lives here; the API image
and the workflow that drives the stack against API changes live in the API repository.

## Troubleshooting

**Spec changes not picked up**

`up.sh` rebuilds the `tests` image on every stack start. Compose never rebuilds an existing
image on its own, and the image `COPY`s specs at build time with no bind mounts — so without
that step a reused Compose project (including a CI path that starts the stack with `up.sh`
and runs tests from a separate shell) silently keeps the old specs. `npm run e2e:stack` /
`e2e:stack:up` go through `up.sh`, so they are covered. If you start tests by hand with
`docker compose ... run --rm tests` and skip `up.sh`, rebuild explicitly first:

```bash
docker compose -p <project> -f e2e-stack/compose.yml -f e2e-stack/compose.tests.yml build tests
```

Otherwise the **old** spec content runs silently.

**frontend-widget image not rebuilt**

`frontend-widget` is declared only in `compose.tests.yml`, as a dependency of `tests` — Compose
builds a _missing_ image automatically but never rebuilds an _existing_ one on its own. `up.sh`
therefore rebuilds it explicitly, right after the `frontend` image, once per stack lifetime. If
you bring the stack up some other way and then change `src/index-widget.tsx` or any file it
imports, the widget-affecting code changes but the image does not: `widget.spec.ts` keeps
testing the old bundle and stays green for a reason that has nothing to do with the current
code. Rebuild explicitly if you suspect this:

```bash
docker compose -p <project> -f e2e-stack/compose.yml -f e2e-stack/compose.tests.yml build frontend-widget
```

**Logs**

```bash
docker compose -p dfx-e2e-stack logs api
docker compose -p dfx-e2e-stack logs frontend
docker compose -p dfx-e2e-stack logs
```

**Traces, screenshots, videos, HTML report**

Playwright writes artifacts inside the `tests` container to `/work/test-results` and `/work/playwright-report`. Those paths are backed by named Docker volumes (`e2e-test-results`, `e2e-playwright-report` in `compose.tests.yml`). Bind mounts are not used and are not supported in the environments this harness must run in.

`scripts/run.sh` starts tests with `compose run --rm tests`, so the container is already gone when you want to copy artifacts. Read the named volumes instead (they outlive the `--rm` container). Do this **before** teardown: `down.sh` / the EXIT trap in `run.sh` run `docker compose down -v` and remove the volumes.

Volume names include the Compose project prefix (`<project>_<name>`; default project `dfx-e2e-stack`). Confirm with `docker volume ls | grep e2e-` if unsure.

```bash
project=dfx-e2e-stack   # or $E2E_PROJECT, if overridden
docker run --rm -v "${project}_e2e-test-results:/vol" -v "$(pwd)/test-results:/dest" alpine cp -a /vol/. /dest/
docker run --rm -v "${project}_e2e-playwright-report:/vol" -v "$(pwd)/playwright-report:/dest" alpine cp -a /vol/. /dest/
```

In CI the workflow does this automatically on a full run and uploads an artifact named `e2e-stack-report`. Skipped stack runs (`mode=none`) produce no artifact.

**Stack does not become healthy**

1. Confirm Docker is running and Compose v2 is available (`docker compose version`).
2. Confirm the API source is reachable: either `E2E_API_REPO` points at a valid checkout, or `E2E_API_IMAGE` is set.
3. Inspect service health and recent logs (commands above). Look for failed migrations, a port conflict on `E2E_PORT_API` / `E2E_PORT_FRONTEND`, or an image build error.
4. Tear down and retry from a clean state: `npm run e2e:stack:down`, then `npm run e2e:stack:up` (or `npm run e2e:stack`).

## Cleanup

```bash
npm run e2e:stack:down
```

This runs `docker compose down -v --remove-orphans` for the `dfx-e2e-stack` project and is safe to run even if nothing is up.
