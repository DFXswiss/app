# Contributing

## Deviating from these guidelines

These guidelines are binding. A pull request that knowingly does not meet one
of them says so **explicitly in its description**, naming the guideline it
departs from and the reason. An undeclared deviation is not a discussion point
— the pull request is rejected.

A declared deviation is the reviewer's call: they may accept it or refuse it at
their own discretion. Declaring one is not the same as being granted one.

## Pull requests

### Every pull request is self-contained

A pull request lands complete or it does not land. Findings raised in review on
your own pull request are fixed in that pull request — never deferred to a
follow-up. Deferring a fix requires an explicit exception from the reviewer,
granted in writing on the pull request.

A follow-up that exists only as an intention is a follow-up nobody opens. The
next reviewer then finds the same points again and the work is done twice.

### Releases into main

Open feature pull requests against `develop`. CI rejects a pull request into
`main` unless its head is this repository's `develop` (check name `Main only
from develop`).

### Staging

The `staging` branch deploys to [stg.app.dfx.swiss](https://stg.app.dfx.swiss).
`staging` is a separate branch: merging into `staging` is the exception a
contributor consciously chooses; feature pull requests target `develop` by default
(see above). Which state runs on staging is always a free choice — there
is NO obligation to keep staging up to date. Staging users decide freely when to
sync and rebase onto the latest `develop`. No branch protection on `staging`;
rebasing with force-push to `staging` is allowed.

The Pages project `dfx-app-stg` and its custom domain must exist before the first
`staging` deploy runs.

| Branch    | URL                                            | Pages project | Workflow                    |
| --------- | ---------------------------------------------- | ------------- | --------------------------- |
| `develop` | [dev.app.dfx.swiss](https://dev.app.dfx.swiss) | `dfx-app-dev` | `.github/workflows/dev.yml` |
| `staging` | [stg.app.dfx.swiss](https://stg.app.dfx.swiss) | `dfx-app-stg` | `.github/workflows/stg.yml` |
| `main`    | [app.dfx.swiss](https://app.dfx.swiss)         | `dfx-app-prd` | `.github/workflows/prd.yml` |

### Report every bug you find, including pre-existing ones

A defect in code a pull request touches is reported as a bug — with the same
rigour and the same evidence — whether the change introduced it or it was
already there. Age does not make a defect milder, and "pre-existing" is not a
category that demotes it to an observation or puts it out of scope.

Whether a pre-existing bug is fixed in the same pull request is a separate
decision, and it follows the same route as any other deferral above: the
reviewer grants the exception in writing on the pull request. It is never a
reason to leave the bug unreported.

## Where the logic lives

This repository stays a thin client for the wallet. Wallet logic, data preparation, and calculations belong in
[DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api). The screen shows what that API returns and sends the
user's intent back. It does not talk to a chain node. A pull request that does that work here is incomplete, including
work the service does not expose yet.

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
`BitcoinSend`, `CredentialCache`, `PasskeyCeremonies`, `WalletApiAuth`, `walletApiBitcoinNetwork`), and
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

## Compliance AML UI

Manual `amlCheck = Pass` is **Admin-only**. The Compliance UI hides Pass for non-Admin roles
(`canManuallySetAmlPass`); the API is the source of truth and rejects Pass fail-closed for
Compliance and lower. Prefer Fail or Reset so the automatic AML pipeline can re-decide.

## Testing

### A38

This repository requires A38 according to the canonical A38 standard in
[DFXswiss/agent](https://github.com/DFXswiss/agent/blob/b421c4a7c957738187aa620a44e2f115dd939bd1/docs/a38.md)
at commit `b421c4a7c957738187aa620a44e2f115dd939bd1`. Repo job selection:
`.github/a38.json`. Target-branch applicability and fork workflow approval:
`.github/pr-guard.json`. `workflow_approval.workflows` stays a required field
there but no longer filters: after a fresh enforce pass the guard approves
every initial held fork `pull_request` run. `dfx pr guard` is
[wired in](https://github.com/DFXswiss/agent/blob/b421c4a7c957738187aa620a44e2f115dd939bd1/docs/a38-guard.md#how-fork-github-actions-are-meant-to-work).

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

Two obligations follow from it for every pull request:

- **A failure mode is tested at the lowest layer that can express it.** A case
  reachable against a real database does not belong in a browser test, and the
  processing chain behind the API is not testable from this repository at all.
- **Reality declaration.** Whenever a pull request introduces, removes or changes
  a fake — a faked external provider, a disabled cron job, a schema built without
  the migration chain, state written directly with SQL, a placeholder value that
  looks real, a suppressed side effect, or a seed correction that bends reality —
  the declaration changes in the same pull request, and each entry says in one
  plain sentence what a green run does **not** prove. Write the entry before
  building the fake. A pull request that adds a fake without its declaration is
  incomplete regardless of whether CI is green.

### Unit tests

```
npm run test
```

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
PR into `develop` (no `ci:full`) must finish CI in under 10 minutes wall-clock;
the full-stack E2E job is an in-job no-op unless `ci:full` is set. Full-stack
E2E is called from PR CI after Build and test succeed, so it cannot start
while unit tests are still queued. Full runs (`ci:full`, PRs into `main`, a
bare `workflow_dispatch`) may take longer.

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

CI runs the suite without a coverage gate, so this is a review gate, not an
automated one: state the per-file numbers in the pull-request description and let
the reviewer check them against the diff. Most files in this repository are far
below the mark today, so touching a long-neglected one means bringing that whole
file up — plan for it rather than discovering it in review.

### Visual regression tests (Playwright)

The Playwright end-to-end tests under `e2e/` render the app and compare
screenshots against committed baselines in `e2e/screenshots/baseline/`.

**These tests are a local development and code-review aid. They intentionally do
NOT run in CI.**

Their purpose is review quality: when a change affects the UI, the author
regenerates the affected screenshots locally and commits them together with the
change. The reviewer then sees the visual difference (before → after) directly in
the pull-request diff, instead of having to infer it from the code. Running them
in CI would add no value for that purpose and would be flaky — the baselines are
platform-, font- and data-dependent — needlessly blocking PRs.

#### Workflow

1. Start the local stack. See the API repository's README quick start (local
   database via `docker compose up -d`, then `npm run setup`). The API and this
   repository must be checked out as sibling folders.
2. Run the relevant test(s) against the local API:
   ```
   REACT_APP_API_URL=http://localhost:3000 npx playwright test <spec> --project=chromium
   ```
   Specs that log in by mail against the local API reuse the full-stack harness
   fixtures: install their dependencies with `npm ci --prefix e2e-stack` and set
   the `E2E_*` variables the spec lists in its header.
3. When your change affects the UI, regenerate the affected screenshots and commit
   them with the change:
   ```
   npx playwright test <spec> -g "<test title>" --update-snapshots
   ```

#### Rules

- Regenerate only the screenshots your change actually affects — never update all
  baselines at once.
- Baselines are platform-specific (`*-chromium-darwin.png`); generate them on the
  same platform as the existing ones (macOS).
- Baselines for screens you did not touch may not match the current app, because
  the screen or the local seed data has drifted since the baseline was taken. That
  is expected — these tests are not a regression gate and do not fail the build.
- For a clean, reviewable diff, regenerate on a realistic data set so the
  screenshot isolates your actual UI change rather than seed-data noise.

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
rule exists for, and it does not conflict with "regenerate only the screenshots
your change actually affects" above: a screen you changed is affected, whether or
not it had a baseline before. `--update-snapshots` writes missing baselines as
well as changed ones, so the same command covers both. If the screen has no spec
at all, add one next to the existing specs in `e2e/` — a spec that navigates to
the screen and takes one `toHaveScreenshot` per visual variant is enough.

The build itself does not enforce any of this: it guards a global screenshot and
document floor, and a missing `metadata.json` entry is accepted silently, falling
back to a title derived from the file name — only an orphaned entry, one with no
matching screenshots, produces a stderr warning (see `docs/handbook/README.md`).
Completeness is therefore checked in review, and `handbook-check.yaml` does not
even run on a pull request that touches application code under `src/` and nothing
else: its path filter covers `src/static/assets/**` and no other path below `src/`.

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

## Full-stack E2E tests

The full-stack harness under `e2e-stack/` runs the real frontend, API, and
Postgres together (external providers are mocked). Unlike the visual-regression
suite under `e2e/` — see [Visual regression tests (Playwright)](#visual-regression-tests-playwright)
above, which does not run in CI — this harness is called from PR CI after Build
and test succeed. Draft pull requests run the job after Build and test. GitHub
also holds fork runs from external contributors as `action_required`. Ready
does not start CI. After a
fresh A38 enforce pass on
the current head, `dfx pr guard` approves those waiting initial runs. Do not
ask a maintainer to approve workflow runs. A develop PR without `ci:full`
records `mode=none` and does not bring the stack up (the job still runs). Apply
`ci:full`, target `main`, or run a bare `workflow_dispatch` to force a full run.

A pull request that changes a screen or an API contract should bring or update
the matching full-stack test.

Coverage of the route tree is enforced, not tracked by hand. The suite reads the
route definitions out of `src/App.tsx` and fails if a route is claimed by no test
file or by more than one, and — on a full run (`E2E_FULL_RUN=1`, which CI sets
whenever it brings the stack up) — if a route
was never actually opened by any test. The browser records every navigation it
makes, and the gate compares that recording against the route list, so a claim
pointing at a file that never visits the route does not satisfy it. Adding a route
therefore means adding a claim in `e2e-stack/specs/registry/` and a test that
navigates there. That gate runs only when the stack comes up (`ci:full`, a PR
into `main`, or a bare `workflow_dispatch`); a standard develop PR without
`ci:full` does not enforce it.

Run locally:

```
npm run e2e:stack
```

Details: [`e2e-stack/README.md`](e2e-stack/README.md).
