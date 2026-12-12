# Review

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. These checks reject the pull
request. An undeclared deviation is rejected. A declared deviation is the
reviewer's to grant or refuse, in writing on the pull request. Declaring one
is not the same as being granted one.

No deviation from
[Complete test coverage is mandatory](CONTRIBUTING.md#complete-test-coverage-is-mandatory)
can be declared or granted. Reject a pull request that leaves a function it adds
or changes without complete tests.

## Website functions

Every function of the website is covered by a real test, as defined under
[Real tests](CONTRIBUTING.md#real-tests). A fake test is forbidden.

Reject the pull request when any of these is true:

- It adds or changes a function a visitor can use, and the same pull request
  has no real test of that function.
- The real test did not run. A suite that does not run in CI is not a run of
  the real test. The full-stack harness has to have run on the pull request's
  current head: the pull request links a green run of the on-demand workflow
  `Full-stack E2E` (`full-stack-e2e.yml`) whose job summary names that head
  for this repository. The workflow never runs code of a fork: for a pull
  request from a fork, a maintainer pushes its reviewed head to a branch of
  this repository and starts the run with `app=<that branch>`.
- The test offered as coverage of the function replaces the screen, the
  visitor's action, the session, the router, the navigation, this service's
  API, or this service's database.
- The only test offered as coverage of the function opens the screen, takes a
  screenshot, injects a finished session or a finished result, or asserts
  against a stub, a fixture, or a memory router.
- The pull request adds a fake test, or presents a fake test as the coverage
  of a website function. Removing a fake test is allowed. A handbook baseline,
  and a unit test that does not claim to cover the function, are not this
  rejection.

A row written in the database may be the visitor's starting state. It may not
be the outcome. Replacing an external provider does not cover the function.
The visitor's action still has to run through the real frontend, this
service's API, and this service's database.

Do not accept a reality declaration as permission to skip the real test. A
declaration may describe a limit of the harness. It is not coverage. A unit
test, a handbook baseline, and a route that was only opened are not coverage
either. A fake test that already exists does not count as the real test of a
function this pull request changes.

## Wallet client rule

The passkey wallet talks to wallet-api only, as defined under
[Wallet client rule](CONTRIBUTING.md#wallet-client-rule). Any deviation is a defect. Reject a pull request in which
wallet code calls another service directly (Esplora, mempool.space, CoinGecko, an RPC node, a third-party SDK with
its own connections, another DFX API client or hook, or its own `fetch`, `WebSocket`, or socket), or whose `WalletApi`
leaves `<api>/v1/wallet/`. Reject wallet code that takes data through an app context or hook that wraps the DFX API;
`src/__tests__/passkey-wallet-api-only.test.ts` must stay green, and its list of allowed imports only grows with a
reason that the module reads no wallet data from the DFX API. The only exception is the DFX login
(`passkey-dfx-account.ts`) and the existing buy and sell flows; swap, KYC, and banking are not part of it, and wallet
data (balances, history, prices, fees, the blocklist) taken from the DFX API is rejected. There is no exception for
Spark: Spark is merged and switched off by configuration; reject Spark code in the wallet that talks to other services
itself, and reject switching Spark on before it runs through wallet-api and its sync service. LNURL and
Lightning-address lookups go through wallet-api and its sync service only.

## Where the logic lives

Logic and control belong in the API, as defined under
[Where the logic lives](CONTRIBUTING.md#where-the-logic-lives) (owner decision of 2026-12-06). Check every pull
request against it: reject one that adds or changes frontend code holding a state machine, a lock, a retry,
idempotency, a validation, a calculation, data preparation or a decision about what the user may do that the API
could hold, unless the
code is the unavoidable minimum (keys and signing on the device, rendering, the user's intent, showing the API's
answer, a client protocol the package documents). Logic the API does not expose yet is no exception; the pull request
names the required API work in its body instead of building it here. Such logic that is already in the frontend may
stay until the API provides it; a pull request that changes it, other than removing it, declares that as a deviation
and names the API work that replaces it.

Wallet logic belongs in DFXswiss/wallet-api. Reject a pull request that prepares Bitcoin or EVM
balances, prices, fees, input selection, destination checks, history, or an unsigned payment in this repository, or
that submits that payment from here. Reject a pull request that moves the seed or the private key off the device.
The one exception is an imported seed (M-03 part B, owner approval of 2026-12-07, see
[Where the logic lives](CONTRIBUTING.md#where-the-logic-lives)): it may leave the device only as ciphertext that
`@dfx.swiss/wallet` made on the device, which wallet-api stores and cannot decrypt. Reject a pull request that sends
the words, the passphrase, a key or the decrypted wallet name anywhere else, that writes them to web storage, a log,
an error report or analytics, or that encrypts or decrypts a seed in this app instead of the package. The app's own buy, sell, swap, KYC, and banking screens stay on the DFX API; this rule does not move that work, and it
does not widen the wallet's exception above. Spark stays off by configuration until it is rule-conforming; see the
wallet client rule above.

## The device never stores wallet data

Every wallet datum lives centrally (wallet-api, or the DFX API for the DFX account), and the device keeps only what a
function strictly requires, as defined under
[The device never stores wallet data](CONTRIBUTING.md#the-device-never-stores-wallet-data) (owner decisions of
2026-12-12; it covers the passkey wallet and its DFX account, not the storage of the app's other screens). Reject a
pull request that stores a new wallet datum on the device (`localStorage`, `sessionStorage`, IndexedDB, a cookie, Cache
Storage, a service worker, the URL or history state, or any other store that outlives the page); that lets the wallet
keep a place not named in item 4 of that section, or keeps more in a named place than it names; that adds a place
without its reason "required, because …" or whose function could work without it; that lets the offline display cache
hold more than item 5 allows, survive a lock or logout, or allow a change offline; or that adds another of the places
item 6 removes. The seed and the private keys stay on the device, and so do the places item 4 names with
the content it names; that is no defect.

## What else the review still checks

The other duties in CONTRIBUTING.md stay in force: the pull request is
self-contained, files it touches meet the coverage bar, screens it changes
have handbook baselines, and an API call the SDK already covers goes through
the SDK. A staff route for which the SDK has no hook family goes through
`useGuardedApi`; do not raise that as an SDK finding. None of those duties
replaces the real test of a website function.

Check the rules that came from earlier corrections: a wallet-api or package
contract with its optional fields, error codes and stored data, state that a
launch brings and a later launch clears, an amount field that accepts the
notation the screen shows, a test that settles a request only after it started,
and a full-stack case that does not end at a paused answer (see
[CONTRIBUTING.md](CONTRIBUTING.md)).

## CI start rule

No CI before Review 1: a pull request whose newest light checks (`Lint and Markdown format`, `Build and test`) on its
final head did not run and end with `success` must not be merged. They start after the Review 1 comment for that head
(a draft also needs the label `ci`) or by a person's hand; a skipped run is no evidence, although GitHub counts it as
passing. Reject a change that lets any workflow take a runner on a pull request before Review 1, outside the release
pull requests. See [CI start rule](CONTRIBUTING.md#ci-start-rule).

## Visual baselines

The on-demand `Visual regression` workflow compares the screenshots in CI; a pull request that
changes a screen links a green run of its head. See
[Visual regression tests (Playwright)](CONTRIBUTING.md#visual-regression-tests-playwright).
Reject the pull request when any of these is true:

- It changes a screen, and its baselines were not regenerated by the update
  workflow (`visual-update.yml`, started by hand), or they were taken on
  another machine or image than the pinned CI image.
- An updated baseline shows a screen the change does not touch, and the pull
  request does not explain it.
- It adds a spec to `e2e/visual/live-backend-specs.json` that could answer its
  API calls with `page.route` (the map of `spar-place-map.spec.ts` is the one
  declared exception), or a passkey wallet state without its entry in
  `e2e/visual/passkey-catalog.json`.
- A gate screenshot shows the date of today or a time span up to now (an age,
  a waiting time, a relative date), and its spec does not fix the clock with
  `page.clock`: the baseline changes with the hour of the run.

A screenshot is still no real test of a function (see above).

## No forced backup

Do not report a missing forced backup, backup reminder or backup step when a
passkey wallet is created as a defect. Offering no forced backup is a business
decision; see
[No forced backup in the passkey wallet](CONTRIBUTING.md#no-forced-backup-in-the-passkey-wallet).
A pull request that adds such a step or reminder needs the product owner's
written approval on the pull request.
