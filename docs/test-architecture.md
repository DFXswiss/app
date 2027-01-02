# Test architecture

This document describes the test layers **this repository** owns, with measured numbers for the
current state. The canonical, cross-repository description of all layers — what each one proves, what
it deliberately does not prove, and the reality-declaration requirement — lives in
`DFXswiss/backend` under `docs/test-architecture.md`. Read that one first if you need the whole picture.

Current state and target are kept apart on purpose. Sections marked _target_ describe what is not
built yet; nothing here may describe a capability as existing when it does not.

## The layers this repository owns

| Layer              | Location                                          | What it proves                                                                                                  | What it cannot prove                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Runs in CI                                                                                                                                                                         |
| ------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit               | `src/`                                            | the logic of a component, hook or utility, with its surroundings replaced                                       | that any two parts fit together                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `pr.yml` after the Review 1 record of a pull request's head, and on pushes; suite full / related / none                                                                            |
| Handbook deep-link | `scripts/handbook/deep-link.js`                   | `?shot=` / `?group=` / hash isolate one handbook card in a fake document                                        | the browser after Basic Auth, or that nginx serves the query                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `pr.yml` lint job (light checks)                                                                                                                                                   |
| Handbook metadata  | `scripts/handbook/metadata-check.js`, `groups.js` | every screenshot group and screenshot spec has a `metadata.json` entry, and every entry has committed baselines | that a changed screen got a new baseline, or that its entry describes it                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `pr.yml` lint job with the light checks (after Review 1, and pushes): `node --test` with 100 % lines/branches/functions, then the check                                            |
| Translations       | `scripts/checks/translation-catalogs.mjs`         | the catalogs in `src/translations/languages/` carry the same texts, none empty, with the same placeholders      | that a text is really translated, or that every `translate()` lookup has an entry                                                                                                                                                                                                                                                                                                                                                                                                                                               | `pr.yml` lint job with the light checks (after Review 1, and pushes): `node --test` with 100 % lines/branches/functions, then the check                                            |
| Full-stack E2E     | `e2e-stack/`                                      | the seam between frontend, front-api, API, wallet-api and their databases: screens, contracts, persistence      | any money movement on the shared `api` — every process-gated job except Scorechain and the payment address pool is off there during the run; the one exception is the payment chain on `api-payments` (`db-payments`), whose own process list moves one buy and one sell through the API's jobs (reality declaration "The payment chain runs on an API of its own"); the Buy, Sell, PaymentLinkPayment and Lightning request gates are open; any swap function, since the `loc` flag `swap: false` leaves swap routes unmounted | outside the CI: the runs `e2e/...` of `scripts/test-runs/runs.json`, in the nightly measuring run and with `scripts/test-runs/start.js`                                            |
| Route ownership    | `e2e-stack/specs/route-coverage.spec.ts`          | every route in `src/App.tsx` has exactly one registry claim, naming an existing suite                           | that the claiming suite opened the route (checked after full-stack runs only)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `pr.yml` lint job with the light checks (after Review 1, and pushes): `npx playwright test --project=coverage-gate --no-deps`                                                      |
| Harness fixtures   | `e2e-stack/specs/*.unit.spec.ts`                  | a fixture of the full-stack harness on its own inputs (for example the PDF text reader of the receipt cases)    | that the app or a backend writes what the fixture reads                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | in the same step as route ownership (`--project=coverage-gate --no-deps`)                                                                                                          |
| Visual regression  | `e2e/`                                            | appearance against committed screenshot baselines                                                               | function                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | outside the CI: the runs `visual/...` of `scripts/test-runs/runs.json`, in the pinned Playwright image (`linux/arm64`); specs in `e2e/visual/live-backend-specs.json` only by hand |

The full stack never runs in the CI. It runs outside it, with the backends checked out beside this repository
(see "Tests on demand" in `CONTRIBUTING.md`).

Every scenario of the DFX Web Wallet, with the full-stack case that drives it or the note that none does, is listed in
`docs/passkey-wallet-scenarios.md`.

The processing chain behind the API — incoming transfers, AML, purchase calculation, liquidity,
payout, ledger booking — is **not** testable from this repository, with one exception: one BitcoinRegtest BTC buy and
one sell against CHF on the harness's own payment API, `api-payments` on `db-payments`
(`e2e-stack/specs/buy-payment-chain.spec.ts`, `e2e-stack/specs/sell-payment-chain.spec.ts`; what a green run of them
proves and what not is the reality-declaration entry "The payment chain runs on an API of its own"). Everything else of
the chain belongs to the integration layer in `DFXswiss/backend`, which runs against a real database. Do not try to
cover it from here.

## Current state — measured

### Unit suite — `npm run test`

Measured on `develop` at `4e9544a9`, 2026-08-10, Node 20, with
`npm test -- --coverage`:

| Metric     | Coverage | Absolute     |
| ---------- | -------- | ------------ |
| Statements | 18.15 %  | 2 578/14 198 |
| Branches   | 17.31 %  | 2 054/11 861 |
| Functions  | 14.44 %  | 668/4 626    |
| Lines      | 18.63 %  | 2 375/12 742 |

950 tests passing across 81 suites, 353 files instrumented.

Read that number together with the coverage rule in `CONTRIBUTING.md`, section
"Coverage": every file a pull request touches must reach 100 % on all four
metrics. CI enforces 100 % lines, branches and functions for the Node suites of
the lint-job checks, but not for Jest.
The rule is still mandatory: reviewers reject a pull request that leaves a
touched file below 100 %, and no deviation from it can be declared or granted
(`CONTRIBUTING.md`, section "Complete test coverage is mandatory"). With the
repository at 18 %, that means touching a long-neglected file makes its whole
coverage your obligation. Plan for it rather than discovering it in review.

### Handbook deep-link — `node --test scripts/handbook/deep-link.node-test.cjs`

Five cases in `scripts/handbook/deep-link.node-test.cjs`: query over hash, `?group=`, id prefixes,
isolate, and clearing a previous `handbook-target`. This is not the Jest suite. It runs in the
lint job of `pr.yml`. A green
run does not prove the live page after Basic Auth.

### Full-stack E2E — `npm run e2e:stack`

This layer arrived with #1288 and lives in `e2e-stack/`.

Measured on the head of that pull request, `acb6814a`, in CI: 223 tests, of which 219 passed, 3 were
skipped and 1 failed, in 9.6 minutes on a single worker. The failure was the route gate doing its job —
the merge target had gained a route the registry did not claim yet. Re-measure after any change to the
suite; the number of tests is not pinned anywhere.

Re-measured on `develop` `4151309f` (after #1797 and #1816; wallet-api and front-api at the head of their `develop`),
full run with `e2e-stack/scripts/run.sh` on a build host on a single worker: 476 tests, of which 443 passed, 11
failed, 13 were skipped and 9 did not run, in 23.8 minutes. The six hosted relying-party cases, all added by #1797 and
unchanged by #1816, pass. The failed cases are nine in `specs/realunit.spec.ts`, `specs/support-debug.spec.ts:82` for
the Debug role, and `specs/passkey-wallet.spec.ts:106`, which waits for the total balance in euros after a payment.

The harness runs the following for real: Postgres, the API, this frontend, a browser, and the DFX Web
Wallet's backend DFXswiss/wallet-api with its own Postgres and its sync service against a local Bitcoin
regtest chain (see the reality-declaration entry "wallet-api in the harness"). It fakes every
external provider through two independent mechanisms: the API mocks its own outbound calls, and the
Docker network it sits on has no route to the internet at all. The second is what carries the guarantee,
and `e2e-stack/env/api.env` says so itself: the `loc` mock "only covers calls made through the API's
central HTTP wrapper", while "[w]hat guarantees no external system is ever contacted is the network the
API sits on". Any call that reaches out without going through that wrapper is therefore outside the
mock's scope. Which calls those are, and how many, is a property of the API and not verifiable from this
repository.

The details — the factories and the states that are deliberately not achievable — are in
`e2e-stack/README.md` and `e2e-stack/docs/test-data.md`.

### Route coverage is enforced, not tracked by hand

The gate reads the route definitions out of `src/App.tsx`, resolves nested paths, and fails when a route
has no registry claim or more than one — including two claims inside the same registry file — or when
the spec file a claim names does not exist. When `E2E_FULL_RUN=1` is set, it additionally fails for a
claimed route the browser never opened. That flag is declared by the run, not measured from it, so it may
only be set when the run really covers every spec: `e2e-stack/scripts/run.sh` sets it when it was given
no arguments and clears it otherwise — clearing matters because `e2e-stack/compose.tests.yml` forwards
whatever the caller's environment holds. A run of whole spec files (`e2e-stack/scripts/run.sh` with their names) checks the routes those files
claim (`E2E_ROUTES_OF`), so the runs of the list cover together what a run of the whole suite does. The runs of the
list that `scripts/test-runs/start.js` starts together share one stack (`e2e-stack/scripts/reset.sh` and
`e2e-stack/scripts/tests.sh` for each of them between one `up.sh` and one `down.sh`); `reset.sh` empties the volume of
the recorded navigations before each run, so each route gate judges its own run alone, as on a stack of its own.
Adding a route therefore means adding a claim in `e2e-stack/specs/registry/` and a test that navigates
there.

The ownership half of the gate needs neither the stack nor a browser. The job `types` of the PR workflow
runs it with the light checks ([their start](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks)) (`npx playwright test --project=coverage-gate --no-deps` in `e2e-stack/`,
without `E2E_FULL_RUN`), so a route without a claim, a second claim or a claim naming a missing suite
fails before the stack is up. The same run loads every spec file of the harness that `e2e-stack/test-environments.json`
sets `"ci": true` (`playwright test --list` over every project, with the two synthetic IBANs the fixtures need), so a
file Playwright refuses to load fails there too, and the same run checks that file itself (a line for every spec file,
the four places `ci`, `dev`, `stg` and `prd` each `true` or `false`; a run outside the light check takes a file
without its line as `ci` only, with a notice; `e2e-stack/README.md`, "Where a test runs").
It also checks that every page has exactly one row in the list of `docs/response-times.csv` and that no row is left
over.
Whether each claimed route was opened is checked in `Full-stack E2E`.

That gate is the pattern the reality declaration follows: **measure the run, do not trust the
declaration.** Anything its parser cannot resolve is a hard failure rather than a silent omission.

## Reality declaration — hard requirement

A fake test of a website function is forbidden. A declaration does not make it
acceptable. `CONTRIBUTING.md` under Real tests defines the real test and the
fake test. This section does not relax that rule.

Where the harness replaces something that is not the website function — an
external provider, a cron job, or the migration chain — or writes a starting
row, a placeholder, or a suppressed side effect, the declaration changes in
the same pull request. Each entry says in one plain sentence what a green run
does **not** prove. That sentence is a limit. It is not coverage, and it does
not excuse a missing real test. Write that limit before adding the
replacement. Reversed, it becomes documentation written from memory, with
omissions.

The taxonomy of those harness limits, and the mandatory fields of an entry,
live in `DFXswiss/backend` under `docs/test-architecture.md`. That document
owns the taxonomy. Its exact extent is not verifiable from this repository.

Before you push, check your diff for these; each one needs an entry in the same pull request unless
an existing entry already states its limit:

- every SQL write that sets a starting row or value for a new or changed test, directly or through a
  fixture, such as a verified name (#1731) or a failed sale (#1724); cleanup after the test is not one;
- a `page.route(…)` in an `e2e/` spec that answers or rewrites an API request with a fixture (#1699);
- a change to `e2e-stack/env/api.env`, in particular to `DISABLED_PROCESSES` (#1686), or to the `DISABLED_PROCESSES`
  of the api service in `e2e-stack/compose.yml`, which overrides the one in `env/api.env`.

When the change makes an existing entry or statement here wrong, for example by enabling another
process, correct it in the same pull request (#1684).

## Reality declaration — entries

This section lists the fakes introduced by this repository's own suites and states what a green
run does not prove for each one; the taxonomy and cross-repository entries live in
`DFXswiss/backend` under `docs/test-architecture.md`.

- **The proof of the master data tests changes the answers of the API in the browser.**
  `e2e-stack/specs/master-data-proof.spec.ts` takes the stack's real answer to `GET /v1/language`, `/v1/country`,
  `/v1/fiat` and `/v1/asset` and hands the page a 503, an empty list or an answer without `x-front-api` instead
  (`page.route`). One case takes `includePrivate=true` out of the page's own request for the assets (`window.fetch`). A
  green run proves that the checks of `shared/master-data.spec.ts` fail on such an answer or request, not that front-api
  or the DFX API ever answers this way, that the app ever asks this way, or how often. The live tests themselves change
  no answer and no request.
- **The proof of the test customer changes the answers of the API in the browser.**
  `e2e-stack/specs/test-customer-proof.spec.ts` opens an account of the stack with a key made for the run and hands the
  account, transactions, KYC, settings and buy pages a 503 or an answer without content (`{}`) in place of the stack's
  real one, for the languages, currencies, assets and the PDF's blockchains also an empty list, and for those
  blockchains, the personal IBANs and the unassigned transactions of the account page a list with an entry the app could
  not use, one endpoint at a time (`page.route`). One case takes `includePrivate=true` out of the signed-in page's own
  request for the assets (`window.fetch`). The mail preference is proven in the position of `optionalMails` the switch set of the run has. A green
  run proves that the checks of `shared/test-customer.spec.ts` fail on such an answer and that they hold for a new account without a mail, KYC, a
  transaction or a bank account. It does not prove them for an account that has any of these.
- **The live test of the test customer signs in outside the app.** `e2e-stack/specs/shared/test-customer.spec.ts` signs
  the sign-in message in Node (`e2e-stack/specs/fixtures/evm-signer.ts`) in place of a wallet, sends
  `POST /v1/auth/signIn` itself, once per run and never a second time, and puts the session into the app's storage
  (`dfx.authenticationToken`). A green run does not prove the app's own login or a wallet's signing. It is skipped in
  `ci`, and on dev and prd until the customer's key is set
  ([The dedicated test customer](test-environments.md#the-dedicated-test-customer)); a run with skipped tests proves
  nothing about signed-in reads.
- **The debug-query visuals answer the debug endpoint themselves.** `e2e/support-debug.spec.ts` fulfils
  `POST /v1/support/debug` with a fixed three-row result, a 400 with two validation messages and a 403
  `Endpoint disabled`, so a green run proves that the page renders those answers, not that the API produces them;
  `e2e-stack/specs/support-debug.spec.ts` runs the page against the real API.
- **The App column cases of the support lists write the RealUnit wallet and the RealUnit customer as starting rows.**
  `e2e-stack/specs/support-dashboard.spec.ts` and `e2e-stack/specs/realunit.spec.ts` open a ticket through the real
  `POST /v1/support/issue` with the X-Client `realunit-app`, as the RealUnit app does, and read its source on the
  screen. The API attributes such a ticket to the wallet named `RealUnit`, which production has and the database of
  the stack has no seed of: `createSupportIssue` (`e2e-stack/specs/fixtures/factories.ts`) writes it once by SQL and
  keeps it for the run, so every spec that runs later in the same run sees that `RealUnit` wallet row as well. The
  RealUnit list case also sets the `RealUnit` service provider on the customer's account by
  SQL, the scope of `GET /v1/realunit/support/list`. A green run does not prove that the RealUnit app sends that
  header, how the account of a real RealUnit customer gets its service provider, or that production's wallet carries
  the name the API looks for.
- **The VIP customer visuals and the full-stack case supply the volume's result and the volume.**
  `e2e/support-vip-customer.spec.ts` answers the ticket list and the ticket data itself, with `isVipCustomer` as fixed
  values, so a green run proves how the screens show those answers, not who is a VIP customer. It also builds the staff
  session and answers `GET /v2/user` with the staff capabilities, so it does not prove who may open these screens. The
  VIP customer case of
  `e2e-stack/specs/support-dashboard.spec.ts` writes `user_data.buyVolume` by SQL, because the payment chain does not
  run in the harness, and reads the answer of the real API. A green run does not prove that a transaction raises that
  volume, and while the API leaves the field out it proves only that the screens show no star.
- **The full-stack debug-query case switches the endpoint off through a planted setting.**
  `e2e-stack/specs/support-debug.spec.ts` adds `SupportDebug` to the list in the `disabledProcess` setting row as the
  starting state of its 403 case and restores the row afterwards, so a green run proves the page shows the API's
  answer for a switched-off endpoint, not how an operator switches it off in a deployed environment.
- **The WalletPartner dashboard visuals supply the wallet and the API answers themselves.**
  `e2e/partner-dashboard.spec.ts` injects an EIP-1193 provider (also one that refuses the connection or the signature
  with code 4001) and fulfils `GET /v1/auth/challenge`, `POST /v1/auth/signIn` and
  `GET /v2/kyc/client/payments/summary` with fixtures derived from the requested days, currency and granularity. Its
  sign-in answer carries the API's signal `capabilities.canViewPaymentSummary` as true for every captured state, as
  false, and leaves it out, so a green run proves that the screen renders those answers and answers like an unknown
  path, in the layout of an unknown path, without the signal, not wallet-extension behaviour, company authentication,
  the API's signal or its summary calculation.
- **The full-stack WalletPartner dashboard case runs without the API's signal.**
  `e2e-stack/specs/partner-dashboard.spec.ts` inserts one company `wallet` row by SQL as the starting state of the
  company challenge, signs that challenge with the injected EIP-1193 wallet fixture (an ethers key in place of the
  extension) and proves that the page answers like an unknown path in the layout of an unknown path, sends no
  `GET /v2/kyc/client/payments/summary` and shows no error, whether the API leaves the signal out
  (an API that does not know the feature) or sends it false (the process `PartnerPaymentSummary` stays off in this
  stack). A green run does not prove the statistics against a real API, a real extension or WalletPartner onboarding
  ([No app pull request waits for the backend](../CONTRIBUTING.md#no-app-pull-request-waits-for-the-backend)).
- **The shared WalletPartner dashboard case supplies the wallet and its signature itself.**
  `e2e-stack/specs/shared/wallet-partner-dashboard.spec.ts` installs an EIP-1193 provider into the loaded page with
  `page.evaluate` in place of the wallet extension and signs the company challenge in Node with the hand-written
  `e2e-stack/specs/fixtures/evm-signer.ts` (keccak-256, secp256k1 and `personal_sign`, proven against ethers by
  `e2e-stack/specs/evm-signer.unit.spec.ts`). Its company case is skipped in `ci` and on dev until the variable
  `E2E_COMPANY_WALLET_KEY` and the company `wallet` row on that environment exist
  ([The company sign-in on dev](test-environments.md#the-company-sign-in-on-dev)); until then a green run proves only
  the refusal of a wallet that is no company wallet and the 401 of the summary without a session. A green run also
  proves that the test wallet signs nothing but the challenge the API of the run issued for its account, in a 200 that
  came without any redirect, and only for the request it was asked in: another message, another account, a challenge
  from another address, a challenge through any redirect (also a round trip back to the address asked, and one the
  browser recorded whatever header the answer carries; `e2e-stack/specs/environment-run.spec.ts` proves it behind the
  guard, `e2e-stack/specs/evm-signer.unit.spec.ts` for the browser's own record), and a second request while one is
  open get no signature. A green run does not prove a real wallet extension, its prompts or its signing, or
  WalletPartner onboarding.
- **The buy-process specs answer the quote endpoint themselves.** `e2e/buy-process.spec.ts` fulfils
  `**/v1/buy/paymentInfos` with static payloads, so a green run proves that the screen renders those
  payloads, not that the API produces them. Unit tests against the utility pin the payload shapes
  instead.
- **The provisional-approval buy visuals fulfil the quote themselves.** `e2e/buy-process.spec.ts`
  and `e2e/buy-info.spec.ts` provide an invalid quote with an onboarding error and
  `provisionalApproval: true`, so a green run proves the screens render that state, not that the API
  returns it for a given account.
- **The account-access toggle visuals rewrite the fetched customer dossier.** `e2e/compliance.spec.ts`
  sets `kycLevel` to 10, `provisionalApprovalDate` to `2026-10-29T10:00:00.000Z`, and role `VIP`
  on the first user in the "on" variant (or supplies a synthetic single VIP user if none exists).
  The "off" variant sets `kycLevel` to 10, removes `provisionalApprovalDate` (`undefined`), and
  sets all users to role `User` (or supplies a synthetic single User). A green run proves the
  toggles render for those values, not that the API stores or returns them.
- **The customer-switch visuals hold or fail the next dossier themselves.** `e2e/compliance.spec.ts`
  (`compliance-user-13` and `-14`) intercept `**/v1/support/1006`: the loading variant never answers,
  the error variant answers HTTP 500 with a fixed message. A green run proves how the screen renders
  those two states after an in-app route change, not that the API is slow or fails for that id.
- **The KYC-file-error visual fails the file request itself.** `e2e/compliance.spec.ts`
  (`compliance-user-15`) intercepts `GET /v2/kyc/file/:uid?access=View` and answers HTTP 500 with a
  fixed message. A green run proves that the loaded dossier keeps rendering the file error in its
  preview area, not that the API rejects a real KYC-file request or returns that message.
- **The visuals of the customer's files answer the dossier and every call themselves.**
  `e2e/compliance-user-files.spec.ts` fulfils the staff session, a synthetic dossier with one KYC file and one
  transaction, `POST /v1/userData/download` (it never answers, or answers HTTP 404 with a fixed message),
  `POST /v1/transaction/admin/:id/stop` and, after that stop, the reload of the dossier with HTTP 500. A green run
  proves how the screen shows a running and a failed download and that a failed reload keeps the open dossier, not
  that the API builds the archive, refuses it with that message or fails the reload.
- **The onboarding-fee visuals answer the clerk lookup, the address list and the error themselves.**
  `e2e/compliance.spec.ts` (`compliance-user-16`, `-17` and `-24`) answer `GET /v1/support/issue/clerk`
  with a fixed clerk name and, when the fetched dossier has no users, supply one synthetic address; `-17`
  also intercepts `PUT /v1/userData/1005/onboardingFee` and answers HTTP 400 with
  `Address is blocked or deleted`. A green run proves how the form renders those values, not that the
  account has that address, that the API resolves that clerk, or that it rejects a real address. For `-24`, a green run proves that the form shows
  the range hint and a disabled Save for a typed `0`, not that the API refuses that amount.
- **The sign-in return to the partner onboarding fee answers the DFX API and wallet-api itself.**
  `e2e/partner-onboarding-fee-login-return.spec.ts` opens `/partner/onboarding-fee` signed out and signs in
  with the Passkey tile (the in-page authenticator of `e2e/passkey-desk-authenticator.ts` and the wallet-api
  answers of `e2e/helpers/passkey-wallet.ts`), the command-line wallet after a reload of `/login`, and the mail
  link in a new tab. The DFX API answers are synthetic: the login text of the local API, an unsigned JWT for the
  address that signed, `POST /v1/auth/mail` recorded, `GET /v1/auth/mail/redirect` answering the callback the
  app sent with the session, and a `/v2/user` that grants `canManagePartnerOnboardingFee`. A green run proves the
  path of each sign-in from the signed-out link to the page (no `/`, `/buy`, `/account` or `/wallet` between, one
  passkey prompt without the wallet's Log in, the callback of the mail), not a real signature check, a real mail
  or the API's capability decision; `e2e-stack/specs/partner.spec.ts` runs the page against the real API.
- **The personal-data edit visual answers the save itself.** `e2e/compliance.spec.ts`
  (`compliance-user-20`) intercepts `PUT /v1/userData/1005/operatorMutation` and answers HTTP 404, as
  the API does while its switch `userDataOperatorMutation` is off. A green run proves how the form
  renders that state, not that the switch is off in any environment.
- **The organization-data edit visuals give the customer an organization and answer the save themselves.**
  `e2e/compliance.spec.ts` (`compliance-user-38` to `-42`) rewrite the fetched dossier of 1005 to
  `accountType` `Organization` with a fixed linked organization (`Muster Handels AG`); `-41` also intercepts
  `PUT /v1/userData/1005/operatorMutation` and answers HTTP 404, as the API does while its switch
  `userDataOperatorMutation` is off. `-42` shows the form to the Compliance role through an unsigned browser
  token and forwards every API request with the Admin token, as `-23` does for the personal data. A green run
  proves how the section and its form render for that organization and role, not that the account has one or
  that the switch is off in any environment.
- **The organization-data edit tests write the organization account themselves.**
  `e2e-stack/specs/compliance.spec.ts` (`/compliance/user/:id lets Admin edit the organization data …`,
  `… refuses to clear a field in the organization data edit form` and
  `… lets Compliance edit the organization address but not its name`) insert an `organization` row and set
  `user_data.accountType` to `Organization` and `user_data.organizationId` to that row by SQL, because the
  KYC contact-data step that creates both does not run in these tests. A green run proves the edit of a
  linked organization through the screen, the API and the database, not that the KYC step links one.
- **The risk-status visuals answer the clerk lookup and the error themselves.** `e2e/compliance.spec.ts`
  (`compliance-user-21` and `-22`) answer `GET /v1/support/issue/clerk` with a fixed clerk name; `-22`
  also intercepts `PUT /v1/userData/1005/riskStatus` and answers HTTP 400 with
  `Risk status change refused`. A green run proves how the form renders those values, not that the API
  resolves that clerk or that it refuses a real change.
- **The route-change visuals answer or hold the change and rewrite the fetched dossier themselves.**
  `e2e/compliance.spec.ts` (`compliance-user-28-change-route-error`, `-29-change-route-no-route`, `-30`, `-31` and
  `-35`): `-28` intercepts `PUT /v1/buyCrypto/:id` and
  answers HTTP 400 with `Cannot update route: payout already in progress or completed`; `-29` sets the
  pending transaction's `buyCryptoRouteChangeBuyIds` to `[]` in the fetched dossier `/v1/support/1005`; `-30`
  and `-31` set its `buyCryptoRouteChangeResetsMail` to `true` in that dossier, and `-31` never answers the
  `PUT /v1/buyCrypto/:id`; `-35` answers that `PUT` with the same HTTP 400 and, after it, sets the
  pending transaction's `buyCryptoRouteChangeAllowed` to `false` with `buyCryptoRouteChangeRefusal`
  `PayoutStarted` in every reloaded dossier. A green run proves how the dialog renders the refusal, the missing
  target, the mail note, the running change and the change that the reloaded transaction no longer allows, not
  that the API refuses that change, that the customer has no other route to choose, that the change resets the
  mail send date, that the API is slow, or that a payout started. `-36` and `-37` answer that `PUT` with the
  same HTTP 400 and, after it, answer every reload of `/v1/support/1005` with HTTP 500 `Internal server error`; a
  green run proves how the dialog and the dossier render a failed reload, not that the API fails.
- **The Compliance-role visual gives the browser an unsigned session and the Admin token to the API.**
  `e2e/compliance.spec.ts` (`compliance-user-23`) gives the browser an unsigned session with role
  Compliance and rewrites the Authorization header of every API request to the Admin token. A green
  run proves how the form renders for the Compliance role, not that the API accepts a Compliance
  clerk's save (that is the full-stack test in `e2e-stack/specs/compliance.spec.ts`).
- **The transaction-search test writes the customer's verified name itself.**
  `e2e-stack/specs/compliance.spec.ts` (`/compliance search by transaction id …`) sets
  `user_data.verifiedName` by SQL before the search, because no identification runs in the stack. A green
  run proves that the search lists the stored name next to the transaction, not that an identification
  sets it.
- **The template transaction-choice test writes the customer's two transactions itself.**
  `e2e-stack/specs/support-dashboard.spec.ts` (`/support/dashboard/issue/:id fills a transaction template with the
transaction the clerk chooses`) creates its customer at KYC level 30 with complete personal data and writes two
  completed buy transactions through `createTransaction` (state `completed_buy`), all by SQL, because no processing
  creates a transaction in the stack. A green run proves that the screen offers both transactions, sends the chosen one
  to `POST /v1/support/template/resolve` and inserts the value the API fills from it, not that normal processing creates
  those transactions. The template cases of that spec hold a request to `POST /v1/support/template/resolve` or
  `POST /v1/support/template/placeholders` until the screen's waiting state is checked and then pass it on unchanged
  to the real API; they answer nothing themselves.
- **The reply-suggestion tests follow the position of the API of the stack.**
  `e2e-stack/specs/support-dashboard.spec.ts` (`/support/dashboard/issue/:id … a suggested reply …`) reads
  `capabilities.canHandleReplySuggestions` from the real `GET /v2/user`, records it (annotation `switch`,
  `api:replySuggestions=on|off`) and submits the suggestion through the real
  `POST /v1/support/issue/:id/suggestion`. While the API does not send the capability, a green run proves that the
  screen shows no stored suggestion and never asks for one, and that the cases Accept and Discard find nothing to
  decide: it does not prove that a decision reaches the API.
- **The proof that the login offers no e-mail account is tested with a late, changed config answer.** Two cases of
  `e2e-stack/specs/passkey-email.spec.ts` (`the proof that the login offers no e-mail account …`) hold the real
  `GET /v1/wallet/config` answer of wallet-api back for three seconds; one hands it on with the feature
  `emailPasswordLogin` off, although that wallet-api has it on. A green run proves that the login follows that answer
  and that the proof waits for it. It does not prove that a wallet-api with the feature off sends this answer.
- **The CSV export test writes the KYC file, the verified name, the AML list dates and a completed transaction
  itself.** `e2e-stack/specs/compliance.spec.ts`
  (`compliance CSV exports write a formula-like customer name as text`) sets `user_data.kycFileId`,
  `verifiedName`, `amlListAddedDate` and `amlListExpiredDate` by SQL, because no identification or AML listing
  runs in the stack. It also writes a completed buy transaction through
  `createTransaction` (state `completed_buy`) and sets its `eventDate` by SQL. A green run proves that the three
  exports write that stored name as a text cell, not that an identification or an AML listing produces such a
  row, and not that normal processing creates that transaction.
- **The Kundengelder CSV export test writes a bank row itself.** `e2e-stack/specs/dashboard-financial.spec.ts`
  (`/dashboard/financial/kundengelder: CSV export writes a formula-like account name as text`) inserts a `bank` row
  with a formula-like `name`, an e2e IBAN and `receive`, `send` and `amlEnabled` off by SQL, and deletes it again,
  because no API creates banks. A green run proves that the export writes that stored bank title as a text cell
  and keeps the sum numeric, not that a real bank account carries such a name.
- **The Kundengelder difference-names test writes the bank row of a booked IBAN itself.**
  `e2e-stack/specs/dashboard-financial.spec.ts`
  (`/dashboard/financial/kundengelder names a booked difference after its account and position`) inserts, as its
  starting state, a `bank` row for `CH3408573177975200001` in CHF with `receive`, `send` and `amlEnabled` off by SQL
  (only when the stack has none for that IBAN and currency) and deletes it again, because no API creates banks. The
  booked side of the difference is not written: the API holds the 2024 booked figures as a constant
  (`BOOKED_KUNDENGELDER` of DFXswiss/backend), so year 2024 shows the differences with a live amount of 0 and no
  booking is seeded. A green run proves that the API (from DFXswiss/backend#7034 on) names those differences after
  the Kontenblatt of their IBAN (`Maerki Baumann CHF`) and their ledger line, keeps `CryptoCrypto` as the account of
  its difference without offering it as a Konto, and that the screen shows these names instead of the bare key. It
  does not prove that the booked figures match the ledger, how a difference with live movements is named, or the
  names of a year other than 2024; the label cases are pinned in `kundengelder.accounts.spec.ts` of the API. Until
  DFXswiss/backend#7034 is on the API branch a run uses, the case fails by design (the row shows the bare key); run
  it before that outside the CI, with a local checkout of that pull request as the API.
- **The RealUnit payouts CSV export has no full-stack case.** `src/components/realunit/payouts-panel.tsx` builds
  the payouts file with `toSemicolonCsv`. The e2e API runs `ENVIRONMENT=loc` (`e2e-stack/env/api.env`), where
  `realUnit` is off and the RealUnit staff dashboard switch is on, so `GET /v1/realunit/referral/admin/payouts`
  answers DFX internal staff, but the e2e database holds no prize payout, so no payout row reaches the panel and its
  export cannot be clicked against the real API. `e2e-stack/specs/realunit.spec.ts`
  (`/realunit/treasury: payouts panel loads the payouts from admin/payouts`) proves the `200` of that GET and the
  loaded panel without an error hint. A green run does not prove that the export writes a formula-leading cell as
  text. `src/__tests__/payouts-panel.test.tsx` replaces `toSemicolonCsv`, and only the unit tests of
  `src/util/semicolon-csv.ts` check the escaping itself.
- **Loading and saving the RealUnit transfer cost limits run only while the API offers them.** The API mounts
  `GET` and `PUT /v1/realunit/admin/transfer-cost-limit` only with its product switch `realUnit` and says so in
  `canManageRealUnitTransferCostLimits` of `GET /v2/user`; an API without the field offers none.
  `e2e-stack/specs/realunit.spec.ts` reads the field from the API and records it in the annotation `switch`:
  `/realunit/treasury: the panel of the transfer cost limits follows whether the API offers them` runs either way.
  `/realunit/treasury: saved transfer cost limits are still there after a reload` saves only while the limits are
  offered; otherwise it records `api:canManageRealUnitTransferCostLimits=off` and ends there. A green run that recorded
  this does not prove that the panel loads or saves the two limits against the real API.
- **The RealUnit payment confirmation and the RealUnit compliance screening have no full-stack case.** The e2e API runs
  `ENVIRONMENT=loc`, where the product switch `realUnit` is off and the service switches `realUnitStaffDashboard` and
  `realUnitStaffRoleAccess` must be on (DFXswiss/backend#6979), so DFXswiss/backend mounts its RealUnit staff
  controllers (`realunit.module.ts`) for DFX internal staff and the RealUnit role, except confirm-payment, manual-prize
  and payout retry, which stay with DFX internal staff.
  `e2e-stack/specs/realunit.spec.ts` proves that the staff reads the screens call answer Compliance and the RealUnit
  role with `200` and a plain User with `403`; for a quote seeded by SQL, Compliance sees `Deactivate Quote` and
  `Confirm Payment Received`, Support only `Deactivate Quote`, and the deactivation of either answers `200`, returns to
  the quotes list, stores `deactivatedAt` on the row and writes the `requested` and `accepted` support log rows with
  the clerk's verified name, while the deactivation by Marketing and a plain User answers `403` and
  leaves the row and the support log unchanged. The payment confirmation, the manual prize and the payout retry
  answer the RealUnit role with `403` and change nothing. The app renders the RealUnit staff access from the
  capabilities of `GET /v2/user` alone (CONTRIBUTING.md, "RealUnit staff access comes from the API"), and the e2e API
  grants the RealUnit role its areas: there the RealUnit role stays on every RealUnit route, sees the menu entry,
  deactivates a quote without seeing `Confirm Payment Received` and approves a pending relation without seeing
  `Award manual prize`, which Compliance sees, and the staff sign-in opens `/realunit` for it. The denial runs against
  the real answers too: a plain User is sent through the root from every RealUnit route and has no RealUnit menu
  entry, Support is sent away from the routes outside the quotes and Marketing from the quotes. A Compliance account
  outside the seeded clearance list, whose dashboard the API holds back only for the staff KYC clearance
  (`missingPrerequisite: StaffKyc`), keeps the menu entry and is led from `/realunit` to `/staff-kyc-required`. The service switch `realUnitStaffRoleAccess` is a deploy-time
  setting of the API and stays on in the e2e API, and no case replaces its answers, so a green run does not prove how
  the app treats the RealUnit role when the API does not grant it its areas (sent away from every RealUnit route, no
  menu entry, the staff sign-in through the root), nor the API's answers to that role with the switch off (its `403` on
  every RealUnit staff route and the capabilities it returns then). DFXswiss/backend's own tests cover the API
  (`realunit-staff-capabilities.spec.ts` compares the capabilities with the guards of the real routes), and the unit
  tests of this app cover the screens on every capability answer (`src/__tests__/realunit-access.test.tsx`,
  `realunit-section-nav.test.tsx`, `navigation.test.tsx`, `hardware-key-screen.test.tsx`). `/realunit/compliance` loads the
  `200` of `GET /v1/realunit/compliance/name-check` without an error hint. A green run does not prove that
  confirming a payment works, and not that the compliance search, list or screening works.
- **The RealUnit customer export has full-stack cases with data.** The download case
  (`/realunit/compliance downloads the customer export of a period`) writes three customers by SQL as its starting
  state, each with one completed REALU buy: two RealUnit customers (the `RealUnit` service provider on the account),
  one inside and one after the period, and a customer without the `RealUnit` service provider inside the period. It
  downloads the CSV of the period for Compliance from the real API: a green run proves the route, the role, the column
  names, that the RealUnit customer of the period is in the file with the day of the first purchase, that the one
  after the period is not, that a customer without the `RealUnit` service provider is not in the file although the
  purchase falls in the period (RealUnit customers only), and the `requested` and `accepted` support log rows of the
  export with its period and the clerk's verified name. The export also needs the API's process
  `RealUnitCustomerExport`, which the harness enables. It does not prove which purchases the API counts beyond a
  completed buy without a payment to DFX: DFXswiss/backend `realunit-customer-export.projection.spec.ts` proves the
  scope of the export (RealUnit customers only), payments to DFX, orders that are confirmed but not completed, and
  promo codes against a real database. A second case shows the API's refusal of a period that ends before it starts. A third pauses the
  export on purpose: it adds `RealUnitCustomerExport` to the list in the `disabledProcess` setting row, waits until the API
  answers the export with HTTP 503, and checks that the panel shows the paused message of `TRANSACTIONS_PAUSED` and
  offers the button again; it restores the row in a `finally` and waits until the export answers 200. A green run
  does not prove how production writes the setting.
- **The RealUnit holders list and holder count have no full-stack case with data.**
  `GET /v1/realunit/admin/holders` (RealUnitAdminController) and `GET /v1/realunit/admin/stats/holders`
  (RealUnitStatsController) are mounted but read the RealUnit graph, which the e2e API has no URL for, so they answer
  `503`. `e2e-stack/specs/realunit.spec.ts` accepts that answer:
  `/realunit/holders shows the failure sentence while the RealUnit graph is not configured` expects the `503`,
  `Failed to load holders.`, the empty table and disabled paging; the Insights part of
  `Compliance opens treasury, promo codes, referrals and insights from the section nav` expects the `503` and
  `Failed to load holder count.`. A green run proves only those states, not that the holders list or the holder count
  loads data. The quotes list proves the `200` of `GET /v1/realunit/admin/quotes` and a loaded list (empty or with a
  seeded quote). The Promo codes part of that case proves the `200` of `GET /v1/realunit/referral/promo` and
  `GET /v1/realunit/referral/admin/relations` and the redemption table's empty hint for a search without a match.
  `Compliance opens a credited promo redemption from the list and sees its payment reference only on the detail`
  seeds by SQL a RealUnit customer (the `serviceProviders` marker), a promo code, a credited binding and a completed
  REALU buy with an Aktionariat payment reference, and proves against the real API that
  `GET /v1/realunit/referral/admin/relations/:id` answers Compliance and the RealUnit role with `200`, Compliance with
  that reference, and a plain User with `403`, that the list answers the row without it, that the redemption table shows no remittance
  column and does not find the reference, that opening the row reads only that one relation and shows the reference,
  and that an id that names no relation shows `Relation not found`. A green run does not prove that a settlement run
  credits a relation or that Aktionariat answers with such a reference. The other RealUnit staff screens of that spec
  (transactions, support, referrals, and the quote detail and compliance dossier with an implausible id) accept an
  empty state or an error hint and prove no more than that the screen does not crash.
- **The full-stack cases of the custody dashboard `/safe` follow the custody routes of the API.** While the product
  switch `custody` of the API is off (DFXswiss/backend, `src/config/environments/`), it mounts no custody controller
  (`custody.module.ts`) and `GET /v1/custody/account` answers `404`. The case of
  `e2e-stack/specs/account.spec.ts` for the unmounted routes runs then and accepts that unavailable answer: the `404`,
  the title `My DFX Safe` and the error hint instead of the portfolio. Such a run proves only that unavailable state,
  not that the portfolio, its balances, history or orders load. Two cases of that spec need the order forms: one books
  orders on the selected Safe and on another one and confirms the second, the other holds a confirmation back until
  another Safe is selected. They ask the API first (`e2e-stack/specs/fixtures/custody.ts`), run only while its
  flags `custody` and `custodyWalletLogin` are on and `DISABLED_PROCESSES` holds `!CustodyWalletLogin`, and are skipped
  with the reason the API gave otherwise. When they run, SQL writes the right to act on the other customer's Safe
  (`custody_account_access`) and the balances of that Safe, so they do not prove an invitation or a completed deposit.
- **The payment-link cases start from payment links written with SQL.** `createPaymentLink`
  (`e2e-stack/specs/fixtures/factories.ts`) sets `user_data.paymentLinksAllowed` and writes a Lightning deposit, a
  Sell `deposit_route` with its `bank_data` and its `route` label row, an Active `payment_link` with a `pl_` id and a
  Pending `payment_link_payment` with a `plp_` id; the `/routes`, `/pl`, `/pl/pos`, `/invoice` and `/stickers` cases
  of `e2e-stack/specs/payment-links.spec.ts` and `e2e-stack/specs/sepa-misc.spec.ts` start from it. The two
  `/pl/assign` cases insert an Unassigned `payment_link` on a route they build with SQL and set
  `user_data.paymentLinksName`. A green run does not prove that `POST /v1/paymentLink` creates such a link and payment,
  how a blank link is provisioned for assignment, or how `paymentLinksName` is set.
- **The anonymous payment-route cases open the route to anonymous invoices with SQL.** Since DFXswiss/backend#6213
  `GET /v1/paymentLink/recipient` and the sticker links show a Lightning payment route to an anonymous caller only
  while its owner's `user_data.paymentLinksConfig` has `allowAnonymousInvoices: true`, a setting DFX staff store and no
  customer endpoint writes; `GET /v1/paymentLink/payment` with invoice parameters answers `403` without it. The
  `/invoice` valid-recipient case, the `/invoice` case of a printed payer code that leads to `/pl`, the late-answer and
  the recipient-and-back case of the merchant's `/invoice` and the `/pl` valid-lightning-parameter case of
  `e2e-stack/specs/payment-links.spec.ts` and the `/stickers` valid-route case of `e2e-stack/specs/sepa-misc.spec.ts`
  set it with `openToAnonymousInvoices` (`e2e-stack/specs/fixtures/factories.ts`);
  the `/invoice` valid-recipient case also checks that another owner's Lightning route without it is not recognized. The
  payer case lets the API create the invoice and its pending payment, then sets that payment to `Completed` with SQL,
  because the stack settles none, and expects the API's refusal; it does not prove that a real payment completes the
  invoice. A green run does not prove how staff set it, that a route stays hidden without it on `/stickers`, or the
  `403` of `GET /v1/paymentLink/payment` without it.
- **No payment is settled through `/pl` or `/pl/pos`, and no Lightning invoice is paid.** The processes `Lightning`
  and `BuyFiatOutput` are on in the stack (`e2e-stack/compose.yml`), so a payment link on a sell route has a quote and
  the `/pl` cases of `e2e-stack/specs/payment-links.spec.ts` assert the pending payment with it, by its priced Ethereum
  method: the API's `loc` environment sells no Lightning, so the quote lists no Lightning method; the block "Payment links: EVM
  payment to the own address of the quote" drives the EVM payment details and the in-app wallet. The `/pl/pos` case
  with an access key creates a payment on the terminal and cancels it there, with the API's first answer about pending
  payments held back until then. The jobs that confirm and forward payments stay off. A green run proves nothing about a
  Lightning invoice or a settled payment.
- **The e2e API runs with a larger libuv thread pool.** `e2e-stack/compose.yml` sets `UV_THREADPOOL_SIZE=64` for the
  `api` service. The
  stack's network has no route out, so each lookup of an external host name fails only after about 5 s and holds a
  pool thread that long; with Node's default of 4 threads such lookups delayed the lookup of the database host when
  the pool reopened a connection, and `GET /v1/fiat` answered after up to 22 s late in a full run. A green run does
  not prove how the API behaves with the default pool of 4 threads when outbound name lookups hang.
- **The compliance CSV list visuals answer the lists themselves.** `e2e/compliance-csv-lists.spec.ts` fulfils
  `GET /v1/support/kycFileList` and `GET /v1/support/transactionList` with synthetic rows. A green run proves
  that the three lists render those rows, not that the API returns them or that the export is escaped (that is
  the full-stack test above).
- **The failed-mail-login visual fails the redirect call itself.** `e2e/error-screen.spec.ts` (variant 3)
  answers `GET /v1/auth/mail/redirect` with HTTP 503 and a fixed message. A green run proves how the error
  screen shows a message handed over in router state, not that the API ever fails that call or returns that
  message.
- **The non-Frick buy screens inject a currency list.** `e2e/buy-process.spec.ts` and
  `e2e/buy-info.spec.ts` fulfil `**/v1/fiat` with CHF, EUR, and one buyable row outside the
  Bank Frick set, and they fulfil the quote in that currency. The product does not offer that
  currency, so the buy form is not a handbook baseline. Buy Info baselines the EUR-and-CHF
  sentence only. A green run does not prove that the API offers that currency.
- **The USD collection toggle injects a buyable USD row.** `e2e/buy-process.spec.ts` fulfils
  `**/v1/fiat` with USD marked buyable so the screen treats USD as a displayed Bank Frick
  currency, and fulfils the quote with a static personal IBAN. A green run proves that toggle
  renders. It does not prove that the API currently offers USD.
- **The USD-list mismatch sentence injects USD and a non-product currency.** `e2e/buy-process.spec.ts`
  and `e2e/buy-info.spec.ts` fulfil `**/v1/fiat` with buyable CHF, EUR, USD and one currency outside
  the Bank Frick set, and fulfil the quote in that currency. Buy Info baselines the sentence that
  names EUR, CHF and USD. The buy form is not a baseline, because it would show a currency the
  product does not offer. A green run does not prove that the API offers USD or that currency.
- **The USD-list currency error injects USD and a rejected quote.** The same two specs fulfil
  `**/v1/fiat` with buyable CHF, EUR and USD, and fulfil `**/v1/buy/paymentInfos` with HTTP 400
  and message `PersonalIbanCurrencyNotSupported`. A green run proves the error sentence then
  names EUR, CHF and USD. It does not prove that the API rejects USD or returns that message.
- **The RealUnit quotes and dashboard visual specs answer the admin list themselves.**
  `e2e/realunit-quotes.spec.ts` and `e2e/realunit-dashboard.spec.ts` fulfil
  `GET /v1/realunit/admin/quotes` (and, on the dashboard, holders, token info, price history,
  transactions, the three admin stats paths buy-volume, holders and registration,
  `GET /v1/realunit/referral/admin/prize-wallet`,
  `GET /v1/realunit/referral/admin/payouts`,
  `GET/PUT /v1/realunit/admin/buy-limit`, and
  `GET/PUT /v1/realunit/admin/transfer-cost-limit`) with synthetic fixtures that include
  `userId`, `userName` and `deactivatedAt`.
  They also fulfil staff/bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`,
  `/v1/country`, `/v1/setting/infoBanner`, `/v2/user`) so a synthetic unsigned JWT does not 401.
  The dashboard spec also fulfils `GET /v1/realunit/referral/admin/prize-wallet/alerts`,
  `GET /v1/realunit/account/:address` and `GET /v1/realunit/account/:address/history`,
  and it answers price history, buy volume, holder count, registration, the prize wallet,
  the buy limit and the transfer cost limits with HTTP errors when a scenario asks for the error state (for the
  transfer cost limits also a `/v2/user` that does not offer them).
  The dashboard answers `GET /v1/realunit/admin/holders` itself. Fixture rows carry `mail`
  or null, and the spec also requests `registration=registered` and `registration=unregistered`.
  A green run proves the overview, treasury, insights, holder, transaction and account
  fixtures render, including those error states. It does not prove that the API returns
  those payloads, that the API attaches UserData to the address, that login or token
  verification works, or that the staff, stats, prize-wallet, alert, payout, buy-limit,
  transfer-cost-limit or account endpoints return real data.
- **The wallet support visual spec answers the DFX sign-in and the support routes itself.**
  `e2e/passkey-wallet-support.spec.ts` (switch `walletSupport`) fulfils `GET /v1/auth/signMessage`, `POST /v1/auth`
  (an unsigned token), `GET /v2/user` with a synthetic user and the capabilities the DFX API answers with it, `PUT /v2/user/mail` (saved; 409 with the code
  `ACCOUNT_MERGE_REQUESTED`, the merge request sent; or 409 with the code `ACCOUNT_EXISTS`, another account that cannot
  be merged), `GET` and `POST /v1/support/issue`, `GET /v1/support/issue/:uid` and a refused `POST …/message` with
  fixtures, some held open or answered 500/404 for the loading and failure states (`GET /v2/user` too, for the account
  that could not be read); for the page while the wallet signs in it holds `GET /v1/auth/signMessage` open, and for the
  failed sign-in (`passkey-support-dfx-error`) it answers it 503; for the code of the support pages that did not load
  it aborts the script chunks the page requests. That state (**The support could not be loaded.** with **Try again**)
  has no baseline: a declared visual variant without one, decided by the owner, because rendering the spec on develop fails
  on its own country-hint tests, so no render of it can be committed; the spec still drives it and checks its text and
  Try again. Declared visual variants without a baseline as well, which the spec does not shoot: the spinner of the slot
  while the code of the support pages loads (decided by the owner); `/wallet/support/new` while it reads the account;
  its note **This account cannot get an e-mail address, so no ticket can be sent from here.** (no ticket, no e-mail step);
  **That did not work. Please try again.** on the e-mail steps, and those steps while the address is saved or the merge
  mail is checked; in the chat a file chosen in the input line, a refused file, an attachment while it loads, after
  **Download failed** and once loaded, a message of the customer on its way, the input line while the file of a send is
  read (disabled), and **That did not work. Your message is still here, please try again.** with text and file kept
  after a file that could not be read; the chat's input line with typed text (Send enabled); a closed ticket that a
  message of the customer opened again (the badge turns Open, the note of the closed ticket goes); every support page
  from 640 px wide (the centred column of 560 px of `main.passkey-support-main`); **Open your DFX Web Wallet first.** on
  a support page; and the settings with `walletSettingsGroups` off and the row Contact support. For the settings of a
  build with the switch off and `walletSettingsGroups` on (the FAQ row; with both off there is no Support group)
  (`passkey-support-off-settings`) it sets `window.__dfxWalletSupportOff`, the runtime switch-off that only a
  development or test build reads (`passkey-support-switch.ts`), which takes away only the settings entry; the gate
  builds with the switch on, so the shot does not prove the routes of a build with it off (Jest: `App.tsx`'s
  `featureRoute`). The calls the desk makes around them get fixtures as
  well (`POST /v1/historyGrant`, `GET /v1/asset`, `GET /v1/fiat`, and `POST /v1/log/clientError` with 204). One case
  takes no shot: it moves the focus by keyboard onto the only row of the tickets card and checks the row's computed
  focus ring (3px, solid, offset -3px), which the wallet shell would otherwise draw outside the card's clipped edges. A
  green run
  proves how the wallet's support pages render those answers, not that the DFX API gives them;
  `e2e-stack/specs/wallet-support.spec.ts` runs them against the real API.
- **The contact book visual spec answers wallet-api's contact routes itself.**
  `e2e/passkey-contacts.spec.ts` lets the fixture of `GET /v1/wallet/config` name `features.contactEvents` and fulfils
  `GET` and `POST /v1/wallet/contacts`, `POST /v1/wallet/contacts/:id` and `POST /v1/wallet/contacts/:id/delete-unchanged` over a
  list in the test: it refuses every address that does not begin with `bcrt1` as `ContactAddressUnrecognized` with
  `index`, and answers the list 500 for the failure state. `POST /v1/wallet/destination`, the prepare and the submit are
  the fixtures of the desk, and the payment to a Spark address runs in a scripted session (`window.__dfxHandbookSpark`)
  that publishes it. A green run proves how the wallet renders these answers, not that wallet-api gives them, nor how
  the design without glass looks, which no gate build shows (Jest: `passkey-contacts.test.tsx`,
  `passkey-send-contact.test.tsx`). `e2e-stack/specs/passkey-contacts.spec.ts` runs against the real wallet-api; its
  cases with the contact routes are skipped while the harness's wallet-api does not name `features.contactEvents`.
- **The wallet support full-stack spec answers as staff through the harness's Support login.**
  `e2e-stack/specs/wallet-support.spec.ts` writes five starting states: for the merge paths of the first e-mail
  address, the other account with that address (`createUser`, as `auth.spec.ts` sets up a merge); for the address of
  an account the DFX API cannot merge, another account with that address and KYC level -10 (`createUser` with
  `kycLevel`, written in SQL; a terminated account is blocked, so the DFX API refuses the merge and answers
  `ACCOUNT_EXISTS`); in the merge case, before the last I have confirmed, a second tab of the same browser signed in to
  a third account (a mail sign-in through the real API, `requestMailLogin` and `completeMailLogin`, whose session a
  second page opens on the wallet's origin with `gotoWithSession` and then closes, so its token is the session stored on
  the device that the wallet's tab does not see; the case checks the question before the wallet's new sign-in, that
  Cancel keeps that token stored, and that Continue replaces it); for another account's DFX session, a mail sign-in of
  another account through the real API (`requestMailLogin` and `completeMailLogin`) whose session the wallet's tab opens
  with `gotoWithSession` before the wallet exists, so it is the session stored on the device when the support page asks
  (the case checks that Cancel keeps it and that Continue replaces it); and in the password case the address the account gets from another client while the page checks
  a first one (`PUT /v2/user/mail` with the wallet's own DFX session; the DFX API then refuses a second address without
  2FA). The staff answer comes from the real `/support/dashboard/issue/:id` screen with the `loginAs('Support')`
  session, and the merge is confirmed on the real `/account-merge` page with the code of its `account_merge` row, not
  through the mail. The FAQ link of the list opens a new tab whose address is the FAQ on docs.dfx.swiss; the harness
  has no route to the internet, so the browser context answers that address with a page of the test. For each failure
  state the browser aborts one request as a lost connection (`page.route`, no answer replaced), and Try again (or a
  second Send, Confirm, I have confirmed or click) sends it to the real API: `POST /v1/support/issue` (the send of a
  new ticket), `POST /v1/support/issue/:uid/message` (the message marked Not sent), `GET /v1/support/issue` (the list),
  `GET /v1/support/issue/:uid` without `fromMessageId` (the ticket), `GET /v1/support/issue/:uid/message/:id/file` (the
  attachment), `GET /v2/user` (the account of a new ticket), `PUT /v2/user/mail` (the save of the first address) and
  `POST /v1/auth` (the new sign-in of I have confirmed, and the wallet's sign-in on the arrival of a support page,
  whose page then says that DFX could not be reached). For the code of the support pages the browser aborts every
  script chunk (`*.chunk.js`) the page requests from the click on Contact support until Try again, as a lost
  connection would, with the app's shell worker blocked (`serviceWorkers: 'block'`): `page.route` does not see what a
  service worker serves; a green run does not prove which chunk the build puts that code in. For the held way back the
  browser holds one request until the case has checked the waiting page, then lets it go on to the real API unchanged:
  `POST /v1/support/issue` (Send), `PUT /v2/user/mail` (Confirm, also of a password wallet), `POST /v1/auth` (the new
  sign-in of I have confirmed) and `POST /v1/support/issue/:uid/message` (a message of the chat: the SDK's send
  resolves as soon as it started that request, and the chat holds while the SDK shows the message as on its way, until
  the held request's answer settles it; so the case proves the hold on the SDK's real state, not on the call).
  Every file of the chat and of the form is attached through Attach file and the browser's file chooser
  (`waitForEvent('filechooser')`), never by setting the hidden input.
  The reload of the chat follows the app switch `walletReload` and the loc wallet-api's `sessionReloadSecret`: with
  both on the wallet opens again by itself, otherwise the case signs in with the passkey; the list follows either way.
  The case on Testnet runs on the DEV build (`https://dev-app.dfx.swiss`) against wallet-api-dev, whose profile has
  Expert mode (the loc wallet-api refuses it with 403 `WalletFeatureDisabled`); its DFX API is `api-dev-login` behind
  `front-api-dev`, on the database of the api service.
  After the merge mail was confirmed, Back and Confirm send the
  address over the session the DFX API now refuses (HTTP 401): the SDK drops that DFX session and the DFX Web Wallet
  locks, as develop's rule says; the case unlocks it with the passkey and sees the form. A green run does not prove
  that the FAQ on docs.dfx.swiss exists or what it says, nor how the question behaves when the other tab signs in only
  after it was answered, nor that the DFX API refuses a merge for any other reason than
  a blocked account, nor that a mail reaches a mailbox, nor that the link in the support's answer opens the wallet's
  chat (it opens `/support/chat/<uid>` of the main app, set by the DFX API), nor how the pages behave when the DFX API itself refuses
  a message, a file, the list, the ticket or the account, nor that the refused session carries `switchToCode`, nor the
  note of an account that may not set an address (**This account cannot get an e-mail address, so no ticket can be sent
  from here.**): the DFX API answers `canEditMail` false only for a KYC level Rejected or Terminated, a negative level
  blocks the account, and it refuses the sign-in of a blocked account, so no signed-in wallet reaches the note against
  the real API; it is a fail-closed fallback that only Jest proves.
- **The RealUnit support visual spec answers the issue list and thread itself.**
  `e2e/realunit-support.spec.ts` fulfils the RealUnit support list, counts, activity, clerks,
  issue data and messages with synthetic fixtures. Auth is a synthetic unsigned Admin JWT.
  Staff bootstrap GETs and `GET /v2/user` are fulfilled, unmatched `GET /v1/**` returns `[]`,
  and other unmatched `/v1/**` methods return `{}`. The page clock is fixed to 2024-01-08
  12:00 UTC with `page.clock.setFixedTime`, because the list shows how long a customer has
  waited since the fixture dates. A green run proves those list and issue fixtures render. It
  does not prove production auth, that the API returns those issues, that sending a message
  reaches the server, or the waiting times at the real time.
- **The RealUnit referral visual spec answers the relation list and promo list itself.**
  `e2e/realunit-referral.spec.ts` fulfils `GET /v1/realunit/referral/admin/relations` (the list,
  without a payment reference), `GET /v1/realunit/referral/admin/relations/:id` (one relation of
  that list with its payment reference, 404 for any other id) and
  `GET /v1/realunit/referral/promo` with synthetic fixtures: no promo codes for the referral
  list screenshots (that page does not show them) and for the empty promo list, one shareable
  campaign code on the landing-link, QR-dialog and inline-edit variants, plus one deactivated
  code on the activate and no-match variants, five codes covering every derived status on the overview, expired-hidden and
  deactivated-this-visit variants, two promo redemptions of one code (one credited with a
  guest name, whose remittance reference only the single-relation read answers, one not credited without a guest name) for the
  redemption search, the credited filter and the incomplete rows hidden by default, and one
  invite with a guest name per review status (Open, Approved, Rejected) on the referral list. It also answers the deactivate call
  (`PUT /v1/realunit/referral/promo/:id/deactivate`) with an empty success, plus a synthetic
  unsigned Admin JWT and staff/bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`, `/v2/user`). Every test of the
  spec fixes the page clock to 2026-10-02 08:00 UTC with `page.clock.setFixedTime`, because
  the status (Active, Planned, Exhausted, Expired, Deactivated) is derived in the browser from
  the current time; a green run does not prove the statuses at the real time. The German variant also answers `GET /v1/language` and gives the user
  German, because the UI only switches language when that language is in the list.
  A green run proves the start-promo form, the empty promo list, the hint when the filters hide
  every code, the promo code list with status, both filters and both sort orders, a filled promo row with `realunit.app/promo/{code}` and QR overlay, an
  inline edit (Save/Cancel), a deactivated row with Activate after turning off the filter, a
  row deactivated in the visit that stays visible, the redeemed promo codes with the search
  over guest name and guest account (a remittance reference does not match, the list has none),
  the credited filter, the redemptions
  without a guest name hidden until "Show incomplete" is ticked, and the
  "x of y shown" counter, the invite-only
  referral table with and without the review filter, and the referral and promo redemption
  detail fixtures render from the single-relation read with the remittance reference, in English
  and with the German labels, and that an unknown relation shows "Relation not found". It does
  not prove that the
  live promo or relations API returns those payloads, that login or token verification works,
  that create/deactivate succeed against the server, or how the status reads at another time of
  day than the fixed clock.
- **The RealUnit compliance visual spec answers the customer list, Dilisense actions, dossier, insider mark, and
  customer export refusal itself.**
  `e2e/realunit-compliance.spec.ts` fulfils `GET /v1/realunit/compliance/customers`,
  `GET /v1/realunit/compliance/customers/:id`, `PUT /v1/realunit/compliance/customers/:id/insider`,
  `GET /v1/realunit/compliance/name-check`,
  `POST /v1/realunit/compliance/name-check` and `POST /v1/realunit/compliance/customers/:id/name-check`
  with synthetic fixtures (including `addresses`, name-check results, and `realUnitInsider`); only the refusal case
  answers `GET /v1/realunit/compliance/customers/export`, with a synthetic `400`. Auth is a synthetic Admin
  JWT plus staff bootstrap GETs. Unmatched `GET /v1/**` calls return `[]` and other unmatched
  `/v1/**` methods return `{}`, so a green visual run does not prove which other staff endpoints the
  screen calls. A green run proves those fixtures render, including the Screen / Screen-all confirm
  dialogs, the insider confirm dialog, a marked-insider dossier, a running-batch state, the export panel with a
  period entered, the export panel showing a refusal, and the screen without the panel as with the switch
  `realunitCustomerExport` off (the handbook flag `__dfxHandbookCustomerExportOff`, which exists only outside
  production builds and can only switch the panel off). It does not prove that the API returns that payload, that
  login works, that the server filters to RealUnit wallets, that `PUT …/insider` persists `realUnitInsider`, or what
  the customer export holds. The export panel while a download runs (the button shows `…`) has no baseline: the
  state lasts only until the API answers, and the panel test (`src/__tests__/realunit-customer-export-panel.test.tsx`)
  proves the disabled button during it. The export panel showing the translated fallback `Unknown error` for a
  refusal without a message has no baseline either: it is the same error hint as the refusal baseline with another
  text, and the panel test proves the fallback for a refusal without a message and with an empty one.
- **The Log Validity visual spec answers the app shell itself.**
  `e2e/dashboard-financial-log-validity.spec.ts` uses a synthetic unsigned Admin JWT and fulfils
  `/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner` and `/v2/user` with synthetic fixtures, and answers
  `PUT /v1/log/financial/validity` with a synthetic `{ affected: 1, audited: 3 }`. The screen fetches
  nothing on mount; other `/v1/**` and `/v2/**` requests are passed through unchanged (`route.continue()`).
  A green run proves the form, the info-point confirmation and the success message render with the
  success-state clock frozen.
  It does not prove production auth, that the API accepts `reference` or `auditAll`, or that it returns
  `{ affected, audited }`.
- **The Kundengelder visual spec answers the extract and the bookings itself.**
  `e2e/dashboard-financial-kundengelder.spec.ts` uses a synthetic unsigned Admin JWT and fulfils
  `/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`,
  `/v2/user`, the year extract and the bookings list with fictional fixtures. The extract is shaped as the
  API sends it since DFXswiss/backend#7034: a bank without movements is already an empty account and an
  empty sheet, and every diff carries its `account` and `position` names; the screen requests no bank list,
  and the spec asserts that `GET /v1/bank` is not called. Other `/v1/**` and `/v2/**` calls return `{}`.
  A green run proves the T-account, the empty sheet of a bank without movements,
  a mismatched next-year opening, the booked comparison with the names the API sends and the bookings page
  render those fixtures. It does not prove production auth, that the API returns this extract, that the API
  completes the accounts or names the diffs this way (`e2e-stack/specs/dashboard-financial.spec.ts` checks
  the names of a booked difference against the real API), or that the figures are booked balances. The clock is pinned, so a green run does not prove that the year list rolls over. The
  bookings capture expands the page with injected CSS and stitches viewport slices, so a green run
  does not prove native scrolling or an unmodified screenshot.
- **The optional e-mails visual spec answers the mail preference itself.**
  `e2e/settings-optional-mails.spec.ts` uses a synthetic unsigned User JWT, fulfils the settings bootstrap
  GETs and `/v2/user` with synthetic fixtures, answers `GET /v1/mailPreference` with a fixed value or a `500` that carries a message or an empty one,
  and answers `PUT /v1/mailPreference` by echoing its body (once also held back until the busy state is
  captured) or with a `500` that carries a message or an empty one; other `/v1/**` and `/v2/**` calls get
  `501`. The spec only brings the screen into each photographed state and asserts nothing about what a save did.
  A green run proves the switch renders on and off, the busy state while saving, and the read error and the save
  error, each with the API's message and with the section's own text when the API sends none. It does not prove
  production auth, that a click sends the PUT, or that the API stores the preference;
  `e2e-stack/specs/account.spec.ts` checks that against the real API. The Danger Zone and Verification Call
  visual specs answer `GET /v1/mailPreference` with `{ optionalMails: true }` for the same reason.
- **The standalone trade visual spec supplies its own user, session and quote API.**
  `e2e/standalone-trade-design.spec.ts` uses a fictional authenticated user and session and fulfils
  the language, fiat, asset, bank-account, Buy personal-IBAN, country, info-banner, wallet-config,
  user and Sell address-check reads with synthetic fixtures and accepts client-error logging with
  HTTP 204. The user carries the `capabilities` the API derives from its KYC level (`screeningNoticeRequired`,
  `requestLimitIncrease` and `canLinkVerifiedAccount`, the last one true at level 0), so the existing-customer link of
  the KYC-required Sell state follows `canLinkVerifiedAccount`, not the level; a green run does not prove that the API
  sends that capability. It answers the selected Buy, Sell or Swap `PUT /v1/:mode/paymentInfos` with a synthetic
  quote, records those quote requests, fails unmatched API requests closed with HTTP 501 and blocks
  every non-loopback request. A green run proves the standalone trade shell, amount cards, grouped
  fee disclosure, KYC-required disclosure and responsive screenshot states render those fixtures;
  it does not prove real API pricing, payment
  information, authentication, provider access or any payment path.
- **The handbook trade, refund, account and settings visuals replace catalogues and answer missing local data.**
  `e2e/buy-bitcoin.spec.ts`, `e2e/buy-ethereum-linked.spec.ts`, `e2e/buy-process.spec.ts`,
  `e2e/sell-bitcoin.spec.ts`, `e2e/sell-ethereum-linked.spec.ts`, `e2e/sell-process.spec.ts`,
  `e2e/sepolia-dual-wallet.spec.ts`, `e2e/swap-process.spec.ts`, `e2e/refund-flow.spec.ts`,
  `e2e/buy-crypto-fail-refund.spec.ts` and `e2e/user-flows.spec.ts` fulfil the selected
  `GET /v1/fiat`, `GET /v1/asset`, `GET /v1/bankAccount`,
  `PUT /v1/bankAccount/{syntheticId}`, `PUT /v1/{buy,sell,swap}/paymentInfos`, transaction-list,
  transaction-detail and refund calls, or rewrite `GET /v2/user`, as required by each photographed
  state. The fiat and asset calls serve fixture-owned catalogues so the photographed asset list
  matches synthetic quotes computed from their prices. They also let Sepolia screens offer ETH and
  USDT despite the seed's trade flags.
  The bank-account write returns the synthetic account merged with the request body so the Sell flow
  can continue. Unmatched requests fall through to the local stack, including login and session
  creation. A green run proves those synthetic quotes, payment information, bank accounts, transaction
  rows, refund states and user values render; it does not prove the real fiat and asset catalogues,
  real pricing or payment information, real bank accounts or transactions, that a bank-account update
  persists, or that a submitted refund changes backend state.
- **Two specs force KYC completeness.** Both collection-invoice cases — the refused QR and the
  stored-detail error — override `**/v2/user` so that `kyc.dataComplete` is read as `true`, because
  the invoice button is gated on that value. A green run therefore proves nothing about the gate for
  a customer who has not completed KYC; a unit test covers that path.
- **The same two specs fabricate the invoice rejection.** Each answers
  `**/v1/buy/paymentInfos/*/invoice*` with a `400` and the fixed
  `CollectionAccountInvoicePersonalIbanMissing` error token, so a green run proves that the screen
  displays that token, not that the API emits it for this request. A unit test against the message
  mapping pins the token contract instead.
- **The staff ticket customer-note visual spec answers the issue payload itself.**
  `e2e/support-ticket-note.spec.ts` fulfils `GET /v1/support/issue/:id/data`, the message thread
  for that uid, clerks, clerk mapping and activity with synthetic fixtures. A green run proves
  that the Kundennotiz composer renders those fixtures. It does not prove that the API returns
  that issue or that `createSupportNote` persists a note.
- **The staff ticket KYC-file-transfer visual spec answers the issue payload itself.**
  `e2e/support-kyc-file-transfer.spec.ts` answers the issue payload, messages, clerks, clerk mapping
  and activity with fixtures. A green run proves those fixtures render. It does not prove that the
  API returns them or that PUT kycFile persists.
- **The staff message-origin visual spec answers boot and the issue thread itself.**
  `e2e/support-message-origin.spec.ts` fulfils the staff session's user, languages and the issue,
  messages, clerks, clerk mapping and activity with fixtures, including one customer mail tag, one
  in-app tag, a customer message without an origin and a staff reply that carries an origin. A green
  run proves the messages panel renders those tags. It does not prove that the API stores `origin`,
  that a mail opened the ticket, or that the session is a real staff login.
- **The staff customer-origin visual spec answers boot, the ticket list and the ticket itself.**
  `e2e/support-customer-origins.spec.ts` fulfils every request with fixtures and invented names. A green run proves
  that the list renders those origins in the light and the dark theme, and the account data in the light one. It does
  not prove which origins the API answers for a customer; the test in `e2e-stack/specs/support-dashboard.spec.ts` reads
  a real one once the API sends the field.
- **The full-stack case of the customer origin writes the customer's wallet as a starting row.**
  `e2e-stack/specs/support-dashboard.spec.ts` writes a wallet by SQL and sets it on the customer's user, instead of a
  sign-up with the parameter `wallet`. While the API sends no origin, a green run proves only that the list and the
  ticket show none.
- **The staff limit-request visual spec answers the issue payload itself.**
  `e2e/support-limit-request.spec.ts` fulfils the issue data with and without `fundOriginText`, the
  messages, clerks, clerk mapping and activity with fixtures. A green run proves that the limit-request
  panel renders those fixtures with and without the source-of-funds row. It does not prove that the API
  stores, decrypts or returns `fundOriginText`; the test in
  `e2e-stack/specs/support-dashboard.spec.ts` proves that.
- **The support-issue receiver-IBAN spec pins the two support capabilities on GET /v2/user.**
  `e2e/support-issue-receiver-iban.spec.ts` rewrites that response so `capabilities.createSupportTicket`
  is available and `capabilities.requestLimitIncrease` is unavailable with the missing prerequisite
  `Kyc`; `kyc.level` and `mail` stay as the API answers them. A green visual run therefore does not
  prove that the API offers this account a ticket, the mail-first redirect, the closed form of an
  account the API offers no ticket, nor which limit request the API offers the account.
- **The support form security-type visual spec answers GET /v2/user itself.**
  `e2e/support-issue-security-type.spec.ts` fulfils `/v2/user` with a synthetic user with and without
  `capabilities.canCreateSecurityIssue`, and the bootstrap GETs with fixtures; unmatched `/v1/**` and `/v2/**`
  calls get `501`, and the session is a synthetic unsigned JWT. A green run proves only that the open type list
  shows or leaves out "Security" for such an answer, in each language. It does not prove that the API sends the
  signal or takes a ticket of that type.
- **The staff security-type visual spec answers every request itself.** `e2e/support-staff-security-type.spec.ts` fulfils
  the staff user with `capabilities.canCreateSecurityIssue: true`, the ticket lists and the bootstrap GETs with fixtures.
  A green run proves only how the two filters and the create form look with "Security" chosen, not that the API filters by
  the type.
- **The full-stack cases of the ticket type SecurityIssue follow the signal of the harness's API.**
  `e2e-stack/specs/support.spec.ts`, `support-dashboard.spec.ts` and `realunit.spec.ts` read
  `capabilities.canCreateSecurityIssue` of the real `GET /v2/user` and record `api:canCreateSecurityIssue=on|off`. While the
  API does not send it, a green run proves only that no screen offers the type; it does not prove that a security ticket
  is created or found by the filter. The RealUnit case sets the customer's service provider by SQL as its starting row.
- **The closed support ticket form visual spec answers GET /v2/user itself.**
  `e2e/support-issue-ticket-closed.spec.ts` fulfils `/v2/user` with a synthetic user with a mail whose
  `capabilities.createSupportTicket` and `capabilities.requestLimitIncrease` are unavailable without a
  prerequisite, and fulfils the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`). Unmatched `/v1/**` and `/v2/**` calls
  get `501`. The session is a synthetic unsigned JWT, so a green run does not prove login or token
  verification. A green run proves only that `/support/issue` shows the hint instead of the form for
  such an answer. It does not prove that the API refuses a real account a ticket without a
  prerequisite; the unit cases of `src/__tests__/support-issue-receiver-iban.test.tsx` test the closed
  form, and the full-stack cases of `e2e-stack/specs/customer-kyc-capabilities.spec.ts` the open form
  and the mail-first redirect against the real API.
- **The stubbed list Open-invoice and Open-receipt tests fulfill the document routes.**
  In `e2e-stack/specs/transactions.spec.ts`, the two cases that set
  `page.route('**/v1/transaction/*/invoice')` — the delayed-tab case and the error-message case —
  and the two Open-receipt cases that set `page.route('**/v1/transaction/*/receipt*')` answer
  those routes with a static PDF body or a `400` with a fixed message. A green run proves that
  the click reserves a tab and surfaces the error, not that the API can build an invoice or
  receipt from SQL-seeded `buy_crypto`.
- **The waiting-for-payment Open-invoice case hits the real invoice route.**
  The same spec file lets `PUT /v1/transaction/:uid/invoice` run against the API for a CHF
  `WaitingForPayment` buy and asserts HTTP 200 plus a `%PDF` prefix, and that the quote
  remittance matches the buy route reference. A green run does not prove the PDF content
  (streams are compressed and unread), live prices (the quote uses the `price_rule` backfill
  from `global.setup.ts`), or EUR. It also does not prove that the IBAN in the document is the
  one the quote showed: every quote in this environment uses the collection account and stores
  no bank selection.
- **The transaction-invoice visual spec answers the waiting buy row itself.**
  `e2e/transaction-invoice.spec.ts` fulfils `GET /v1/transaction/detail` with a synthetic CHF
  `WaitingForPayment` buy, signs in with an unsigned client-side session token, and answers
  `/v2/user`, `/v1/transaction/unassigned` and the startup lookups itself. A green run proves that
  this row shows Open invoice and hides Open receipt. It does not prove login or session handling,
  that the API returns the row, or that it can build its invoice; the full-stack case covers the
  real invoice route.
- **The compliance-review KYC-status spec answers staff identity itself.**
  `e2e/compliance-review-kyc-status.spec.ts` fulfils `GET /v1/support/issue/clerk` with
  `{ clerk }` and, as fallback, `GET /v1/support/{id}` for any account other than the customer
  fixture with `{ userData: { verifiedName } }`. A green run proves that the review screen
  accepts that name, not that the API returns the logged-in staff member's `verifiedName`.
  The spec covers the resettable AML-reset path, the pending ManualCheck decision form
  in the Fail (AmlReason visible, priceDefinitionAllowedDate hidden) and Reset (hint, both
  hidden) variants, and five synthetic transactions whose `amlHolds` (with the same token as
  `comment`) are `InvalidKycStatusRefUser`, `ScorechainHighRisk`, `MonthlyLimitReached`,
  `ScorechainUnavailable` and `NameCheckUnavailable`, placeholder holds rather than a screening
  result. A green run does not prove live API payloads, that the API derives `amlHolds` from the
  comment (the full-stack AML hold specs cover that), that Scorechain or the API produced those holds, that the API wrote `NameCheckUnavailable`,
  or that a name-check refresh failed, or that the Editor label is the logged-in staff
  member's `verifiedName`. The spec also answers a synthetic level-0 account without an account
  type that has a `Statutes` step in `ManualReview`. A green run proves that the Statuten tab and
  its decision render for that account. It does not prove that the API returns such an account or
  that the decision is saved; the full-stack case covers the save. The spec also answers a synthetic
  failed BuyFiat with `buyFiatReviewResetBlocked` false. A green run proves that the reset section renders
  the BuyFiat entry with its editor, not that the API returns that flag or that the reset is saved; the
  full-stack case covers the reset. The spec also answers `canSendAmlNote` `false` and refuses the first
  `POST /v1/kyc/admin/log` with 503. A green run proves that the screen keeps the missing entry and sends only it
  again, not that the API stores it; the full-stack case covers that.
- **The call-queue outcome spec answers staff identity and the dossier itself.**
  `e2e/compliance-call-queue-outcome.spec.ts` fulfils `GET /v1/support/issue/clerk` with
  `{ clerk }`, a differently named fallback on `GET /v1/support/{staffAccount}`,
  `GET /v1/support/{customer}` with a synthetic dossier, empty lookup lists, a null
  info banner, and `GET /v2/user` with a synthetic account. A green run proves the
  outcome form renders that clerk name as a read-only signature and does not request a
  clerks list, not that the API returns those records or the logged-in staff member's
  `verifiedName`. The full-page snapshot is the same synthetic dossier. The session is a
  synthetic unsigned JWT, so a green run also does not
  prove login or token verification. A second case answers every write itself and refuses the first
  `POST /v1/kyc/admin/log` with 503. A green run proves that the form then sends only that entry again, not that the
  API stores the outcome or the entry.
- **The call-queue list spec answers the queue items itself.**
  `e2e/compliance-call-queue-list.spec.ts` fulfils
  `GET /v1/support/call-queues/{queue}/items` for ManualCheckPhone,
  ManualCheckIpCountryPhone and UnavailableSuspicious with synthetic items
  that include `phoneCallTimes` `H9To10;H10To11`, and fulfils the Callback
  queue with one fixture row and `/v2/user`. Empty lists cover `/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount` and `/v1/country`, plus a null info banner. The session
  is a synthetic unsigned JWT. A green run proves the Phone Call Times column
  appears only for ManualCheckPhone and ManualCheckIpCountryPhone and stays
  hidden for UnavailableSuspicious even when the item carries a value, and
  that the Callback list shows Country, Status, Marked and Deadline, including
  a past deadline in red. It does not prove that the API returns those rows,
  that the mark date is the account's phone-call date, or that login and
  token verification succeed.
- **The pending-merges handbook spec answers the merge list itself.**
  `e2e/compliance-pending-merges.spec.ts` fulfils `GET /v1/support/pending-merges`
  with synthetic fixtures: one row for each of IdentDocument, Mail, Iban and Staff,
  a processing Iban row, and an empty list. Auth is the real admin-token flow against
  `/v1/auth` with credentials derived from `ADMIN_SEED`, and every other request,
  including the frontend's own user and role fetch, passes through with
  `route.continue()`. A green run proves the table shows every reason, the Processing
  status, both account IDs of every row, and the "No pending merges found" empty
  state, and that the `pending-merges-01-loaded.png` and
  `pending-merges-02-empty.png` baselines match. It does not prove that the API
  returns those rows, filters out completed and expired requests, includes every
  reason, or maps the account IDs.
- **The compliance tag-list spec answers the tag list itself.**
  `e2e/compliance-tag-list.spec.ts` fulfils `GET /v1/support/tag/example` with
  synthetic fixtures: four customer rows, an empty `userDatas`, and a 404 with
  the message `Tag not found`. It answers the pending-reviews,
  pending-transactions and call-queues lists with empty arrays, fulfils
  `/v2/user`, returns empty lists for `/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount` and `/v1/country` plus a null info banner, and answers every
  other `/v1` or `/v2` request with 501. The session is a synthetic unsigned
  JWT. A green run proves that `/compliance?tag=…` renders the tagged customers
  in the existing customer table, the empty state and the not-found error. It
  does not prove that the API returns those rows for a tag, that a tag setting
  exists, or that login and token verification succeed.
- **Full-stack compliance specs SQL-seed a call-queue case.**
  `e2e-stack/specs/fixtures/factories.ts` (`createCallQueueEntry`) inserts a pending `buy_crypto`
  with AML reason `ManualCheckPhone` and SQL-writes `user_data.phoneCallStatus`,
  `phoneCallStatusDate` (where the column exists) and `phoneCallCheckDate`. A green run does
  **not** prove that the AML pipeline parks a transaction in the Callback queue or that a clerk's
  Unavailable outcome stamps the mark date through the product path.
- **The full-stack BuyFiat reset spec SQL-seeds a failed sale.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`resets a failed BuyFiat AML check via UI and logs it`)
  writes, through `createTransaction` in `e2e-stack/specs/fixtures/factories.ts` with state
  `pending_sell`, a `transaction`, a `crypto_input` and a `buy_fiat` row with `amlCheck` `Fail` and
  `amlReason` `HighRiskKycNeeded` as the starting state. A green run does **not** prove that the AML
  pipeline fails a sale with that reason, nor that it re-runs the check after the reset, because the
  AML processes are off during the run.
- **The Stop and Resume refusal visuals answer the call themselves.** `e2e/compliance.spec.ts`
  (`compliance-user-33`, `-34`): `-33` intercepts `POST /v1/transaction/admin/:id/resume` and answers HTTP 400
  with `Only transactions with passed AML check can be resumed`; `-34` intercepts
  `POST /v1/transaction/admin/:id/stop` and answers HTTP 400 with `Transaction is already stopped`. A green
  run proves how the dialogs render the refusal, not that the API refuses the stop or the resume.
  `e2e/compliance-stop-resume-dialog.spec.ts` answers both calls the same way on a synthetic dossier and withdraws
  `canPerformTransactionActions` in the reloaded one; a green run proves how the dialogs name the refusal and the
  withdrawn permission, not that the API withdraws that permission. No full-stack case covers that combination:
  the API derives `canPerformTransactionActions` from the role in the token of the session, and a running session
  keeps that role. A role changed in the database does not reach it, the API refuses to renew its YubiKey proof
  for another role (`HardwareKeySessionMismatch`), and a new sign-in leaves the screen with its open dialog. Only
  a replaced session would bring both together, and that is no proof. The full-stack cases prove the two halves:
  the API's refusal inside the dialog, and that Support is offered no route change.
- **The full-stack route change, resume and chargeback specs SQL-seed a pending buy and batch it by SQL.**
  `e2e-stack/specs/compliance-cases.spec.ts` (the `/compliance/user/:id` route change cases, the
  stop-and-resume case and the transactions-tab chargeback case) writes, through `createTransaction` with
  state `pending_buy`, a `transaction`, a `bank_tx` and a `buy_crypto` row with status `Created` on the
  customer's first buy route as the starting state, with AML check `Pending` (`Pass` for the resume case,
  because the API resumes only a passed transaction); the API decides from these rows whether the route may
  change; the refusal case then sets that `buy_crypto.status` to `Batched` by SQL while the dialog is open, the
  stop-refusal case sets it to `Stopped` by SQL while the Stop dialog is open (another clerk's stop), and the
  payout-batch case inserts a `buy_crypto_batch` row and links the buy to it with status `PendingLiquidity` by
  SQL before the screen opens. The tab-switch case holds the browser's `PUT /v1/buyCrypto/:id` until the
  screen has been checked and then lets it reach the API; the API itself is not slow there. The case of the
  expanded transaction seeds the same pending buy and holds the browser's second
  `GET /v1/transaction/single` in the same way, so that the kept details are checked before their reload answers. A green run does
  **not** prove that the bank-tx cron creates such a buy, that the AML pipeline passes or holds it, that the
  payout pipeline batches it, that the customer mail is sent again after a route change, or any payout or
  refund transfer, because those processes are off during the run.
- **The full-stack AML note specs SQL-seed the purchase.**
  `e2e-stack/specs/compliance-cases.spec.ts`
  (`resets a failed BuyCrypto AML check with a note via UI and logs it`,
  `fails a pending ManualCheck with a note via UI and logs it` and
  `fails the AML check with the note of the call`) writes, through `createTransaction` with state `pending_buy`, a
  `buy_crypto` row with `amlCheck` `Fail` and `amlReason` `HighRiskKycNeeded`, or `Pending` with `ManualCheck` or
  `ManualCheckPhone`. For the three manual Fail cases `setOutputAssetOfRoute` also SQL-writes `outputAssetId` from the
  buy route, which the API sets when it creates the purchase. A green run proves that the decision is stored and
  its note is in the KYC log exactly once, on the path the API's `canSendAmlNote` selects: written by the API where it
  is on, else by the app. It does **not** prove the other path (the unit tests cover both), that the AML pipeline
  creates these states, that the API sets that asset, or that the pipeline re-runs the check after the reset, because
  the AML processes are off during the run. A fourth case
  (`writes only the missing log entry of a saved AML reset again`) seeds the same failed purchase, sets
  `canSendAmlNote` to `false` in the browser's `GET /v2/user` answer and answers the first `POST /v1/kyc/admin/log`
  itself with 503. A green run proves that the reset is stored, that the button writes only the entry, and that the
  API stores it once with the purchase and the previous reason. It does **not** prove when a real API refuses that
  entry. A fifth case (`writes only the missing log entry of a saved outcome again`) does the same in the call queue
  with the `Pending` purchase of `ManualCheckPhone`: a green run proves that the Fail is stored and sent once, and that
  the button writes only the entry and then returns to the queue. A sixth case
  (`keeps a log entry that fails after the account was left and opened again`) seeds the failed purchase and sets
  `canSendAmlNote` to `false` like the fourth. It holds the browser's first two `POST /v1/kyc/admin/log` until another
  account and then the same one were opened inside the app, and answers them itself with 503. A green run proves that
  the entry stays, that neither late refusal shows a reason, that the first one does not scroll the page, that the
  third try stores the entry once, and that the reset is sent once. Like the fourth, it does **not** prove when a real
  API refuses that entry, and neither does it prove how long a real API takes to answer. In these three cases the app
  sends the decision without a note, as to an API that stores none, and the browser's `PUT` to
  `/v1/buyCrypto/:id/amlCheck` or `/v1/buyCrypto/:id/amlCheck/reviewReset` gets a stand-in note on its way
  (`refuseFirstLogEntry`), which the real API logs as an entry of its own. A green run does **not** prove that the real
  API accepts the app's decision without a note.
- **The full-stack AML hold specs SQL-write the AML comment.**
  `e2e-stack/specs/compliance-cases.spec.ts`
  (`shows the Scorechain hold, its Reset hint and link from the API holds`,
  `shows the monthly-limit and referrer holds of a BuyFiat from the API holds`,
  `shows the Scorechain-unavailable row and the name-check hint from the API holds`,
  `links the comment of an expanded transaction to its Scorechain screening` and
  `shows no referrer hold for the comment InvalidKycStatus`) seeds a pending `buy_crypto` or `buy_fiat` with
  `amlCheck` `Pending` and `amlReason` `ManualCheck` through `createTransaction` and SQL-writes its
  `comment` (`KycLevelTooLow;ScorechainHighRisk`, `InvalidKycStatusRefUser ; MonthlyLimitReached`,
  `ScorechainUnavailable;NameCheckUnavailable`, `KycLevelTooLow`, `InvalidKycStatus`). A green run proves
  that the API derives `amlHolds` from that comment, that the review screen shows the hold rows, the
  name-check hint, the Reset hints (none for `ScorechainUnavailable` and `NameCheckUnavailable`) and the
  Scorechain link from it, and that the expanded transaction detail of the Transactions tab links the
  comment to the screening only for `ScorechainHighRisk`. It does **not** prove that the AML pipeline or
  Scorechain writes those tokens, because the AML processes are off during the run.
- **Full-stack guest assign/refund specs SQL-write `transaction.actionSecretHash`.**
  `e2e-stack/specs/transactions.spec.ts` (`seedActionSecret`) updates the hash directly. A green run
  does **not** prove that the mail/API path creates, hashes, or delivers the action secret.
- **The country autofill cases simulate the browser's autofill.** `e2e-stack/specs/fixtures/autofill.ts`, used by
  `e2e-stack/specs/transactions.spec.ts` (`refund form takes a country autofilled in German and stores CH`, `refund
form with an unknown country …`), `e2e-stack/specs/kyc.spec.ts` (`/kyc personal data takes a country
autofilled in German …`, `/kyc personal data with an unknown country …`, `/kyc personal data names the reason for
an organization country outside the list …`, `/kyc nationality …`, `/kyc beneficial owner …`, `/kyc manual identification …`,
  `/account address change …`), `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/user/:id chargeback …`,
  `/compliance/bank-tx/:id/return names the reason for an unknown country …`), `e2e-stack/specs/sepa-misc.spec.ts`
  (`/sepa/manual stores a counterparty country autofilled in French …`, `/sepa/manual with an unknown counterparty
country …`) and `e2e-stack/specs/payment-links.spec.ts` (`/routes: Edit recipient shows the hint for an unknown
country …`), sets a field's value without
  focusing it and dispatches the `input` and `change` events, because Playwright cannot drive a browser's own
  autofill. A green run does **not** prove that a particular browser's autofill fills these fields or fires exactly
  these events; it proves that the form, the API and the database take a country filled that way.
- **No stored organization country in the full-stack harness.** The organization address of `/kyc` personal data
  takes its country from the countries the API opens for organizations (`kycOrganizationAllowed`, the column
  `dfxOrganizationEnable`). The stack's seed (`migration/seed/country.csv` of DFXswiss/backend) opens none, and a
  test cannot open one: the API keeps country rows in a five-minute cache (`CachedRepository`), and that cache alone
  keeps a row a test writes out of the API's check in `updatePersonalData` within the test. front-api does not
  answer `GET /v1/country` from its cache here: it keeps a cache entry of the path, fetched from the API every
  minute, but never serves it while the database route is switched on. It answers the browser's `GET /v1/country`
  from its database route, re-read every 30 seconds (`FRONT_API_DB_ROUTES` in `e2e-stack/compose.yml`), when the
  request carries no token, and forwards it to the API, whose cache then answers, when the request carries a token.
  With an empty list the organization country field is disabled, so no visitor or browser autofill can fill it. `e2e-stack/specs/kyc.spec.ts` (`/kyc personal data names the reason
for an organization country outside the list …`) therefore covers the refusal only: the field is disabled, Next
  names the reason, and `user_data.organizationCountryId` and `organizationId` stay empty.
  A green run does **not** prove that a localized organization country is stored in
  `user_data.organizationCountryId` and `organization.countryId`; that needs a stack seed that opens a country for
  organizations before the API and front-api start.
- **The KYC country cases SQL-seed the open step.** `e2e-stack/specs/kyc.spec.ts` (`/kyc nationality …`, `/kyc
beneficial owner …`, `/kyc manual identification …`) inserts, through `createKycStep` in
  `e2e-stack/specs/fixtures/factories.ts`, an InProgress `kyc_step` NationalityData, BeneficialOwner or Ident of
  type Manual as the starting state and opens it with `/kyc?code=…&step=…`. A green run does **not** prove that the
  API opens these steps for a customer after the earlier steps of the KYC ladder.
- **The KYC connection country cases name the client address themselves.** The four cases of
  `e2e-stack/specs/kyc.spec.ts` whose names end in `preselects the country of the connection and stores it`
  (nationality, personal data, manual identification, address change) add the header `CF-Connecting-IP` with a Swiss
  address to the page's KYC requests, as the edge does in production; the stack has no edge, and its own addresses are
  private. The API trusts the header from the stack's private addresses (`TRUSTED_PROXY_IPS` in
  `e2e-stack/compose.yml`), looks the country up itself, and its answer reaches the page unchanged. Each case follows
  the answer: the field shows the country the API names, or stays empty where the API names none, and the annotation
  `api:connectionCountry=on|off` records which of the two the run found; only a run with `on` proves the
  preselection. The cases without the header cover the empty field for a connection without a known country. A green
  run does **not** prove that the edge names the right client address,
  that production trusts only its front-api, or that the database locates every address correctly.
- **The beneficial owner cases SQL-seed a strict 2FA.** `e2e-stack/specs/kyc.spec.ts` and the two onboarding cases of
  `e2e-stack/specs/kyc-tax-residence.spec.ts` (`seedStrictTfa` in `e2e-stack/specs/fixtures/strict-tfa.ts`) insert a
  `kyc_log` TfaLog `Strict (App)` for the addresses the browser's requests reach the API from (front-api, or the
  tests container), because the API asks for a strict 2FA as soon as a BeneficialOwner step is open. A green run does
  **not** prove the 2FA step in front of the beneficial owner form; the 2FA screen itself is covered in
  `e2e-stack/specs/auth.spec.ts`.
- **The full-stack multi-account and blocked-bank refusal cases write their starting state.**
  `e2e-stack/specs/account.spec.ts` (`/settings add bank account with a multi-account IBAN …`),
  `e2e-stack/specs/transactions.spec.ts` (`refund to a multi-account IBAN …` and
  `refund to an IBAN of a blocked bank …`) and `e2e-stack/specs/compliance-cases.spec.ts`
  (`/compliance/bank-tx/:id/return shows the blocked-bank hint …` and
  `/compliance/user/:id chargeback dialog shows the blocked-bank hint …`) list a fresh IBAN (`syntheticSwissIban()`)
  as `MultiAccountIban`, or a BIC of their own as `BannedBic`, through the admin endpoint
  `POST /v1/specialExternalAccount` (`e2e-stack/specs/fixtures/special-accounts.ts`). The refund cases also SQL-write
  the payer IBAN of the seeded pending buy (`UPDATE bank_tx SET iban`), and the blocked-bank cases
  (`blockedBankIban()`) SQL-insert a `bank_account` row for their IBAN with that BIC and `result = 'passed'`, because
  the stack resolves no BIC for a synthetic IBAN. A green run does **not** prove how compliance lists an account, nor
  that the external IBAN service returns that BIC for a real IBAN; these cases need a backend with
  DFXswiss/backend#7039, which adds the `code` of the refusal.
- **Full-stack assign specs SQL-write `bank_data.approved`.** Since DFXswiss/backend#6293 a sender IBAN proves
  ownership of an unassigned bank credit only through approved bank data. `e2e-stack/specs/transactions.spec.ts`
  (`assign route opens list with unassigned row and assigns to single buy target` and
  `public uid assign route opens the guest assign form and assigns to the single buy target`) adds a bank account with
  its own fresh IBAN (`syntheticSwissIban()`, because an approved IBAN belongs to one account only) and sets `approved`
  and `status = 'Completed'` with SQL. A green run does **not** prove that compliance approval of bank data, or the name-match fallback of
  `BankTxService.getUserDataForBankTx`, makes the owner of the sender IBAN see and assign the credit.
- **The full-stack customer bank data decision specs SQL-write the starting row.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`decides customer-entered bank data without status via UI: Akzeptiert`
  and `…: Abgelehnt`) adds the bank account with its own fresh IBAN (`syntheticSwissIban()`) through
  `POST /v1/bankAccount`, then sets `bank_data.type = 'User'`,
  `status`, `approved` and `manualApproved` to `NULL` and a bank data name that differs from the verified name, and
  writes `user_data.verifiedName`. The decision itself runs through the screen and `PUT /v1/bankData/:id`. A green run
  does **not** prove that the API leaves a customer-entered row in exactly that state, nor that an approved row then
  assigns an incoming bank transfer to the customer (no bank transfer runs in these cases).
- **The full-stack mail resend specs of unassigned credits SQL-write the binding, the mail date and the clerk name.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/bank-tx/unassigned shows the bound customer and Support
orders the unassigned-transaction mail again` and `… offers no resend for a credit bound to nobody`) books the credit
  with the `createBankTx` factory, bound to the customer through its `transaction.userDataId`, and sets
  `transaction.userDataAssignedByStaffId` and an old `transaction.mailSendDate` with SQL, and writes the Support
  account's `user_data.verifiedName` by SQL, because no bank data approval and no identification run in these cases.
  The list, the order and its confirmation run through the screen, `GET /v1/bankTx/unassigned` and
  `PUT /v1/bankTx/:id/unassignedMail` (202, DFXswiss/backend#7140); the case checks the stored order (`processing_event`
  `UnassignedMailResend`) and the request's support log entry. The harness's API runs no process outside its
  `DISABLED_PROCESSES` allowlist, which does not hold `UnassignedMailResend`, so the job that sends the mail never runs
  there. A green run does **not** prove that the job sends the mail and stamps the new mail date, that a bank data
  approval binds the credit and sends the first mail, that the mail reaches the customer, nor that an identification
  sets the clerk name.
- **The full-stack assignment spec of an unassigned credit SQL-writes the credit and its amounts.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/bank-tx/unassigned assigns a credit to a buy route as
Admin`) books the credit with the `createBankTx` factory and sets its transaction amount, its currency and its charge
  with SQL, because no bank statement is imported. The assignment runs through the screen and `PUT /v1/bankTx/:id`:
  with the check and its confirmation where the API sends `canPreviewBankTxAssignment` in `GET /v2/user`, as typed
  where it does not. A green run does **not** prove which of the two ways ran unless its report shows it, nor that an
  imported bank statement leaves a credit in that state, that the AML check of the purchase runs, or that the API
  refuses a changed assignment (409); the unit tests of the screen cover what the page does then.
- **Full-stack buy specs SQL-write `user_data.depositLimit`.**
  `e2e-stack/specs/buy.spec.ts` (`openQuoteCapableBuy` and older quote cases) updates the limit
  directly so `LIMIT_EXCEEDED` does not hide payment info. A green run does **not** prove that a
  customer reaches that limit through the product path.
- **The full-stack wallet-AML spec SQL-inserts a wallet and moves the customer onto it.**
  `e2e-stack/specs/sell-wallet-aml.spec.ts` (RULE_11 and wallet-exception cases) inserts a
  `wallet` row with fixed `amlRules` / `exceptAmlRules`, then sets `user.walletId` and `user.ipCountry`
  directly, because no partner onboarding or IP geolocation runs in the stack. A green run does **not**
  prove that a real customer is assigned that wallet or that the API derives that IP country.
- **The full-stack wallet-AML spec has no swap case.** With the API's swap product off in its loc
  environment the swap routes are not mounted (`PUT /v1/swap/paymentInfos` answers 404), so the swap screen
  gets no quote. A green run does **not** prove anything about the wallet-AML rules on swaps.
- **The full-stack swap quote and payment-info cases end at the unavailable swap answer.** The API's `loc`
  environment sets the feature flag `swap: false`, which forces the swap process off whatever `DISABLED_PROCESSES`
  in `e2e-stack/env/api.env` says and leaves the swap routes unmounted, so `POST /v1/swap` and
  `PUT /v1/swap/paymentInfos` answer HTTP 404; with the flag on and the process off they answer HTTP 503
  `TRANSACTIONS_PAUSED`. The swap quote and payment-info cases in `e2e-stack/specs/sell-swap.spec.ts` and the
  `createSwap` case in `e2e-stack/specs/factories.spec.ts` assert whichever of the two answers they get and end
  there; the screen cases also assert the API's message and no payment information. Only the UI write case and the
  two `createSwap` cases also assert that no swap route is written.
  The swap cases that only render the swap form or compare its assets with `GET /v1/asset` do not depend on that
  answer. A green swap quote or payment-info case does **not** prove a swap quote, a swap route, the swap payment
  panel, the swap hand-off, its reload or its completion redirect, or the swap form submit.
- **The full-stack paused-sell case switches sell off at runtime through the `disabledProcess` setting.**
  `e2e-stack/specs/sell-swap.spec.ts` (`/sell: while sell is paused through the disabledProcess setting, the
screen shows the paused message and no payment information`) adds `Sell` to the JSON array in the `setting` row
  `disabledProcess` by SQL, inserting the row if it is missing and keeping the previous value. It then asks
  `PUT /v1/sell/paymentInfos` every 2 seconds, for at most 75 seconds, until the API answers HTTP 503
  `TRANSACTIONS_PAUSED`, opens `/sell` and restores the previous value in a `finally`. After that it waits, with
  the same bound, until the paused answer is gone. The file runs serially on one worker, so no other case runs
  while sell is off. Real: the API re-reading the setting on its own, the sell route's gate, the 503 answer
  with its message, and the screen showing that message and no payment information. A green run does not prove
  how production writes the setting, since no admin path is used, or that the resync takes 30 seconds. It does
  not prove that the setting pauses the other processes it lists, or that a pause through `DISABLED_PROCESSES`
  at boot behaves the same. The case relies on the API adding the setting's list to `DISABLED_PROCESSES` rather
  than replacing it. Once restored, the case only checks that the paused answer is gone, not that the sell
  quote succeeds.
- **The full-stack provisional buy spec SQL-clears `user_data.tradeApprovalDate`.**
  `e2e-stack/specs/buy.spec.ts` (`/buy and /buy/info: provisional approval …`) sets the date to `NULL`
  after creating the customer, because the factory may leave one behind. A green run does **not** prove
  that a real KYC-30 customer of that wallet reaches the buy screen without a trade approval.
- **Full-stack continue-race and Buy KYC-link specs SQL-write `user_data.tradeApprovalDate`.**
  `e2e-stack/specs/kyc-continue-race.spec.ts` and the two Buy link cases in
  `e2e-stack/specs/buy.spec.ts` set the date so recommendation is skipped. A green run does **not**
  prove that a customer obtains trade approval through the product path.
- **Full-stack continue-race specs SQL-insert STRICT `TfaLog` rows.**
  `e2e-stack/specs/kyc-continue-race.spec.ts` inserts `kyc_log` type `TfaLog` with comment
  `Strict (App)` so `continue()` does not 403 after FinancialData starts. A green run does
  **not** prove the mail/app 2FA enrolment or verification path.
- **Full-stack continue-race specs recreate `kyc_step` unique index `NULLS NOT DISTINCT`.**
  `e2e-stack/specs/kyc-continue-race.spec.ts` drops the synchronize unique index on
  `(userDataId, name, type, sequenceNumber)` and creates `IDX_3a1150791476264753a67212a1`
  with `NULLS NOT DISTINCT`, matching production. A green run does **not** prove the
  migration chain applied that index.
- **Full-stack continue-race specs SQL-complete KYC steps.**
  `e2e-stack/specs/kyc-continue-race.spec.ts` upserts ContactData, PersonalData, NationalityData
  and Ident (`SumsubAuto`) to `Completed`. A green run does **not** prove those steps complete
  through the product path, including live ident.
- **The full-stack KYC link spec SQL-marks an account as merged.**
  `e2e-stack/specs/kyc.spec.ts` (`/kyc?code of a merged account hands over …`) sets
  `user_data.status = 'Merged'` and `firstname = 'Merged into <id>'` on a fresh account so that the API
  answers its KYC code with the `switchToCode` of the target account. A green run does **not** prove
  that a real account merge writes that status and target.
- **Full-stack compliance specs SQL-insert a pending Recommendation step.**
  `e2e-stack/specs/compliance.spec.ts` inserts a `kyc_step` named `Recommendation` in status
  `InternalReview`, on a synthetic account at KYC level 30 with completed personal data. A green run
  does **not** prove that the customer KYC flow creates that open step.
- **The full-stack case of a Recommendation step in review SQL-writes the recommender and the open step.**
  `e2e-stack/specs/kyc.spec.ts` (the case of `/kyc?step=Recommendation` in review) writes into a factory account at
  KYC level 50 a ref code generated for the run, `tradeApprovalDate` and `buyVolume`, as `fixtures/invitation.ts` writes a referrer, and inserts for the customer a `kyc_step` named
  `Recommendation` in status `InProgress` by SQL (the harness has `TradeApprovalDate` off, so no flow opens it). The
  customer enters the ref code through the screen and the real `PUT /v2/kyc/data/recommendation/:id`. A green run does
  **not** prove that the customer KYC flow opens that step, and with `KycRecommendationReview` off it does not prove what
  the screen shows after the API's review job has run.
- **Full-stack file-opening specs SQL-insert the open upload step (SEC-073).**
  `e2e-stack/specs/kyc.spec.ts` (`uploadRealAdditionalDocument`, used by the `/file/:id` tests) and
  `e2e-stack/specs/compliance.spec.ts` (`uploadPngAndSvg`, used by the SEC-073 file preview tests)
  insert a `kyc_step` named `AdditionalDocuments` or `ResidencePermit` in status `InProgress` by SQL,
  so that the real upload endpoint accepts the customer's file. A green run does **not** prove that
  the customer KYC flow creates that open step.
- **The full-stack tax residence spec SQL-inserts an open TaxResidence step.**
  `e2e-stack/specs/kyc-tax-residence.spec.ts` inserts a `kyc_step` named `TaxResidence` in status `InProgress` by
  SQL on a synthetic account for its declaration cases, so that the customer fills in the real form and the real API
  stores the self-certification; it also writes the account type, the date of birth and an organization row by SQL.
  The form checks no TIN format: its first case sends a TIN out of Austria's format, which the real API refuses with
  its finding for that row, before it sends the right one. Two cases remove a row (a tax residence, a controlling
  person) through the real form and read the renumbered rest from the stored self-certification; the tax residence
  case also checks that the finding the API gave for the old row number is gone after the removal. One case completes
  the form with the keyboard alone (Tab, typing, Space, Enter). The spec finds every control of the tax residence
  form and of the staff tab by its role and accessible name; it finds the heading that opens the Pending Reviews
  section by its text, and in the Safe cases the amount field of the order form by its placeholder and the target
  asset of the swap by the picker's text. In two cases a company first answers its onboarding steps OperationalActivity
  and BeneficialOwner in the real app (both open steps are inserted by SQL as well) and then completes the tax step.
  Each records whether the API handed these answers to the form (`prefill` of `GET /v2/kyc/data/tax/:id`, annotation
  `dfx-api:taxResidencePrefill`): with them it enters only what is missing, without them everything, so a green run
  proves the prefilled form only with the annotation `on`. One case keeps the country list from the browser: it aborts
  `GET /v1/country` (`page.route`, a failed connection) until the error of the form shows, then lets the request through
  to the real stack and clicks "Try again". It is skipped when the API names no residence country, as the form then does
  not wait for the list. A green run does **not** prove how the form meets a list the server answers with an error, nor
  that the button alone loaded it, as the app's automatic tries go on beside it; the unit tests cover the button. Every
  case that opens the form through the spec's `openStep` also follows the form info on the confirmation
  (annotation `dfx-api:taxResidenceConfirmation`), the date of birth of an individual and the country of the address: it
  enters the first two only where the API requires them, and finds the third selected where the API names it, so a green
  run proves the form without a confirmation only with the annotation `off`. One case renews a self-certification: a
  passive entity that declared no tax residence, as did its controlling person, finds both ticks set in the form of its
  next attempt and sends them again (only where the API takes the declaration, annotation `dfx-api:noTaxResidence`). The
  renewal itself is written by SQL (the first attempt `Outdated` with the comment `ChangeOfCircumstances`, a new open
  step), as the harness runs no KYC job. The API itself renews a completed attempt after a change of the country and
  writes its step log and the snapshot with it; here the first attempt is as the submission left it, and neither is
  written. So a green run does **not** prove that the API starts a renewal, nor the form of a renewal with countries and
  TINs, which the unit tests cover. Its quote-gate cases write the setting `taxResidenceCutOffDate` by SQL; there the real API refuses the quote of
  `/buy`, `/buy/info`, `/sell` and `/sell/info` with
  `TaxResidenceRequired` and opens the step when the customer clicks "Declare tax residence"; the two sale cases
  create the customer's bank account through the API first. The case of `/swap` is written the same way and does
  **not** run in this harness: it first asks `PUT /v1/swap/paymentInfos` as the customer and is skipped, with the
  reason, on the unmounted-route answer (`404`) or the paused one (`503` `TRANSACTIONS_PAUSED`), as
  `e2e-stack/specs/fixtures/paused.ts` tells them apart. It needs an API with the feature flag `swap` on (which mounts
  the swap routes; while it is off, the process `Swap` stays off whatever `DISABLED_PROCESSES` says) and `!Swap` in
  `DISABLED_PROCESSES` of the api service; the flags are in `src/config/feature-flags.ts` and
  `src/config/environments/` of DFXswiss/backend. A skipped case checks nothing, so `/swap` has no executed case of
  the hint until a run with such an API. Three further cases check the same refusal on the DFX Web Wallet's own
  pages, one on `/wallet/buy` and two on `/wallet/sell`. They depend on the app switches `walletBuyFlow` and
  `walletSellFlow`: while the switch of the page is on, the wallet's own purchase or sale names the missing tax
  residence in a notice without a button or link, keeps its main button disabled and opens no step; while it is off,
  the page holds the app's form and its hint opens the step. The sale has a case for each position: the one with the
  switch off turns it off in the page, the one with the switch on is skipped while the test switch set
  (`src/config/features/test.json`) has it off. For the purchase a run proves only the position that set selects. Each
  case registers a wallet with a virtual passkey, lets its tile sign in to the
  API with the wallet's address, and makes that account ready for trading by SQL (KYC level, limit, trade approval,
  mail, personal data) and with a bank account; the sale also pays the wallet on regtest and inserts a `deposit` row.
  They follow the app switch `walletTradePages` and end after the hand-off to `/buy` while it is off. A third case
  (PW-TR-022) runs `/wallet/buy` with the app switch `walletBuyFlow` off, which no build of the harness has: it sets
  `window.__dfxWalletBuyFlowOff` before the app starts (`walletBuyFlowOn` of `src/config/feature-flags.ts` reads it
  only in a development build and a build of the test switch set), and the page then holds the app's buy form in the
  wallet's page, gets a quote of the real API for the wallet's own account and places its order. Three cases are written for
  the order forms of the Safe (deposit, withdrawal, swap) and do **not** run in this harness either. The Safe sends an
  order with the token of its custody user (`POST /v1/custody/order`, a route of the role Custody), so they need an
  API with the feature flag `custody` on (which mounts the custody routes), with the feature flag `custodyWalletLogin`
  on and `!CustodyWalletLogin` in `DISABLED_PROCESSES` (the API refuses every token of a custody user otherwise,
  `src/shared/auth/jwt.strategy.ts` of DFXswiss/backend); the withdrawal also needs the process `Sell`, which the
  harness has on, and the swap the process `Swap` with its flag, as the `/swap` case. Each case asks the API first on
  the path the Safe takes: `GET /v1/custody/account` with the customer's token (`404`: no custody routes, see the
  custody entry above), then a probe account creates its custody user (`POST /v1/custody`) and sends that user's token
  to `POST /v1/custody/order` without an order (`401`: the token is refused; `400`: accepted), and the swap case the
  swap quote as above; it is skipped with the reason the API gave. Until a run with such an API the Safe has no
  executed case of the hint. When it runs, each of the three checks the API's own answer to the custody order before it follows the hint: `201`, the
  order `Created`, its quote invalid with `TaxResidenceRequired`. The withdrawal and the swap start from a funded Safe
  written by SQL for the custody user the page created, as a completed deposit of 500 ZCHF leaves it: a
  `custody_order` of the type `Deposit` in status `Completed` with `completedAt`, `inputAmount` 500, the asset ZCHF on
  Ethereum as `inputAsset` and that user, and a `custody_balance` row of 500 for the same user and asset. The API takes
  the funds an order may spend from the completed orders (`CustodyOrderService.isCoveredByBalance`) and refuses an
  order they do not cover before it asks the quote; the balance row is the portfolio the Safe shows. Both rows are
  tracked for cleanup. The harness has no customer route that completes a custody deposit (no bank import, no custody
  job), so a green run does **not** prove that a real deposit writes that order or that balance. The API reads the
  cut-off
  setting through its settings cache of 5 minutes on every signed-in quote and in the AML check, so after the write
  the case asks `PUT /v1/buy/paymentInfos` of a probe account without the self-certification every 5 seconds, for at
  most 6 minutes, until it answers `TaxResidenceRequired`; after it restores the previous value (or removes the row)
  it waits, with the same bound, until the probe's quote is no longer refused with it, so no later case of the shard
  gets the cached cut-off. The creation date of the probe is set before the cut-off the API seeds
  (`2027-01-01T00:00:00Z`), as an account created now stays gated after the restore; from the end of the seeded
  deadline (`taxResidenceDeadline`, 2027-12-31) on the API gates every account, and the probe no longer tells the two
  cut-offs apart. The teardown restores only what the setup captured: when the setup fails before it has read
  the setting, the teardown leaves the setting and the probe alone, so a value of the shared harness is never removed.
  Its case of an optional
  TIN sets the TIN level of individuals of Germany (`country."taxTinIndividual"`) to `Optional` by SQL, waits until
  the API's cached country list serves it and front-api's database route, the browser's source of that list
  (`FRONT_API_DB_ROUTES` lists `/v1/country`), serves it too, and writes the value it read back afterwards, only
  when the setup has read it. Its
  staff decision cases (accept an organization's step, reject an individual's step with a reason, the same two
  decisions on an account whose type was changed by SQL after the submission, and the acceptance of an organization's
  step after the account's link to its organization row was removed by SQL, which the API keeps in `ManualReview` with
  `OrganizationMissing`) let the customer submit the
  self-certification through the API's own route (`PUT /v2/kyc/data/tax/:id` with the KYC code), which stores it and
  leaves the step `InternalReview`; the harness runs no KYC job (`DISABLED_PROCESSES`), so the case then writes by SQL
  what the API's review job writes for that declaration: the status `ManualReview` and its reason code
  (`EntitySelfCertification` for the organization, `TaxResidenceCountryMismatch` for the individual who declares only
  Austria). Staff then decide through the real tab and the real API, and the cases read the step and the KYC log entry
  from the database. A further staff case seeds a pending declaration the same way and finds it through the real
  Pending Reviews overview: the API's own summary (`GET /v1/support/pending-reviews`) names the step, a click on its
  row asks the items (`GET /v1/support/pending-reviews/items`), and the item of the account opens its review tab on
  its own step (`?tab=taxResidence&step=<id of the step>`). Another case gives one account two declarations in
  `ManualReview` the same way (two submissions through the API's route, each with the review job's write by SQL): each
  item of the overview opens its own declaration, the rejection of the older one is sent for its step alone and leaves
  the newer one in `ManualReview`, the newer one then opens from the only item left, and a link that names a step the
  account does not have says so. A green run does **not** prove that the API itself sends two attempts of one account
  to review (it does so when a changed date of birth differs from the one several completed attempts declare). The
  spec needs an API with the switch `kycTaxResidence` on (`src/config/environments/` of DFXswiss/backend) and the
  process `KycTaxResidence` permitted (`!KycTaxResidence` in `DISABLED_PROCESSES`): the request side of the feature
  (the step in the KYC ladder, its data routes, the quote gate) runs only with both. The harness permits the process
  and keeps it switched off at runtime for every other spec (the "Known gaps" entry on `DISABLED_PROCESSES` below), as
  a KYC ladder with the step is not what they expect (`e2e-stack/specs/kyc-continue-race.spec.ts`, for one, completes
  the steps up to the ident and expects `FinancialData` next). Before its cases the spec checks the TIN columns of the
  table `country` (`e2e-stack/scripts/up.sh` skips its TIN settings, with a log line, on a schema without them), then
  takes `KycTaxResidence` out of the setting `disabledProcess` and asks `GET /v2/kyc/data/tax/:id` of a probe
  account's open step every 2.5 seconds, for at most 2 minutes, until the API serves it; when it keeps answering `404`
  `KYC step not found`, the setup fails and names the switched-off request side, apart from the missing schema. After
  its cases it writes the setting back and waits, with the same bound, until the API refuses that route again, so no
  later spec of the shard meets the step. A green run does **not** prove that the KYC flow or the invitation job of the API opens that step
  for an account without a quote, nor that the review job sends a submitted step to `ManualReview`, nor that the API
  mails the customer the rejection (the harness sends no KYC mail).
- **The tax residence visual spec answers every API request itself.** `e2e/kyc-tax-residence.spec.ts` uses a synthetic
  KYC code or unsigned JWTs and fulfils all `/v1/**` and `/v2/**` calls with synthetic fixtures; a call it does not know
  gets `501`. For the form it answers the KYC step, the form info (also as `404` and `500`), the country list (also as
  `500`, for the error with "Try again") and the submission, which it always refuses, with findings or with a `409`. For
  the quote hint it answers the quotes of buy, sell and swap and the orders of the Safe with `TaxResidenceRequired`. For
  staff it answers the customer's dossier with a stored self-certification, among them one without a confirmation, the
  clerk's name, the save of the decision and the KYC log entry (each also as an error), and the pending reviews. A green
  run proves that the screens render these fixtures. It does **not** prove production auth, that the API sends such
  answers, refusals or findings, that it stores a submission or a decision, or that its country list holds these
  countries and TIN settings; `e2e-stack/specs/kyc-tax-residence.spec.ts` checks the flow against the real API within
  the limits above.
- **The full-stack harness writes the TIN settings of four countries at boot.** The API's migration
  `SeedCountryTaxSettings1797900000001` (DFXswiss/backend#6927) writes the TIN settings of the tax self-certification,
  and this harness builds its schema by synchronize and runs no migrations, so every country would keep the column
  defaults (Required for both person types, no format). `e2e-stack/scripts/up.sh` therefore writes, in its boot-seed
  block before the API restart, the values of that migration for the countries `e2e-stack/specs/kyc-tax-residence.spec.ts`
  uses: Switzerland NotIssued for individuals and entities; Austria Optional and Required with the format
  `\d{2}-?\d{3}/?\d{4}` and the description `9 digits (99-999/9999)`; Germany Required and Optional without a format;
  the Netherlands Required and Required with `\d{9}` and `9 digits`. Every case of that spec that declares a country
  depends on them. The browser reads them through front-api's database route `/v1/country`, which reads the TIN columns
  the API's schema has only from DFXswiss/backend#6927 on: the cases that depend on the levels check the browser's own
  `/v1/country` answer and fail with that cause on an API without them. A green run does **not** prove that the migration writes these values, nor the settings of any other
  country; they are copied from the migration by hand and change only with this block. The same block sets
  `carfEnable` and `carfReciprocal` of Austria and the Netherlands, for the case of the FAQ below the form.
- **The FAQ of the tax self-certification depends on what front-api's country list carries.** The FAQ shows only when
  the browser's `/v1/country` answer names states with `carfEnable` and `carfReciprocal` both true. That answer comes
  from front-api's database route here, which selects its columns itself. The FAQ case of
  `e2e-stack/specs/kyc-tax-residence.spec.ts` and the country case of `e2e-stack/specs/kyc.spec.ts` compare that answer
  with the API's own: both fail when the API sends the two fields and front-api leaves them out. With an API that sends
  neither (annotation `dfx-api:carfStates=off`), a green run does **not** prove that a customer sees the FAQ, only that
  it stays away. The settings of the other countries come from the seed the API runs at its boot on `loc`; the case
  compares the FAQ with them and does **not** prove that they match the official list of states, nor what the migration
  writes in production.
- **The full-stack Freigabe test SQL-inserts an open DfxApproval step (SEC-073).**
  `e2e-stack/specs/compliance.spec.ts` (`… saves the Freigabe and shows the generated onboarding PDF …`)
  inserts a `kyc_step` named `DfxApproval` in status `InternalReview` by SQL on a synthetic account at
  KYC level 30. When the stack holds no user with a numeric ref yet, it also sets ref `000-000` on a
  separate synthetic user by SQL, because completing the step derives the customer's ref from the
  highest existing one. A green run does **not** prove that the KYC flow brings an account to that step,
  nor how the first ref of a database is assigned.
- **Full-stack compliance case specs SQL-insert a Statutes step on an account without account type.**
  `e2e-stack/specs/compliance-cases.spec.ts` inserts a `kyc_step` named `Statutes` in status
  `ManualReview` on a synthetic account at KYC level 0 whose `accountType` stays null. A green run
  does **not** prove how such a step reaches review; the customer KYC flow only offers `Statutes` to
  association accounts.
- **The video-ident review case SQL-inserts two Ident steps beside each other.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/user/:id/kyc accepts a new video ident in ManualReview
beside a completed auto ident`) inserts, through `createKycStep` in `e2e-stack/specs/fixtures/factories.ts`, two
  `kyc_step` rows named `Ident` on a synthetic account at KYC level 30: a `SumsubAuto` step in status `Completed`
  with sequence number 1 and a newer `SumsubVideo` step in status `ManualReview` with sequence number 0. A green run
  proves which of the two the review shows on the Ident tab and that accepting it completes the video ident and
  leaves the auto ident untouched; it does **not** prove how the customer KYC flow creates these two idents or
  their sequence numbers.
- **Full-stack compliance specs SQL-insert an open account merge request.**
  `e2e-stack/specs/compliance.spec.ts` (`/compliance/pending-merges lists an open merge request …`)
  inserts an `account_merge` row between two synthetic accounts with reason `Iban` and a 30-day
  expiry. A green run does **not** prove that the backend creates such a request from a real
  trigger.
- **The expired account-merge case SQL-ages a real merge request.** `e2e-stack/specs/auth.spec.ts`
  (`/account-merge?otp=… shows an expired request as final …`) creates the request through the product path
  (the mail form on `/account/mail`) and then moves its `expiration` one minute into the past by SQL, the
  visitor's starting state. The visitor then opens the link through the real frontend and API. A green run
  does **not** prove that a request expires after its real validity period.
- **The expired-on-click account-merge case SQL-ages a real merge request while its preview is open.**
  `e2e-stack/specs/auth.spec.ts` (`/account-merge?otp=… ends on "Link expired" …`) creates the request through the
  product path, opens its preview in two tabs and then moves its
  `expiration` one minute into the past by SQL. The add and the reject click then go through the real frontend and
  API, which answers both with the code `MERGE_REQUEST_EXPIRED`. A green run does **not** prove that a request
  expires after its real validity period.
- **The accounts-changed account-merge case raises the requesting account's KYC level by SQL.**
  `e2e-stack/specs/auth.spec.ts` (`/account-merge?otp=… ends on "Accounts changed" …`) creates the request through
  the product path, opens its preview and then sets `user_data.kycLevel` of the
  requesting account (the stored slave) to 20, so the ranking of the pair puts it first. The add click then goes
  through the real frontend and API, which answers with the code `MERGE_ACCOUNTS_CHANGED`. A green run does **not**
  prove which real KYC progress changes the ranking of a pair.
- **The /2fa app-branch case clears the mail and stores an authenticator secret by SQL.** `e2e-stack/specs/auth.spec.ts`
  (`/2fa app branch with an enrolled authenticator …`) sets `user_data.mail` to null and `user_data.totpSecret` to a
  synthetic base32 secret on a factory account, the state of an account without mail whose authenticator a former
  setup enrolled. The setup (answered with the code `TFA_ALREADY_SET_UP`) and the verification of a code computed
  from that secret go through the real frontend and API. A green run does **not** prove the first enrollment of an
  authenticator.
- **The /kyc mail-conflict cases give a second account the visitor's address by SQL.** `e2e-stack/specs/kyc.spec.ts`
  (`/kyc mail conflict with a mergeable account …` and `… with an account that cannot be merged …`) start from a
  visitor whose contact step the factory's `PUT /v2/user/mail` at sign-up already completed (opening `/kyc` only
  reads `GET /v2/kyc`), then copy the visitor's `user_data.mail` onto a factory account at KYC level 20; the second case also writes two different `user_data.verifiedName` values, which refuses
  the merge. The reload of `/kyc` then goes through the real frontend and API, which answers the KYC info with the
  code `ACCOUNT_MERGE_REQUESTED` (a real merge request is written) or `ACCOUNT_EXISTS`. A green run does **not**
  prove how two accounts come to hold the same address.
- **The /buy/success mail-form case clears the buyer's mail by SQL.** `e2e-stack/specs/buy.spec.ts`
  (`/buy/success mail form with the address of an existing account …`) sets `user_data.mail` of a factory buyer to
  null and reopens its `ContactData` step, the state of a buyer who has not given a mail (the factory always sets
  one). The mail form of the completion then sends the address of another factory account through the real
  frontend and API, which answers with the code `ACCOUNT_MERGE_REQUESTED` and writes a real merge request. A green
  run does **not** prove how a buyer comes to have no mail.
- **The name-mismatch merge test writes both accounts' verified names itself.**
  `e2e-stack/specs/compliance.spec.ts` (`/compliance/user/:id merges accounts with different verified names …`)
  sets `user_data.verifiedName` on both synthetic accounts by SQL, because no identification runs in the stack.
  A green run proves that the API refuses the merge of the stored names until the clerk confirms it and then
  keeps the master's name, not that an identification sets those names.
- **The onboarding-fee full-stack cases write the ref, the fee setting and the starting status
  themselves.** `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/user/:id sets and removes an
onboarding fee …`, `… refuses an onboarding fee outside the allowed range …` and `… shows the
blocked-address error …`) give the key-account user a `ref` and
  write the `onboardingFeeUsedRef` setting row by SQL, restoring the setting afterwards, and set the
  customer's status to `NA` or `Blocked` by SQL. A green run does not prove the production migration
  that seeds the setting, how a key-account user gets its ref, or how a customer reaches that status.
- **The risk-status full-stack cases take the clerk's verified name and level from the harness.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/user/:id sets a risk status …` and
  `… keeps Save disabled without a reason …`) log in through `loginAs` and `ensureStaffReady`, which
  write `user_data.verifiedName` and raise the staff `kycLevel` by SQL. A green run proves that the
  API records that stored name with the change, not that an identification sets it.
- **The risk-status error case makes the database refuse the write itself.**
  `e2e-stack/specs/compliance-cases.spec.ts` (`/compliance/user/:id shows the error when the API cannot store
the risk status`) adds a `CHECK` constraint on `user_data` by SQL that refuses one value for that one account,
  and drops it afterwards. A green run proves how the API and the form behave when the database refuses the
  write, not which real database failure would cause that in production.
- **The sign-in target case of `/login/passkey` writes the partner role and moves the stored time of the target.**
  `e2e-stack/specs/wallet-entry-points.spec.ts` (`/login/passkey returns to the partner page that asked for the
sign-in, and to /buy once that target expired`) sets the role `VipPartner` of the wallet's DFX address by SQL, holds
  the browser's `POST /v1/auth` back once, moves the time of the target in `sessionStorage` 31 minutes into the past
  meanwhile and lets the request go on unchanged. A green run does not prove how an account becomes a VipPartner or a
  real wait of 30 minutes; it proves that the page reads the target again after the DFX sign-in.
- **The partner onboarding-fee full-stack cases write the role, the ref and the starting status
  themselves.** `e2e-stack/specs/partner.spec.ts` elevates the VipPartner wallet's role
  by SQL (via `loginAs`), writes the VipPartner's `ref` by SQL and restores it afterwards, sets the customer's status to `NA` by SQL, for the conflict case and the customer-overview case
  writes a customer's `usedRef` to another ref by SQL, and for the names cases writes the customers' `firstname`,
  `surname` and `organizationName` and, for the staff names cases, a `ref` of the Admin and SuperAdmin wallets
  (restored afterwards) by SQL. A green run does not prove how an account becomes a VipPartner, how a
  VipPartner gets its ref, how a customer becomes attributed to another referrer, or how a customer's names are
  recorded; it proves which names the API sends to a VipPartner and how the overview shows them. The customer-overview case with a
  charged fee writes its starting state by SQL after the fee was assigned through the screen: a paid-out
  buy (`createTransaction`), the buy's referral columns (`usedRef`, `refFactor`, `refProvision`,
  `amountInEur`), a used `fee_claim` of the onboarding fee and a `Complete` bonus `ref_reward` of the
  partner, and it attributes 20 further customers to the partner's ref by SQL for the second page. A green
  run does not prove that the buy processing, the fee booking or the reward jobs write these rows; it proves
  what the overview shows for them. The account-wide case (`lists the customers and commissions of every ref of the
partner account …`) moves a new wallet with a `ref` of its own into the partner account and a second wallet into the
  account of the legacy ref's customer by SQL (both moved back afterwards), points customers' `usedRef` at either ref
  by SQL, and writes 101 `Complete` `ref_reward` rows of the new wallet by SQL, one per source transaction: the legacy
  ref's customer's paid-out buy (`createTransaction`) and 100 bare `transaction` rows of that customer (type `BuyCrypto`, `amlCheck` `Pass`,
  without `bank_tx` or `buy_crypto`, a state the buy processing never leaves). A green run does not prove that the
  buy processing or the reward jobs write these rows; it proves how the overview and the customer's history page
  through 101 commissions. The stack's API grants every caller of these cases the customer overview, so
  the page without it (the dialogs by wallet address alone) runs here only for no caller; it is pinned by the
  visual spec below and the unit tests.
- **The partner customer-overview visual answers every API call itself.** `e2e/partner-customer-overview.spec.ts`
  builds a JWT with role `VipPartner` (`Admin` in the case without attribution), answers `GET /v1/partner/customers`,
  `GET /v1/partner/commission` and `GET /v1/partner/customer` with synthetic customers (some with synthetic first
  names, surnames and organization names), buys and commissions (fake addresses, ids 92101 and up), answers `PUT` and `DELETE /v1/partner/onboardingFee` with an empty 200 or,
  in the refusal case, a 409, only to bring the page to its notice or its error; it answers the bootstrap GETs,
  `/v2/user` (with `canManagePartnerOnboardingFee` granted, `canViewPartnerCustomerOverview` granted in every case
  but the one of the page without the overview, and `partnerOnboardingFeeAttributesToCaller` denied in the Admin
  case) and the client-error report `POST /v1/log/clientError`, and asserts that no other request was made. Its
  German case (1c) also answers `GET /v1/language` with English and German, by a route registered after the others,
  and runs with a German browser. A green run proves how the page renders those answers on the desktop and the mobile
  width, and that the customer rows stay compact (the address whole on one line, the text of each amount, also a
  five-digit one, inside its cell with its digits on one line, Commission and Bonus right-aligned from row to row in the
  table, actions inside their cell, no row wider than itself) in German at 320, 390, 768, 1024 and 1280 px, not which
  requests its dialogs send,
  that the API reports these states for any customer, that it stores or removes a fee, which names the API sends to
  which role (the full-stack `e2e-stack/specs/partner.spec.ts` covers that), nor that it grants the capabilities to a
  VipPartner.
- **The settings verification-call visual spec answers GET /v2/user itself.**
  `e2e/settings-verification-call.spec.ts` fulfils `/v2/user` with three synthetic kyc payloads
  (`phoneCallAccepted` unset / true / false) and fulfils the Settings bootstrap GETs
  (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`, `/v1/mailPreference` with `{ optionalMails: true }`) plus
  user PUT/PATCH. Unmatched `/v1/**` and `/v2/**` calls
  get `501`. The session is a synthetic unsigned JWT, so a green run does not prove
  login or token verification. A green run proves those three consent states render.
  It does not prove that a live account has those kyc fields, that those bootstrap
  endpoints return real data, that `updateCallSettings` persists, that the account
  receives optional e-mails, or that Completed/Failed hide the section.
- **The settings Danger Zone visual spec answers GET /v2/user itself.**
  `e2e/settings-danger-zone.spec.ts` fulfils `/v2/user` with a synthetic kyc payload
  (`phoneCallStatus: 'Completed'`) and fulfils the Settings bootstrap GETs
  (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`, `/v1/mailPreference` with `{ optionalMails: true }`) plus
  user PUT/PATCH. Unmatched `/v1/**` and `/v2/**` calls
  get `501`. The session is a synthetic unsigned JWT, so a green run does not prove
  login or token verification. A green run proves the collapsed, expanded and overlay
  fixtures render. It does not prove that those bootstrap endpoints return real data,
  that a live account has that kyc status or receives optional e-mails, or that
  `deleteAccount` persists against the API.
- **The info-banner layout visual spec answers GET /v1/setting/infoBanner itself.**
  `e2e/info-banner-layout.spec.ts` fulfils `/v1/setting/infoBanner` with synthetic
  multilingual copy, fulfils `GET /v1/support/issue` with one fixture ticket, and
  fulfils the Support bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount`, `/v1/country`, `/v2/user`). Unmatched `/v1/**` and `/v2/**`
  calls get `501`. The session is a synthetic unsigned JWT, so a green run does not
  prove login or token verification. A green run proves the banner renders below
  the header on `/support` and `/support/tickets`. It does not prove that the API
  returns that banner copy, that those bootstrap endpoints return real data, or
  that a live account has that ticket.
- **The service-notice visual spec answers the bootstrap GETs and GET /v2/user itself.**
  `e2e/service-notice-banner.spec.ts` fulfils `/v2/user` with a synthetic user and
  fulfils the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`). Unmatched `/v1/**`
  and `/v2/**` calls get `501`. The session is a synthetic unsigned JWT, so a green
  run does not prove login or token verification. A green run proves the slim notice
  renders on `/sell` and `/swap` and no notice renders on `/buy`. It does not prove that
  those bootstrap endpoints return real data or that the Buy, Sell and Swap forms work; the
  real test is the service-notice test in `e2e-stack/specs/sell-swap.spec.ts`.
- **The deleted-address visual spec answers GET /v2/user and PUT /v2/user/reactivate itself.**
  `e2e/deleted-address.spec.ts` fulfils `/v2/user` with a synthetic user whose active address
  has status `Deleted`, fulfils `PUT /v2/user/reactivate` with a synthetic 400 error, and
  fulfils the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`,
  `/v1/country`, `/v1/setting/infoBanner`). Unmatched `/v1/**` and `/v2/**` calls get `501`.
  The session is a synthetic unsigned JWT, so a green run does not prove login or token
  verification. A green run proves the notice replaces the app and shows the API error after
  a failed activation. It does not prove that the API marks a deleted address that way, that
  it rejects or accepts a real reactivation, or that a successful activation opens the app.
- **The command-line signature format visual spec answers GET /v1/auth/signMessage itself.**
  `e2e/cli-signature-format.spec.ts` fulfils `/v1/auth/signMessage` with a fixed sign message
  and fulfils the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`,
  `/v1/country`, `/v1/setting/infoBanner`). Unmatched `/v1/**` and `/v2/**` calls get `501`.
  A green run proves the signature field shows its format error and keeps Login disabled for a
  pasted armored block. It does not prove the API's sign message or signature check; the login
  with a malformed and with a whitespace-padded signature runs in `e2e-stack/specs/auth.spec.ts`.
- **Full-stack screen-sync regressions hold delivery of real API responses.**
  `e2e-stack/specs/screen-sync.spec.ts` intercepts `GET /v2/kyc/file/:id` and
  `GET /v1/dashboard/financial/latest`, calls `route.fetch()` against the real API, then
  delays `route.fulfill` of that same response body (no invented success payload). A green
  run does **not** prove the API's natural latency or that production clients never race; it
  only proves the wait barriers refuse to conclude while that held real response is still
  undelivered, and that hub re-navigation does not abort it.
- **The 2FA merged-account redirect spec answers the 2FA setup call and its post-redirect
  follow-up itself.** `e2e/tfa-merged-redirect.spec.ts` fulfils `POST /v2/kyc/2fa` with a
  synthetic 401 merged-account error (`switchToCode`) and fulfils `GET /v2/kyc` — the call the
  `/kyc` screen makes on its own after the redirect — with a synthetic success payload, plus
  the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`) and `POST /v1/log/clientError`. Unmatched `/v1/**` and `/v2/**`
  calls get `501`. This spec does not seed an auth token — the `/2fa` merged-account path is
  reached via the URL `code` param without a login, so there is no session to assert cleared,
  unlike the link spec below. The initial navigation also carries a synthetic
  `kyc-redirect=https://evil.example` param; the app itself (not mocked) runs the real
  `navigation.hook.ts` merge/strip logic, and the spec asserts that param is absent from the
  post-redirect URL. A green run proves the `/kyc` screen renders without a `pageerror` on the
  synthetic follow-up payload, and that the `kyc-redirect` param is genuinely stripped by the
  real code (not just requested — `src/__tests__/merged-account.hook.test.tsx` only proves
  `handleMergedError` calls `navigate` with `clearParams: ['kyc-redirect']` against a mocked
  `useNavigation`, not that the real merge logic honors it). It does not prove that the API
  ever returns a 401 with `switchToCode` for a merged account, that a real 2FA setup call has
  that shape, or that the `/kyc` screen's own follow-up call succeeds against a real backend.
  `src/__tests__/tfa.screen.test.tsx` pins that `handleMergedError` is tried first at every
  catch site instead.
- **The link merged-account redirect spec answers GET /v2/user and GET /v2/kyc itself.**
  `e2e/link-merged-redirect.spec.ts` seeds a synthetic unsigned JWT into
  `localStorage['dfx.authenticationToken']` and fulfils `GET /v2/user` with a synthetic account
  whose `kyc.hash` matches the merged (slave) account. It fulfils `GET /v2/kyc` with a
  synthetic 401 merged-account error on the first call and a synthetic success payload on the
  follow-up call after the redirect (the `/kyc` screen's own call), plus the bootstrap GETs
  (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`) and `POST /v1/log/clientError`. Unmatched `/v1/**` and `/v2/**`
  calls get `501`. The initial navigation also carries a synthetic
  `kyc-redirect=https://evil.example` param; the app itself (not mocked) runs the real
  `navigation.hook.ts` merge/strip logic, and the spec asserts that param is absent from the
  post-redirect URL. It also proves the synthetic auth token is cleared from `localStorage`
  after the redirect — not that any server-side session or token is actually invalidated,
  since the backend is entirely mocked. A green run proves the `/kyc` screen renders without a
  `pageerror` on the synthetic follow-up payload, and that the `kyc-redirect` param is
  genuinely stripped by the
  real code (not just requested — `src/__tests__/merged-account.hook.test.tsx` only proves
  `handleMergedError` calls `navigate` with `clearParams: ['kyc-redirect']` against a mocked
  `useNavigation`, not that the real merge logic honors it). It does not prove that login or
  token verification works, that the API returns that user/`kyc.hash` pairing, or that a
  merged account really produces a 401 with `switchToCode`.
  `src/__tests__/link.screen.test.tsx` pins that `handleMergedError` is tried first at every
  catch site instead.
- **The known-rejections visual spec answers the rejections itself.**
  `e2e/known-rejections.spec.ts` fulfils `GET /v2/kyc/PersonalData` and `GET /v2/kyc` with a
  synthetic step session that names Switzerland as `connectionCountry` (the KYC form preselects its country
  from it), `PUT` on that session with a synthetic 400 character-set message,
  `GET /v1/transaction/single` with a synthetic failed buy, the guest refund `GET`/`PUT` under
  `/v1/transaction/uid/:uid/:secret/refund` with synthetic refund details and a synthetic 400
  `iban BIC not allowed`, plus the bootstrap GETs (`/v1/language`,
  `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`) and
  `POST /v1/log/clientError`. Unmatched `/v1/**` and `/v2/**` calls get `501`. A green run proves
  that the field error, the character-set hint and the blocked-bank hint render for those
  messages. It does not prove that the API still words its rejections that way, that it rejects
  exactly the characters the form rejects, or that a real bank is blocked; the message sentences
  and the character set (every code point up to U+024F) are pinned in unit tests instead. Nor does it
  prove that the API names a country for a connection, or maps a real client IP to the expected
  country. It also does not prove that the KYC step, transaction, refund and bootstrap endpoints
  return these payloads for a real account, or that client-error reports reach the real endpoint.
- **The Open CryptoPay unit test replaces `url()` and the API config with fixed hosts.**
  `src/__tests__/open-crypto-pay.test.ts` mocks `Api` as `https://api.dfx.swiss` / `v1` and
  swaps `url` from `src/util/utils` for a copy whose `base` falls back to the placeholder
  `https://app.dfx.swiss` instead of `REACT_APP_PUBLIC_URL`, without the real function's
  absolute-path branch. A green run proves only substrings, each in a separate test: the result
  contains `lightning=LNURL` and `pl`, and the decoded LNURL contains `lnurlp/<id>` and
  `https://api.dfx.swiss/v1`; one more test proves that two different ids give different
  results. It does not prove the exact `pl?lightning=…` link or the exact
  decoded API URL, which host the real `url()` or `Api` resolve to in any deployment, or that
  the real `url()` treats those arguments identically; no assertion pins the outer host.
- **The SPAR location pictures answer the OpenCryptoPay place API themselves.**
  `e2e/spar-place-map.spec.ts` fulfils `https://api.opencryptopay.io/map/places?shopType=SPAR&country=CH`
  with the published SPAR shop locations, which hold one Liechtenstein shop (SPAR Triesen), plus a
  synthetic Liechtenstein SPAR pin (SPAR Vaduz) and a synthetic Volg pin. The page must plot none of these three.
  Names, addresses and coordinates of the published shops are that published list.
  This spec tests the switch `sparPlaceDetails` (`src/config/features/`) on; the unit test below covers it off.
  The payment-link stack spec below follows the switch set of the run (on: `shopType=SPAR` with the address and the
  description; off: `shopName=SPAR` without them).
  Country is on each fixture row; the page draws a pin only when country is CH.
  The map does not list shop names. Any other place URL, including `/map/filters`, is answered
  with HTTP 500. It also fulfils `**/v1/**`, `**/v2/**` and `**/paymentLink/**` so `/pl?merchant=SPAR`
  renders without a live DFX API; the merchant info call gets a SPAR merchant with no payment
  methods. Map tiles are the live OpenFreeMap Liberty style, not a fixture.
  A green run proves those fixtures render on the whole payment page, with no country or shop
  control and no shop-name list: a map of the Swiss pins, an open shop, an empty list, the load
  error, and the loading state before the places arrive. It does not prove that the
  place API still returns this set, that those rows are stored with country CH, or that the
  DFX payment-link API returns the stubbed merchant.
- **The merchant page pictures answer the merchant info call themselves.**
  `e2e/merchant-page.spec.ts` fulfils `GET /v1/paymentLink/merchant?route=shop-route` with a
  synthetic merchant (recipient and three payment methods) or with a `404`,
  `GET /v1/paymentLink/walletApp` with four synthetic wallets whose icons are inline SVGs, every
  other `**/paymentLink/**` call with an empty list, and `**/v1/**` and `**/v2/**` so the page
  renders without a live DFX API. A green run proves that the whole merchant page renders that
  merchant info with its wallet groups, that a selected wallet shows only the payment methods it
  supports, both when chosen in the grid and when opened directly with `wallet-id` while the
  wallet list answers late, that the error text appears, and that the page requests no
  `/paymentLink/payment`. It does not prove that the API returns this merchant info or this wallet list, or answers an
  unknown route with this `404`.
- **The pictures of the invoice page for the payer answer the API themselves.** `e2e/invoice-payer.spec.ts` fulfils
  `GET /v1/paymentLink/recipient` with a CHF merchant, a `404` or a `503`, `GET /v1/paymentLink/payment` with a quote or
  a `409`, and every other `**/v1/**` and `**/v2/**` call so the page renders without a live DFX API. A green run proves
  how the page looks for these answers; it does not prove that the API gives them.
- **The late-answer case of the merchant's invoice page holds a real answer of the API.**
  `e2e-stack/specs/payment-links.spec.ts` sends the `GET /v1/paymentLink/payment` of the first invoice to the real API
  (`route.fetch()`) and delivers that same answer only after the one of the second invoice. A green run proves that the
  page keeps the link of the invoice shown; it does not prove that the API ever answers in this order.
- **The recipient-and-back case of the same page holds two real answers of the API.**
  `e2e-stack/specs/payment-links.spec.ts` sends both `GET /v1/paymentLink/payment` of the same entries, before and after
  the recipient was changed and changed back, to the real API and delivers each answer when the test says so. A green run
  proves that the page asks again and shows a link only after the second answer; the currency of the recipient does not
  change in it.
- **The payment-link stack spec answers the place API itself for the SPAR merchant.**
  `e2e-stack/specs/payment-links.spec.ts` fulfils that same SPAR-Switzerland place URL with one
  synthetic SPAR shop, and answers every other place URL with HTTP 500, while the rest of that
  spec talks to the local API. It also fulfils `https://tiles.openfreemap.org/**` with an empty
  map style, because this harness never reaches that host and an open style request keeps the
  network from going idle. The case labels a Lightning route of its own `SPAR` and sets
  `publicMerchantInfo` for its owner in the database, and the local API answers the merchant info
  for it. A green run proves the API answers that route, the locations block appears for `merchant=SPAR`,
  the request is `shopType=SPAR` and `country=CH`, and the page shows neither a country control,
  a shop control, the load error, nor the empty sentence, and that a click on the shop's pin opens
  its name, address and description. It does not prove that the place API
  returns that shop, that a deployed environment has a SPAR route, or that OpenFreeMap serves tiles.
- **The SPAR place-map unit test replaces fetch and MapLibre.**
  `src/__tests__/spar-place-map.test.tsx` stubs `global.fetch` for the place API and replaces
  `maplibre-gl` with a fake map that records markers. A green run proves that with the switch
  `sparPlaceDetails` on the component asks only
  for `shopType=SPAR&country=CH`, never for `/map/filters` or an unfiltered place list, drops pins
  that are not SPAR in CH or are out of range, keeps an old-API `shopName=SPAR` pin when `shopType`
  is absent, and shows the empty and error states with no country or shop control. The popup
  shows name, address, description and category. With the switch off it asks only for
  `shopName=SPAR&country=CH`, keeps pins by `shopName` alone, and the popup shows name and category.
  It does not prove that a real map draws those pins,
  that OpenFreeMap serves tiles, or that the place API returns that JSON.
- **The payment-link screen unit test replaces the SDK, the context, wallets and the SPAR map.**
  `src/__tests__/payment-link.screen.test.tsx` replaces `useApi` with `mockCall`, the asset
  catalog with `useAssetContext`, the payment-link context and the wallet hook with in-memory
  objects, wallet deeplinks with `mockGetDeeplinkByWalletId`, and `SparPlaceMap` with an empty
  marker. Styled controls, the QR code and `window.open` are fakes too, and `window.matchMedia` answers the pointer the
  test sets. The tests set the switch `paymentPageQrByDevice` themselves, in both positions. A green run proves those
  objects render the quote rows, the payment methods, the wallet block, the SPAR locations
  block, the merchant page from merchant info, and the QR code where the pointer, `displayQr` and the payment standard
  put it. It does not prove that the DFX payment-link API
  returns those payloads, that a wallet deeplink opens, that the asset catalog matches production,
  or that the SPAR map draws the place list.
- **The payment-link context unit test replaces the SDK, the network and the wallet.**
  `src/__tests__/payment-link.context.test.tsx` replaces `getPaymentMerchantInfo`,
  `getPaymentStandards` and `assignPaymentLink` with mocks, answers `fetchJson` from in-memory
  routes, and fakes the session store, polling, the countdown, navigation, the LNURL and EVM helpers and MetaMask. A
  green run proves how the provider reacts to those answers: the merchant page reads merchant info
  and creates no payment, invoice and lightning links load and poll, identifiers and MetaMask
  payments are requested as built, and a MetaMask account request or payment the wallet rejects with
  `Already processing … Please wait.` leaves the pending-request key as the MetaMask error. It does not
  prove that the API returns merchant info for a route or answers `404` and `400` as assumed, that the
  payment endpoints return those payloads, that a real MetaMask signs and sends the transaction, or that it
  rejects a pending request with that text.
  Known defect: the page learns of a payment and of its outcome through timers. While no payment is pending it asks the
  API again on a 3-second interval, which skips a tick while a request still runs (`src/hooks/polling.ts`); 3 seconds
  after an answer of the wait for the outcome it loads the payment request again, unless that answer closed the page
  (`src/contexts/payment-link.context.tsx`). This breaks the
  [hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).
- **The rejected address switch visual spec answers the user and the switch itself.**
  `e2e/connect-address-switch.spec.ts` authenticates with a synthetic unsigned JWT without an address, fulfils
  `GET /v2/user` with one synthetic address (and with none in the custody case) and the bootstrap GETs,
  answers `POST /v1/user/change` with a 403 (and with a 500 in one case), answers `POST /v1/custody` with a
  500 without message in another, and fulfils the client-error POST. Unmatched `/v1/**` and `/v2/**` calls get
  `501`. A green run proves that the screen sends the rejected switch once, shows the translated rejection
  sentence above the selection without the API's text, and sends exactly one new attempt when the address is
  selected again; the intercepted client-error route observes one `KnownRejection` POST, including when the
  same rejection is shown again after re-selection, because the reporter drops an identical report within
  60 s; a server error on the switch keeps the generic hint and a custody failure without a message shows the
  generic hint with "Unknown error" instead of an endless spinner. It does not prove when or why the API
  rejects the switch, or that login or token verification works, or that the real client-error endpoint
  receives or stores the report. It does not prove that the screen itself reports only once: it reports each
  displayed rejection, which the unit test covers. It does not prove that the real API answers the switch with
  a 500 or rejects the custody sign-up with an empty message. It does not prove that a live account has that
  address (or none), or that the bootstrap endpoints return real data.
- **The rejected address switch full-stack case deactivates the account with SQL.** In
  `e2e-stack/specs/auth.spec.ts`, the `/connect` mail-session case sets `user_data.status` to `Deactivated`
  after the mail login, so the API rejects the automatic address switch. A green run proves that the screen
  sends the rejected switch once and shows the translated rejection sentence instead of the API's text. It
  does not prove how an account reaches that state in production or any other reason the API may reject the
  switch.
- **The deleted-address reactivation full-stack case marks the address deleted with SQL.** In
  `e2e-stack/specs/auth.spec.ts`, the command-line login on `/login` sets `"user".status` to `Deleted` after
  a signature login has created the row, then the browser signs in and clicks Activate address. A green run
  proves that `PUT /v2/user/reactivate` reopens that address and the app continues to `/buy`. It does not
  prove how an address reaches that state in production.
- **The address-switch unit test runs the SDK user context against replaced HTTP and session hooks.**
  `src/__tests__/address-switch.test.tsx` transpiles `UserContextProvider` from the installed
  `@dfx.swiss/react` build and wires it to hand-written `useUser` and `useApiSession` replacements, and
  `useApi` (the custody sign-up call) is replaced too; the dropdown, `ErrorHint`, labels, the app contexts and
  the client-error reporter are stubbed as well. A green run proves, against that harness, that
  `ConnectAddress` and `AccountScreen` each send a switch only once and that `ConnectAddress` shows the
  translated rejection sentence instead of the API's text for 400/401/403/404 (for 401 the app's SDK also
  clears the session, which this harness does not model), keeps the generic hint for other failures, reports
  each displayed rejection once to the client-error reporter (so again after re-selection), and retries only
  after re-selection. It does not prove the real session or token handling, the rendered dropdown, the real
  `ErrorHint`, labels and app contexts (translation returns the key), that the API returns those statuses,
  that the custody sign-up call reaches the real API, or the reporter's 60 s deduplication of identical
  reports, since the reporter is replaced.
- **The home-screen unit test replaces the SDK, ConnectWrapper, the app contexts, the feature tree and
  navigation.** `src/__tests__/home-screen.test.tsx` stubs `@dfx.swiss/react`, `ConnectWrapper`,
  app-handling, settings, wallet and layout contexts, the feature tree and `useNavigation`, and drives
  `HomeScreen` through a memory router. The app-handling fake stores redirect changes in memory and records
  setter calls. The test checks with jsdom sessionStorage that KYC entries remain after a return. A green run
  proves, against that harness, the login targets and that the fake redirect slot is left unchanged. It does not prove
  a real login, a real SDK session or user change, the real app-handling context, or the real interplay with the
  app router and navigation.
- **The deleted-address unit test replaces the SDK user and session hooks and the app contexts.**
  `src/__tests__/deleted-address.test.tsx` renders `DeletedAddressGate` against a memory router with
  `useUserContext`, `useApiSession`, settings, app-handling and the service enum replaced. A green run proves the hold, the
  notice, post-activation navigation and widget close calls against that harness; jsdom sessionStorage checks
  that the KYC entries remain after a return. The app-handling fake stores redirect changes in memory and records
  setter and close calls. It does not prove a real reactivation, a real
  SDK user load, delivery of a widget close event, the real app-handling context, or the real interplay with the
  app router and navigation.
- **The CLI wallet unit test replaces SDK hooks, app contexts, styled controls and LNURL encoding.**
  `src/__tests__/connect-cli.test.tsx` renders the real `ConnectBase` with in-memory session and wallet
  hooks, controlled form elements and a stubbed sign-message service and encoder. A green run does not
  prove a real CLI login, API session, wallet signature, LNURL encoding or production control rendering.
- **The connect-mail redirect unit test replaces the SDK auth hooks, the app contexts and navigation.**
  `src/__tests__/connect-mail-redirect.test.tsx` stubs `useAuth`, session and wallet contexts, app-handling
  and `useNavigation`, and asserts the `redirectUri` passed into `signInWithMail`. A green run does not
  prove a real mail login, that the API accepts that `redirectUri`, or a real SDK session change.
- **DFX Web Wallet balance and history props are not backed by a data source here.**
  The balance, empty, populated, failed and loading history screenshots, and the expanded wallet whose Bitcoin row cannot be derived, pass fixtures through non-production window hooks (`__dfxHandbookPasskeyBalance`, `__dfxHandbookPasskeyHistory`, `__dfxHandbookPasskeyReceiveError`) to the desk props; the failed page rejects `loadMore` and the loading page never settles it. The receive-error shot sets that hook to `bitcoin`, the only family the wallet-api fixture enables. The fixtures override the wallet-api balance and history where they are set. The several-assets shot (`passkey-wallet-assets`) no longer uses a hook: it answers the portfolio routes with the `assets` fixture of `e2e/helpers/passkey-portfolio.ts` (declared below). The hook `__dfxHandbookPasskeyAssets` is still passed to the desk, but no spec sets it, and with wallet-api's feature `portfolioHistory` on the desk shows the asset list instead of those rows.
  A green visual run does not prove a production balance, asset value, rate or transaction-history integration, nor how a real source fails or how long it takes.
- **The layout configuration hook unit test replaces its context setter.**
  `src/__tests__/layout-config-hook.test.tsx` uses `mockSetConfig`; a green run does not prove that the real provider updates its context.
- **The passkey sheet unit test replaces the active element in one case.**
  `src/__tests__/passkey-sheet.test.tsx` stubs `document.activeElement`; a green run does not prove browser focus behaviour for that case.
- **The passkey sheet unit test replaces the settings context.**
  `src/__tests__/passkey-sheet.test.tsx` stubs `useSettingsContext` so `translate` returns the key. A green run does not prove a real translation of the Close label.
- **The DFX Web Wallet card unit test replaces the settings context.**
  `src/__tests__/passkey-wallet-card.test.tsx` stubs `useSettingsContext` so `translate` returns the key and `locale` is fixed to `en-US`. A green run does not prove a real translation, the real context wiring, or the number format of another locale.
- **The DFX Web Wallet dialog unit test replaces scrolling.**
  `src/__tests__/passkey-wallet-dialogs.test.tsx` stubs `scrollIntoView`; a green run does not prove that a real browser scrolls the note clear of the sticky title.
- **The DFX Web Wallet dialog unit test replaces the settings context.**
  In `src/__tests__/passkey-wallet-dialogs.test.tsx`, `translate` returns the key with its placeholders filled, `availableLanguages` is a fixed list of four languages and `changeLanguage` is a stub. A green run does not prove a real translation, the real language list from the DFX API, or that a chosen language is applied and saved.
- **The passkey currency unit test replaces storage.**
  `src/__tests__/passkey-price.test.ts` makes `localStorage` throw in one case; a green run does not prove a real browser storage failure.
- **The passkey chart unit test feeds hand-written wallet-api histories.**
  `src/__tests__/passkey-chart.test.ts` builds balance histories (`points: [{ time, btc, fiat }]`, `testValue`) and BTC price histories (a plain array `[{ time, price }]`) by hand, passes a stub API with `getBitcoinBalanceHistory` and `getBtcPriceHistory` to `loadWalletChart`, and checks that it passes the currency in lower case (`'chf' | 'eur' | 'usd'`) and the period as `'1d' | '1w' | '1m' | '1y' | 'all'`. It checks that an unreadable `fiat` on the last point gives no total rather than an older point's value, and that the chart cache stays in module memory and never reaches `sessionStorage` or `localStorage` in jsdom. The `price` field of a price point is a placeholder value that looks real: it is the field name the app reads, not one a test observed from wallet-api. A green run does not prove the shape of a real wallet-api answer, that the SDK hooks call the right routes, or that a real browser keeps nothing else of the wallet in its storage.
- **The passkey balance chart unit test replaces the settings context.**
  `src/__tests__/passkey-balance-chart.test.tsx` stubs `useSettingsContext` so `translate` returns the key with its placeholders filled and `locale` is fixed to `en-US`. A green run does not prove a real translation, the number format of another locale, how the sparkline looks or that a screen reader announces the summary.
- **The passkey portfolio chart and asset list unit tests replace the settings context.**
  `src/__tests__/passkey-portfolio-chart.test.tsx` and `src/__tests__/passkey-asset-list.test.tsx` stub `useSettingsContext` so `translate` returns the key (in the chart test with its placeholders filled) and `locale` is fixed to `en-US`, and pass hand-written portfolio, history and registry answers. A green run does not prove a real translation, the number or date format of another locale, how the chart looks, that a screen reader announces its summary, or the shape of a real wallet-api answer.
- **The recovery-phrase sheet unit test checks warnings, order and focus in jsdom only.**
  `src/__tests__/passkey-wallet-dialogs.test.tsx` renders the words sheet alone with test callbacks for reveal, done and close and asserts the order of the six warnings, the blocked reveal, the focus on the words heading and the reset after unmount in jsdom. A green run does not prove that a real screen reader announces the warnings, the reveal hint or the words, that the passkey is really asked for, or how the sheet looks.
- **The recovery-phrase sheet unit test replaces the self-check helpers of `@dfx.swiss/wallet`.**
  `src/__tests__/passkey-wallet-dialogs.test.tsx` replaces `pickRecoveryChallenge`, `recoveryWordOptions` and `checkRecoveryWord` with a deterministic stand-in (fixed positions 2, 5 and 11, the asked word among the first other words of the list, exact comparison). A green run proves that the sheet asks every position it gets, hides the words during the check, shows the wrong and right states, names a run with a wrong choice at the end instead of calling every word correct, moves the focus to the new heading when the check opens and when it goes back, goes back to the words, closes with Done and asks at most as many positions as there are words; it does not prove the random positions, the random choices or the comparison of the real package (tested in DFXswiss/packages `recovery-challenge.test.ts`).
- **`src/__tests__/passkey-desk.test.tsx`: recovery export substitute.**
  `exportMnemonic` on the replaced wallet client resolves fixed words or rejects with `PasskeyInvalid`. A green run proves that the desk calls it only after every warning is confirmed and drops the words on Done, Cancel, Escape and a ring change; it does not prove the real passkey prompt, the real seed export of the SDK or a real browser error.
- **The history unit test replaces the settings context.**
  `src/__tests__/passkey-wallet-history.test.tsx` stubs `useSettingsContext` so `translate` returns the key. A green run does not prove a real translation.
- **`src/__tests__/passkey-desk.test.tsx` replaces `window.PublicKeyCredential`.**
  `records prf false, omits a missing os and reads client capabilities` installs an object whose `getClientCapabilities` resolves, then an empty object without that method. A green run does not prove a real browser report.
- **`e2e/passkey-login.spec.ts` and `e2e/passkey-wallet.spec.ts`: geolocation and bootstrap fixtures.**
  Both specs answer geolocation with `CH`, bootstrap GETs with fixtures and, by default, every `/v2/**` call with 401; the bank sign-in shots of `e2e/passkey-wallet.spec.ts` override that (never answer, or 400 `PasskeyInvalid`, see «DFX account sign-in is not exercised» below). A green run does not prove the real geolocation, API payloads or DFX session.
- **`e2e/passkey-login.spec.ts` and `e2e/passkey-wallet.spec.ts`: pinned logo and home background, app-served wallet background.**
  Both browser contexts fulfil exactly `https://dfx.swiss/images/app/logo-dark.svg` from
  `src/static/assets/logo-dark.svg` and the home screen's `https://dfx.swiss/images/app/berge.jpg` from
  `public/images/berge.jpg` (`e2e/helpers/passkey-brand-assets.ts`). On the standalone design the header
  shows the bundled logo (`img` named `DFX`), so the logo route only serves views without that design. The wallet card and the login mini card
  (`PasskeyMiniCard`) load the same
  `/images/berge.jpg` from the app itself; every other request still uses its own route. A green run does not prove
  that the public host serves those bytes or that a production deployment serves the app asset.
- **`e2e/passkey-wallet.spec.ts`: local EUR selection.**
  The EUR shot selects the wallet currency in the wallet settings without a DFX user and keeps it in `localStorage`; a green run does not prove the service saves an account currency.
- **`e2e/passkey-wallet.spec.ts`: settings language group without a DFX user.**
  The settings-display shot renders the language group from whatever languages the bootstrap fixtures return and never presses a language; a green run does not prove that a language change reaches the DFX API or that the real language list is shown.
- **`e2e/passkey-login.spec.ts`: platform capabilities.**
  The tile shots replace WebAuthn: an available report resolves `PublicKeyCredential.getClientCapabilities` with `extension:prf`, a missing report removes `PublicKeyCredential` or `credentials.create` and `credentials.get`, and the preparing shot leaves `getClientCapabilities` pending; a green run does not prove real passkey support, behaviour when the browser reports `extension:prf` as `false`, or that the platform check eventually finishes.
- **`e2e/passkey-login.spec.ts`: dismissed prompt.**
  The first `credentials.get` rejects with `NotAllowedError` and later calls succeed; a green run does not prove a real dismissal.
- **`e2e/passkey-login.spec.ts`, "/wallet opened directly" and "/login/passkey", and
  `e2e/login-wallets.spec.ts`: the prompt a page opens by itself.**
  `/wallet` opened directly, and `/login/passkey` opened directly or by the Passkey tile of `/login`, open the passkey
  prompt without a click on Log in (owner decisions of 2026-12-26). `/login/passkey` then signs in to the DFX account
  and leads to the sign-in target (`e2e/partner-onboarding-fee-login-return.spec.ts`, #2183, #2189) or to `/buy`; it
  never opens the wallet. Its cases of `e2e/passkey-login.spec.ts` answer the DFX API themselves (`installDfxLogin` of
  `e2e/helpers/passkey-spec.ts`: a fixed login text, an unsigned JWT), and the failed sign-in is one HTTP 400 for
  `signMessage`: a green run proves the path of the page, not that the real API accepts the signature or fails
  that way. The cases of
  `e2e/passkey-login.spec.ts` answer `credentials.get` with the in-page authenticator of the shots (or hold it open, or
  reject the first of each document), count its calls in `sessionStorage` across a reload, and note every login card a `MutationObserver`
  sees added (`watchPasskeyPrompts` of `e2e/helpers/passkey-spec.ts`). A green run of them proves that the opening opens
  exactly one prompt without a Log in, that no login card is added, that Cancel and a dismissed prompt end on the
  choice, that they, Back and Forward open no second one, and that a reload opens one more. Every other spec with that
  authenticator runs in a page that refuses a prompt before its first click (`answersWithoutClick` of
  `e2e/passkey-desk-authenticator.ts`), so it starts on the choice. The tile case of
  `e2e/login-wallets.spec.ts` holds the prompt open and counts its calls in `window.__passkeyPrompts`, which a reload
  resets; it has no observer and checks single moments: the tile leads to `/login/passkey`, the preparing view with
  Cancel shows, the login card's Log in does not, and one prompt opened. Its neighbour checks that `/wallet`
  opened directly opens the prompt the same way. A green run of that file proves no more than those moments: not
  that no login card showed in between, and nothing across a reload, Back or Forward. Neither file proves a reload while
  the wallet screen is still loading, nor
  that a real browser keeps the click's user activation until the prompt (the restore of a kept session, the platform
  check, the tab claim and wallet-api's challenge lie between them), real Safari, which may refuse a prompt without a
  fresh activation, Touch ID or Face ID, or a signature wallet-api would accept. The full-stack cases of
  `e2e-stack/specs/wallet-entry-points.spec.ts` drive both pages with a virtual authenticator, the real wallet-api and
  the real DFX API; they prove no user activation either. The app switch `walletPasskeyTilePrompt` has no effect any
  more, so no case sets it.
  Every other full-stack spec refuses a prompt before the first click of the page (`refusePromptBeforeClick` of
  `e2e-stack/specs/passkey-virtual-authenticator.ts`), as some browsers do, and signs in from the choice.
  In the full-stack cases the prompt fails in two ways, both refusals of the virtual authenticator
  (`NotAllowedError`), not a real cancelled dialog: the cases of a returning customer whose prompt is refused
  (PW-LG-007, PW-LG-022, through `signedOutReturningCustomer`) call `device.setUserVerified(false)`, and in the first
  tile case the authenticator holds no passkey of the site. The Cancel case (PW-LG-021) holds the prompt open instead:
  `device.setPresence(false)` turns off the authenticator's automatic presence (CDP
  `WebAuthn.setAutomaticPresenceSimulation`), so the ceremony waits as an open dialog does while Cancel is pressed.
  Cancel gives the ceremony up (`cancelCeremony` of the wallet client, which aborts the pending
  `navigator.credentials.get`); a green run proves that Log in signs in again after it, not a person's dialog, and not
  iOS or iPadOS, where the package passes no abort signal. The case of a Cancel before the prompt (PW-LG-023) holds
  wallet-api's challenge request (`authenticate/begin`) back in the browser (`page.route`) until Cancel is pressed,
  then lets the real answer through unchanged, and counts the prompts as calls of `navigator.credentials.get`. In the
  unit tests of `/wallet` (`src/__tests__/connect-passkey.test.tsx`) the hand-off of `passkey-login-start.ts`, which
  the app sends no more, reaches the screen as a replaced router state.
- **`e2e/passkey-account-choice.spec.ts`: DFX API fixtures.**
  The user with `capabilities.canAddLoginAddress`, the address status, the sign-in answers and both tokens are fixtures, and the authenticator is the in-page one of the other passkey specs. A green run proves the choice of the account, what each answer sends and that a refusal opens no other account; it does not prove that the DFX API has the capability or checks the signature (`e2e-stack/specs/wallet-entry-points.spec.ts` follows its position).
- **`e2e/passkey-login.spec.ts`: unknown credential.**
  The wallet-api `authenticate/finish` route (matched by suffix under `/v1/wallet/**`) returns 400 with `Unknown credential`; a green run does not prove the real wallet-api returns that response.
- **`e2e/passkey-login.spec.ts`: registration failure.**
  The error card uses a fixture returning HTTP 500 for `register/finish`; a green run does not prove that the real API returns that error.
- **`e2e/passkey-login.spec.ts`: missing PRF output.**
  The PRF card uses a fixed authenticator without PRF output; a green run does not prove how a real authenticator behaves without PRF output.
- **`e2e/passkey-login.spec.ts`: in-app and operating-system reports.**
  The in-app, iPhone in-app and old-system shots set user agents for Telegram, iPhone and iOS 16.0; a green run does not prove a real in-app browser, iPhone or running iOS 16.0.
- **`e2e/passkey-wallet.spec.ts`: recovery-phrase warnings.**
  The recovery shots tick the six warnings with Playwright's `check()` and then press «Show recovery phrase»; the words come from the fixed authenticator below. The revealed-word shots check that each of the twelve rows renders a word and then mask `passkey-recovery-words` in the screenshot; the self-check shots (`passkey-desk-recovery-check*.png`, `passkey-wallet-words-check*.png`) mask the choice buttons the same way, because each shows a recovery word. A green run does not prove that a person read the warnings, a real passkey prompt, or that the words were written down.
- **`e2e/passkey-login.spec.ts` and `e2e/passkey-wallet.spec.ts`: fixed authenticator and wallet routes.**
  The desk and ceremony shots use a fixed in-page authenticator and one wallet fixture; recovery words and receive addresses derive from the fixed PRF bytes in `e2e/passkey-desk-authenticator.ts`. That authenticator's `credentials.get` ignores `allowCredentials`. A green run does not prove a real WebAuthn signature, authenticator PRF output or wallet address, and it does not prove that the browser offers only the stored credential when locking. `src/__tests__/wallet-client.test.ts` proves only that the wallet client passes the stored credential id to the ceremony; no test proves that the real ceremony sets `allowCredentials` or what a real browser offers.
- **`e2e/passkey-login.spec.ts` and `e2e/passkey-wallet.spec.ts`: wallet-api fixtures.**
  Every `/v1/wallet/**` call is fulfilled by the spec, matched by path suffix: `config` enables Bitcoin only (except the MetaMask shot of the wallet-outside-DFX sheet in `e2e/passkey-wallet.spec.ts`, where it enables Bitcoin and EVM), register and authenticate finish return a fixed wallet session token, `bitcoin/BitcoinRegtest/account` echoes the posted addresses with the first one used and 150 000 sats in one confirmed incoming transaction, `fees` returns the regtest fallback rates 3/2/1 sat/vB, `custom: { min: 1, max: 500 }`, the bounds of a custom rate that wallet-api answers only while its feature `customFeeRate` is on (500 instead of the real wide bound of 1000, so that a rate of 600 is refused at the field by the device, and one from 400 inside the bounds by wallet-api's refusal of the handbook send), and `nextBlock: 4`, the Ultra rate that wallet-api answers only while its feature `nextBlockFee` is on (`DESK_FEES` in `e2e/helpers/passkey-spec.ts`; a green run does not prove that wallet-api names these bounds, or any), a POST ending in `bitcoin/BitcoinRegtest/balance-history` returns two points (`[{ time, btc: '0', fiat: 0 }, { time, btc: '150000', fiat }]`) with `complete: true`, `testValue: true` and the `currency` and `period` of the posted body, where `fiat` is a fixed value per currency (CHF 120, EUR 105, USD 135), `credentials` returns one row, and `addresses` and `diagnostics` answer empty. The fiat values are placeholder values that look real. With wallet-api's feature `portfolioHistory` on (the mocked config answers it on), the desk takes its total from the portfolio routes, which `e2e/helpers/passkey-spec.ts` answers with the portfolio fixtures declared below (the same placeholder value per currency), and marks it as a test value; the EUR test asserts 105 and the visible test-value note. The desk asks for the balance history only where a spec switches the portfolio off with `__dfxHandbookPortfolioOff`, and then shows the last point's `fiat` as the total. Because the fixture wallet holds sats, the desk never asks for the BTC price history, and the spec does not answer that route. The spec answers the request shape of `@dfx.swiss/core` 1.0.0-beta.5 (a POST with `{ addresses, currency, period }`). A green run does not prove the real wallet-api routes (including balance and price history), their paths under `/v1/wallet`, their verbs or response shapes, a real Esplora balance or history, the price-history fallback of an empty wallet in a browser, how the chart looks, or that the SDK release sends exactly these requests.
- **`e2e/passkey-login.spec.ts` and `e2e/passkey-wallet.spec.ts`: revocation fixtures.**
  The successful-revocation scenes answer `revoke/finish` with `{}`; the revocation-error shot answers it with 400 `PasskeyInvalid`. A green run does not prove what the real wallet-api returns for either case.
  The last-passkey shots of `e2e/passkey-wallet.spec.ts` (measure M-05) answer `credentials` with one row marked `lastActive: true` for the sheet with the warning and two active rows without the mark for the sheet without it (`revoke-other-active`), answer `revoke/finish` with 409 `LastCredential` for the sheet that asks again (`revoke-now-last`), and hold `revoke/finish` open for the busy sheet (`revoke-last-busy`). A green run does not prove what the real wallet-api answers or its timing; `e2e-stack/specs/passkey-wallet-block.spec.ts` checks the `lastActive` mark and the 409 against the real wallet-api.
- **`e2e/passkey-login.spec.ts`: idle lock, sign-out and second tab (M-07).**
  The idle tests install Playwright's clock and run it forward (15 minutes 30 seconds; 14 + 14 minutes around a
  key press; 16 minutes while hidden). The hidden tab is simulated by redefining `document.visibilityState` and
  dispatching `visibilitychange`. Every end of a session answers `POST wallet/logout` with 204, and nothing checks
  that call. The second-tab test opens a second page of the same browser context, which shares the Web Locks of the
  origin. A green run does not prove a real quarter of an hour, a real background tab whose timers the browser
  throttles, that the real wallet-api ends the session, or two windows of a real browser profile;
  `e2e-stack/specs/passkey-wallet-lock.spec.ts` checks the session end against the real wallet-api.
- **`e2e/passkey-wallet.spec.ts`: DFX account sign-in is not exercised.**
  The glass dock's choice pages offer Receive and Buy, and Send, Sell and Scan QR code, with Send to a contact disabled,
  because the config of these fixtures does not name `features.contactEvents`.
  On the networks in these fixtures, Scan opens the camera directly. Receive opens `/wallet/receive` and Send
  `/wallet/send/address`. The bank shots press Buy and Sell on the choice pages. While the DFX requests wait,
  the entry stays disabled.
  A 400 `PasskeyInvalid` shows `DFX could not be reached` with `Your wallet is fine. Try again in a moment.` on the same
  page. These fixtures prove neither a real DFX sign-in nor the opening of a trade form. The full-stack cases of
  `e2e-stack/specs/passkey-wallet.spec.ts` exercise the dock against the harness services with one connection failure
  planted in the browser (see "wallet-api in the harness" below).
- **`e2e/passkey-wallet.spec.ts`: send and receive baselines.**
  Receive is the QR page and Send is the camera, amount, review and sent pages. The named send and receive baselines come from `scripts/visual/render.mjs` like every gate baseline. The wallet's own pages `/wallet/buy` and `/wallet/sell` have baselines of their frame (`e2e/passkey-wallet-states.spec.ts`: connecting, and the failed DFX sign-in with Try again, the sign-in answered by the fixture). The form inside `/wallet/sell` is the app's sell screen with its own baselines; the form inside `/wallet/buy` is the wallet's own bank purchase while the switch `walletBuyFlow` is on (its baselines and fixtures: "The wallet buy flow visuals answer the DFX API themselves" below) and the app's buy screen while it is off.
- **`e2e/passkey-wallet-states.spec.ts`: wallet-api fixtures (`e2e/helpers/passkey-wallet.ts`).**
  The states spec uses its own copy of the wallet-api fixtures: a Bitcoin-only config that, unlike the config of
  `e2e/helpers/passkey-spec.ts` above (which names no feature), switches wallet-api's `transactionPasskeyConfirmation`
  on (`BITCOIN_ONLY` of `e2e/helpers/passkey-wallet.ts`, also the config of the other specs that open the desk through
  that helper), so every payment of these shots passes the passkey gate (see the entry on the passkey confirmation
  below); the same session, account with 150 000 sats in one confirmed incoming transaction, fees and balance history as above, plus variants per test: an empty account (no balance, zero history points; the desk then asks for the BTC price history, which the fixture answers with three placeholder prices), an account whose every asked address is used, a history with an unconfirmed and a sent row or a capped history, a config with EVM or without Bitcoin, and a failing `fees`. A green run does not prove the real wallet-api routes or answers.
- **`e2e/passkey-wallet-states.spec.ts`: prepared payment and submit fixtures.**
  The send-flow shots answer `prepare` with a PSBT the spec builds with `bitcoinjs-lib`: one input of 150 000 sats at the first offered address, spending output 0 of a made-up previous transaction that pays those 150 000 sats to that address and travels in the PSBT as `nonWitnessUtxo` (the SDK signs an input only when that transaction hashes to the input's txid and proves its amount), 50 000 sats to a fixed regtest address and the rest less a fee of 282 sats (2 sat/vB × 141 vB) to the requested change address. The SDK verifies and signs it on the page. `submit` answers with the txid of that PSBT or the same marked `alreadySubmitted`. A green run proves that the review, sent and already-submitted screens render for a payment the SDK accepts; it does not prove a real wallet-api prepare, coin selection, fee, broadcast or the network seeing the transaction. The other send screens come from `e2e/passkey-wallet.spec.ts`, which replaces the payment with test props.
- **`e2e/passkey-wallet-states.spec.ts`: held and failed answers.**
  The loading, busy and error shots hold or fail single routes (the Bitcoin account, `credentials`, `revoke/finish`, `prepare`), and `window.__deskGetMode` makes the fixed authenticator keep its next prompt open or dismiss it. The seed-mismatch shot answers `addresses` with a regtest address of another seed. The other-host shot opens the app on `127.0.0.1`, the frame shot frames `/wallet` in a test page, and the transaction shots open `/wallet/tx/<txid>` through a history push inside the app. A green run does not prove real wallet-api errors or timing, a real passkey prompt, a real framing site or a real deep link after a reload.
- **`e2e/passkey-wallet-states.spec.ts`: the page of an asset (`e2e/helpers/passkey-asset.ts`).**
  The shots of `/wallet/asset/:asset` answer `GET wallet/assets`, `GET wallet/assets/:asset/price`, `.../price/history`
  and `.../position` with placeholder values: a known and a stale price, one without a source, one not synchronized yet,
  a position of two networks, a position route wallet-api does not serve (404), a failure of every read (500), a later
  failure of the position alone, an ended session (401), an event stream that answers 503, an unknown key
  (`AssetNotFound`) and reads that stay open. The later reads start with a `focus` event the test sends. A green run does
  not prove the real routes, their figures or their codes; `e2e-stack/specs/passkey-asset-details.spec.ts` compares the
  page with the wallet-api of the harness. There the coin is `test:BTC`, and as long as that wallet-api lacks a route,
  the case proves only that the page says so.
- **`e2e/passkey-wallet-states.spec.ts` and `e2e/passkey-imports.spec.ts`: the passkey confirmation of a payment.**
  With `transactionPasskeyConfirmation` on in the fixture config, `POST prepare/:prepareId/confirm/begin` is answered by
  the fixture (`deskConfirmationChallenge` of `e2e/helpers/passkey-wallet.ts`: request options for the session's passkey
  with 32 fixed bytes and the digest of the fixture's own prepared payment, its prepareId and txid; the imported-wallet
  spec answers it for the payment it prepared itself), or with wallet-api's refusal `503 ChallengeLockBusy`
  (`confirmBegin` of the desk routes, `state.confirm = 'fail'` of the imports routes). The fixed authenticator of the
  page answers the ceremony and nothing checks its assertion. `submit: 'confirmation-invalid'` answers 400
  `TransactionConfirmationInvalid` and `submit: 'confirmation-required'` 403 `TransactionConfirmationRequired`, each with
  wallet-api's sentence as the fixture writes it; the stale state of the second shot comes from a config that names no
  switch. `cancelNextPasskey` of the states spec replaces `navigator.credentials.get` once with a rejection
  `NotAllowedError`, as when a person closes the passkey prompt. A green run proves that the screens render the gate's
  and wallet-api's texts for these answers; it does not prove that wallet-api binds or checks the challenge, verifies
  an assertion or refuses with exactly these codes and sentences, nor a real passkey prompt or its dismissal.
- **`e2e/passkey-wallet-states.spec.ts`: merged business history through `page.route`.**
  The business history shots switch the portfolio off with the handbook flag `__dfxHandbookPortfolioOff`, so the desk above the history is the balance-chart desk of Staging and Production. The business history shots go through `useWalletApi` of `@dfx.swiss/react` 1.12.0-beta.7, and the spec answers wallet-api's routes with `page.route('**/v1/wallet/**')` (registered after the desk's wallet-api routes, so it answers first): `GET wallet/dfx-link`, `GET wallet/history`, `GET wallet/history/:id`, `GET wallet/history/:id/receipt` and `GET wallet/history/export/cointracking`. The fixtures are a swap, a pending buy (its entry with the DFX state `KycRequired` and the reason `KycDataNeeded`), a failed sell (only the BTC paid, as wallet-api answers a failed sell: a leg of what came back only once it is returned), a returned bank payout of the fiat balance (`f-…`, its entry with the DFX order id, payment method bank, its completion time and three balance movements), an unassigned deposit, a returned bank deposit (`d-…`, the deposit `in` and the amount sent back to the sender `out`, its entry with the DFX status `Returned` and a reason) and a received payment of the wallet. `business.history` picks the answer: `linked` (the default, link `active`, every entry), `chain-only`, `revoking`, `revoked` and `refused` (that link state, only the received payment) or `empty` (no entry). `business.mode` per call holds the request (`hold`), answers 502 (`fail`) or refuses it with a wallet-api code (`TransactionDropped`, `PricesNotSynced`, `ReceiptRateLimited`); an unknown entry answers `HistoryEntryNotFound`; the receipt is a fixed `%PDF-1.7` body and the export a fixed `csv` body. A green run does not prove the real wallet-api routes, their answers, errors or timing, a real PDF or CSV, the history grant at the DFX login (no DFX login runs in these shots), or that a released wallet-api sends these shapes.
- **`e2e-stack/specs/passkey-business-history.spec.ts` and `passkey-business-history-cases.spec.ts`: the merged history, its receipts, exports and the DFX link on the isolated loc build with DEV's wallet-api profile.**
  The thirteen cases run on `frontend-locdev` (the app built for a local API, BitcoinRegtest, `http://localhost:3005`), not on the DEV build, against `wallet-api-locdev` behind `wallet-link-locdev` (`ENVIRONMENT=loc`, profile `dev`, DEV's database, its sync service `wallet-sync-dev` and the link key pair of the run from `scripts/up.sh`), the DFX API of the harness with its history-grant routes and the regtest chain. Each case follows its switches (`followBusinessHistory` of `e2e-stack/specs/fixtures/business-history.ts`): the app switch `walletBusinessHistory` of `src/config/features/test.json` and the wallet-api features `dfxHistory`, `businessReceipts` and `chainReceipts` as `GET /v1/wallet/config` of `wallet-api-locdev` answers them; a case runs the function while they are on and otherwise proves it unreachable, and never skips. `openEntry` follows wallet-api's `opaqueHistoryIds` the same way (`followOpaqueHistoryIds`) and checks the entry id in the address bar, which is always the id wallet-api answers for the merged entry (the app switch `walletOpaqueTxIds` shapes only the Bitcoin history and wallet-api's payment rows): the opaque `h-` id exactly while `opaqueHistoryIds` is on, otherwise the other entry id, for a chain transaction `c-<network>-<txid>`, never the bare txid. A green run of the thirteen cases does not prove:
  - the off position of `walletBusinessHistory`: a run with the switch set `test` builds only `test.json`, so the branch of `followBusinessHistory` that proves the Bitcoin history without merged entries never runs while that set has the switch on (DFXswiss/app#2107);
  - the screens of the app while a wallet-api feature of the history is off: for such a feature the cases prove only that wallet-api refuses its routes with 403 `WalletFeatureDisabled`, read from `wallet-api-locdev`, not what the app shows then (DFXswiss/app#2107);
  - a real wallet-api in DEV without its link key: the refusal case reaches `wallet-api-locdev-unlinked`, a further wallet-api process on the same database without the key, through the alternate upstream of `wallet-link-locdev` (`whileWalletApiDevUnlinked`); it proves the app's revocation of the unused grant, not the configuration of a deployed wallet-api;
  - both forms of the entry id in one run: `openEntry` follows wallet-api's `opaqueHistoryIds` (`followOpaqueHistoryIds`), and a run proves only the branch the wallet-api it runs against selects (the opaque `h-` id, or `c-<network>-<txid>` for a chain entry), never the other (DFXswiss/app#2107);
  - both branches of the reload in one run: the reload on an entry page and the reload of the buy-order case follow the app switch `walletReload` (`src/config/features/test.json`) and wallet-api's `sessionReloadSecret` (`GET /v1/wallet/config` of `wallet-api-locdev`) through `reloadOpenWallet`; a run proves only the branch those positions select (the kept wallet without a passkey sign-in while both are on, otherwise the login form and «Log in»), never the other (DFXswiss/app#2107);
  - both branches of the buy page in one run, and a buy order without the wallet's own buy page: every case that opens a buy follows the app switch `walletTradePages` (`followTradePages`, `openBuy`): while it is on the DFX login opens `/wallet/buy`, otherwise it hands off to the app's earlier `/buy` after the same link step, which the cases check; a run proves only the branch the switch selects, and the buy-order case places its order only on the wallet's own buy page, so an order placed on the earlier `/buy` and its history entry have no automated case (the case records it as a gap; DFXswiss/app#2107);
  - both branches of the password account in one run: the password-account case follows the app switch `passwordWallet` and wallet-api's feature `passwordWallet` (`passwordWalletOn` of `e2e-stack/specs/fixtures/password-wallet.ts`); while both are on it runs the password account, otherwise it proves that a passkey without PRF makes no password account (the login's error, no password step, no account at wallet-api for the passkey, and 403 `WalletFeatureDisabled` of `GET /v1/wallet/seed` where wallet-api's feature is off); a run proves only the branch those positions select (DFXswiss/app#2107);
  - both units of the amount in one run: the send of the chain-receipt case types its amount in BTC or in sats as the app switch `walletBtcAmount` selects, never both (DFXswiss/app#2107);
  - the off position of the DFX API's switch `walletHistoryGrant` (DFXswiss/backend `src/config/environments/<env>.ts`): the six cases that make the link (the DFX login of a buy links once, the link made only once, the sign-in on `/login/passkey`, the refusal with 503 `DfxLinkNotConfigured`, the buy order and the password account) need it on to get the grant and do not follow it, because the harness can neither read the position the `api` service runs with nor run an API process with it off (as `api-switch-off` does for `hardwareKeyLogin`); against an API with the switch off they fail at `POST /v1/historyGrant`, and no case proves that the grant routes are refused and the app makes no link then (DFXswiss/app#2107);
  - the entries of the fiat balance of a linked DFX account (wallet-api#120: a bank payout, ids `f-<hash>`, the balance movements of an entry and what came back of a failed or returned one): no real case exists, because the harness's API cannot produce a DFX account with fiat balance movements; only the unit tests `passkey-business.test.ts` and `passkey-business-detail.test.tsx` and the visual states of `e2e/passkey-wallet-states.spec.ts` (the payout row of `business-history`, `business-detail-payout-returned`, `business-detail-deposit-returned`) check them, against fixtures, and none of them is a real test (the missing case: DFXswiss/app#2107).
- **The buy-order case of the merged history plants the account state.** "a buy order on the wallet's own buy page shows as a DFX entry of the merged history, with its receipt" in `e2e-stack/specs/passkey-business-history-cases.spec.ts` lets the wallet's real sign-in open its DFX account and link it, then sets KYC level 50 and a deposit limit on it by SQL and completes its personal data (`ensurePersonalDataComplete`), because no public endpoint sets them, and adds the IBAN through `POST /v1/bankAccount` before a reload, as the buy cases of `passkey-wallet.spec.ts` above do. The order, its confirmation, the grant, the link, the sync and the history entry are made by the app, the DFX API, wallet-api and its sync service. A green run does not prove a real KYC process, a real deposit limit decision or a real bank account check of that account.
- **`e2e/passkey-wallet-states.spec.ts`: further wallets (switch `walletManagement`).**
  The wallets shots answer `GET /v1/wallet/wallets` with a fixed list (or a list with an unreadable key, recovery words, a failed sync and a refused balance, a held list, or 403 `WalletFeatureDisabled`) and the Bitcoin account of each listed wallet by its `importId` with a fixed balance, `complete: false` or 429 `AccountRateLimited`. The adding and removing shots leave every change under `/v1/wallet/wallets` unanswered, and the refused removal answers `wallets/*/delete` with 409 `WalletPaymentPending`. The Add wallet shots replace `navigator.mediaDevices.getUserMedia` with a stream-like object, `NotAllowedError` or `NotFoundError`, or remove it, install a `BarcodeDetector` that returns no detections, answer the clipboard with an empty text and answer `POST /v1/wallet/wallets/xpub/candidates` with a held request or a fixed list of four script types; the recognition and the confirmation come from the real `@dfx.swiss/wallet` in the page. These shots switch the portfolio off with the handbook flag `__dfxHandbookPortfolioOff`, so the desk behind the sheet is the balance-chart desk of a wallet-api with its feature `portfolioHistory` off. These shots only bring the sheet into the state they photograph; that no secret leaves the device is checked against the real wallet-api in `e2e-stack/specs/passkey-wallets.spec.ts`. A green run does not prove the real wallet-api list, balances, errors or timing of further wallets, or a real camera.
- **`e2e/passkey-imports.spec.ts`: imported-wallet fixtures (M-03 part B).**
  The shots answer `**/v1/wallet/**` from fixtures: the list of imported seeds, their store and delete (the store keeps the ciphertext the SDK encrypted on the page with the in-page authenticator's second PRF output and returns it as wallet-api does), the refusals `TooManyImportedSeeds`, `ImportedSeedPaymentPending` and `DescriptorRegistered*`, and the Bitcoin account, prepare and submit of an import. These shots only bring the imports sheet and the block sheet into the states they photograph. A green run does not prove a wallet-api answer, an encryption a server could check, or a payment. The real test is `e2e-stack/specs/passkey-imports.spec.ts` against the real wallet-api, backend and regtest; it plants nothing, and its `afterEach` only deletes the imports its own accounts created. The shot of a restored session sets the open session again without its imported seeds through the non-production hook `__dfxGetOpenPasskey`/`__dfxSetOpenPasskey` instead of driving a reload; it does not prove the reload itself.
- **`e2e/passkey-login.spec.ts`: imported wallets of a password account.**
  The test answers `GET /v1/wallet/imported-seeds` with one import that has only a slot of another passkey, on top of the password-account routes of that spec (`authenticate/finish`, `GET`/`POST /v1/wallet/seed`). The password key, the device unlock and the check of a wrong password run in the real wallet package in the browser. A green run does not prove a wallet-api answer, that wallet-api takes a `passphrase` slot for an imported seed, or the re-wrap of the imports by a password change; the real test of those is `e2e-stack/specs/passkey-imports-password.spec.ts` against wallet-api in DEV.
- **`e2e/passkey-email.spec.ts`: the e-mail routes of wallet-api through `page.route` (wallet-api feature `emailPasswordLogin`).**
  The desk's `GET /v1/wallet/config` names the feature `emailPasswordLogin` as on (one case as off). The spec answers `POST /v1/wallet/email/prelogin`, `/register`, `/login` and `/password`, `GET`/`POST /v1/wallet/seed` and `GET /v1/wallet/credentials` (an empty list) on top of the desk's routes. Register keeps the parameters and the login proof the real wallet package sent from the page, prelogin hands the parameters back (or a placeholder for an unknown address), login compares the proof it gets with the kept one, and the password route replaces both and the slots. The refusals 401 `EmailLoginFailed`, 429 `EmailLoginRateLimited` with `retryAfter`, 409 `EmailTaken` and 403 `WalletFeatureDisabled` are answered when a test sets them, and the busy shot leaves register unanswered. Argon2id, the login proof, the envelope of the seed and its opening run in the real package in the browser. A green run does not prove a wallet-api answer, its constant-time check of the proof, its fake parameters for an unknown address, its rate limits, that it stores no clear address, or the shape a released wallet-api sends; the real test of those is `e2e-stack/specs/passkey-email.spec.ts` against wallet-api in DEV.
  Its payment cases (the password prompt of a payment: plain, after a wrong password, and with the address after a reload) replace the whole payment: the desk's send callback of the handbook, `__dfxHandbookPasskeySend`, stands in for the package's `BitcoinSend` and asks for the password through the app's real request, which a non-production build puts on `window` as `__dfxHandbookConfirmationPassword`, where the package's `emailPasswordConfirmer` would ask. So no prepare, no `confirm/begin`, no signature and no submit happen, and neither the wallet client's check of wallet-api's switch `transactionPasskeyConfirmation` nor its new sign-in after 409 `ConfirmationKeyMissing` runs; the refusal and the address field are set by the case, not caused by wallet-api. A green run proves only that the prompt shows in these three states over the real desk and hands its answer back; it does not prove that a payment of an e-mail account is confirmed, signed or accepted by wallet-api (the unit tests `src/__tests__/wallet-client-confirm.test.ts` check the gate's logic against a mocked package, and `src/__tests__/passkey-confirm-host.test.tsx` that the prompt, mounted once by `App.tsx`, shows for a payment outside the wallet screen and that a lock cancels it). The real case of EM-13 is the send of `e2e-stack/specs/passkey-email.spec.ts` against wallet-api in DEV: it reads `features.transactionPasskeyConfirmation` of `GET /v1/wallet/config`, enters the wallet password in the prompt and checks the broadcast payment while the switch is on, and checks that no prompt shows while it is off.
- **`e2e/passkey-login.spec.ts`, `e2e/passkey-wallet.spec.ts`, `e2e/passkey-wallet-states.spec.ts` and `e2e/wallet-entry.spec.ts`: portfolio fixtures (`e2e/helpers/passkey-portfolio.ts`).**
  `GET wallet/portfolio`, `GET wallet/portfolio/history` and `GET wallet/assets` are answered by `portfolioRoute` in the shape of DFXswiss/wallet-api#87, #89 and #417 (`holdings`, the balance per asset, whose sums the fixture writes out as wallet-api would answer them). The registry has three entries (BTC on Bitcoin Regtest and Bitcoin Testnet4, ETH on Ethereum) in a fixed display order. The fixtures are `synced` (the account's 150 000 sats worth CHF 120, EUR 105 or USD 135, marked as a test value), `syncing` (every value `null`), `stale` (`pricesStale` true), `empty` (0), `none` (an account without a wallet: total 0, no assets and no history points; `e2e/wallet-entry.spec.ts` answers this one), `assets` (Test Bitcoin on two test networks as one asset, and Ether), `lightning` (Bitcoin on Bitcoin and on Spark as one asset), `lightningSyncing` (the same while Spark still syncs), `noHoldings` (an answer without `holdings`, as before DFXswiss/wallet-api#417), `fail` (503 `PricesNotSynced`), `gaps` (the third and fifth history point without a value, so the fourth is a lone value), `registryOff` (`/assets` answers 403 `WalletFeatureDisabled`), `fiat` (the BTC holding and the EUR and CHF balances of a linked DFX account, source `fiat`, `fiat:EUR` and `fiat:CHF` in cents) and, in the states spec, `hold` (never answered). The history has six points of a fixed shape whose last point equals the total, and `syncedAt` is a fixed time. All values are placeholder values that look real. A green run does not prove a real wallet-api portfolio, a real sync of the `portfolio` job, real prices, that a real wallet-api history has gaps in this shape, the real answer of wallet-api with its switch `assetList` off, or the timing of a real `syncing` or `stale` answer.
- **`e2e/passkey-wallet-states.spec.ts`: invitation sign-in answer.**
  The invitation shots store the key of a pending invite in `dfx.srv.inviteKey` before the page loads (the DFX API
  switches, which `installLoginRoutes` answers at `GET /v1/auth/invite/config` with both on); `installLoginRoutes` answers `GET /v1/auth/invite` with `Pending`. They hold
  `GET /v1/auth/signMessage` for the busy home and then answer it with 503. They switch the portfolio off with
  `__dfxHandbookPortfolioOff`, so the home shows the balance chart, not the portfolio. A green run does not prove a real DFX
  sign-in, a real API error, a real pending invite or that the API knows the invitation wallet.
- **Visual gate: closed API port and no other host.**
  The gate's dev server talks to `http://127.0.0.1:9`, a closed port, and `playwright.config.ts` sends every request to another host through a proxy that refuses it; the specs answer what they need with `page.route`. Every gate spec takes its `test` from `e2e/visual/fixtures.ts`, which answers pictures of other hosts (the DFX logo, the wallet card background, tiles, partner logos) from copies taken once into `e2e/fixtures/external/<host>/<path>`; a picture without a copy fails the test with its address. `e2e/visual/screenshot.css` hides the moving arc of the loading spinner (spinners-react `SpinnerCircular`) in every gate screenshot. A green run does not prove what those hosts serve today, any answer of a deployed environment, or how that spinner arc looks.
- **`e2e/test-simulation.spec.ts`: simulation fixtures.**
  The spec runs against the local API for the buy and sell routes but fulfils every `**/simulatePayment**` and `**/simulatePayout**` request itself (200 `{}` or a 400 error). A green run shows the buttons, the request body (currency and the per-payment idempotency key) and the three states. It does not prove that the API books a simulated bank payment or payout, the real route path or verb, or that the API rejects the call on PRD.
- **`src/__tests__/passkey-desk.test.tsx`: wallet-api, SDK send and panel substitutes.**
  `useWalletApi`, `createWalletClient`, `passkeySend`, `passkeyResubmit`, `usePasskeyDfxAccount`, `checkPasskeyPlatform` and `passkeyDiagnostic` are stubs, and the send and receive panels are replaced by components that record their props. The `getBitcoinBalanceHistory` stub answers two points whose `fiat` is a fixed value per currency (CHF 12, EUR 10.50, USD 13.50 for 15 000 sats) and marks every network but mainnet as a test value; the `getBtcPriceHistory` stub answers fixed prices as a plain array `[{ time, price }]`, and one test lets it reject for an empty wallet to show that the total (`CHF0.00`) and the test-value note stay while the chart says «Chart not available». Both are placeholder values that look real. With the portfolio, the `getPortfolio`, `getPortfolioHistory` and `getAssets` stubs answer a registry with one Bitcoin Regtest entry, a portfolio whose total and Bitcoin value are a fixed value per currency with a custom token the registry does not list, and a history of two points, each also as `syncing` (values `null`) or `stale`; single tests let them reject (403 `WalletFeatureDisabled`, 429 `PortfolioRateLimited`, 503 `PricesNotSynced`, a lost connection) or hold them. These are placeholder values that look real too. The settings-context stub has no languages. Receive navigates to `/wallet/receive` and Send to `/wallet/send`; the QR and camera panels are the stubs above, and the page shell is real. The send confirm path calls the real `sendReview` with the change address `passkeySend` names. The desk runs inside a `MemoryRouter`; the stubbed `useNavigation` hands every call to that router's `navigate` unchanged, so it does not keep the query string the real hook keeps (`src/__tests__/navigation-link.test.tsx` covers the real hook). Buy and sell are checked as a push of `/wallet/buy` or `/wallet/sell` from the bank tiles after the stubbed sign-in, and the wallet's own trade page as a stand-in form (`trade`) that shows only while the stubbed `isOwnSession` answers true (the stub turns true once the stubbed `connect` resolves); a history entry is checked only as a `navigate('/wallet/tx/<txid>')` call. A green run does not prove a real wallet-api balance or price history or its shape, a real portfolio, history or registry answer or its timing, a real language list, a real wallet-api answer, a real `BitcoinSend`, a real DFX sign-in or DFX session, the real buy or sell form inside the wallet page, the real transaction page, the real query string on a wallet page, or the real panels inside the desk (those are tested in `src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-send-scan.test.tsx`).
- **`src/__tests__/passkey-desk.test.tsx`: held answers, clicks before a render and a click behind a sheet.**
  Some of the stubs above return a promise the test answers or rejects later (`getConfig`, `getBitcoinAccount`, `getBitcoinBalanceHistory`, `syncAddresses`, `credentials`, `diagnostics`), `disconnect` rejects once, and `dfx.wallet.currency` is preset in jsdom's `localStorage`. One test clicks three settings rows inside one `act()`, so the later clicks land before React renders the busy state, and one clicks the card's Settings button behind the open words sheet, which jsdom does not make inert. A green run proves the desk's guards against a second run, a closed sheet, a replaced session and a changed ring in these orders, that «Reload data» and the reload after a send show no total or fiat row from before them from the moment they start (also while `getConfig` and discovery are still open) until the fresh balance history arrives, that such a reload which fails shows «Chart not available» and still no older total, and that the in-memory chart cache is empty after «Use another passkey» and takes no late answer of an older source or an ended session; it does not prove that a real browser can deliver such clicks, the real timing of wallet-api answers, or real browser storage.
- **The wallet mode of the buy and sell forms: unit substitutes only.** `src/__tests__/buy-screen-race-protection.test.tsx`
  and `src/__tests__/sell-screen-cleared-amount.test.tsx` render the real `BuyScreen` and `SellScreen` with `wallet`
  set, with the DFX SDK hooks, `useTxHelper`, the guard, the layout hook, the bank account selector and the payment
  components replaced by stubs that record their arguments; the quote carries a synthetic deposit address. A green run
  proves that the forms set no address, show no address choice, receiving address, deposit address or payment QR code,
  ask only for the assets of the wallet chain, switch the guard and the layout off, never end in a manual transfer and
  close into the wallet. It does not prove the real DFX API answers, a real payment from the DFX Web Wallet, the real
  pages `/wallet/buy` and `/wallet/sell` in a browser, or the buy order on the wallet's own account; the full-stack
  cases below drive those.
- **The full-stack buy and sell cases of the DFX Web Wallet plant the account state and a deposit address.** The
  block "Passkey wallet: own buy and sell pages" in `e2e-stack/specs/passkey-wallet.spec.ts` lets the wallet's real
  sign-in open its DFX account, then sets KYC level 50, a deposit limit and complete personal data on it by SQL (no
  public endpoint sets them), for the sell cases also a mail address by SQL (`addSellMail`: a sell quote needs every
  KYC data field, the mail among them, and a DFX Web Wallet signs in by its address without one; the cases that need a
  sell quote are the tiles case, its password twin, the paid sell, the sell above the wallet balance and the kept
  sell; the password twin of the tiles case, PW-TR-006, is a password account on the loc build against the wallet-api
  of the loc build that follows the password wallet on both sides and `walletTradePages`), adds the IBANs
  through `POST /v1/bankAccount` before a reload, and inserts one unused
  `BitcoinRegtest` deposit (an address of the regtest receiver wallet), because the stack seeds EVM deposits only. Two
  failures are planted in the browser: the DFX sign-in gets a 503 for its message to sign (`page.route`), first
  at the To bank tile (Sell of the choice page in the glass design) and then on the sell page opened directly by a link inside the app, and the first submission of the signed sell payment switches wallet-api off for front-api
  (`setWalletApiReachable(false)`) the moment the request leaves the page, so front-api answers 503. A
  green run proves that the tiles open the wallet pages on the wallet's chain, that the sign-in uses the wallet's own
  address, that a failed sign-in keeps the tile on Send, that a failed sign-in of the page is tried again with Try
  again, that the IBAN is chosen in the sell page's
  dialog, that the real buy and sell quotes render without any address, that the confirmed buy order is a
  `BitcoinRegtest/BTC` route of the user of the wallet's login address, that both completions close into `/wallet`,
  that a reload keeps the page, that the wallet pays the sell to the quoted deposit address through wallet-api and
  the chain, and that a sell whose submission got no answer is kept with its order across leaving the page and is
  submitted again with Try again as exactly one transaction to that deposit. It does not prove the KYC steps that
  reach level 50, a buy payout (the processing chain is off on the shared API, see Known gaps), that the DFX API books the received
  sell, the deposit pool of a deployed environment, a lost answer after wallet-api took the payment (the cut is
  before it), or that the kept payment survives a reload (it lives in tab memory only, by design). Nor does it
  prove that a DFX Web Wallet without a mail can sell (the sell quote's `KycDataRequired` and the page's "Enter user
  data" path), because the case sets the mail by SQL instead of the visitor entering it. The sell cases
  need an API whose loc environment sells BitcoinRegtest (`sellBlockchains.BitcoinRegtest`, DFXswiss/backend#6889).
  One more case plants a closed chain: an Admin session of the harness sets regtest BTC not buyable and not sellable
  through `PUT /v1/asset/:id` (the API's own write path, which empties its asset cache, DFXswiss/backend#6890),
  and puts back the stored
  flags afterwards; the harness runs serially, so no other case sees the closed chain. A green run proves that
  `/wallet/buy` and `/wallet/sell` then show **Buying into this wallet is not available yet.** and **Selling from
  this wallet is not available yet.** instead of a form, also after a reload of the sell page, without a quote and
  without an address. It does not prove which chains a deployed API closes.
- **`src/__tests__/passkey-wallet-page.test.tsx`: settings-context substitute.**
  `useSettingsContext` is stubbed so that `translate` returns the key with a `t:` prefix. A green run proves that every label, hint and the Back label go through `translate`, and that the page names itself in jsdom's `document.title` and focuses its heading. It does not prove a real translation, what a real browser tab shows, or what a screen reader announces. `src/__tests__/passkey-choice-list.test.tsx` is removed with the choice list; this branch has no choice-list test.
- **`src/__tests__/passkey-desk.test.tsx`: fiat balance substitute.**
  `getFiatBalances` of the replaced wallet-api hook resolves fixed EUR and CHF balances, rejects with an error or with
  403 `WalletFeatureDisabled`, or stays pending, and the replaced `getConfig` reports wallet-api's switch
  `fiatBalances` on, off or not at all (the app has no switch of its own for the balances). A green run proves that the
  desk asks only once the config answer reports the switch on, shows the section, hides it for the switched-off code,
  keeps a failure in the section, reloads it and opens the order page after the replaced DFX sign-in, each with a PRF
  session and with a password session; it does not prove what the real wallet-api answers, its sync, or a real DFX login.
- **`src/__tests__/passkey-fiat-balances.test.tsx`: settings-context substitute and hand-written answers.**
  `translate` returns the key and `locale` is fixed to `en-US`; the balances are hand-written wallet-api answers. A
  green run does not prove a real translation, the number format of another locale, or the real shape of
  `GET /v1/wallet/fiat`.
- **`src/__tests__/fiat-balance.screen.test.tsx`: DFX API, session, asset, bank-account and payment substitutes.**
  `useFiatBalance`, `useAuthContext`, `useAssetContext`, `useBankAccountContext`, `useTxHelper`, the navigation, the
  layout options, the settings context and the component library are replaced. A green run proves which order the page
  sends for the visitor's input and how it shows each answer and code; it does not prove the real DFX API, a real
  order, a real session or a real wallet payment (the real orders are in `e2e-stack/specs/fiat-balance.spec.ts`).
- **`src/__tests__/fiat-balance.hook.test.ts`: SDK client substitute.**
  `useApi().call` is replaced. A green run proves the route, method and body of each fiat balance call; it does not
  prove the DFX API's answer.
- **`e2e/passkey-wallet-states.spec.ts`: fiat balance fixtures.**
  `GET /v1/wallet/fiat` answers hand-written balances in each state, a 500, or never, and `GET /v1/wallet/config` then
  reports wallet-api's switch `fiatBalances` on; every other desk baseline (`e2e/helpers/passkey-wallet.ts`,
  `e2e/helpers/passkey-spec.ts`, `e2e/wallet-entry.spec.ts`) answers a config without the switch (and 403
  `WalletFeatureDisabled` should the desk ask anyway), so those baselines show no balance section. A green run does not
  prove a wallet-api answer.
- **`e2e/fiat-balance.spec.ts`: offline order fixtures.**
  The session is an unsigned token and every API answer of `/wallet/fiat-balance` is a fixture. A green run does not prove a
  login, an order, a refusal of the DFX API or a payment.
- **`e2e-stack/specs/fiat-balance.spec.ts`: no credited balance.**
  The stack credits no balance, so the cases open `/wallet/fiat-balance` with a real signed-in session and stop at the API's
  refusal of a buy and a payout from an empty balance. The harness switches the fiat balance routes on (`!FiatBalance`
  in `DISABLED_PROCESSES` of the api service in `e2e-stack/compose.yml`), so a case fails on HTTP 503
  `TRANSACTIONS_PAUSED` instead of passing on it. One case signs in through the injected MetaMask of
  `e2e-stack/specs/fixtures/injected-wallet.ts`, places a real sale and lets the wallet reject the transfer of "Pay from
  wallet" with code -32603 and `Already processing eth_sendTransaction. Please wait.`; it proves that the page shows the
  hint to confirm or close the pending request instead of that text and that `POST /v1/log/clientError` carries
  exactly the hint's key. A green run does not prove the wallet's balance section (see the next entry), a buy or payout
  the API accepts, the payment of a sale from the DFX Web Wallet, that a real wallet rejects with that text, or the
  paused answer of the fiat balance routes.
- **`e2e-stack/specs/passkey-referral.spec.ts`: the verified account, the recommender and the request are starting rows.**
  A new DFX Web Wallet is registered through the screen and opens the referral page from its settings, which signs in to
  the DFX API with the wallet's own login; the hint of an unverified account is read on the screen. Then the case writes
  into the DFX account the wallet signed in to first `kycLevel` 50, `tradeApprovalDate`, no trade volume and a ref code
  generated for the run (the page shows the ref code, and the commission, the user count and the active user count of
  `GET /v2/user/ref` of the same session, volume, credit and paid credit read only as EUR amounts, and copies the
  referral link; an invitation is refused for the missing trade history and nothing is stored), then `buyVolume`, as
  `fixtures/invitation.ts` writes a referrer. It creates two customers with the factories, gives each a KYC step
  Recommendation by SQL and sends the wallet's ref code through the real `PUT /v2/kyc/data/recommendation/:id`.
  Confirm, Reject and Create Invitation without and with an e-mail address run on the screen, and their outcome is read
  on the screen, in the clipboard and in the `recommendation` table. The password case runs on the build of the password
  pair, reads the hint of the unverified account, goes Back and finds Settings focused. A green run does not prove how an
  account reaches KYC level 50, its trade approval or its trade history (they are written), the other refusals of
  `POST /v1/recommendation` (Jest shows each known message), the invitation mail or the page while the DFX API does not
  answer. Both cases follow the switch `walletReferral` in the switch set of the run. While it is off they prove on the
  open wallet that Settings has no Recommendations row, that `/wallet/referral` shows what the app shows for an unknown
  path and that the page sent nothing to `GET /v2/user/ref` or the recommendation routes, and end there.
- **`e2e-stack/specs/passkey-fiat-balances.spec.ts`: the link case accepts notSynced or the balances; skipped while
  wallet-api does not offer them.**
  The cases register a new DFX Web Wallet through the screen and plant nothing. The first two run on the local build:
  the section before the link (`notLinked`) and the hand-off of an action, which ends at the DFX API's verification
  request for the new, unverified account (`KYC_REQUIRED` on the order page; the deposit details of a verified customer
  are covered in `fiat-balance.spec.ts`). The link case (#2149) runs on the DEV pair for a PRF and a password wallet
  with the helpers of `fixtures/business-history.ts`: the DFX login of a buy links the DFX account, and back on the desk,
  without a reload, the section no longer says not linked. wallet-api in DEV answers the read after the link with
  `notSynced` while `fiat_sync_state.synced_at` of the account is null; only its sync service's job `dfx.fiat-balances`
  sets it (every 60 seconds by default, `SYNC_DFX_FIAT_INTERVAL_SECONDS`, not set by the harness; the 10-second link job
  writes `dfx_link.last_sync_at`, which the route does not read). So the case accepts `notSynced` or the balances,
  whichever arrives, and checks that at least one answer of `GET /v1/wallet/fiat` came from after the link (a state other
  than `notLinked`) and that at most one read left the page after it saw the stored link (no poll).
  Each case skips itself, with that reason in the report, while `GET /v1/wallet/config` of its wallet-api does not
  report `features.fiatBalances` true. A green run does not prove which of the two answers the read got, the balances
  showing by themselves after `notSynced` (the app asks once, no poll; left open in #2149), `stale`, a hand-off that ends
  at the deposit details, or the app's handling of 403 `WalletFeatureDisabled`; the cases before the link and the
  hand-off run only with a PRF wallet (Jest runs the section, its DFX sign-in and the sale payment with a PRF and a
  password session); a skipped run proves nothing.
- **`src/__tests__/passkey-outgoing.test.tsx`: settings-context substitute.**
  `useSettingsContext` wraps every key in guillemets, and the payments are fixed rows in the shape of wallet-api's
  `outgoing`. A green run proves which payments the history shows as rows, with which status, in which order, which
  pending history row names a payment's status instead of its own, and that a row opens its page; it does not prove
  that the real wallet-api lists a payment or moves its status.
- **Receive scan in the fixtures.**
  `src/__tests__/passkey-desk.test.tsx`, `src/__tests__/passkey-payment.test.ts`, `src/__tests__/passkey-tx-detail.test.tsx`
  and the gate fixtures (`e2e/helpers/passkey-wallet.ts`, `e2e/helpers/passkey-spec.ts`) answer
  `BitcoinSend.receiveAccount()` with an emulation of wallet-api's receive scan: of the sent addresses they watch
  max(5, used + 5), name the receive index after the last used one and whether every address is used. A green run does
  not prove the real scan; wallet-api tests it against its database.
- **`src/__tests__/passkey-tx-detail.test.tsx`: wallet-api account substitute.**
  `BitcoinSend.receiveAccount()` of the wallet client is a stub that answers fixed history rows with `txid`, `confirmed`, `height`, `time`, `confirmations`, `netAmount`, `fee` and `direction`, with `historyComplete` true, false or left out, and with `outgoing` and `unresolvedPayment` entries with the statuses `queued`, `rejected` and `confirmed`; `useWalletApi` only answers `getConfig`, and the key ring derives fake `bc1qaddress<n>` addresses. A green run does not prove that the real wallet-api caps a history and sets `historyComplete: false`, returns those fields, those types or that confirmation count, lists a payment in `outgoing` or `unresolvedPayment` or moves its status, nor that the published SDK types the answer that way.
- **`src/__tests__/passkey-tx-detail.test.tsx`: settings-context and clipboard substitutes.**
  `useSettingsContext` returns the key with `{{count}}` filled in and a fixed `en-US` locale, and `navigator.clipboard` is replaced by a stub that resolves, rejects or is missing. A green run does not prove a real translation, the date format of another locale, or that a real browser grants clipboard access.
- **`src/__tests__/passkey-tx-detail.test.tsx`: block-explorer links are not followed.**
  The test checks only the `href` built for mainnet and testnet4 (`mempool.space`). A green run does not prove that the explorer is reachable or shows that transaction.
- **`src/__tests__/connect-passkey.test.tsx`: route parameter and transaction page substitutes.**
  `useParams` from `react-router-dom` returns a test-controlled `txid`, and the transaction page is a stub that shows the txid and a back button. A green run does not prove the real router passes `/wallet/tx/:txid` to the form or the real page inside it (tested in `src/__tests__/passkey-tx-detail.test.tsx`).
- **`e2e-stack/specs/auth.spec.ts`: the transaction route case stops at the unlock form.**
  The `/wallet/tx/:txid` case opens a synthetic 64-character txid without a passkey session and checks only that the unlock form appears on that URL. A green run of it does not prove that a login on that URL opens the transaction page or the not-found state against real data; `e2e-stack/specs/passkey-wallet.spec.ts` opens the page of a real regtest payment from the history.
- **`src/__tests__/passkey-transfer.test.tsx`: send callback substitute.**
  The send callback is a test function that calls `confirm` with a fixed summary, and the resubmit callback is a `jest.fn`; a failed submit is an `Error` with the `code` (`submit-unknown`, `submit-refused`), a placeholder `prepared` and `signed`, and for a refusal a cause with a fixed message; a refusal for missing funds is an `Error` with wallet-api's code `InsufficientFunds` and a placeholder message. A green run proves the review, confirm, back, error, Try again and result states of the panel, and that Try again calls the resubmit with the kept failure and never the send callback again; it does not prove that the SDK verified the summary, signed the PSBT, that wallet-api broadcast it, or that the published SDK throws exactly that shape.
- **`src/__tests__/passkey-fiat-value.test.tsx` and `src/__tests__/passkey-desk.test.tsx`: fiat value substitutes (switch `walletFiatValues`).**
  The send panel gets a `jest.fn` as wallet-api's value route and hand-written `fiat` values of the prepare answer;
  the desk test gives the replaced `useWalletApi` a `getBtcValue` stub and a prepared payment with `fiat`, and fake
  timers drive the 300 ms wait. A green run proves which sats and currency the page asks for, when, that an older or
  failed answer shows nothing and what each step shows; it does not prove wallet-api's values, its prices, a real
  `@dfx.swiss/react` client with `getBtcValue`, or a real browser.
- **`e2e/passkey-wallet-states.spec.ts`: fiat value fixtures.**
  With `fiat: true` the fixtures answer `GET /v1/wallet/prices/btc/value` with a placeholder value and add placeholder
  `fiat` to the prepare answer, both with `testValue` as wallet-api answers it for the regtest wallet; without it the
  value route answers 403 `WalletFeatureDisabled`. A green run does not prove a value wallet-api computes, a stored
  price, or wallet-api's decision which blockchain is a test network.
- **`src/__tests__/passkey-send-amount-unit.test.tsx`: settings and send callback substitutes.**
  The settings context is a stub whose `locale` the test sets (`en-US`, `de-DE`, `fr-FR`, `it-IT`) and whose
  `translate` returns the English text; `navigator.languages` is a getter the test sets (the browser's languages); the send and resubmit callbacks are test functions that call `confirm` with a
  fixed summary, and the switch `walletBtcAmount` is set by the test. A green run proves that the panel turns the
  user's BTC or sats text into the whole sats it hands the send callback, which unit it shows on the amount step,
  the review and the result, and how it converts the text on a unit change; it does not prove the language the real
  settings context chooses, the languages a real browser names or the separator a real device keypad offers, that wallet-api receives those sats (the full-stack case
  `e2e-stack/specs/passkey-wallet.spec.ts`, «a payment is prepared by wallet-api…», does on the `frontend` build of the harness: it types
  `0.00015` BTC, switches to sats and back with the unit button, and finds exactly 15000 sats in wallet-api's outbox
  and in the mempool output to the destination), or the switch's value in any environment.
- **`src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-copy.test.tsx`: browser clipboard substitute.**
  `navigator.clipboard.writeText` is a `jest.fn` that resolves or rejects as the test sets, and in `passkey-copy.test.tsx` `document.execCommand` (the copy by selection, which jsdom lacks) is a `jest.fn` too. A green run proves what the copy controls of the DFX Web Wallet write and what they show and announce after a confirmed or refused copy (`passkey-copy.ts`, the Receive tile, Payment sent); it does not prove that a real browser grants the clipboard inside the tap, which the full-stack case in `e2e-stack/specs/passkey-wallet.spec.ts` covers only with a recording clipboard of the page.
- **`src/__tests__/passkey-payment.test.ts` and `src/__tests__/tx-helper-passkey.test.ts`: BitcoinSend substitute.**
  `createWalletClient().bitcoinSend` returns a stub whose `send` resolves a fixed txid and whose `submit` resolves or rejects as the test sets, and `tx-helper` gets every wallet hook as a stub. A green run proves the request the app builds (blockchain, own addresses, change address, destination, sats, fee choice) and that a resubmit passes the kept `prepared` and `signed` with `outcomeUnknown` for `submit-unknown` and never calls `send`; it does not prove the SDK checks, the signature, the broadcast or that wallet-api answers a repeated submit idempotently.
- **`src/__tests__/tx-helper-passkey.test.ts`: DFX session and key-ring substitutes.**
  `useAuthContext` returns a test-controlled session address, `@dfx.swiss/wallet` and `walletEnvForHost` are stubs, and the key ring derives fake `bcrt1qlogin<chain>-<index>` addresses; `dfxLoginAddress` itself runs for real. A green run proves that a swap is never handed to `sendPasskeyPayment` and a sell only when the session address equals the open wallet's DFX login address; it does not prove that a real DFX session from the URL carries that address, nor that the real ring derives it.
- **`src/__tests__/wallet-client.test.ts`, `src/__tests__/passkey-spark.test.tsx` and `src/__tests__/passkey-spark-switch.test.tsx`: the Spark network wallet-api names.**
  `wallet-client.test.ts` replaces the package, so `sparkNetworkOf` answers or throws what the test sets; `passkey-spark.test.tsx` replaces the wallet client; `passkey-spark-switch.test.tsx` runs the real package as a loc build (the page host of Jest is localhost) with the Breez module and `fetch` replaced. A green run proves that the session gets exactly the network the package read for the environment of the build and no SSP or operators of a server, and that the real package refuses an unknown network while nothing is loaded or sent; it does not prove the refusal of a DEV, STG or PRD build against the real package (that is the package's own test), nor a Lightning payment, which `e2e-stack/specs/spark-lightning.spec.ts` runs against wallet-api's Spark simulator.
- **`src/__tests__/passkey-spark-send.test.tsx`, `src/__tests__/passkey-spark.test.tsx`, `src/__tests__/passkey-error-text.test.ts` and `src/__tests__/passkey-desk.test.tsx`: the leaf swap of a Lightning payment and its codes.**
  The Spark wallet of the package's hook is a test object whose `sending` state the test sets (a prepared send with `swapSats`, the stage `swapping`, a failure with a code, a final send with wallet-api's `errorCode`), the value route is a stub, and the desk test replaces the Lightning view by a marker; the cap sentence and `SPARK_SWAP_MAX_SATS` are read from the installed build of `@dfx.swiss/wallet`. A green run proves what the confirm step shows for a swap (value in sats, the value route's answer for those sats, the explanation, the limit and the binding fee), that the swap stage and every code of this round get their sentence and no code shows, and that a changed package after the swap offers a new payment and no Try again; it does not prove that the published package refuses a swap above the cap before asking, that wallet-api stores the send without a package and swaps only after the confirmation, the swap with a real service provider, nor the signature of the package after it; wallet-api's Spark simulator of the Full-stack test has no leaves and swaps none, so no test of this repository shows them.
- **`src/__tests__/passkey-spark-send-email.test.tsx` and `src/__tests__/passkey-spark-send-back.test.tsx`: the wording of an e-mail account's Lightning send, and a confirmed payment of an earlier code.**
  Both run the real Spark wallet store of `@dfx.swiss/react` on a session object that prepares every send, asks the confirm step and ends the send as the case says; the e-mail test runs it inside the real Spark scope of an open session of the shape an e-mail account has (its address and password wallet, no passkey), shown as the handbook's session, with the wallet client, the HTTP routes of wallet-api and the binding to the scanned text replaced. A green run proves that such a session's send page names the wallet password and no passkey on the confirm step, while the confirmation is asked, in its failures and when it starts again, that a passkey session keeps the passkey's words, and that a confirmed payment of an earlier code is followed to its end and shown, never announced as being closed; with the package's own `cancelSend`, that a scan left before the yes ends the unconfirmed payment the wallet is on, also an older one of the same invoice, the same invoice can be scanned again, and nothing of a cancelled payment reaches the page, however its call ends; it does not prove the package's own password gate (`emailSparkSendConfirmer`, the package's test, and case 4 of `e2e-stack/specs/spark-lightning.spec.ts`) nor the device's signature.
- **`src/__tests__/passkey-spark-live.test.tsx`: "Show more" over the reads of the wallet.**
  The cases of `useKeptShowMore` run the real `SparkWalletStore` of the installed `@dfx.swiss/react` on a session object whose page answers the test holds back. A green run proves that a click during a read is kept, says at once that it loads and asks for the page after the read, that a page a read overtakes is asked for again while no read waits for it, that a page that answered while events keep the list reading without a gap shows, never more than that one page, and is never called failed, that the known end of the list ends the loading at once, and that a page that never answers is given up although the reads by the clock overtake it each time, shown as failed, and asked for again by **Show more** and **Try again**; it does not prove the real session nor wallet-api's pages, which cases 19 and 20 of `e2e-stack/specs/spark-lightning.spec.ts` run.
- **`src/__tests__/passkey-send-review.test.ts`, `src/__tests__/passkey-payment.test.ts` and `src/__tests__/passkey-desk.test.tsx`: placeholder PSBT summaries.**
  The verified summaries are hand-built objects whose output addresses have the shape of a real address type (prefix, witness version and length) but placeholder program characters and no valid checksum, and whose inputs carry no scripts. Some are manipulated on purpose (another destination, another amount, an extra output, outputs that do not add up). A green run proves the vsize and fee rate the device derives from the input count and the output address types, and that the review takes destination, amount and change from the outputs and refuses those manipulations before anything is shown or signed; it does not prove that the published SDK hands over output addresses in the same normalised form the request used, nor that the published SDK names the output field `address`, that a real signed transaction has exactly that vsize (the review and the fee cap both count each signature at its 72-byte maximum), that the SDK signer never produces a signature longer than 72 bytes, nor how much shorter real signatures are; a real signed transaction can be smaller than the vsize used, or that the network accepts it at that rate.
- **`src/__tests__/tx-helper.test.tsx`: wallet-hook, SDK and context substitutes.**
  `useMetaMask`, `useWalletConnect`, `usePhantom`, `useTrustSol`, `useTrustTrx`, `useTronLinkTrx`, `useBlockchainBalance`, `useSell().confirmSell`, `useSwap().confirmSwap`, `useWalletApi`, `sendPasskeyPayment`, `dfxLoginAddress`, the auth, balance, app-handling and wallet contexts are `jest.fn` stubs, and the active wallet is a plain string (including a stored `Alby` value that no longer exists in `WalletType`). A green run proves which hook `useTxHelper` calls with which amount, asset and addresses, and which error it raises; it does not prove a real wallet extension, a signed or broadcast transaction, an EIP-7702 or EIP-5792 payment the API accepts, or a real balance read.
- **`src/__tests__/security-headers.test.ts`: Pages header merge substitute.**
  `mergeHeaders` combines the matching rules of `public/_headers` for a path the way the Cloudflare Pages asset server applies them (rules in file order, detachments before the headers of the same rule, repeated headers joined with a comma). A green run proves that, under those rules, every `/wallet` page gets exactly one enforced policy with `frame-ancestors 'self'` and `X-Frame-Options: DENY` while other paths stay embeddable; it does not prove what the deployed edge actually sends, which only `curl -sI https://app.dfx.swiss/wallet` shows.
- **`src/__tests__/passkey-dfx-account.test.tsx`: sign-in substitutes.**
  `LoginAutoSigner`, `LoginMessageMismatchError`, `walletEnvForHost`, `useWalletContext().login`, `useAuthContext` and `useSessionContext` are stubs, and the login text is a placeholder string. A green run proves which family, address, message and env the app hands to the signer and how it maps a mismatch; it does not prove a valid BIP-137 signature, that the SDK accepts the real DFX login text, or that the DFX API accepts the signature.
- **`src/__tests__/login-address.hook.test.ts`: DFX session and API substitutes.**
  `useAuthContext`, `useSessionContext`, `useUserContext` and `useApi().call` are stubs, the SDK's `useAuth` runs as published over that stub, and the signature is a placeholder string. A green run proves when the open account is offered to a new login address (the token this tab and the device hold, the loaded user of that token's account, a literal `capabilities.canAddLoginAddress`), that the hook waits for the load of that user as the stub reports it and for nothing else, that the address probe leaves the session out and accepts only a boolean; it does not prove that the DFX API has the capability or the route, or what it answers (`e2e-stack/specs/wallet-entry-points.spec.ts` follows its position).
- **`src/__tests__/sign-in-challenge-requests.test.ts`: session store and network substitutes.**
  The published `useAuth` and `useApi` of `@dfx.swiss/react` run; its auth context and `fetch` are stubs. A green run proves the path, body and session header of the address probe and of the sign-in with and without the account to add to, that a refusal neither clears the open session nor repeats the add, and the one repeat without the session after a 409; it does not prove that the DFX API accepts these requests (`e2e-stack/specs/wallet-entry-points.spec.ts` follows its position).
- **`src/__tests__/passkey-replace-session.test.tsx`: DFX session and sign-in substitutes.**
  The real desk, the real `usePasskeyDfxAccount` and the real `useLoginAddress` run; the DFX session (`useAuthContext`, `useSessionContext`, `useUserContext`), `useApi().call`, `useWalletContext().login`, `LoginAutoSigner`, wallet-api and the receive and send panels are stubs. A green run proves that the wallet asks before its DFX sign-in replaces the live session of another account, that Continue hands the wallet context a sign-in with `replacesSession` true, that a wallet DFX does not know gets the choice of the account, handed over with exactly that account and asked only after the user of the open session is loaded, that after a failed add only a click that names it opens a separate account, and that Cancel calls no login or logout; it does not prove what the DFX API does with that sign-in or that the SDK replaces its stored session (`e2e-stack/specs/passkey-wallet.spec.ts` covers both against the DFX API).
- **`src/__tests__/passkey-ended-session.test.tsx`: DFX session, API and sign-in substitutes.**
  The real desk, the real `usePasskeyDfxAccount` and the real `useEvmTrade` run; the DFX session, `useApi().call`, `useWalletContext().login`, `LoginAutoSigner` and wallet-api are stubs, and a small component that orders and shows the fault stands for the buy and sell form. A green run proves that after `SESSION_ACCOUNT_MISMATCH` or `ACCOUNT_MERGED` the page stays, the next trade page signs in once without the refused session, it asks first when another account's session is stored, and a refusal that arrives after its page was left changes nothing until the next order meets it; it does not prove when the DFX API answers with these codes or that it accepts the new sign-in.
- **`src/__tests__/passkey-replace-session-two-tabs.test.tsx`: sign-in substitute, real DFX session.**
  The SDK's `DfxContextProvider`, the real `usePasskeyDfxAccount` and the real stored-session check (`src/util/stored-session.ts`) run; `useWalletContext().login` and `LoginAutoSigner` are stubs, and the other tab is a token written to `localStorage`. A green run proves that a session another tab stored, which this tab's SDK does not see, makes the wallet ask and that `connect` refuses it without the yes; it does not prove how a real second tab or the DFX API behaves.
- **`src/__tests__/test-simulation.test.tsx` and `src/__tests__/sell-completion.test.tsx`: SDK and gate substitutes.**
  `useBuy`, `useSell` and `isTestNetwork` are stubs, and the completion tests replace the simulation component. A green run does not prove the SDK request or the real host gate inside the completion screens.
- **`src/__tests__/buy-completion-close.test.tsx`: close channel, mail form and component substitutes.**
  `@dfx.swiss/react` is an empty module, the component library is replaced by plain elements, `useSettingsContext` returns the key, `useAppHandlingContext().closeServices` is a `jest.fn` whose return value the test sets, `useNavigation().navigate` is a `jest.fn`, `SimulatePayment` is replaced, and `MailEdit` is a stub that shows its `infoText` and calls `onSubmit` from a «Save mail» button without any mail input. A green run proves which close request the completion sends, that it falls back to `/account` when no close channel fired, and which of the spinner, the Close button and the mail form it shows for a missing user, a user with mail and a user without mail; it does not prove a real translation, a real close channel (embedding, wallet app or redirect), the real router, the published components, nor that the real mail form saves an address before it calls `onSubmit`.
- **`e2e/passkey-login.spec.ts`: failed login.**
  The failed-login shot uses a fixed authenticator without PRF output, so login returns a result that does not open the wallet. The idle card shows the existing sentence and stores no session. A green run does not prove a real authenticator without PRF output or that the server rejected the ceremony.
- **`e2e/passkey-wallet.spec.ts`: send-panel substitutes.**
  The paste-unavailable shots replace `navigator.clipboard.readText` with a function that rejects
  `Error('denied')`, and the empty-clipboard shots resolve whitespace. The blocked-camera shots
  make `getUserMedia` reject `NotAllowedError` and install a `BarcodeDetector` that returns no
  detections. The live-camera shots replace `BarcodeDetector` and `getUserMedia` with stubs that
  return no detections and a stream-like object. The unsupported-scan shots set `BarcodeDetector`
  and `navigator.mediaDevices` to `undefined`. The insufficient-funds, review (with its fast and
  slow shots), sent, sending, prepare-failure, confirmed-failure and failed-submit shots replace the
  desk send callback with `__dfxHandbookPasskeySend`, which throws a fixed message before confirm,
  or confirms a hand-built fee table and then returns a fixed txid, throws (for the failed-submit
  shots an error with the code `submit-unknown` or `submit-refused` and a fixed refusal text, but
  no kept payment), or never settles, and never signs. The failed-submit shots do not press Try
  again. Amount shots do not install it. The three custom fee shots (`send-review-custom`, `-applied` and
  `-refused`, switch `walletCustomFee`) use the same callback: for `{ custom: n }` it confirms a fee of 141 sats × n
  at n sat/vB, i.e. a fixed size of 141 vB, about twice the size the preset fees imply (about 71 vB), and from
  14 sat/vB on, inside the `max` of 15 of the `fees` answer, it throws
  wallet-api's refusal 422 `FeeRateOutOfRange` in the shape `@dfx.swiss/core` hands over (`userMessage`,
  `retryable: false`, `min`, `max`); the `-refused` shot applies 40, which the app refuses at the field against the
  shown bounds before that callback is reached, and the case then applies 14.5, whose refusal the app shows at the
  field with the payment summary kept. A green run of them does not prove wallet-api's bounds, the size of a real
  payment, the fee wallet-api prepares for a custom rate or its refusal. A green run does not prove a real clipboard read,
  a real camera permission, a real camera, a real QR image, a wallet-api prepare, a signature or
  a broadcast. It does not prove a prepared, verified, signed or submitted payment, and it does
  not prove a PSBT the SDK accepts for the fixed ring.
- **`e2e/passkey-wallet.spec.ts`: Bitcoin account error.**
  The offline shot answers `bitcoin/BitcoinRegtest/account` with wallet-api's refusal 429 `AccountRateLimited` in its real shape (`message` the code, `userMessage`, `retryable`), and the toast shows the sentence; a green run does not prove when the real service answers it.
- **`e2e/passkey-wallet.spec.ts`: paused clock.**
  The offline shot holds the account response and pauses Playwright's clock before releasing it; a green run does not prove how long a real browser shows the toast.
- **`e2e/passkey-login.spec.ts`, `e2e/passkey-wallet.spec.ts` and `e2e/wallet-entry.spec.ts`: viewport expansion.**
  `shoot` sets overflow to visible, grows the viewport to the document scroll height (capped at 5000) and asserts the named controls sit inside that viewport. Login shots at 1280 px still use it; the login phone shots (the tile shots `passkey-login-tiles-phone` and `passkey-login-tiles-fr-phone` at a fixed 390×844, and the choice, welcome and creating shots) do not. A green run of those shots does not prove the picture at the unmodified 1280×720 crop. Send and receive shots that must stay on one page do not call `shoot`. They keep 1280×720, 390×844, 390×667 or 390×560. Receive shots use `shootReceive` at those sizes. A green run of the fixed-viewport shots does not prove the picture after `shoot` grows the page.
- **`e2e/passkey-desk-authenticator.ts`: forced user activation and optional PRF.**
  The init script sets `navigator.userActivation` so `isActive` and `hasBeenActive` are true. When the authenticator is started without PRF, `getClientExtensionResults` returns `{}`. A green run does not prove a real user activation or a real authenticator without PRF.
- **`e2e/passkey-login.spec.ts` and `e2e/passkey-wallet.spec.ts`: fixture coverage.**
  The shots render the idle, preparing, choice, welcome, creating, invalid-name welcome, unknown, in-app, iPhone in-app, old-system, blocked, error and PRF cards and the desk against fixtures; a green run does not prove a real API.
- **The `/wallet/*` full-stack cases stop at the unlock form.**
  `e2e-stack/specs/auth.spec.ts` opens each wallet subpage (`/wallet/receive`, `/wallet/receive/address`,
  `/wallet/buy`, `/wallet/send`, `/wallet/send/address`, `/wallet/sell`, `/wallet/swap`, `/wallet/ultra`) signed out
  with the virtual authenticator installed and checks the unlock form, the kept route and the kept `feature` parameter
  and waits until the app has stripped the one-shot `lang` parameter after start-up. A green run of these
  cases does not prove an unlocked subpage, a reload that unlocks and lands on that page, or the DFX
  hand-off; the unlocked desk, Receive, Send and DFX Ultra (explanation, setup choice and summary, opened
  from Settings) against the real wallet-api are in `e2e-stack/specs/passkey-wallet.spec.ts`. No full-stack
  case proves that `/wallet/ultra` answers 404 and Settings shows no DFX Ultra entry with the switch `ultra`
  off: the stack builds with the test switch set `test.json`, where every switch is on.
- **`e2e/passkey-login.spec.ts`: fixed clock on the welcome and creating shots.**
  The welcome and creating shots fix Playwright's clock at 2026-11-28 08:05 UTC, which the gate's time zone `Europe/Zurich` shows as 09:05, so the prefilled name is stable whatever the runner's time zone; a green run does not prove the name at another time or time zone.
- **`e2e/passkey-login.spec.ts`: create screen.**
  The creating shots open the welcome step and press Create wallet while `navigator.credentials.create` returns a promise that never settles. A green run does not prove a real passkey prompt or a real authenticator.
- **`e2e/passkey-wallet.spec.ts`: fixed random source for the recovery self-check.**
  After the words are shown, the recovery shot replaces `crypto.getRandomValues` in the page with one that returns zero bytes, so the self-check always asks positions 1, 2 and 3 and offers the choices in one order (desktop and mobile); a green run does not prove the random positions and choices a user gets.
- **`e2e/passkey-login.spec.ts` and `src/__tests__/passkey-welcome.test.tsx`: the welcome help link is not followed.**
  Both check only the `href` of «How to open your wallet with your 12 words, without DFX» (`https://docs.dfx.swiss/<language>/wallet-exit.html`) and its new-tab attributes, and so does the full-stack case of `e2e-stack/specs/passkey-wallet.spec.ts`; a green run does not prove that docs.dfx.swiss serves that page.
- **`e2e-stack/specs/passkey-spark-identity-proof.spec.ts`: the failed Spark identity proof is a challenge the page
  answers itself.** The group «a failed Spark identity proof after the seed check opens the wallet of either account»
  answers the page's `POST /v1/wallet/spark/identity-challenge` inside the browser (`page.route`, `refuseOwnIdentity`)
  with a challenge for a foreign identity, which the package refuses before it signs (`spark-identity-challenge-invalid`);
  wallet-api is not changed and never sees that request. Once the route is removed, the next sign-in runs against the
  real wallet-api again. A green run proves only that a PRF and a password account open their wallet, show the failure
  and store the Spark address after the injection ends; it does not prove that wallet-api ever answers a challenge for
  another identity, or that a proof wallet-api itself refuses (400 `SparkIdentityProofRequired`, 403
  `SparkIdentityProofInvalid`) takes the same path.
- **`e2e/passkey-spark-live.spec.ts`: a scripted event stream, Spark session and comparison.**
  The page's `fetch` of `GET /v1/wallet/events` is answered by a `ReadableStream` the spec feeds, the Spark session is
  the handbook's (`window.__dfxHandbookSpark`), whose reads answer at once from values the spec sets, and
  `page.route` answers `POST /v1/wallet/spark/refresh`. A green run proves that each event, a stream opened again and the
  end of a comparison reach the screen (the time of each is written to the output and judged by no case), that no timer
  reads the Spark wallet while the stream works, that repeated reloads share one comparison, that limit and failure are
  said, that the row of Bitcoin in the asset list shows a credited payment with the event `portfolio`, that the home
  names no Lightning balance with that list and without it, and that an older wallet-api works as before; it does not prove when wallet-api learns of a payment, computes its portfolio or sends the
  event, the time its reads take, nor the device's own Spark session.
- **`e2e-stack/specs/spark-lightning.spec.ts`: Lightning and Spark against wallet-api's Spark simulator, and a
  third-party LNURL server that is a route of the browser.**
  The cases run the DEV build of the app against wallet-api in DEV, whose sync service (`wallet-sync-dev`) runs
  wallet-api's Spark simulator through the test-only start command `sync-hermetic` of its build target `e2e` instead of
  the Breez SDK (wallet-api `docs/sync-service.md`, "Spark simulator: a test double only"). The simulator keeps a
  play-money ledger of its own with the shapes of mainnet (`spark1…`, `lnbc…`), signs as three simulated operators,
  pays a Spark address or a BOLT11 invoice of another of its wallets inside that ledger, any other BOLT11 invoice at
  once to a simulated external sink, and an invoice the visitor describes `faucet` from a simulated external payer at
  the wallet's next sync. The glass design (switch `walletGlassDesign`) has no invoice form, and the simulator pays
  neither a Spark address nor a Lightning address from outside. There the wallet whose invoices are paid and a wallet
  that the faucet pays and that pays the wallets under test at their Spark address show the same build with that one
  switch off: a route of their page changes its value in the served scripts and nothing else (`serveWithoutGlass` of
  `fixtures/spark.ts`). That rewriting is a stand-in for a build with the switch off: a green run does not prove that such
  a build, for example the one of Production, shows the same, nor how the app shell's service worker serves it (it is
  blocked for these pages), and what the two counterparts show says nothing about the glass design. While wallet-api offers
  Lightning but not Spark, a glass wallet has no address to be paid at: the test then asks wallet-api for the faucet's
  invoice with the wallet's own session (`requestFaucetInvoice`), and the wallet's device claims the money as always. A
  green run says nothing about how a visitor would ask for that invoice. The Lightning address `shop@merchant.e2e.test` and the LNURL-pay
  `https://merchant.e2e.test/lnurlp/plain` are answered by a route of the browser (`fixtures/third-party.ts`), which
  issues BOLT11 invoices with the description hash of its metadata, signed by a test key of that file; the device
  sends its own requests to it as to a real server. Each case reads wallet-api's switches in DEV; cases 1, 3 to 6 and 8 to 10 are skipped with the
  reason while one they need is off (the spark family for each of them, `destinationCheck` for every one that starts a
  payment from a scan, `transactionPasskeyConfirmation` and `emailPasswordLogin` for their cases). Case 8 runs in
  both positions of `openCryptoPay`, case 7 in both of the LNURL lookup `walletLookups.lnurl`, which `GET /v1/wallet/config` does not name and the case
  reads from the refusal of the lookup route: case 7 refuses its codes while it is off, asking neither their server nor
  the lookup, and pays them while it is on. Cases 2, 7 and 11 to 17 skip for none of them: while
  the spark family, `destinationCheck` or the network Lightning is off, cases 11 to 15 and 17 prove that a scanned invoice is
  refused, case 16 a pasted and an entered one, case 7 (also while the LNURL lookup is off) a Lightning address and an LNURL-pay, and all that no Lightning
  payment starts; while only the network Spark is off, cases 2 and 14 prove it for a Spark address. While only the network
  Lightning is off, cases 2 and 14 also prove that wallet-api takes the payment to a Spark address (in case 14 started by
  itself); it ends unsigned for want of money, because the faucet, which pays only invoices, can bring the payer none, so
  no offer is proved there. Case 2 proves that a BIP-21 code with an address goes on-chain only while `destinationCheck` is
  off; with only the spark family or the network Lightning off it accepts the amount screen or a refusal. While the
  account of case 13 (`passwordWallet` of the app, `emailPasswordLogin`) or of case 15 (`passwordWallet` of the app and of
  wallet-api) is off, that case scans nothing and proves only that the build offers no such account. Case 18 is skipped
  without the spark family and runs in both positions of `sparkRefresh`; cases 19 and 20 (below) are skipped without the
  spark family or the network Lightning only. A green run proves, through the real app, front-api, wallet-api and its database: an invoice in
  sats and in CHF, paid by the faucet, shown paid by itself, with balance and history (in the glass design instead: two
  payments to the wallet's Spark address, with balance and history, and no invoice form on Receive); payments started from a QR image
  in front of the camera to a BOLT11 invoice, BIP-21 with an address and `lightning=` (nothing is prepared before the answer of its held check) and a Spark address of a second wallet, each
  shown paid on that wallet's screen, and to a Lightning address and an LNURL-pay whose invoice the device fetched
  itself, one of them left at its offer by the browser's back and closed unsigned; the passkey confirmation of a send with the right key and its refusal with a wrong one; the wallet password
  of an e-mail account as the confirmation of its send; taking up and declining an unfinished payment; the steady
  payment screen of a send: while it is prepared the receiver and the amount as values and fee and total as grey bars, after
  the yes the confirmed total and fee without a grey bar, both waits with the progress and its long-wait line and
  no confirm button, and at the end **Payment sent** with the amount (the real answers of the prepared send and of the
  signature reach the page only after the visitor waited); a payment that shows on the open desk without a visitor's
  action, and **Reload data** in the position of wallet-api's constant `sparkRefresh`: with it wallet-api takes the
  comparison as a new one, after the one before has ended, and the wallet says **Data reloaded.** once that has ended,
  without it the wallet says so after its reload and never asks for one (case 18, which skips in neither position; with
  the constant and the live events the page never sets the desk's timed reads of 15 and 60 seconds while the payment
  arrives, and no read of the Spark wallet failed, whose repeat a timer starts, so an event showed it, on a desk with the
  asset list the one of the portfolio); and the refusal
  of an expired invoice and of an LNURL over plain http. It does not prove: how long the payment of case 18 took from
  wallet-api to the screen nor, against a wallet-api without the constant, that anything but a timed read showed it,
  real Spark leaves, leaf swaps and FROST
  signing rounds, the cryptographic check of the device's transfer signature (the simulator checks its shape only), an
  invoice of a wallet's own Lightning address, a
  real Lightning network or service provider, Breez, mainnet, nor how the app ends when a real third-party server's
  CORS refuses the device's request (Chromium applies no CORS check to the answer of a route, so that case is not
  here; `src/__tests__/passkey-spark-device-lnurl.test.tsx` covers the sentence). A DFX payment link (OpenCryptoPay)
  scanned from the camera follows wallet-api's feature `openCryptoPay`: while it is off, wallet-api's destination check
  refuses it and nothing is looked up or created; while it is on, the link opens the OpenCryptoPay view, which ends
  without an offer for the link of that case, and nothing is signed. The pair runs as `loc`, which lists no DFX host of its own, so `compose.yml` names the DFX API of DEV as a local
  origin (`LNURL_LOCAL_ORIGINS`); that a deployed wallet-api lists its own host is wallet-api's own unit test. A DFX payment link
  paid over Lightning is not here: the DFX API of the harness issues no Lightning invoice for a payment link (that needs a change of the private DFX API for its local environment); the lookup view of a paid
  link is covered by `src/__tests__/passkey-spark-lookup.test.tsx` and `passkey-spark-merchant.test.tsx` only.
  Case 11 proves that the payment of an invoice with an amount starts by itself once the destination check has answered,
  and that nothing is created or shown before; that wallet-api closes it unsigned when it is left while preparing or at
  the offer; that a payment which failed and was started again with **Try again** is closed the same way when it is left,
  or never created when it is left while the page still shows the failed one; and that the same invoice, scanned again
  while that close is still on its way, is paid by a send of its own; and that an unsigned payment whose close
  never arrived, which the next scan of its invoice goes on with, is closed unsigned when its offer is left, after which
  the same invoice is paid by a new send. It holds the device's own requests in the browser
  for that (the check, the reads of the send, then its refusal) and lets them go on unchanged; for the failed payment the
  browser drops the requests that create it, for the one that stays open the first requests that close it. Case 13 leaves and pays again with an e-mail account, whose wallet password
  confirms while `transactionPasskeyConfirmation` is on (while `passwordWallet` of the app or `emailPasswordLogin` is off
  it proves that the sign-in offers no e-mail account), and case 15 with a password wallet, whose passkey without PRF
  confirms while `transactionPasskeyConfirmation` is on (while `passwordWallet` is off it proves that such a passkey holds
  no wallet). While `transactionPasskeyConfirmation` is off the click alone sends in both, and a green run proves neither
  confirmation. Case 14 pays BIP-21 codes without a Bitcoin address, prepared without Continue: an invoice with its own
  amount, one without, and a Spark address. Case 16 pastes an invoice from the browser's clipboard and enters it by hand:
  each is prepared once its held check has answered, not before, and closed unsigned when it is left. A new scan while the left payment is still being prepared is not here
  (`src/__tests__/passkey-spark-send-back.test.tsx`), nor a check that answers with another destination than the scanned
  one, after which nothing is prepared (`src/__tests__/passkey-spark-send.test.tsx`). Case 12, the position of a wallet
  package without `cancelSend` (DFXswiss/packages#441), is skipped: the app pins one that has it, as the constant
  `CANCEL_SEND` of the spec states. With the wrong value of the constant case 12 or cases 11 and 13 to 16 fail.
  Cases 9 and 10 also open the QR code's `/pl` link in a second page, as a phone camera does, with the stand-in of the
  Lightning wallet of `e2e-stack/specs/pl-lightning-address.spec.ts` (the entry after the next).
  Cases 19 and 20 open a wallet in the look without glass through the rewriting named above (`serveWithoutGlass`), for the
  form of the faucet's invoices, and abort its `GET /v1/wallet/history`, as a merged history the browser cannot reach:
  only then does the desk list the Lightning payments by themselves. Once the wallet holds 21 payments the page is loaded
  again, as the session that saw them arrive would answer the next page from its memory. The requests of
  `GET /v1/wallet/spark/payments` that a new invoice starts are held back until the visitor clicked **Show more**, and those of the next page until another
  invoice started a further read. A green run proves that this click is kept, asks for the next page only after that read,
  that the page is asked for again once the further read overtook it, and that the 21st payment from the real wallet-api
  shows; it does not prove the list in the glass design, nor a page that answers while events keep the list reading
  without a gap. Case 20 ends after the sign-in screen while
  `passwordWallet` or `emailPasswordLogin` is off: it then proves only that the build offers no e-mail account.
- **`e2e-stack/specs/passkey-open-crypto-pay.spec.ts`: a payment link in the DFX Web Wallet, whose paying cases wait for
  a method the harness offers.** The cases scan a pending payment of a payment link of the harness's DFX API from the
  camera; the account, the link and the payment are planted (`createUser`, `createPaymentLink`), everything after the
  scan is the app's, wallet-api's and the DFX API's own. No case switches `openCryptoPay`: its position is fixed in
  wallet-api's code, on in DEV's profile and off in STG's, and each case follows and records what it finds. A green run
  proves today: with the feature on, wallet-api reads the link at the DFX API, finds no method the wallet serves, keeps
  that result, and the page says that the link has no way to pay, without a new offer and without a payment; with it
  off, wallet-api refuses the routes, the scanned link opens no OpenCryptoPay view and asks for no payment, and a
  scanned Bitcoin address is paid on the regtest chain as before. One value is replaced on the way: the DFX API of the
  harness runs as `loc` and names itself `http://localhost:3000` in the callback of a link, where the deployed one names
  `https://dev.api.dfx.swiss`; for the DEV build `tls-edge` writes the deployed name into those answers
  (`e2e-stack/images/tls-edge/nginx.conf`), so a green run does not prove which name the deployed DFX API writes. It does
  not prove the offer with merchant, amount,
  time left and methods, nor a payment by either method, nor the payment opened again from its transaction (case 4) or
  its bitcoin taken back (case 5): case 1 asserts the offer and cases 2 to 5 pay only once the services offer a method,
  and until then cases 2 to 5 are skipped with that reason. Case 5 then makes the regtest node refuse the transaction and
  moves the time of its hand-over back by SQL, so it does not prove the hour wallet-api waits. The DFX API's `loc`
  environment offers a payment link neither Bitcoin (no fee for it on `loc`) nor Lightning (no payout over Lightning and no stand-in
  for the wallet that issues the invoice), and wallet-api serves the Bitcoin method on mainnet only, not on
  BitcoinRegtest; the head of the spec names the files. Once case 2 runs, it proves the payment as far as the Spark
  simulator, which settles an invoice inside its own ledger: that the DFX API sees the invoice paid and completes the
  payment stays unproven. Until then the offer, both payments and their endings are covered by
  `src/__tests__/passkey-open-crypto-pay*.test.*` and the pictures of `e2e/passkey-wallet-states.spec.ts`, whose
  wallet-api is a stand-in.
- **`e2e-stack/specs/pl-lightning-address.spec.ts`: `/pl` with the Lightning address of a DFX Web Wallet, the
  Lightning wallet of the device a stand-in.** The cases open `/pl?lightning=` on the DEV and the STG build of the
  harness, served on http://localhost (`ensureLocalBuildPage`), with the LNURL of
  `https://dev.dfx.swiss/.well-known/lnurlp/0123456789abcdef` and of variants of it; the address is one a wallet could
  hold, not a registered one, because the page asks nothing about it. The only replacement is the Lightning wallet the
  device would open: `window.open` records the `lightning:` URI the button hands to the browser
  (`fixtures/lightning-address-page.ts`, `recordOpenedUris`), and a host outside the stack keeps the empty answer of
  the `page` fixture. A green run proves, through the real build: the page shows the address with Open in a Lightning
  wallet and Copy address, hands over the `lightning:` URI of the LNURL, puts the plain address on the clipboard,
  sends no request to the address domain and no payment-link load, keeps a payment link stored in the session as it
  was without showing it, and ends every other host, look-alike, subdomain, http, port, credentials, query, wrong path,
  bad name, the production domain on DEV, and the link on the STG build (no address domain) in "Invalid payment link"
  without a request to that host. It does not prove that a real Lightning wallet app opens the `lightning:` URI or pays
  the address, nor the page on a PRD build (the harness serves no PRD build; the domain `dfx.swiss` of PRD is covered by
  `src/__tests__/lightning-address-link.test.ts` and `payment-link-lightning-address.context.test.tsx` only).
- **`e2e-stack/specs/passkey-transaction-confirmation.spec.ts`: the passkey confirmation against the harness's
  wallet-api.** The cases run against the harness's wallet-api of DEV's profile and skip, with the reason, unless they
  find `transactionPasskeyConfirmation` on; the last case runs on STG's profile, in a build of the test switch set only,
  and follows the position of the feature it finds there. What they replace or plant: the
  authenticator's answers (`setUserVerified(false)`, `WebAuthn.setUserVerified`: the browser refuses the ceremony, as
  when a person closes the prompt; `setBadUserVerification(true)`, `WebAuthn.setResponseOverrideBits` with `isBadUV`:
  the assertion comes without the user-verified flag, which wallet-api refuses); the page's own signed submit,
  rewritten on its way (`changeNextSubmit`: the confirmation left out, replaced by the used confirmation of an earlier
  payment or by the confirmation of another account, which `captureConfirmation` takes from that account's submit and
  stops before it reaches wallet-api); one SQL write into wallet-api's database, `UPDATE passkey_challenge SET
expires_at = now() - interval '1 second'` of the challenge the submit carries, before the submit arrives; answers lost
  after wallet-api received them (every submit while the case says so is sent by the test process with `route.fetch`
  to front-api-dev in the sandbox network, the address tls-edge passes `dev.api.dfx.swiss` to, because only the
  browser resolves the hosted names: `hostedApiUrl` and `hostedApiHeaders` of `e2e-stack/specs/fixtures/hosted-wallet.ts`;
  then `route.abort('failed')`); and wallet-link cut at the moment of the signed submit (`whileSubmitUnreachable`). A
  cancellation opens from the payment's row of the History, as in `passkey-cancel.spec.ts`. The sale plants what
  `passkey-wallet.spec.ts` plants for it (a BitcoinRegtest deposit, KYC level 50, personal data, the mail a sell quote
  needs, a limit and an IBAN).
  A green run proves the screens and wallet-api's outbox, prepared payments and challenges for these cases; it does
  not prove a real person's passkey prompt or an authenticator that clears the flag by itself, a confirmation stolen
  by a script running in the page rather than a rewritten request, a challenge that expired by time, a network that
  loses an answer at another moment than after wallet-api stored the payment, or a sale to a real DFX deposit address.
  The virtual authenticator (probe `e2e-stack/scripts/probe-virtual-authenticator.mjs`, run in the harness's image
  `mcr.microsoft.com/playwright:v1.56.0-noble` on 2026-12-15, Chromium 141.0.7390.37, 11 of 11 steps as recorded): an
  answer without the user-verified flag (`isBadUV`) leaves the next ceremonies working; after one ceremony the browser
  refused because the user was not verified, the same authenticator refuses every later ceremony with
  `NotAllowedError`, also after `setUserVerified(true)` and a reload; a passkey moved to a fresh authenticator
  (`getCredentials`, `addCredential`) runs ceremonies again but answers another PRF output; a new browser context with an
  authenticator of its own runs them. So a cancelled ceremony is the last ceremony of its case (`CANCELLED_LAST` in the
  spec), each in a case of its own after the payments it does not stop, and no passkey is moved; a green run does not
  prove that a person who closed the prompt once can confirm the next payment in the same browser.
- **Isolated wallet-api network profiles: a rebuilt wallet-api with changed `loc.ts` network booleans.**
  The cases "Isolated wallet-api network profile" of `e2e-stack/specs/passkey-wallet-networks.spec.ts` (zero networks,
  Waystone as the only network, and Bitcoin with Lightning alone or with Spark alone) run only through
  `e2e-stack/scripts/test-wallet-network-profiles.sh`, never in a run of `scripts/test-runs/runs.json`: the spec defines them only
  while `E2E_WALLET_NETWORK_PROFILE` is set. The script builds a disposable wallet-api image from the given wallet-api
  revision in which only the `walletNetworks` booleans of `src/config/environments/loc.ts` are rewritten (all false,
  only `Waystone` true, `Bitcoin` and `Lightning` true, or `Bitcoin` and `Spark` true), and runs it as
  `wallet-api-dev-waystone` behind the real front-api, wallet-link-dev and DEV's database, with the hosted DEV build
  of the app; nothing of the config is stubbed, and the case reads `networks` from the answer the app loads. The
  Lightning and Spark profiles use the one Spark session on the Spark simulator of `wallet-sync-dev` ("Spark in DEV" of
  `e2e-stack/README.md`): the receive of the offered network only, the refusal of a scanned destination of the other
  network with nothing prepared (wallet-api's destination check refuses it first; the app's own gate of the same rule
  is proved by Jest in `src/__tests__/passkey-desk.test.tsx`), and the opening of a scanned destination of the offered
  network, not confirmed. A second case changes the switches between the start and the take-up of one payment: the
  wallet prepares a send of the network the profile switches off on the regular wallet-api in DEV (both networks
  offered), sees it offered for take-up, and after the hand-over to the profile's wallet-api (same database, same
  simulator) the reloaded wallet no longer offers it and sends no request for it, and the send stays unsigned. A
  green run does not prove that any shipped wallet-api profile (`dev`, `stg`, `prd`) serves those values, nor any other
  combination of networks, nor Breez, a real Lightning network or a payment. It also does not prove the app's own gate
  for a list of unfinished payments read before the switch changed: after the change wallet-api itself no longer lists
  such a send (it filters its list by the send's stored network), so a fresh read never reaches that gate; Jest proves
  it (`src/__tests__/passkey-spark-open.test.tsx`, `src/__tests__/passkey-spark-send.test.tsx`).
- **`e2e-stack/specs/passkey-wallet.spec.ts`: pull to reload in the installed app.**
  The case emulates an installed app in Chromium with standalone display mode and a finger with touch events.
  A green run does not prove that the gesture works in an app installed on the home screen of a real phone.
- **wallet-api in the harness: a regtest chain, a price mock, a link switch and a virtual authenticator.**
  `e2e-stack/specs/passkey-wallet.spec.ts` runs the DFX Web Wallet against DFXswiss/wallet-api at the current head of
  the branch the run was started for (or the override given for wallet-api), behind the real front-api, with its own Postgres, its real migration chain and its sync service.
  What is replaced: the Bitcoin network is a local regtest chain (bitcoind and electrs; the tests pay the wallet
  from a funding wallet and mine blocks), the price source is `e2e-stack/images/price-mock` with fixed BTC
  prices, front-api reaches wallet-api through `e2e-stack/images/wallet-link`, and the device is a Chromium virtual authenticator with PRF.
  A green run does not prove Bitcoin mainnet or testnet4, real fee estimates (regtest has none, wallet-api
  answers its fallback rates), the CoinGecko or pricing-proxy answers beyond the shapes the mock serves, or a real phone or laptop passkey provider (iCloud Keychain, Google Password Manager,
  Windows Hello). Spark, Lightning, EVM, LNURL and ENS stay switched off in wallet-api's `loc` environment, as in
  STG and PRD, so a green run of these cases proves none of them.
  With `walletGlassDesign` on, "the desk opens the Bitcoin pages and the bank pages it offers" in
  `e2e-stack/specs/passkey-wallet.spec.ts` signs in to DFX once against the harness services on the second Sell attempt
  with the wallet address, and Buy reuses that session while it still belongs to the wallet.
  It runs with PRF and, when the app and the local wallet-api both enable `passwordWallet`, with a
  password. On the first Sell attempt, Playwright's `page.route` aborts `**/v1/auth/signMessage*` with
  `connectionfailed`. The case checks "DFX could not be reached" on the choice page, removes the route and retries.
  Sell and Buy then open on the wallet's pages with `walletTradePages` on or the app's pages with it off.
  The case proves recovery from a lost connection. It does not prove a refusal by the DFX API or a completed trade.
  The case with a failing price source
  deletes EUR price points from wallet-api's database, so that the sync service asks the source for the series; it
  does not prove how a series comes to lack points. The wallet-api outage case switches wallet-link
  to a refused connection, so front-api answers 503; it does not prove a slow or half-answering wallet-api. The
  case with a submission that got no answer switches wallet-link off the same way at the moment the page sends its
  signed submit (`whileSubmitUnreachable` of `e2e-stack/specs/fixtures/wallet-api.ts`): the prepare and, while the
  harness's wallet-api has `transactionPasskeyConfirmation` on, the begin of the passkey confirmation still reach
  wallet-api, the submit and its retries meet front-api's 503, so the outcome is unknown; it does not prove a
  submission that reached wallet-api and only lost its answer, or a cut at another moment of the payment. The
  receive-index case uses up the account's real budget of account requests (it sends the wallet's own account
  request again until wallet-api answers 429 `AccountRateLimited`) before it logs in; a green run reaches
  «The receive address is not known yet» only through that refused account request, and does not prove the
  screen for an account answer without `receiveIndex` or while the account is still syncing (`complete: false`).
  The double-spend case spends the wallet's coins from the node with the wallet's own key (`tprv` from its recovery
  words, in a descriptor wallet of the node) between **Check the payment** and **Confirm and send**, and mines the
  spend; it proves that a refusal after signing (`BroadcastRejected`) shows as **Payment sent, outcome open** without
  **Try again** or a new payment, and the same words in the history row and on the transaction page of a payment that
  is only in wallet-api's outbox, not another reason of the node.
  The `/sell/info` case holds the submit of the signed payment, spends the coin the same way and mines the spend, lets
  wallet-api answer and loses that answer on the way to the page; it proves that the page follows wallet-api's row of
  the prepared transaction to **Sale sent, outcome open** without a success and without a new payment. It does not
  prove whether that row reached the page by an event or by the first read, and no cancellation of that payment (Jest:
  `sell-info-screen`, `sell-screen-cleared-amount`, `sell-shared`, `sell-completion`).
  A green run does not prove the row **Being sent** or a prepare refused with `PaymentUnresolved` while a payment is
  queued: the sync service's broadcaster runs every 5 seconds and the harness has no switch for its node access, so
  a check would race the job. It does not prove a payment wallet-api calls `failed`, which wallet-api reaches only after
  24 hours of tries, or a `submit-refused` that offers **Try again** (a retryable refusal of the submit). The bank sale
  from the DFX Web Wallet is not exercised at all (see above): the stack's API offers no Bitcoin sale on regtest, so
  neither is its refusal while a payment of the wallet is in flight. Jest (`passkey-outgoing`, `passkey-tx-detail`,
  `passkey-transfer`, `passkey-submit`, `passkey-payment`) and the visual gate's fixtures cover these from wallet-api's
  documented answers. Cancel payment (switch `walletBitcoinCancel`) runs in `e2e-stack/specs/passkey-cancel.spec.ts` on
  the DEV build against wallet-api in DEV, the one wallet-api of the harness with `bitcoinCancel` on, always from the
  payment's transaction page (the home screen offers none; the payment's history row opens it): the replacement
  replaces the payment in the mempool and in a block, Keep payment releases the prepared cancellation, a cancellation
  whose submit got no answer (wallet-api cut off behind front-api at the moment of the signed submit,
  `whileSubmitUnreachable`) is submitted again with Try again and queued once,
  and a confirmed payment is cancelled no more. The race of a payment mined before its queued replacement is wallet-api's regtest test
  (`bitcoin-cancel.regtest-spec.ts`); its screen is in the visual gate. Speed up (wallet-api's switch
  `bitcoinSpeedUp` of DFXswiss/wallet-api#172, on in its `dev` environment; the app has no switch of its own and
  follows `features.bitcoinSpeedUp` of `GET /v1/wallet/config`) runs in
  `e2e-stack/specs/passkey-speed-up.spec.ts`, `passkey-speed-up-races.spec.ts`, `passkey-speed-up-incoming.spec.ts`,
  `passkey-speed-up-history.spec.ts` and `passkey-speed-up-switch.spec.ts` on the isolated loc build of DEV's profile
  (`frontend-locdev`, BitcoinRegtest) against wallet-api of DEV's profile (`wallet-api-locdev`; the DEV build itself runs
  Bitcoin mainnet, `e2e-stack/README.md`, "No hosted Regtest"),
  each case for a PRF and a password wallet, with the helpers of `e2e-stack/specs/fixtures/mempool.ts` (a slow payment
  at a chosen rate, the mempool entry and the rate paid, `prioritisetransaction` to make the node refuse a replacement
  or keep a payment out of a block, the sender's `bumpfee`, a long unconfirmed chain) and the shared steps of
  `fixtures/speed-up.ts`. Bitcoin Core 31.3 of the harness has a cluster limit (64 transactions, 101 000 vB) and no
  25-ancestor limit, and full replace-by-fee is on; wallet-api and the device bound a spend by 24 unconfirmed
  ancestors, so the chain case meets their bound, not the node's. wallet-api's code decides the chain case: its chain
  sync stores only transactions of watched addresses, so every link of the chain pays the wallet a little (`each` of
  `buildUnconfirmedChain`) and wallet-api knows the incoming transaction and its 24 ancestors (`mempoolAncestors`);
  `packageFeeDeficit` then refuses 25 + 1 > `MAX_ANCESTOR_COUNT` (25) with TooManyUnconfirmedAncestors. A chain whose
  earlier links do not pay the wallet is answered 422 AncestryUnknown before any plan (its own case and sentence).
  The node answers `getrawtransaction` only for a transaction in its mempool (no `-txindex`, no wallet named), so the
  cases read the inputs of a payment before it is replaced (`spentOutpoints`). Limits: the race of a payment mined while its
  speed-up is still queued in wallet-api's outbox needs a stopped sync service, which the harness cannot do per test
  (its screen «Confirmed, without the speed-up» is in the visual gate, and the case of a node that refuses the
  replacement reaches the same state); the off position of wallet-api's switch runs on STG's profile
  (`passkey-speed-up-switch.spec.ts`: the isolated loc build of STG's profile, `frontend-locstg`, against
  `wallet-api-locstg` with the switches of `wallet-api-stg`, where wallet-api `develop` has it off, with BitcoinRegtest
  and its own sync service, `dfxHistory` on and `opaqueHistoryIds` off; declared only for the test switch set, merged
  history on, because a build of another set refuses BitcoinRegtest there: a real unconfirmed outgoing payment's row and Bitcoin page, also after a reload
  and a link that name a speed-up, and a real unconfirmed incoming one's two pages, the merged history's own entry page
  its pending entry opens («Received», with the switch off nothing is handed to the Bitcoin page) and the Bitcoin page
  its txid route falls back to («Received Bitcoin»), show no Speed up, no reason and nothing of a speed-up, nothing is
  stored, and no request goes to the speed-up routes), while an absent switch, a config not read yet and a failed read are Jest
  only (`passkey-speed-up.test.tsx`, `passkey-speed-up-state.test.ts`, `passkey-outgoing.test.tsx`,
  `passkey-desk.test.tsx`); the visual states
  answer `GET /v1/wallet/config` with it on (`DESK_CONFIG` of `e2e/helpers/passkey-wallet.ts`). The receipt and both
  CoinTracking exports of a sped-up payment (one entry, one `Withdrawal` under the txid of the version in the block whose
  `sellAmount` is the amount plus the fee really paid, as wallet-api's `outflow()` books a `send`, and whose `fee` is that
  fee) and of a child (one `Other Fee` whose `sellAmount` is its fee, without a fee column, next to the `Deposit` of the
  incoming amount without a fee), compared in satoshis, with each receipt read (`fixtures/pdf-text.ts`: the txid of the
  version in the block and none of the replaced ones, the amount, the fee really paid and the net change; for a child a
  transfer between own addresses that costs its fee), run in
  `passkey-speed-up-history.spec.ts` against wallet-api of DEV's profile, whose `dfxHistory`, `businessReceipts` and
  `chainReceipts` are on; its merged history holds the wallet's own chain transactions without any DFX transaction. A
  run needs wallet-api at DFXswiss/wallet-api#172 and an app build with the released packages of DFXswiss/packages#350
  (the versions `package.json` of `develop` pins). `e2e-stack/specs/passkey-unconfirmed-forward.spec.ts` sends an unconfirmed incoming amount
  on without a speed-up (the payment's own package fee, `includeUnconfirmed`) on the same build against the same
  wallet-api. The history, the receipt and both exports are also checked after a payment sped up twice in a row (one
  entry and one `Withdrawal` under the second version, no row of the payment or the first one) and after a speed-up
  that added a further input (`passkey-speed-up-history.spec.ts`); a payment cancelled first offers no speed-up while the
  cancellation waits and after it is in a block, when the payment reads cancelled; and a payment whose change a second
  payment of the same wallet spends (the app prepares with `includeUnconfirmed`) shows wallet-api's
  `PaymentSpentOnward` sentence instead of Speed up (`passkey-speed-up.spec.ts`). A sale sped up reads as the sale on
  its page, in its review and in the history while the faster version waits and once it is in a block, and wallet-api
  carries the sale over to the faster version (`passkey-speed-up.spec.ts`, "speed up a sale"); the sale itself is
  planted in wallet-api's outbox (`btc_outgoing_transaction.sale`, as the Sell page names it at prepare), because the
  Sell page needs the DFX API's sell flow (`passkey-wallet.spec.ts`), which the speed-up specs do not drive; every state of a sale's speed-up is in Jest (`passkey-speed-up.test.tsx`) and one in the visual gate
  (`tx-sped-up-sale`). Desk lookups expand the history
  (the line «History» with `walletGlassDesign`, «Show more» without it, then the next pages) before they look for a row,
  since the desk folds it away or shows only a preview of five entries. Jest only, with
  the reason: `PaymentSpentOnward` for a payment on the change that is only prepared (one tab holds the wallet, and
  leaving Send releases its prepare, so no page can show the payment while the prepare lives); `ParentIsOutgoingPayment`
  (it needs a transfer of the wallet to itself older than the account answer's window, which a test cannot age);
  `OutputNotSpendable` (it needs wallet-api to store the transaction before its unspent outputs, a moment of its sync
  service that a test cannot hold); `PsbtTooLarge` (it needs more coins than the input budget of a PSBT, hundreds of
  funding payments); `PaymentNotReplaceable` (the app never sets `rbf` on a prepare, so wallet-api's default signals BIP
  125 on every payment it sends); and the limit of 25 versions of a payment (`MAX_PAYMENT_VERSIONS`: 26 signed speed-ups
  exceed the time of a case). A reorganisation of the chain is covered nowhere: the page has no state of its own for it
  (it shows what wallet-api answers after it), and `invalidateblock` on the shared regtest node would undo the blocks of
  every other spec. Further limits of these specs: a reload and going offline are covered only while the review is open; no
  rate below wallet-api's bound of 0.1 sat/vB is typed (the field refuses it like any rate outside the bounds); no
  full-stack case has a faster version or a child that wallet-api could not send (`failed`, «could not be sent»; Jest
  covers it). The speed-up specs and `passkey-unconfirmed-forward.spec.ts` ran outside CI during DFXswiss/app#2030
  (the last run on an earlier state of that pull request), in a work VM with every service of the harness they use (wallet-api `develop` in DEV with its sync service,
  bitcoind, electrs, front-api, the DEV build, tls-edge) and a stand-in for the DFX API that answered only what
  front-api's health and the app's start need (`/version`, the public lists, the languages and currencies); they have
  not run in the harness with the DFX API. Those runs showed what the cases hold for: the suggested fast rate in the
  harness follows the node's estimate, which moves between the 1 sat/vB of the cases' own payments and the 20 sat/vB of
  the funding wallet's payments (`-fallbackfee=0.0002`), so a send that must leave little change keeps room for 20
  sat/vB, and an incoming review may open without figures when the suggested rate is not above the parent's (the cases
  then apply their own rate); the first prepare of a speed-up after
  the page opened can answer 409 AccountSyncPending (wallet-api starts watching the addresses the app sends on that
  request); the review asks nothing again by itself (retries belong in wallet-api), it shows wallet-api's sentence
  above the kept rate field, and `clickSpeedUp` applies again only on a wait sentence, after the sync service read the
  requested addresses and the chain tip, at most 5 times as Send's `preparedReview`, fails with the review's text on any
  other sentence, and asserts that no wait sentence ends a review; wallet-api allows 10 prepares per account and minute
  (`PREPARE_REQUESTS_PER_WINDOW`, shared by send, cancel and both speed-up routes), so the steps wait for room in that
  window (`paceForPrepares`); and the send review's fee carries its value in CHF next to the sats. It also confirmed
  `prioritisetransaction` (a refused replacement, a payment kept out of a block), the 503 of front-api classed
  `submit-unknown` (Try again submits the same speed-up once), the cancellation after a speed-up by `currentTxid`, and
  the merged-history entries and CoinTracking export rows as the specs asserted them then. Never run, because
  they came after that run (on `e6c610d`): the move of every case to the isolated loc builds (DFXswiss/app#2315: the
  DEV and STG builds now run Bitcoin mainnet), the reads of the receipts' contents, the off
  position of the switch on STG's profile and the pages its build opens, later corrections of the specs, the row
  reasons, the `ParentFeeSufficient` case and its fixture, the sentence locators derived from the texts, the ancestry
  case and the chain case that hold under both wallet-api contracts, the `ParentReplaced` sentence the sender case
  asserts, what `clickSpeedUp` waits for when the review opens (the rate field alone), the removal of unused fixture code,
  the sender case's second outcome (a live read that no longer lists the parent closes the review), and any case against
  wallet-api develop since DFXswiss/wallet-api#204 (merged on 2026-12-23). A reload that keeps the wallet (switch
  `walletReload`) runs in
  `e2e-stack/specs/passkey-reload.spec.ts` on the DEV build against wallet-api in DEV. Each reload case of a PRF wallet
  there follows the app switch `walletReload` and wallet-api's feature `sessionReloadSecret` as that wallet-api's
  `GET /v1/wallet/config` names it, records each of them and never skips: while both are on it runs the reload, while
  one is off it proves that a reload keeps nothing (no kept entry, wallet-api's 403 `WalletFeatureDisabled` on
  `POST /v1/wallet/session/reload-secret` while the feature is off, only the login form after the reload). Its two
  offline-view cases also follow and record the app switch `walletOfflineView`: while it is off and the reload keeps
  the wallet, they prove that no display copy is kept and that a reload while wallet-api cannot be reached shows no
  offline view, only the login form; they do not read the reload entry, which the reload keeps. Its first case checks only that this wallet-api names the
  feature and follows it on that route, in either position, and the password wallet case, which needs no reload
  secret, follows `passwordWallet` and `walletReload`. The case of `e2e-stack/specs/passkey-wallet.spec.ts` on the loc
  build follows `walletReload` and the loc wallet-api's `sessionReloadSecret` the same way: while both are on, wallet-api
  hands out the secret and a reload keeps the wallet without a passkey sign-in; while one is off, nothing of the words is
  kept and a reload asks for the passkey again. The DEV case of a session wallet-api ended sets `expires_at` of that
  session's row to now instead of waiting 12 hours, and so does the case of a password wallet kept unlocked in
  `e2e-stack/specs/passkey-reload-pages.spec.ts`; neither proves the end of the token's own `exp`, which only the
  app's unit tests cover. They read the kept entry through the page, so a green run does not prove what a copy of a
  real browser profile on disk holds; that the browser's key alone does not open the words is a unit test of
  `passkey-reload.ts` with real WebCrypto. A reload while wallet-api cannot be reached (the link cut: the entry stays,
  the offline view or Log in shows) and the reload of a password wallet that opens, kept unlocked or not, run in
  `passkey-reload-pages.spec.ts`; a reload while wallet-api answers too slowly (Log in after `RESTORE_CHECK_MS`) is
  covered only by the unit tests of `passkey-reload.ts` and `connect-passkey.tsx` (DFXswiss/app#2108). The idle limit
  of a reload (SEC-260) runs in `passkey-reload.spec.ts` in four DEV cases: the app alone jumps the page clock 15
  minutes past the last activity it wrote (paused, so the open wallet's idle lock does not lock it first) instead of
  waiting, after a reload under the same clock within the limit kept the wallet, so the Log in comes from the idle
  limit and not from an opening (switch `walletPasskeyOnOpen`; the clock is installed with the real navigation timing
  kept, `installClock` of `e2e-stack/specs/fixtures/passkey-open.ts`, as in the activity case); wallet-api alone, for a
  PRF wallet and for a password wallet kept unlocked, starts from the session's
  `last_used_at` set 16 minutes back in its database instead of waiting; and activity within the limit sets it 14
  minutes back, sends the signal of a key and moves it 2 more minutes back. A green run therefore does not prove the
  15 minutes of a real clock, the stored time's lag of up to 30 seconds or the start timer of a second tab (the unit
  tests of `passkey-reload.ts` cover those).
  The DEV case also opens a new tab while the first one holds the wallet and checks the other-tab view (one tab,
  M-07); the reloads of these specs pass only because the restore asks for the tab claim again for about 3 seconds
  (`RESTORE_CLAIM_TRIES`, `RESTORE_CLAIM_WAIT_MS`) until the page before the reload gave its Web Lock back. How long a
  real browser takes for that is not proven; Jest covers the retries with shortened waits.
  Every opening that asks for the passkey (switch `walletPasskeyOnOpen`) runs in `e2e-stack/specs/passkey-open.spec.ts`
  on the same DEV build, for a PRF wallet and a password wallet: a reload of the open tab, a reload whose token check
  is answered with 500 (the reload proof spent: the sign-in, also after an in-app return to the wallet), a closed and reopened tab, a
  new tab (also one whose holding tab is closed before Use here, which ends that tab's session), a reopened browser
  with its profile, the installed app started again, a link into the wallet, Back from
  another site (also out of the back/forward cache, in `e2e-stack/specs/passkey-open-bfcache.spec.ts`), the idle lock, the switch off, and an opening while wallet-api
  cannot be reached (front-api answers 503, and the installed app started offline from the app-shell worker): the
  sign-in only, no offline view, the kept entry and its display copy gone from IndexedDB, and the sign-out of the
  session sent again once the browser is online or a sign-in on the page shows that wallet-api answers. It also runs an
  e-mail account (wallet-api feature `emailPasswordLogin`) kept unlocked, without an authenticator: a reload of the open
  tab keeps the wallet, and a closed and reopened tab shows "Use e-mail and password", opens nothing before the e-mail
  login with the password and asks for no passkey, with the entry gone from IndexedDB and its session ended on wallet-api.
  `e2e-stack/specs/passkey-send-scan.spec.ts` sends a payment to a recipient read from a QR code. The camera is
  Chromium's fake camera playing a video of the QR code of a fixed regtest address
  (`e2e-stack/specs/fixtures/qr-camera.ts`), and the page loses `BarcodeDetector` before it loads, so it reads the
  frames with its own decoder as Safari, Firefox and Chrome on Windows and Linux do. A green run does not prove how a
  real camera or lens reads a code, nor the native `BarcodeDetector` of Chromium on Android, ChromeOS and macOS.
  `e2e-stack/specs/passkey-wallets.spec.ts` runs the further wallets (switch `walletManagement`) the same way, but on
  the isolated loc build of DEV's profile (`frontend-locdev`) against wallet-api in its `dev` environment, because
  wallet-api's `loc` environment keeps `walletManagement` off and has no switch to turn it on; its first case checks
  that the switch is on. The keys and addresses the visitor brings are made in the test. The QR scan of Add wallet runs
  in `e2e-stack/specs/passkey-wallets-scan.spec.ts`, a file of its own because only a whole file can start its browser
  with Chromium's fake camera, which plays a video of the QR code of a key made in the test
  (`e2e-stack/specs/fixtures/qr-camera.ts`), so a green run does not prove how a real camera or lens reads a code. It
  does not prove spending from a private-key wallet either, which the app does not offer yet.
  `e2e-stack/specs/passkey-wallets-recognition.spec.ts` runs the recognition of Add wallet the same way (DEV build,
  wallet-api in `dev`, `e2e-stack/specs/fixtures/further-wallets.ts`), in a browser without a camera (the page answers
  that it has none, so the visitor pastes or types): addresses, a private key, recovery words, an output descriptor (its
  BIP-380 checksum computed in the test) and an extended public key without its script type, with wallet-api's list of
  script types and its pick of the one used script type after a payment of the regtest chain, and a password account (a
  passkey without PRF of the same virtual authenticator, its password set in the page) that adds a private key. A green
  run does not prove a recognition read from a camera other than the scan case above, a multisig descriptor or a
  CompactSeedQR, which the page refuses on the device, nor wallet-api's pick while its sync service still checks the
  key.
  `e2e-stack/specs/passkey-custom-fee.spec.ts` (switch `walletCustomFee`) runs the same way on the DEV build, because wallet-api's `loc` environment keeps
  `customFeeRate` off and has no switch to turn it on; it fails when wallet-api in DEV names no bounds. Regtest has no
  fee estimates, so wallet-api's rates and with them its bounds are its fallback rates, and the case picks a rate
  inside the bounds that no preset has. A green run proves the bounds, the app's refusal at the field of a rate above
  them, and a payment prepared, sent and confirmed at the custom rate (the outbox fee equals the prepared fee and
  the mempool entry pays that rate on its virtual size). It does not prove the bounds from real fee estimates of
  mainnet or testnet4, the refusal of a rate below wallet-api's minimum of 0.1 sat/vB, or the loc app, and it proves
  wallet-api with the switches of its `dev` environment.
  `e2e-stack/specs/passkey-fiat-values.spec.ts` (switch `walletFiatValues`) runs the same way on the DEV build, because
  wallet-api's `loc` environment keeps `fiatValues` off and has no switch to turn it on; it fails when the value route
  answers anything but 200 after the sync service's job `price-quotes` succeeded once. The price is the price mock's
  quote (72 514.31 CHF/BTC), stored by that job; nothing is planted. The case types `0.00015` BTC, the unit of
  `walletBtcAmount` in the test switch set. A green run proves the value route's CHF value of those 15000 regtest sats with
  `testValue`, the amount step showing it, `fiat` of prepare for the amount and the fee on «Check the payment», the
  value on «Payment sent», and the payment of 15000 sats in the outbox and the mempool. It does not prove EUR or USD
  (the display currency stays CHF), a stale price (`stale`), the values on mainnet (no `testValue`) or with a real
  price source, the values with a custom fee rate, or the loc app, and it proves wallet-api with the switches of its
  `dev` environment.
  Four further specs run the send flow the same way on the DEV build, each case with a PRF passkey or a passkey without
  PRF (a password account), with `e2e-stack/specs/fixtures/passkey-send-flow.ts`. Each case follows the switches it
  depends on in the switch set of the run (`followAppSwitch`, recorded as the annotation `switch`): it runs its function
  while a switch is on and proves the feature unreachable while it is off (no BTC field or unit chip without
  `walletBtcAmount`, no value and no request to the value route without `walletFiatValues`, no Custom option without
  `walletCustomFee`, no Cancel payment and no request to the cancel route without `walletBitcoinCancel`, the app's
  refusal of a passkey without PRF without `passwordWallet`). It follows the wallet-api features it depends on the same
  way (`walletApiFeatureOn`, recorded as `wallet-api:<name>` from wallet-api's GET /v1/wallet/config): while one is off
  it proves from outside that the feature is unreachable (`fiatValues`: the value route refuses with 403
  `WalletFeatureDisabled` and no value shows; `customFeeRate`: wallet-api answers as before the feature, so the Custom field
  names no bounds, the prepare answer carries no `feeRateLimits`, and a custom rate is prepared at that rate;
  `bitcoinCancel`: the cancel route refuses with 403 `WalletFeatureDisabled` and
  the page offers no Cancel payment; `passwordWallet`: wallet-api refuses the registration with seedProtection
  `password` (POST /v1/wallet/register/finish, 403 `WalletFeatureDisabled`), no wallet is created, and its seed route
  refuses as well). They also follow `transactionPasskeyConfirmation`, the only switch of the app's passkey gate
  (`passkey-transaction-gate.ts`): while it is on, every payment and cancellation is confirmed by a ceremony of the
  virtual authenticator after its review and before the device signs. The positions themselves are those of the switch set of the run in `src/config/features/` and of that config, read at
  run time; a run proves only the branch of the position it met.
  `e2e-stack/specs/passkey-btc-amount.spec.ts` (switch `walletBtcAmount`) proves the switch between BTC and sats on
  the amount step (back to BTC through the display currencies of `walletFiatAmount`, keeping the sats), the review and
  the result in the unit chosen and whole sats in the outbox and at the receiver; that a text with a comma in English
  (the browser is en-US), nine decimals, a sign, an exponent or letters is no amount; an amount below the dust limit
  refused at the amount field in BTC without a prepare; the whole balance without room for the fee as wallet-api's
  refusal in its words; Send everything with no change; that a new prepare releases the one before
  (wallet-api#135); and the comma and the German separator in German.
  `e2e-stack/specs/passkey-fiat-values-cases.spec.ts` proves the values of an amount in sats and their rounding (1 and
  7 sats, more than 21 million BTC, which has none), EUR and USD as display currency on a 390-pixel screen, and a send
  without any stored price: that case deletes `price_quote` of wallet-api in DEV while the price source fails and lets
  the sync service store the prices again. Its values are those wallet-api returns; none is a value the app would have
  to hide. It also lets the stored price age past wallet-api's 60 seconds while the price source fails, so the value
  route and prepare's `fiat` answer `stale: true`, and asserts the mark «Prices are not current.» that the send flow
  shows for such an answer on the amount step's value, on the values of the amount and the fee on «Check the payment»
  and on the value on «Payment sent», and with `walletFiatAmount` below the BTC of an amount typed in CHF in a new send
  (DFXswiss/app#2106; the unit tests are in `src/__tests__/passkey-fiat-value.test.tsx` and
  `src/__tests__/passkey-fiat-amount.test.tsx`).
  `e2e-stack/specs/passkey-contacts.spec.ts` follows `features.contactEvents` of that config: without it no entry, no page and
  no request of the contact book; with it a contact added with an address of the regtest chain, which wallet-api names a
  test network and the page shows with that reason, and with a Spark address, which is chosen, checked by the destination
  route and shown with the name and the whole address on the review of the Spark simulator's payment; then changed and
  deleted, read back from `wallet_contact` and `wallet_contact_address`. A further case pays an address of no contact
  on-chain, saves it with «Save as contact» and sees no offer after the next payment to it. Two cases run one password
  account in two browsers with the synced passkey: a contact saved, changed and deleted in one appears in the other
  without a reload and without a reading on a timer, and after the other was offline; a change and a deletion made from
  a state the other browser replaced (the list of the acting one is held back with `page.route`) are refused with
  `ContactChanged`, the rows of `wallet_contact` stay as the other browser saved them, and no request goes to
  `POST /v1/wallet/contacts/:id/delete`. An on-chain payment to a
  chosen contact is not in it: wallet-api lets an address of the regtest chain be chosen on Testnet only, where the
  wallet sends on Waystone, which the loc build does not have (Jest: `passkey-desk.test.tsx`, `passkey-waystone.test.tsx`).
  `e2e-stack/specs/passkey-custom-fee-cases.spec.ts` proves the bounds named before anything is typed (read
  from the screen, also as the field's description), the lowest and the highest rate of the bounds prepared at them,
  the highest sent and paid at it after the confirmation of a high fee (switch `walletUltraFee`; the case derives the
  expected reasons from the fee and the rates on the screen), the way back from Custom to Fast and Normal with the
  prepared rate of each, a connection that drops on the review (the offline view replaces it, the next prepare
  releases the earlier one), and 429 `PrepareRateLimited` after wallet-api's ten prepares per minute; what the Custom
  field takes (empty, 0, rates in steps of 0.1, finer fractions, signs, letters) is `passkey-custom-fee-entry.spec.ts`.
  `e2e-stack/specs/passkey-cancel-cases.spec.ts` opens Cancel payment on the payment's transaction page, as a visitor
  does, and proves the refund and the new fee of wallet-api's replacement on a 390-pixel screen, the cancellation of a
  payment sent at a custom rate, a password account, a confirmation that arrives while the cancellation is shown (409
  `PaymentConfirmed`, nothing queued), a reload while it is shown, two devices of one password account (the later
  cancellation wins, the earlier one answers 410 `PrepareExpired`, and once its page has read wallet-api again it shows
  «Cancelling…» with no Cancel payment), a payment too small to cancel (422 `CancelNotAffordable`: a confirmed coin of
  450 sats and an unconfirmed incoming one; a first review of a large amount, which only the unconfirmed coin pays, where
  Custom 1 sat/vB is chosen; Back keeps that choice, and the payment of 300 sats is paid by the confirmed coin alone,
  confirmed coins being selected first, with a fee of 150 as its remainder under the dust limit goes to the fee; its
  replacement costs at least the fee plus 0.1 sat/vB of its size, so the refund is under the dust limit at any market
  rate, and the page refuses with nothing replaced) and a cancellation confirmed after more than 10 minutes: a
  wallet-api without a time limit takes it, one that still has it answers 410 `PrepareExpired`, and the page prepares it
  again and sends it only after a new confirmation. For the ended cancellation of two devices it follows
  `transactionPasskeyConfirmation`: on, the begin of the passkey confirmation answers 410 `PrepareExpired` and nothing is
  submitted; off, the wallet package's question before the signature (`POST prepare/:prepareId/check`) gets that answer and
  nothing is submitted, or, where wallet-api does not answer it so (no such route, or busy), the one submit is refused
  with 410 `PrepareExpired`; in every case the page prepares the cancellation again, wallet-api refuses that one, as the payment is being cancelled already, and the ended one stays unsubmitted.
  The ended one of two devices can be the same transaction as the one the
  other device sent (same inputs, output and fee), so there the outbox holds that one replacement only, and wallet-api
  answers at the same places 409 `PrepareAlreadySubmitted` (one before DFXswiss/wallet-api#430: 410 as above), whose
  sentence the page shows without preparing again, or accepts the one submit as its repeat. It asserts nothing
  of the row «Network fee paid so far». They do not prove 409 `CancelPending` on the screen (a Cancel payment tapped on a
  page that still offers it while another device's cancellation is being sent: the page reads wallet-api again by
  itself and after Close, and that re-read cannot be held back without a mock; DFXswiss/app#2093, covered by
  `src/__tests__/passkey-cancel-payment.test.tsx`), 409 `PaymentHasDescendants` (the transaction page offers
  Cancel payment only while wallet-api calls the payment cancellable, which a payment with a descendant is not), 409
  `PaymentNotBroadcast` (the harness cannot hold the broadcaster back), the values on mainnet (the harness runs regtest,
  whose values wallet-api always marks `testValue`), the loc app (the harness runs no loc app against these
  features), the bounds of a custom rate from real fee estimates (the regtest node never gives those of a busy chain), or the
  sell's fee choice (its payment needs a DFX sell route with KYC that the harness's sell cases do not reach with a funded
  DFX Web Wallet at a chosen fee); each of these needs a harness change, DFXswiss/app#2107.
  `e2e-stack/specs/passkey-fiat-values-bound.spec.ts` (SEC-277) runs the same way on the DEV build, for the same
  reason, once with a PRF passkey and once with a password account. A green run proves that the values of the amount
  and the fee on «Check the payment», as the real wallet-api sends them, pass the device's bound to the verified sats
  and show. It does not prove the refusal of values that disagree with the sats or are not in wallet-api's form (the
  real wallet-api never sends them; the unit tests of `src/__tests__/passkey-fiat-value.test.tsx` cover it).
  `e2e-stack/specs/passkey-portfolio.spec.ts` runs the same way. Since DFXswiss/wallet-api#218 a ready Spark wallet is
  a real holding of the portfolio, and the total never adds a test coin to real money, so the total is the regtest
  coin's test value only on an account without a Spark holding. Its cases of the total, the chart and the asset list
  need such an account and run on the loc pair, the loc app against the wallet-api of the loc build, and only with the
  test switch set, because a build of another set refuses the regtest chain there. They follow the
  switches of that wallet-api, `portfolioHistory` and `assetList` on and the spark family (`walletFamilies.spark` of
  DFXswiss/wallet-api) off, and skip with the reason otherwise; their stored holdings prove that the account has none. One case is about the Spark holding and runs on DEV's profile, the isolated
  loc build (`frontend-locdev`) against `wallet-api-locdev`. It follows the spark family, `portfolioHistory` and
  `assetList` there and skips with the reason while one is off. While they are on, it proves that a ready, empty Spark
  wallet makes the total 0.00 CHF while the regtest coin's row keeps its value, and that the list has one row per asset
  with the network Spark only in the details of Bitcoin. All its asset cases need a wallet-api that answers `holdings`
  (DFXswiss/wallet-api#417). No case holds Bitcoin on Bitcoin and on Spark at once: the coin of the harness's chain is a
  test coin, an asset of its own, so that sum is wallet-api's own test. A green run proves the loc desk for the
  total, and the total with a Spark holding only for an empty Spark wallet. Its outage case (wallet-link cut, front-api's 503) proves the read-only offline
  view of the switch `walletOfflineView` with the last synced state and Try again; its refusal case uses up the
  account's budget of portfolio requests so that wallet-api answers 429 `PortfolioRateLimited`, and proves that the
  desk then says "Chart not available" and "Assets not available" and draws the values again after a reload a
  minute later. No full-stack case runs the balance-history fallback any more (`PasskeyBalanceChart` with
  wallet-api's balance history, the chart of a wallet-api with its feature `portfolioHistory` off); only
  `src/__tests__/passkey-balance-chart.test.tsx`, `src/__tests__/passkey-desk.test.tsx` and the mocked block "the
  balance chart of a wallet-api with its feature portfolioHistory off" of `e2e/passkey-wallet-states.spec.ts` check it,
  against fixtures, so a green run proves nothing of it against the real wallet-api. It does not show the
  syncing state of a new account (it lasts until the next run of the `portfolio` job, so a screen check would race
  the job), a stale answer (it needs the job or the chain tip to stop for two minutes), Ethereum assets (no
  case holds one), or a Spark wallet with a balance (no case funds one); a green run proves none of them, and its values come
  from the price mock.
  The EUR and CHF balances of a linked DFX account (assets `fiat:EUR` and `fiat:CHF` of the source `fiat`,
  wallet-api#119) have no real case either: one needs wallet-api's switches `fiatBalances` and `dfxHistory` on (they
  are in `dev`) and a linked DFX account with fiat balances in the harness's API, which the harness cannot produce; only the
  unit tests `passkey-portfolio.test.ts` and `passkey-asset-list.test.tsx` and the visual state `passkey-home-fiat`
  of `e2e/passkey-wallet-states.spec.ts` (fixture `fiat`) check those rows, against fixtures, and none of them is a
  real test.
  `e2e-stack/specs/passkey-wallet-networks-dev.spec.ts` runs on the DEV build against wallet-api with its `dev`
  profile and checks the network choice, the stored mode and links to the other mode's networks against `networks` of
  the config answer the app loads: a choice for several networks of a mode, the deposit view at once for one. It follows the switch
  `walletExpertMode` of the switch set of the run: while that is off, Receive offers the families of the same networks
  where there is a choice (several of them, or the Ethereum address), the settings offer no mode, and the case ends on
  Mainnet. Its loc counterpart
  `e2e-stack/specs/passkey-wallet-networks.spec.ts` checks one network on Mainnet: a build of the test switch set serves
  the regtest chain, a build of another set names Bitcoin Onchain on Receive and Send and says that it is not available.
  Its isolated cases are described under "Isolated wallet-api network profiles".
  `e2e-stack/specs/passkey-tx-links.spec.ts` runs the opaque transaction links (switch `walletOpaqueTxIds`) on
  the isolated loc build against wallet-api of DEV's profile; its first case records `opaqueHistoryIds` of that
  wallet-api and of the loc app's as each answers it. The link case follows the app's switches in the switch set of the
  run and wallet-api's features (`e2e-stack/specs/fixtures/history-form.ts`) and never skips. It opens a received
  payment from the history the build shows. A row of the merged history (titled «Received», the txid under «Chain
  transactions») opens under wallet-api's id of the entry: `h-…` while `opaqueHistoryIds` is on,
  `c-<network id>-<txid>` while it is off, whatever `walletOpaqueTxIds` says. A row of the Bitcoin history («Received
  Bitcoin») opens under `h-…` only while both are on, else under its txid. With an opaque id the case finds that id in
  `wallet_history_id`. While `walletOpaqueTxIds` is on as well, it opens the old txid link
  in the running app (a history entry, not a page load): the merged history does not hold it (`HistoryEntryNotFound`),
  the Bitcoin page does not look it up, and the wallet home replaces it; the opaque link opens the entry again.
  `e2e-stack/specs/passkey-cancel.spec.ts` follows the same switches: its pages open under the payment's opaque id
  while opaque links are on, else under its txid; while `walletBusinessHistory` is on, a tap on the merged history row
  of an unconfirmed payment (which names wallet-api's status of the payment) opens the Bitcoin page («Sent Bitcoin»),
  also again after that page was left, under the same id with opaque links (while the switch is off, a tap on the row
  of the Bitcoin history does). A green run does not prove the history the build does not show under opaque links, a
  row without a `historyId` under opaque links (the harness cannot produce one), nor a position of a switch other than
  the one the switch set of the run holds; the unit tests `passkey-desk`, `passkey-tx-detail`, `passkey-outgoing` and
  `passkey-wallet-history` cover those from wallet-api's documented answers; they are limits of the harness.
  While wallet-api's `opaqueHistoryIds` is off, as in its `loc` environment, the loc cases of `passkey-wallet.spec.ts`
  open transactions under their txid, whatever the app's switch.
  The case of a failure without a sentence of its own (M-14) makes wallet-api's database refuse the write itself: it
  adds a `CHECK (false) NOT VALID` constraint on `passkey_diagnostic` by SQL and drops it afterwards, so wallet-api
  answers 500 `InternalServerError`. A green run proves how the app behaves when wallet-api's database refuses the
  write (the general sentence, the code in the next diagnostic), not which real failure would cause a 500 in
  production.
- **Waystone registration in the harness: wallet-api in DEV in the shared mode, without a node.**
  `e2e-stack/specs/passkey-waystone-registration.spec.ts` opens a new wallet (a PRF passkey, a password account and an
  e-mail and password account, each not kept unlocked) on `https://dev-app.dfx.swiss` (the
  DEV build, the only host where the app opens Waystone) against `wallet-api-dev-waystone`, the wallet-api image with
  `ENVIRONMENT=loc`, `WALLET_LOC_PROFILE=dev` and `WAYSTONE_REGTEST_MODE=shared` on `wallet-db-dev`, reached through the upstream `waystone` of
  `wallet-link-dev`. Waystone is a network of Testnet in Expert mode (DFXswiss/app#2315): each case turns on Settings ->
  Expert mode -> Testnet (switch `walletExpertMode` on, wallet-api's settings of DFXswiss/wallet-api#232) and reads
  Waystone through the shared screens only: its state on the Testnet home and its notice (alert, Try again; no row and no balance), the common history (the
  welcome grant's row with its state) and the deposit view of the one Receive flow. It proves the first opening's
  registration of the stable Waystone address after a refusal: the refusal with Try again in Waystone's notice, the wallet
  repeating the registration by itself until wallet-api stores it, then Waystone ready and the grant's state, exactly one stable address and one welcome grant row in
  wallet-api's database, the same address in Receive, and the same address and single grant after a reload. A second
  case proves the hard cut of the DFX test network v2 (DFXswiss/wallet-api#231, DFXswiss/packages#392): an account
  whose stable address is still the earlier single-key one, with its grant paid there, opens the wallet; it
  registers the triple address, wallet-api archives the earlier one in `waystone_retired_address` (funded) and keeps
  the account's one grant, and the screen names no coin on Waystone, nothing received, the grant only as one of an
  earlier address and the triple address in Receive, also after a reload. Each case runs for a PRF passkey, a password
  account (a passkey without PRF) and an e-mail and password account; the last two do not keep the wallet unlocked, so
  each reload goes through the unlock step with the password before the triple identity exists, and nothing of Waystone
  shows before it. The wallet is created on wallet-api-dev, which
  has Waystone switched on but no Waystone path and answers every live route with 503 `WaystoneNodeUnavailable`; the
  case first checks that Waystone's notice shows the network as unreachable and that wallet-api was only read and holds no
  address, grant or archived address for the account. Its starting state is the earlier address row and its paid
  grant row, written after that check and before the visitor opens the wallet again on wallet-api-dev-waystone; it
  needs the wallet-api of #231 in the harness. A green run of that case does not prove that the earlier address is the wallet's real earlier single-key
  address (the row has a random address in the shape of one, no key of the visitor's seed), that wallet-api#231 marks
  an earlier address as funded from coins the sync service recorded (`funded` comes here only from the planted
  `confirmed` grant row, no `waystone_incoming` or `waystone_utxo` row), or any payout or spend on a chain. These cases are declared
  only where the build allows Waystone: in a build of the test switch set. They follow
  wallet-api's `waystoneWelcomeGrant` (off: the same registration, no new grant and none in the history; the earlier
  grant of the hard cut stays in the database), its feature `waystoneRegtest` and its network `Waystone`, and, to choose
  Testnet, the app switch `walletExpertMode` and wallet-api's `walletSettings` (one off: the case proves that Waystone is
  out of reach; where wallet-api offers nothing on Mainnet the wallet shows Testnet by itself, and the registration needs
  neither `walletExpertMode` nor `walletSettings`) and the app
  switch `walletReload` (off: nothing is restored, and the visitor signs in again, the e-mail account with its address
  and password). Any other run
  declares one case per kind of wallet instead: the settings offer Expert mode exactly while its switch is on (Testnet
  then names Waystone as unavailable where wallet-api offers it), a link to Waystone says that it is not available (where the wallet shows Testnet by itself, its notice on the home and its Receive page say so), the page asks no live Waystone
  route, and wallet-api holds no address, grant or archived address. What is
  replaced: there is no Waystone node, submission queue or grant reserve, and no sync service runs in the shared
  mode. The case writes the one row of `waystone_node_state` as `ok`, checked now, as the visitor's starting condition
  (a network that is up), again every 15 s while the case runs because wallet-api admits a registration only while that
  row is younger than 60 s, and puts the earlier row back afterwards; in production the sync service writes it from the
  node every few seconds. The refusal is wallet-api's database refusing the insert, a `CHECK (false) NOT VALID` constraint on
  `waystone_live_address` that the case adds and drops, so wallet-api answers 500. The address and the grant row are
  wallet-api's own writes. A green run does not prove any node, sync, mining, submission or payout of the grant (in the
  first case it stays `pending`, in the hard-cut case it is a planted `confirmed` row; the opt-in acceptance `waystone-dev.acceptance.ts` pays and confirms it on the deployed DEV),
  payments, which real failure would refuse a registration in production, or the silent reopen after a confirmation
  setting that changed, which needs wallet-api's `transactionPasskeyConfirmation` to change during a session; the unit
  tests of `passkey-waystone.tsx` cover that path.
- **No hosted Regtest in the harness: the STG and DEV builds are Bitcoin mainnet, the onchain cases run on isolated loc
  builds.** Owner decision of 2026-12-20: the STG and DEV builds run Bitcoin mainnet as deployed (DFXswiss/packages#393)
  and no hosted wallet-api answers BitcoinRegtest (DFXswiss/wallet-api#232). No chain of the sandbox serves mainnet, so
  the hosted builds keep their non-onchain cases and assert the network honestly (a mainnet receive and registered
  address, no Regtest on the page, a Send that opens and works without mainnet fee estimates), and the
  cases that ran on the DEV build only for wallet-api's switches in DEV run with the same assertions on
  `frontend-locdev` (the app built for a local API, BitcoinRegtest, `http://localhost:3005`) against `wallet-api-locdev`
  (`ENVIRONMENT=loc`, profile `dev`, DEV's database and sync service); the one onchain case with STG's switches runs on
  `frontend-locstg` (`http://localhost:3006`, `wallet-api-locstg`). `e2e-stack/README.md`, "The hosted relying
  parties", lists them. A green run does not prove a mainnet payment of a hosted build.
- **Hosted relying parties in the harness: wallet-api in STG and DEV, the hosted names on tls-edge.**
  `e2e-stack/specs/passkey-wallet-hosted.spec.ts` registers a wallet and logs in again on `https://stg-app.dfx.swiss`
  and `https://dev-app.dfx.swiss` (relying party: the page host) and with the STG and DEV builds on
  `http://localhost:3002` and `:3003` (relying party `localhost`). On localhost it also moves a cache that the real SDK wrote, placed under the app-host key, to the build's own key on the next start. wallet-api runs with `ENVIRONMENT=loc` and its
  loc-only test profile `stg` or `dev` (`WALLET_LOC_PROFILE`, DFXswiss/wallet-api#232: that environment's relying parties
  and switches, loc's chain list with BitcoinRegtest), its own database and sync service, and `PASSKEY_LOCAL_ORIGIN`; the app has the API and public URL of `scripts/build.sh stg`
  and `dev` and the test switch set `test.json`. What is replaced: the four hosted names (`stg-app.dfx.swiss`, `dev-app.dfx.swiss`, `stg.api.dfx.swiss`,
  `dev.api.dfx.swiss`) resolve only in the browser of the tests container, to `e2e-stack/images/tls-edge`, whose
  certificate comes from a certificate authority made for the run and trusted by that browser only; front-api runs once per
  environment (`front-api-stg`, `front-api-dev`, the same image as `front-api`), front-api-dev reaches wallet-api in
  DEV through `e2e-stack/images/wallet-link` (`wallet-link-dev`, which the cases of `passkey-cancel.spec.ts` and
  `passkey-transaction-confirmation.spec.ts` with a submit that got no answer switch off), and non-wallet paths go to the harness's DFX API in `loc`: front-api-stg
  to `api`, front-api-dev to `api-dev-login`, the same API on the same database with the `dev` login text
  (`LOC_LOGIN_MESSAGE_ENVIRONMENT=dev`, DFXswiss/backend#6964), so the DEV build's wallet can sign its DFX login
  (DFXswiss/app#2091). A green run
  does not prove
  the deployed hosts (Cloudflare Pages, the real front-api, wallet-api and its configuration on STG and DEV), a
  publicly trusted certificate, or the production relying party `app.dfx.swiss`. The localhost cases serve the
  production build of `scripts/build.sh stg` and `dev` on ports 3002 and 3003, not the development server of
  `npm run start:stg` or `start:dev` (port 3001, `loc.json` feature switches), and wallet-api's `PASSKEY_LOCAL_ORIGIN`
  names those ports; that the development server on port 3001 works against the deployed STG or DEV wallet-api is
  not proven by them.
- **The Trezor cases of the hardware wallet page replace Trezor Suite and have no device.**
  `e2e-stack/specs/hardware-wallet.spec.ts` opens `/wallet/hardware` from the settings of a real DFX Web Wallet in the
  same harness. It follows the app's `hardwareWallets` and wallet-api's `walletManagement`; while `hardwareWallets` is
  off it proves that Settings has no entry and the route shows what the app shows for an unknown path, and ends. It
  plants nothing and answers no request to the API or wallet-api. Its Trezor cases replace Trezor
  Suite with the stand-in of `e2e-stack/specs/fixtures/trezor-suite.ts` (see "The Trezor full-stack cases replace
  Trezor Suite"), which also answers `getPublicKey` with the public node of the test seed (`m/84'/1'/0'` as a `tpub`
  for the coin `regtest`, `m/0'` for the master fingerprint, no `rootFingerprint`). A green run proves the page of an
  open wallet with the pinned wallet management client: the connect buttons this Chromium offers, only
  `GET wallet/wallets` asked on opening, and the load error, because the harness runs wallet-api in its local
  environment, whose switch `walletManagement` is off (403 `WalletFeatureDisabled`; the xpub wallets of wallet-api#93
  are merged); that "Connect with USB" of the Trezor (named "Connect Trezor with USB" in the glass design) runs the real Trezor Connect 10 of the page's signer (coreMode
  `auto`) through Suite desktop, asks it for exactly these two public keys, sends wallet-api exactly one
  `POST wallet/wallets/xpub` with the account key and its origin, and shows wallet-api's refusal of it; and that
  without Suite desktop Connect falls back to Suite Web by itself and the page shows the refused handshake of its
  bootstrap frame as the device's error and sends wallet-api nothing. It does not prove a registered device account
  (the answered wallet, its receive address, the address check on the device), which waits for a run on a stack of the
  harness whose wallet-api has `walletManagement` on, or a payment from it, which waits for that and for wallet-api to
  prepare the coins of an `xpub` wallet (`docs/own-key-wallets.md`, API-6); nor a Ledger, which needs a device
  emulator; nor a real Trezor Suite or device. Its BitBox02 cases are declared below ("The BitBox02 full-stack cases run
  the maker's firmware simulators"). It does not prove the retry with coreMode `suite-web` after Connect
  rejected `auto`
  with `Browser_LocalNetworkPermissionMissing`: Connect reports that only when the browser answers the permission
  `local-network-access` as `denied`, and the Chromium of the harness cannot be made to answer it so: the headless
  shell of Playwright 1.56 (Chromium 141) answers `prompt` on every page, the DevTools command `Browser.setPermission`
  with `denied` leaves that answer unchanged, and Playwright's `grantPermissions` does not know the permission.
  Without Suite desktop the harness's Connect therefore always takes its own fallback to Suite Web; the Jest suite
  `src/__tests__/hardware-device-transport.test.ts` checks the retry against a replaced signer only.
  The cases still pending are `test.fixme`.
- **The BitBox02 full-stack cases run the maker's firmware simulators, and replace the USB cable, the browser's WebHID
  and the user of the device.** The BitBox02 cases of `e2e-stack/specs/hardware-wallet.spec.ts` connect the app's own
  `/wallet/hardware`: one to `bitbox02-a`; one to `bitbox02-old`, whose firmware the wallet refuses, so the page asks for
  the update and sends wallet-api no account key; and one to `bitbox02-a` that is left by a page load while the relay
  holds a request of the connect, after which the page opened again connects the same device and sends its account key.
  `e2e-stack/specs/bitbox02-simulator.spec.ts` shows on a page of the harness
  (`e2e-stack/specs/fixtures/bitbox02-page.ts`) what the device and the maker's library do by themselves, without the
  app's code, as `docs/own-key-wallets.md`, section 8.2, asks.
  - _Library._ The app's page uses `@bitboxswiss/bitbox-api` 0.4.0, and the page of the harness runs the proofs on the
    same version, bundled in the test process. One case, "limit of bitbox-api 0.13.0", loads its predecessor there, which
    only the BitBox02 sign-in of the main app still uses: it shows that a page cannot close the connection while a
    request waits, and turns red once that library can. It proves nothing of proof 11. Every proof but proof 6 has
    passed; the results, apart for the two libraries, are in `docs/own-key-wallets.md`, section 8.2.
  - _Simulators._ A simulator is the device's firmware with a TCP socket in place of USB, published by the maker for
    linux/amd64; `e2e-stack/compose.yml` pins each by address and SHA-256. Four instances (`bitbox02-a` to `-d`) run
    9.29.0, the lowest firmware the wallet supports and the newest one with a published simulator, and `bitbox02-old`
    runs 9.27.1, the last published one below it. A simulator of a newer release is pinned next to them once the maker
    publishes it, and the device cases then run on both.
  - _Seeds._ A simulator starts without a seed. `e2e-stack/images/bitbox02-seed`, on the maker's Go library, gives
    `bitbox02-a` and `bitbox02-old` the simulator's published test seed and the other three a new wallet with a random
    seed of their own, as a customer sets up a device. A BIP-39 passphrase cannot tell them apart: the simulator enters
    an empty one.
  - _Connection._ `e2e-stack/specs/fixtures/bitbox02-hid.ts` replaces `navigator.hid`, and
    `e2e-stack/specs/fixtures/bitbox02-relay.ts` passes its 64-byte reports between the page and one instance. The test
    plugs an instance in and out, and the relay holds a request back on its order, which stands for a device that waits
    for its user. On the app's page, `@bitboxswiss/bitbox-api`, the signer and the page above them are the
    product.
  - _Display._ The simulator writes each screen to its output, and the tests read it there
    (`e2e-stack/specs/fixtures/bitbox02-screens.ts`, `bitbox02-simulators.ts`); a screen the reader does not know fails
    the case.
  - _Machine._ On another architecture, such as the arm64 test VM and the arm64 runner of the full-stack workflow, the
    simulators run under emulation, which `e2e-stack/scripts/up.sh` registers where it is missing.

  A green run proves that a request which waits at the device is given up when the app's page is left by a page load, and
  that the same device then connects again. It does not prove that the app's signer gives one up by its own `disconnect`:
  the page calls that only for a connected device, whose requests need a registered device account, and a connect left
  inside the app keeps the device until its waiting request is answered. Nor does it prove a USB cable, the WebHID of a
  browser or a hardware BitBox02; a firmware other than the two pinned ones; the unlock of a locked device with its
  password, because a simulator is unlocked from its seeding on; the time a person takes at the device, because the
  simulator answers at once; a refusal on the device, because the simulator confirms every prompt (the case is
  `test.fixme`); that a hardware BitBox02 leaves the prompt of a request the page gave up; or two BitBox02 plugged in at
  once.

- **`e2e-stack/specs/passkey-wallet.spec.ts`: Bitcoin Core stands in for the other wallet of "Open your wallet
  outside DFX" ("Open in another app" in the glass design).** The case gives the descriptors of the sheet or page to the harness's bitcoind, which plays the standard
  wallet (Sparrow, BlueWallet, Electrum or Blockstream App) a user would open. A green run proves that Bitcoin Core
  accepts the multipath descriptor and both single descriptors with their checksums, derives the same first
  receive address as the desk and wallet-api, and sees a payment to it in a watch-only wallet without private keys.
  The case also switches the QR code to the vpub and back and checks that the vpub carries the same key bytes as the
  tpub. It does not prove that any of the named wallets imports the descriptors, the zpub/vpub or the 12 words or
  reads the QR code, it does not check the master fingerprint against the seed (Bitcoin Core ignores the key origin),
  it does not show the MetaMask row (EVM stays off in the harness), and it does not open the guide on docs.dfx.swiss.
- **`e2e-stack/specs/passkey-reload-pages.spec.ts` jumps the clock of a new tab past the idle limit.** The cases of a
  new tab more than 15 minutes after the last one closed (PW-RL-010, a PRF wallet and a password wallet kept unlocked)
  install the clock of the new tab 20 minutes ahead instead of waiting; the app alone then finds the last activity it
  wrote older than its idle limit (SEC-260) and removes the entry before it asks wallet-api, and the login shows. A
  green run does not prove 15 minutes of a real clock, or that wallet-api's own idle limit would refuse the session at
  that time (wallet-api's side runs in `passkey-reload.spec.ts`, with the session's last use set back in its database).
- **`e2e-stack/specs/passkey-wallet-block.spec.ts`: blocking the last passkey (M-05) with a planted second passkey
  and a rewritten request.**
  The spec runs in the same stack as `passkey-wallet.spec.ts`; wallet-api runs with `ENVIRONMENT=loc` and needs its
  feature `lastPasskeyConfirmation` on (its value is in wallet-api's configuration of loc), so the 409 `LastCredential` refusal, the `lastActive` mark of the
  credential list and the sheet asking again run against the real wallet-api. Two things are not real. The second
  active passkey of the two-passkey cases is a row the test writes into wallet-api's `passkey_credential` (a copy of
  the first passkey's key under another credential id), because there is no route to add a second passkey (E-27); it
  never signs, and its revocation in the race case is an update of that row, not a ceremony. The refused block
  without the confirmation is the app's own `revoke/finish` request with `confirmLast` removed by `page.route`. A
  green run does not prove a second passkey that was really registered and can sign, the block of that second
  passkey through its own ceremony, or a real client that sends no `confirmLast`.
  `e2e-stack/specs/passkey-password-wallet.spec.ts` plants the same second `passkey_credential` row for a password
  account (the case of the same passkey on another device and a second passkey kept when this one is blocked), with
  the same limits.
- **`e2e-stack/specs/passkey-last-passkey.spec.ts` and `passkey-exit.spec.ts`: the way to the words, the exit sheet
  and the password wallet, with a page of the test for the guide.**
  The words the warning's button shows are checked against the wallet by the first receive address the test derives
  from them itself (`fixtures/bip84.ts`). For the PRF wallet on the loc app that address is the one the app registered with wallet-api,
  and with the test switch set also the one Receive shows, since a build of another set refuses the regtest chain
  there; for the password wallet it is the one Receive shows, in every set. The password cases run on the isolated loc
  build of DEV's profile (`frontend-locdev`) against wallet-api-locdev behind front-api-locdev. The last-passkey cases follow `lastPasskeyWarning` and wallet-api's `lastPasskeyConfirmation`, which
  decides only whether a block of the last passkey without `confirmLast` is refused (409 `LastCredential`); wallet-api
  marks the last active passkey in every position, so the warning follows the app switch alone.
  The guide link opens a new tab whose address is the guide on docs.dfx.swiss; the harness has no route to the internet, so the browser context answers that address with a page of
  the test. A green run does not prove that the guide on docs.dfx.swiss exists or what it says.
- **`e2e-stack/specs/passkey-invitation.spec.ts`: the pending invite with a planted unknown key, a planted end of
  validity and a launched account with a referrer of its own.**
  The status of a pending invite is the answer of the DFX API's public `GET /v1/auth/invite`, which the test asks
  itself. The unknown key is 32 random bytes in the API's key format that the API never issued; the expired invite is a
  real one whose end of validity the test moves into the past in the DFX database; the launched account gets its
  referrer by SQL, as in `auth.spec.ts`. The app has no switch of its own for invitations: every case follows the DFX
  API's switches `invitation` and `pendingInvite` as its public `GET /v1/auth/invite/config` reports them, the answer
  the app follows too (`src/util/invite-switches.ts`), recorded as `api:invitation=on|off` and
  `api:pendingInvite=on|off`, and checks the position it finds: `invitation` off (the app reads no invite, sends
  nothing to `/v1/auth/invite`, keeps nothing and the new wallet does not sign in on its own), `invitation` on without
  `pendingInvite` (the device keeps the invite itself and the sign-in sends it as `wallet`), or both on (the DFX API
  keeps the invite and the sign-in sends its key). Outside the last position each case first asks the DFX API's invite
  routes itself: with `pendingInvite` off both answer 404, with `pendingInvite` on and `invitation` off the POST is
  refused with 400 `INVITE_INVALID` (the route checks `pendingInvite` first). A green run does not prove a pending invite
  that ran out by itself. The invitation of a password wallet (PW-IN-007, also PW-XI-006) runs on the loc build against the wallet-api
  of the loc build, so its DFX login is signed with the `loc` login text of the harness's `api`; it follows the
  password wallet on both sides of that build (`passwordWalletOn` with the loc wallet-api) and the DFX API's switches
  like the other invitation cases.
- **The framing full-stack case uses a loopback embedder page and a counting WebAuthn wrapper.**
  In `e2e-stack/specs/auth.spec.ts`, `a third-party page that frames the app never gets the passkey wallet` serves
  the embedding page from a Node server on `127.0.0.1` inside the tests container (an iframe with
  `allow="publickey-credentials-get *; publickey-credentials-create *"`; Chromium's private network checks refuse
  the frame from a routed fake public origin), and an init script wraps
  `navigator.credentials.create`/`get` to count WebAuthn requests. The stack's nginx serves no `public/_headers`, so a
  green run proves the app's own refusal (no Wallet tile, no menu entry Wallet, only the note after
  `?session=…&redirect=/wallet` and on a wallet page loaded into the frame, no WebAuthn request, the link opens
  `/wallet` in its own tab); it does not prove the `frame-ancestors`/`X-Frame-Options` headers of Cloudflare Pages
  (`src/__tests__/security-headers.test.ts` checks the file), a cross-site embedder on a real public suffix, or the
  widget build, which the case does not load.
- **The hide-target-selection cases cover the link and the iframe, not the widget (SEC-074).**
  In `e2e-stack/specs/buy.spec.ts` and `e2e-stack/specs/sell-swap.spec.ts`, the cases
  `… a link with hide-target-selection opened as a page of its own …` open `/buy` and `/swap` with
  `?session=…&hide-target-selection=true` as the top-level page, and `… framed by a partner with hide-target-selection …`
  load them into an iframe of a loopback embedder page (`e2e-stack/specs/fixtures/embedder.ts`, the same kind of
  page as the framing case above). A green run proves that the link keeps the address selection with the session's
  address and stores nothing of the flag, and that the framed page shows the whole receiving address read-only. On
  `/buy` the cases reach Payment Information through the real quote. The swap form renders in the stack without a
  quote, so the `/swap` cases prove the form and its address line only, not a swap quote or payment information. It
  does not prove the widget attribute (closed shadow root, see the widget entries;
  `src/__tests__/app-handling-context.test.tsx` keeps it in the real context).
- **The framed settings full-stack case uses the same loopback embedder page (SEC-090).**
  In `e2e-stack/specs/account.spec.ts`, the case `/settings in a third-party frame offers no account, address or …`
  frames the app from a Node server on `127.0.0.1` inside the tests container, once after
  `?session=…&redirect=/settings` and once with `/settings` loaded into the frame. `public/_headers` sends no
  framing header for `/settings` on purpose (a framed app standing there reloads it as a document), so the app's own
  refusal is the whole protection, also for a direct load, and a green run proves it (no Delete entry for the
  address or the bank account, no Delete account button, the note with the link to `/settings` in its own tab,
  `user_data`, `user` and `bank_data` unchanged); `src/__tests__/security-headers.test.ts` pins that `/settings`
  stays embeddable. It does not prove that the new tab is logged in (that
  depends on the browser's storage partitioning of the frame), a cross-site embedder on a real public suffix, or the
  widget build, which the case does not load. The top-level deletions run in the two cases before it
  (`/settings deletes a bank account and then the account …`, `/settings deletes an address …`).
- **The framed invitation case uses the same loopback embedder and answers outside hosts for its whole context.**
  In `e2e-stack/specs/auth.spec.ts`, `the framed wallet's own tab keeps the invitation of the link the frame came with`
  frames `/wallet?invite=…` in the same kind of `127.0.0.1` embedder page, and `isolateContextFromExternalHosts`
  (`e2e-stack/specs/fixtures/index.ts`) answers every outside host with an empty 200 on every page of the browser
  context, the tab the link opens included. Playwright switches the storage partitioning of Chromium off, so a
  top-level probe page removes the parameters the frame stored before the link is clicked. A green run proves that
  the link carries the invitation into a tab that finds none stored; it does not prove that a browser keeps the
  frame's storage apart, or the same for a real cross-site embedder.
- **The embedded unit cases replace the embedding flag.**
  `src/__tests__/wallet-entry.test.tsx`, `connect-wrapper.test.tsx`, `navigation.test.tsx` and
  `settings-framed-destructive-actions.test.tsx` set `isEmbedded` of the replaced app-handling context. A green run proves what the screens do with that flag; it does not prove the real
  iframe detection (`useIframe`) or the widget mode that set it.
- **The payment simulation full-stack case runs on the forwarded local host.**
  In `e2e-stack/specs/buy.spec.ts`, `/buy on a test host: Simulate payment …` opens the buy through
  `http://localhost:3001`, because only a local, DEV or STG page host shows the simulation. A green run proves the
  button, the API call and the booked `bank_tx` credit of the confirmed buy; it does not prove the purchase that
  follows, because the processing chain stays off on the stack's shared API (the purchase of the payment chain's own
  API is the entry on the payment chain).
- **The payout simulation full-stack case plants a released payout and runs on the forwarded local host.**
  In `e2e-stack/specs/sell-swap.spec.ts`, `/sell on a test host: Simulate payout …` opens the sell through
  `http://localhost:3001` and, before the visitor's click, writes the starting rows the processing chain would
  create: a `pending_sell` transaction with its `buy_fiat` (`createTransaction`), a released `fiat_output`
  (`type` `BuyFiat`, a CHF bank, amount, remittance, `isReadyDate` set) inserted with SQL, and the
  `buy_fiat."fiatOutputId"` link. A green run proves the button, the API call and the `bank_tx` debit the API books
  and links to that payout; it does not prove that the processing chain creates, prices or releases a payout, nor a
  real bank export or booking. The companion case without a planted payout proves the API's refusal reaches the
  screen.
- **The wallet route full-stack case opens the passkey form on the loc relying party.**
  In `e2e-stack/specs/auth.spec.ts`, the `/wallet` test installs a Chromium virtual
  authenticator (`e2e-stack/specs/passkey-virtual-authenticator.ts`), which removes the PRF
  extension from the options passed to native `credentials.create` and `credentials.get` and adds
  fixed PRF bytes when that output is missing, and
  opens `http://localhost:3001` through the forwarder, because the relying party is
  `localhost` and the stack hostname is not that host. The init script forces
  `extension:prf` when the browser reports false and reports user activation as active.
  The page refuses the prompt `/wallet` opens by itself before the first click.
  A green run proves the choice `Do you already have a DFX Web Wallet?` and its Log in with existing wallet are
  visible, the email field is absent, the address stays `/wallet`, and the login heading
  is absent. It does not prove a completed ceremony, a
  hardware authenticator, the production relying party, a real user activation, authenticator
  PRF output, or that the email field appears on the stack hostname or when the browser
  reports `extension:prf` as false.
- **The Add to Home Screen full-stack case launches its own Chromium.**
  In `e2e-stack/specs/auth.spec.ts`, the test
  `Add to Home Screen on a wallet page installs an app that launches at /wallet` opens its own Chromium
  with `channel: 'chromium'`, isolated from external hosts, and loads the wallet page `/wallet/send`. It reads the HTML the
  server sends for that address (it carries the wallet manifest link), then calls
  `Page.getAppManifest`, `PWA.install` and `PWA.launch`, and waits for a new page target at `/wallet`. A
  green run does not prove iPhone Safari's "Add to Home Screen", which has no automation API, any WebKit
  or Firefox, the screen the launched app finally shows, or production Cloudflare routing, since the
  harness serves `wallet.html` through `e2e-stack/images/frontend/nginx.conf`.
- **`src/__tests__/connect-passkey.test.tsx`: wallet-package substitute.**
  `src/__tests__/connect-passkey.test.tsx` replaces `@dfx.swiss/wallet` with `RP_IDS`, `checkPasskeyPlatform` and `openInSystemBrowser`; the platform check is a stub the test answers. A green run does not prove a real platform report. `RP_IDS` is a hand-written table that already lists the new test hosts `dev-app.dfx.swiss` and `stg-app.dfx.swiss`; the host-mapping cases also rewrite it to the retired hosts and drop its `stg` entry. A green run does not prove which RP IDs the installed or published wallet package lists. A green run does not prove the rest of the real wallet package.
- **`src/__tests__/connect-passkey.test.tsx`: component-library substitute.**
  The component library is replaced; a green run does not prove the published components.
- **`src/__tests__/connect-passkey.test.tsx`: router-hook substitutes.**
  `useParams` of `react-router-dom` is replaced; the rest of the router is real. A green run does not prove the real route parameters.
- **`src/__tests__/connect-passkey.test.tsx`: application-context substitute.**
  The settings context is replaced (its `translate` fills `{{…}}` values into the English key). The test does not replace the app-handling context; a green run does not prove the settings context or a real translation.
- **`src/__tests__/connect-passkey.test.tsx`: wallet client, desk and transaction-detail substitutes.**
  The wallet client (`login`, `register`), the desk and the transaction detail page are replaced; a green run does not prove a real ceremony, calls to the real `createWalletClient` or `WalletApiAuth`, the real desk (tested in `src/__tests__/passkey-desk.test.tsx`) or the real transaction detail page.
- **`src/__tests__/connect-passkey.test.tsx`: fake copied-label timers.**
  The in-app card's Copy link tests use Jest fake timers for the moment «Copied» turns back into «Copy link»; a green run does not prove when a real browser timer fires.
- **`src/__tests__/connect-passkey.test.tsx`: production environment substitute.**
  `src/__tests__/connect-passkey.test.tsx` and `src/__tests__/passkey-session.test.ts` switch `process.env.NODE_ENV` to `production`; a green run does not prove the behaviour of a production build.
- **`src/__tests__/connect-passkey.test.tsx`: injected balance.**
  One test sets `window.__dfxHandbookPasskeyBalance` and `window.__dfxHandbookPasskeySend` (a mock send function) and checks that the replaced desk receives both outside production and neither in production; a green run does not prove a real balance or a real payment. The other handbook hooks (`__dfxHandbookPasskeyHistory`, `__dfxHandbookPasskeyAssets`, `__dfxHandbookPasskeyReceiveError`) take the same path and are not set by this test.
- **`src/__tests__/passkey-send-scan.test.tsx`: late-result state spies.**
  Two cases spy on `useState` to see a destination or scan message written after the panel closed. A green run does not prove suppression without that instrumentation.
- **`src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-send-scan.test.tsx`: QR substitutes.**
  The tests stub `QrBasic`; a green run does not prove a real QR renderer or image.
- **`src/__tests__/passkey-send-scan.test.tsx`: camera and video substitutes.**
  The tests render the send panel in an open/close harness instead of the desk and replace `navigator.mediaDevices.getUserMedia`, `BarcodeDetector`, `window.requestAnimationFrame`, `window.cancelAnimationFrame`, and the `srcObject` setter and `play` of `HTMLMediaElement.prototype`; a green run does not prove a real camera, BarcodeDetector or the desk's send page.
  The cases of a payment that ends while the scanner is open again render the panel in the wallet page with a `progress` the test sets itself, and go Back from the submitting payment through the page's Back, which the desk holds while its payment is sent (`sendBusy` in `passkey-desk.tsx`); a green run proves that the panel leaves the camera stage, whose recipient field then stops the camera and drops a late paste, not a way a visitor reaches that state on `/wallet/send`.
- **`src/__tests__/passkey-recipient-capture.test.tsx`: camera and clipboard substitutes.**
  The recipient field of Send is rendered as Add wallet uses it, alone, with `navigator.mediaDevices`, `BarcodeDetector`, the clipboard and the animation frames replaced; a green run does not prove a real camera, the wallets sheet around the field or a recognition.
- **`src/__tests__/passkey-wallets-add.test.tsx`: recognition and field substitutes.**
  `recognizeWalletImport` and `importPreview` of `@dfx.swiss/wallet` answer what each case needs, `WalletManagement` is a set of mocks and the recipient field is a stub that hands on a typed text; a green run proves the sheet's steps and calls, not the package's recognition, wallet-api's answers or the camera. The recognition with the real package and wallet-api runs in `e2e-stack/specs/passkey-wallets-recognition.spec.ts`.
- **`src/__tests__/connect-passkey.test.tsx`: navigation substitute.**
  Navigation is stubbed; a green run does not prove the real router.
- **`src/__tests__/connect-passkey.test.tsx`: user-agent substitute.**
  The tests replace `navigator.userAgent`; a green run does not prove a real in-app browser, iPhone or operating-system version.
- **`src/__tests__/connect-passkey.test.tsx`: clipboard substitutes.**
  The tests replace `navigator.clipboard` and `document.execCommand`; a green run does not prove a real clipboard or system copy.
- **`src/__tests__/clipboard.hook.test.ts`: clipboard substitutes and fake timers.**
  The test replaces `navigator.clipboard` and `copy-to-clipboard`. `beforeEach` calls `jest.useFakeTimers()` and `afterEach` restores real timers. A green run does not prove a real clipboard or when a real browser timer fires.
- **`src/__tests__/connect-passkey.test.tsx`: in-app URL substitute.**
  The in-app test uses `history.pushState` because jsdom drops the fragment when assigning `location.href`; a green run does not prove that assignment preserves the fragment in a browser.
- **`src/__tests__/connect-passkey.test.tsx`: stubbed ceremony and desk.**
  WebAuthn remains stubbed while tests exercise the idle, choice, unknown, welcome, create (`PasskeyCreating`, "Creating your wallet") and error cards, a late or replaced login result and the revoked notice; a green run does not prove a real ceremony against wallet-api. The StrictMode case proves React's development double setup in jsdom leaves a dismissed login able to return from "Preparing your login…" to the account choice; it does not prove a production build. The guard against a second ceremony is exercised by a click and an Enter key on the welcome step inside one `act` scope while the stubbed `register` promise stays open, so React has not yet rendered the create screen in between; a green run does not prove that a real browser delivers two activations before it re-renders, nor how the device's passkey prompt reacts to a second request.
- **`src/__tests__/connect-passkey.test.tsx`: wallet name reaches only the stubbed client.**
  The stubbed `createWalletClient().register` records the name the welcome step hands over. A green run proves the trimmed name, the default name and the same name on Try again reach that stub, and that a stub rejection whose `code` names the wallet name (`invalid-wallet-name`) brings back the welcome step with the name kept, the rejection sentence on the focused field and no ceremony until the name changes. It does not prove the code the real `@dfx.swiss/wallet` WalletError carries for an invalid name, nor that the passkey the device saves carries the name (see the wallet-client entry below).
- **`src/__tests__/passkey-welcome.test.tsx` and `src/__tests__/passkey-wallet-name.test.ts`: welcome step without a ceremony.**
  `src/__tests__/passkey-welcome.test.tsx` stubs `useSettingsContext` so `translate` returns the key with `{{max}}` filled in and `language` is a test value (none or `DE`), and `onCreate` and `onBack` are test functions. jsdom drops the gradient background, so the test checks the shared card background as a value. A green run proves the texts, the focus on the heading and on the invalid field, the validation messages (including the 64-byte limit), that a `nameError` handed in by the parent shows on the focused field and blocks `onCreate` until the name changes, `aria-invalid` and `aria-describedby`, and that a valid name reaches `onCreate` trimmed from the button and from Enter. For `PasskeyCreating`, it proves the focused centred H2 and signup frame, the wallet card and its SVG marker with the chosen name, the animated loader and reduced-motion source, the centred browser-confirmation status, and the grey-and-white Cancel button calling `onCancel`. It does not prove a real translation, the rendered card picture, the mountain or loader images being served, a real browser prompt, or that a real browser keeps the click's user activation through to the passkey prompt, also across the tab claim (a Web Lock request of `@dfx.swiss/wallet` `TabLock`) that `run()` in `connect-passkey.tsx` awaits before every ceremony. `src/__tests__/passkey-wallet-name.test.ts` builds the default name from fixed local `Date` values; a green run does not prove it equals the name the wallet package writes at the same moment or in another time zone. Its length, byte and character cases mirror the rule `@dfx.swiss/wallet` 0.2.0-beta.1 documented for `register({ walletName })` (1–64 code points, at most 64 UTF-8 bytes, no control, separator or bidi characters); the pinned 1.2.0-beta.4 checks the trimmed name in `normalizeWalletName` (not empty, at most 64 UTF-8 bytes, no control, line or paragraph separator, surrogate or bidi characters) and sets no separate code-point limit, so a green run does not prove the real SDK accepts and refuses exactly the same names, and its invalid-name cases use hand-written error codes.
- **The history unit test replaces the scroll observer.**
  `src/__tests__/passkey-wallet-history.test.tsx` replaces `IntersectionObserver`; a green run does not prove a real scroll observer. Its settings-context stub is declared above.
- **`src/__tests__/layout.test.tsx`: replaced shell modules.**
  The file replaces `App` routes, `useNavigation`, `useAppParams`, `useAppHandlingContext`, `isWebComponent`, `isNode`,
  `InfoBannerComponent`, and `Navigation` (`forwardRef`). The real app-handling context's session-store restoration is
  covered by `src/__tests__/app-handling-context.test.tsx` ("keeps the redirect URI on a reload in the same session").
  A green run does not prove the replaced modules.
- **`src/__tests__/layout-redirect.test.tsx`: replaced shell modules.**
  The file replaces `App` routes, `@dfx.swiss/react`, `useAppHandlingContext`, `useAppParams`, `InfoBannerComponent`, and `Navigation` (`forwardRef`). A green run does not prove those modules.
- **`e2e-stack/specs/cross-cutting.spec.ts`: injected transaction errors.**
  The API-error tests fulfil transaction fetches with HTTP 500, 400 and 403 and with the injected message, and one test answers later API calls with 401. The 401 case accepts a Login control or a path of `/` or `/login` as logged out. A green run does not prove the API returns those statuses or that a real session ends that way.
- **`e2e-stack/specs/payment-links.spec.ts`: injected refusal of the default configuration save.**
  The case `/routes: a refused default configuration save stays in its form with the error, the next save is stored`
  answers the first `PUT /v1/paymentLink/config` with HTTP 400 and the message `E2E refused configuration`; every other
  request, the second save included, reaches the real API. A green run does not prove that the API refuses a default
  configuration or sends that message; it proves the form's handling of a refused answer, and the stored value only
  after the second, real save.
- **`e2e/payment-routes-deposit.spec.ts`: payment link and refused save of handbook variant 04.**
  The case `a failed save of the default configuration stays in its form with the error` switches the user's payment
  links on in its mocked `GET /v2/user`, answers `GET /v1/paymentLink` with one fixture link, and answers
  `PUT /v1/paymentLink/config` with HTTP 400 and the message `Invalid payment link configuration`. A green run does
  not prove that the API lists such a link, refuses a save or sends that message; it only photographs the form in
  that state, and before it the opened default configuration.
- **`e2e/payment-link-qr-device.spec.ts`: the payment, the wallets and the phone of the QR code pictures.**
  The spec answers `GET /v1/paymentLink/payment` with a synthetic quote, `GET /v1/paymentLink/standard` with two payment
  standards, `GET /v1/paymentLink/walletApp` with two synthetic wallets or none and the callback of the quote, and holds
  `GET /v1/lnurlp/wait/…` open. The phone is Chromium's touch emulation. A green run proves how the page looks with the
  large QR code, with the wallet choice and with another payment standard. It does not prove that the API answers this way,
  that a real phone or tablet reports a coarse pointer, or that a wallet scans the code or opens the payment.
- **`e2e-stack/specs/payment-links.spec.ts`: the wallet and the phone of the QR code cases.**
  The stack seeds no wallet app, so SQL writes one (`wallet_app`), which the real API then lists; the case without a
  listed wallet runs before that. The phone is Chromium's touch emulation. The payment link, its `displayQr` and its
  payment are written with SQL, the quote comes from the real API. A green run does not prove that a real iPhone with
  "Request desktop site" reports a coarse pointer, that a wallet scans the code or opens, or that a payment from a real
  wallet arrives.
- **The wallet-client unit test replaces the wallet package and the core HTTP client.**
  `src/__tests__/wallet-client.test.ts` replaces `WalletApiAuth`, `BitcoinSend`, `CredentialCache`, `PasskeyCeremonies`,
  `walletApiBitcoinNetwork`, `rpIdFor` and `RP_IDS` from `@dfx.swiss/wallet` and `DfxHttpClient` and `WalletApi` from `@dfx.swiss/core`. It
  also replaces `walletEnvForHost` from `passkey-host` and feeds it `stg`, and sets `Api.url` with a trailing slash. A
  green run proves that the wallet-api client is built on `<api>/<version>` without a customer token, that
  `WalletApiAuth` gets the environment, its relying party and the credential cache, that the network comes from
  `walletApiBitcoinNetwork`, and that every session call passes the wallet session token and the credential bytes. It
  does not prove the real SDK, a real ceremony, a wallet-api call, the real `window.location`, or the configured API URL.
  One case plants an old backend-passkey app entry in jsdom's `localStorage` and checks it is gone when the replaced
  `CredentialCache` is constructed; it does not prove that the real SDK reads `<prefix>.<rpId>` or that registration
  then succeeds. `register` gets a wallet name and the case checks that the replaced `WalletApiAuth.register` receives it as
  `{ walletName }`, and that a rejection of the replaced `register` reaches the caller unchanged; it does not prove
  what WebAuthn user name and display name the real SDK sets, nor what the real SDK throws for an invalid name.
  The replaced `rpIdFor` returns a fixed RP ID per case (`stg-app.dfx.swiss`, or `localhost` for a STG build and for
  the `loc` app on localhost); the cases check that the cache is built with that RP ID and with its own key prefix for
  a STG build on localhost. They do not prove which RP ID the real `rpIdFor` picks for a host, nor that the real
  ceremonies use the same one; the full-stack cases in `e2e-stack/specs/passkey-wallet-hosted.spec.ts` check the RP
  ID the device stored and the key under which the real SDK keeps the cache.
- **The passkey cache cleanup unit test uses hand-written cache entries and storage stubs.**
  `src/__tests__/passkey-cache-legacy.test.ts` runs against jsdom's `localStorage`, injects a fixed clock, and uses
  hand-written `Storage` objects that throw on read, write or delete. The old-app entry keeps the keys and nesting seen
  on the retired staging host stg.app.dfx.swiss with placeholder values, stored under the cache key of the new staging
  host stg-app.dfx.swiss; the "current" entry is a guess at what `@dfx.swiss/wallet` writes (credentialId, rpId,
  state), not a value taken from the SDK. A green run does not prove that the published SDK writes
  entries the cleanup keeps, nor how a real browser behaves when storage is full or blocked. The `moveCredentialEntries`
  cases (a STG build on localhost moving its cache from the app-host key to `<prefix>.stg.localhost`) use hand-written
  entries in the shape the SDK's `CachedPasskeyCredential` declares (credentialId, rpId, state, createdAt); a green run
  does not prove a cache the SDK wrote on a real page, nor that the SDK reads the merged list.
- **The wallet entry unit test replaces the session, the page tree, and the connect form.**
  `src/__tests__/wallet-entry.test.tsx` replaces the service names from `App`, `@dfx.swiss/react`,
  `react-i18next`, `@dfx.swiss/react-components`, the connect wrapper, the custody-asset list, and the layout,
  settings, wallet, app-handling, app-params, feature-tree, navigation and resize hooks.
  It writes minimal passkey sessions into the tab session module via `setOpenPasskey` (unlocked
  sessions, and sessions with only an access token, wallet id and credential id to tell two
  identities apart), and the mocked Connect wrapper clears them on “Use another passkey”. A
  green run proves neither a real passkey login nor a real session.
  A green run proves the signed-out `/wallet` path opens the passkey stub and a later sign-in
  with no open passkey closes it, that every `/wallet/*` subpage opens the same stub, that moving
  between wallet pages keeps one mounted stub (a mount counter in the mocked wrapper) while leaving
  them remounts the screen, and that a closed wallet reopens on the next navigation. It does not prove a real session, a real SDK, a real passkey
  ceremony, the published components or that the home shell's other modes work against the real
  feature tree. `src/__tests__/layout-wrapper.test.tsx` proves against in-memory hooks that another
  account and a login after the wallet opened without an account keep the same open passkey and do not
  call `keys.wipe`. A DFX logout locks the wallet instead (`src/contexts/wallet.context.tsx` calls
  `lockOpenPasskey` from `passkey-lock.ts`; see the entries on `wallet.context.test.tsx` and
  `passkey-lock.test.ts`). It does not prove the real SDK or a real DFX session.
- **The ungated wallet route unit test replaces the session, the connect form and a page-host object.**
  `src/__tests__/wallet-ungated.test.tsx` runs the real home screen, the real feature tree, the real
  feature-flag hook, the real host check from `src/util/test-network.ts` and the real navigation hook
  inside a `MemoryRouter`. It replaces the service names from `App`, `@dfx.swiss/react` (a signed-out,
  initialised session), `react-i18next`, `@dfx.swiss/react-components`, the connect wrapper (a stub that
  prints the wallet type), the custody-asset list, and the layout, settings, wallet, app-handling,
  app-params and resize hooks. Because the flag hook and the host check read `window.location`, each case
  replaces `window.location` with a copy that only changes `hostname`, `host` and `search`
  (`app.dfx.swiss` for PRD, `stg-app.dfx.swiss` for a test network host). A green run proves that every
  route in `WALLET_ROUTES` (the transaction page with a sample txid) opens the passkey stub on the PRD
  host without `?feature=Passkey`, with an unrelated query and with the flag; that on the PRD host with
  `walletEntryPoints` off (set by the test) and without the flag the home Wallet tile, the DFX Web Wallet tile of the
  wallet selection (checked on `/connect`, since the login's selection never shows it) and the passkey login tile stay
  hidden; that the home Wallet tile stays hidden on the STG host without the flag; and that the home tile
  and the selection tile navigate to `/wallet` with the query kept (`?feature=Passkey…`) or with no query
  at all on the STG host, where the passkey stub then opens. Whether the wallet opens the passkey prompt
  itself is not
  part of it: `src/__tests__/home-screen.test.tsx` and `src/__tests__/connect-passkey.test.tsx` cover that.
  It does not prove a real browser address bar, a real session, the real passkey form or ceremony, the
  published SDK, or the menu entry (covered by `src/__tests__/navigation.test.tsx` and
  `src/__tests__/navigation-link.test.tsx`).
- **The layout-wrapper unit test replaces DFX session hooks, the layout shell and key destruction.**
  `src/__tests__/layout-wrapper.test.tsx` replaces `useSessionContext` and `useAuthContext`
  from `@dfx.swiss/react` with in-memory objects, replaces `Layout` with a passthrough and uses
  `jest.fn` for `keys.wipe`. A green run proves that another account and a login after the wallet
  opened without an account do not call that stub and keep the same in-memory passkey object. It does
  not prove a real DFX session, the published SDK, the real layout shell or destruction of actual key
  material.
- **The logout lock unit tests replace the lock, the chart cache and the portfolio cache.**
  `src/__tests__/wallet.context.test.tsx` replaces `lockOpenPasskey` with a `jest.fn` next to its
  in-memory session hooks; a green run proves the provider calls it exactly on the step from logged in to
  logged out (not for a session that was never logged in, not while the session is uninitialised, and not
  when a passkey hand-off sign-in fails). `src/__tests__/passkey-lock.test.ts` replaces `clearChartCache`
  of `passkey-chart` and `clearPortfolioCache` of `passkey-portfolio` with `jest.fn`s and uses a `jest.fn` for
  `keys.wipe`; a green run proves the lock wipes the ring, closes the session and asks for both caches to be
  cleared. Neither proves a real DFX logout, that the real chart or portfolio cache is emptied, or destruction of
  actual key material.
- **The idle-lock, tab-lock and sign-out unit tests replace the package locks and the wallet client (M-07).**
  `src/__tests__/passkey-guard.test.ts` replaces `IdleLock` and `TabLock` of `@dfx.swiss/wallet` with objects
  that record their options and handlers, and `createWalletClient` with a `logout` stub; a green run proves that
  the guards lock with the right reason, end a closed session on wallet-api, wait for a running payment, claim and
  give back the tab and lock when another tab takes over, not the package's timers, `visibilitychange` handling or
  Web Locks. `src/__tests__/connect-passkey.test.tsx` replaces `passkey-guard` with stubs whose tab claim answers
  `acquired` or `busy`, and `src/__tests__/passkey-payment.test.ts` replaces `holdWalletLock`. None proves a real
  lock after 15 minutes or a real wallet-api sign-out.
- **`e2e-stack/specs/passkey-wallet-lock.spec.ts`: the idle lock runs on the page clock, and both tabs report
  one fixed PRF result (M-07).**
  The cases run against the real wallet-api of the harness (see "wallet-api in the harness") and check the screen,
  the `wallet_session` rows and wallet-api's 401 for the token the browser used. The idle case installs Playwright's
  clock and runs it forward (14 + 14 minutes around a key press, then 16 minutes). The Use here case opens a second
  page of the same browser context and puts a copy of the passkey on that page's virtual authenticator; Chromium's
  virtual authenticator lives in one tab and cannot export the secret of its PRF output, so both pages report one
  fixed PRF result for every ceremony, as a synced passkey answers the same PRF output on every device. The
  signatures stay the authenticators' own and wallet-api verifies them. A green run does not prove a real quarter
  of an hour, a background tab whose timers the browser throttles, a real synced passkey's PRF output, or two
  windows of a real browser profile.
- **`e2e-stack/specs/passkey-offline.spec.ts`: the network goes away with Playwright's `setOffline`
  (switch `walletOfflineView`).**
  The case runs the `frontend` build of the harness against the real wallet-api of the harness and takes the browser context offline after
  the desk loaded, which sets `navigator.onLine` and fires the offline and online events. The display copy beside the
  reload entry and the offline view after a reload run in `e2e-stack/specs/passkey-reload.spec.ts` on the DEV build,
  where wallet-api cannot be reached because the harness switches front-api's link to it off. A green run of either
  does not prove a real loss of the network (a radio, a captive portal, a wallet-api that hangs without answering).
- **`e2e-stack/specs/passkey-offline-read-only.spec.ts`, `passkey-offline-kept.spec.ts` and
  `passkey-offline-password.spec.ts`: what the offline view sends, its ends and a password wallet (switch
  `walletOfflineView`).**
  The read-only case counts every request the page sends to the API origin while the browser is offline (none) and,
  while wallet-api cannot be reached, every request other than a GET (none). The kept cases run on the DEV build like
  `passkey-reload.spec.ts`. For PW-OF-011, when the merged history shows, `passkey-offline-kept.spec.ts` removes only
  `ownTitle` from each merged row of the version 3 display copy the app saved in IndexedDB after a confirmed regtest
  payment. When the Bitcoin history shows, the test leaves the copy intact. A green run does not prove an update of a
  real installed app.
  The end of the offline view when its entry becomes idle (SEC-260: 15 minutes after the last
  activity with the open wallet before the reload; a key in the view is no activity) runs on Playwright's clock,
  installed with the real navigation timing kept (`installClock` of `e2e-stack/specs/fixtures/passkey-open.ts`, which
  the cases of `passkey-open.spec.ts` use too): Playwright 1.56.0 replaces `performance` with the clock, and its
  `getEntriesByType('navigation')` answers an empty list, so with the clock alone `passkey-opening.ts` would take the
  reload for an opening (switch `walletPasskeyOnOpen`) and show no offline view; the two clock cases of
  `passkey-reload.spec.ts` install it the same way. The other tab that ends the view is a second page of the same
  browser context that signs out of DFX, whose removal of the reload marker reaches the first page as the browser's
  storage event; the installed app is the page started again under the app-shell worker it registered, as in
  `pwa-shell.spec.ts`. That start is an opening, so the case (PW-XI-003) follows `walletPasskeyOnOpen`: while it is on,
  the start shows the passkey sign-in only and removes the kept entry, its display copy and the reload marker at once
  (CONTRIBUTING.md, "Passkey on every opening"); while it is off, it shows the offline view and guards the fix #2084 of
  #2085, before which such a start showed the login form instead. A green run does not prove a real quarter of
  an hour, a background tab whose timers the browser throttles, two windows of a real browser profile, or an app
  installed to a real home screen.
- **The CSP report function test calls the Pages Function by hand.**
  `src/__tests__/csp-report-function.test.ts` calls `onRequest` with a hand-built `{ request }` context
  instead of the Cloudflare runtime, captures `console.log` (the Workers Logs sink) with a spy and spies on
  `request.text`. A green run proves what the function answers and which sanitised line it logs for a given
  body; it does not prove the Cloudflare Pages runtime, the routing through `public/_routes.json`, real
  browser report bodies, or that Workers Logs receive the lines.
- **The missing asset function tests replace the Pages asset server.**
  `src/__tests__/missing-asset-function.test.ts` and `src/__tests__/security-txt.test.ts` call `onRequest` of
  `functions/[[path]].js` with a hand-built context whose `env.ASSETS.fetch` answers a response the test builds
  itself, including its content type. `security-txt.test.ts` also reads `public/.well-known/security.txt` and
  `public/_routes.json` from the repository. A green run proves the RFC 9116 fields of the file, that its path is
  listed in `public/_routes.json`, and what the function answers for a given asset response (passed through, or 404
  for an HTML fallback). It does not prove that Cloudflare Pages uploads and serves `/.well-known/` from the build,
  the content type Pages really sends, the routing through `public/_routes.json`, or the live answer on
  app.dfx.swiss.
- **The wallet entry visual spec answers the bootstrap itself.**
  `e2e/wallet-entry.spec.ts` fulfils geolocation-db, the bootstrap GETs and `/v2/**`.
  The loading shot plants an account token and holds `GET /v2/user`. Before that shot, the
  spec enlarges the spinner, draws its track, forces the circle's stroke to a visible arc
  and turns its animation off, because the disabled animation frame is empty and the real
  circle is too small to read on the full page. The signed-out shot
  replaces `window.PublicKeyCredential` with a class that reports passkeys as available.
  The blocked shot removes `window.PublicKeyCredential`. The signed-in wallet shot injects an unlocked
  passkey tab session without keys through the non-production hook. The planted token is a synthetic JWT: the
  payload has a future expiry, an empty blockchain list and account 7, and the signature is not checked.
  A green run does not prove a real passkey login or a real account session.
  Like `e2e/passkey-login.spec.ts`, the spec fulfils exactly the logo
  (`https://dfx.swiss/images/app/logo-dark.svg`) from `src/static/assets/logo-dark.svg` and the home
  screen's `https://dfx.swiss/images/app/berge.jpg` from `public/images/berge.jpg`
  (`e2e/helpers/passkey-brand-assets.ts`), and waits until every header logo has decoded before each
  shot: the bundled `DFX` image of the standalone design, or the remote `logo` image without it. The home tiles are not rendered while the passkey form is open. The wallet card background
  comes from the app file `/images/berge.jpg`; every other picture of another host comes from its copy in `e2e/fixtures/external/` (`e2e/visual/fixtures.ts`). A green run does not prove that the public host
  serves those bytes. A green
  run proves `/wallet` renders the spinner, the choice after a refused prompt (`Do you already have a DFX Web Wallet?` and
  Log in with existing wallet), the blocked card (`This browser has no passkey support` and Close), the signed-in
  wallet without a lock card from those fixtures, and that the address
  stays `/wallet`. It does not
  prove a real browser report, a real session, a real passkey ceremony, a real API, or that
  the image host keeps serving the same bytes.
- **The home Wallet tile visual spec answers the bootstrap itself.**
  `e2e/home-wallet-tile.spec.ts` fulfils geolocation-db with `CH`, the bootstrap GETs with
  fixtures and every `/v2/**` call with 401, so the home toolbox stays signed out. The
  navigation test replaces `window.PublicKeyCredential` with a class that reports passkeys as
  available. The BUY, SELL and SWAP images and the bottom picture come from their copies in
  `e2e/fixtures/external/`. A green run proves that the toolbox shows a fourth tile with the
  switch `walletEntryPoints` on and no flag, and, with the switch off (the two baselines), three tiles
  without `?feature=Passkey`, a fourth tile with alt text `Wallet` and the bundled
  `/images/wallet.jpg` after SWAP with it, and that clicking that tile opens `/wallet`
  with the `feature` parameter kept and the idle passkey card. It does not prove a real API,
  a real session, a real browser passkey report, a passkey ceremony, or that the image host
  keeps serving the same bytes.
- **`src/__tests__/navigation.test.tsx`: replaced menu modules and a rewritten address.**
  The file replaces `@dfx.swiss/react`, `@dfx.swiss/react-components`, `isWebComponent`,
  `useAppHandlingContext`, `useSettingsContext` (the key is the
  label), `useNavigation` and `NavigationLink` with stubs, and fakes `getBoundingClientRect`.
  The feature-flag hook is the real one; the tests set `?feature=` with
  `window.history.replaceState` because the menu reads `window.location.search`, not the
  `MemoryRouter` entry, and each case sets the switch `walletEntryPoints` itself. A green run
  proves which entries the menu lists for a role, a custody user and the passkey gate — including
  «Wallet» to `/wallet` with the wallet icon right after Swap with the switch on, with it off only
  with `?feature=Passkey`, never embedded and never in the small menu. It does not prove the real
  link component, the real router, the translated labels or the published icons.
- **`src/__tests__/navigation-link.test.tsx`: stubbed link component and app-handling context.**
  The file replaces `DfxIcon` and `StyledLink` from `@dfx.swiss/react-components` and
  `useAppHandlingContext` with stubs, and runs the real `NavigationLink` and `useNavigation`
  inside a `MemoryRouter`. A green run proves that a menu click on `/wallet` keeps the current
  query string (e.g. `?feature=Passkey`) and that an absolute URL only closes the menu. It does
  not prove the published link component, a browser address bar or the `/wallet` screen.
- **The key pair login visuals answer the login's three API calls themselves.** `e2e/login-wallets.spec.ts` ("shows the
  key pair login on a phone") fulfils `GET /v1/auth/invite/config` without and then with `keyPairLogin`,
  `POST /v1/auth/keyPair/challenge` with a numbered test challenge and `POST /v1/auth/keyPair` with a 401, on top of the
  bootstrap of the entry below. The routes only bring `/login/key-pair` into the four photographed states. A green run
  proves how these states look; it does not prove that the DFX API offers the login, issues such a challenge, checks a
  signature or refuses one. `e2e-stack/specs/auth.spec.ts` tests the login against the real API.
- **The key pair login unit test replaces the SDK and the app contexts.** `src/__tests__/connect-key-pair.test.tsx`
  stubs `useAuth`, `useSessionContext` and the settings and wallet contexts (translation returns the key) and answers the
  three calls itself. A green run proves what the page passes to the calls, its messages and that a left page changes
  nothing, against that harness. It does not prove the requests the SDK sends, the API's answers, a real signature or a
  real session.
- **The login wallet selection visual spec answers the bootstrap itself and runs on a test host.**
  `e2e/login-wallets.spec.ts` fulfils geolocation-db with `CH`, the bootstrap GETs with fixtures
  and every `/v2/**` call with 401, so `/login/wallet` stays signed out. The navigation test
  replaces `window.PublicKeyCredential` with a class that reports passkeys as available. The suite
  runs on `localhost`, which `src/util/test-network.ts` counts as a test network host. The login's selection
  (`/login` → Crypto wallet and `/login/wallet`) offers no `DFX Web Wallet`; both entries are photographed on the
  desktop and at 390×844, in the wallet card and in the tile grid of `?borderless=1` and `?headless=true`. The
  image-backed wallet
  choices use the app's own files under `public/images/wallets/`; the passkey-backed `DFX Web Wallet`, which the
  spec opens on `/connect`, keeps develop's `DfxIcon` wallet fallback: its feature-tree tile is not a wallet tile (it
  has no `wallet` field), so the choice does not render the tile image,
  the hardware-wallet choice shows the same fallback, and the command-line choice shows `>_`. The phone case opens
  `/login/wallet` at 390×844. The
  Monero and TRON cases start on `/?lang=en` and click the feature-tree paths Buy → Monero and Buy → TRON → TRX,
  so the final choice lists inherit the wallet design. Remote tile pictures on those unphotographed intermediate
  pages are served by the shared visual fixture from each picture's own committed copy under
  `e2e/fixtures/external/dfx.swiss/images/app/`. A green run proves that on `/login/wallet` the first two buttons have
  the accessible names `MetaMask or Rabby` and `Hardware wallet` in that order, that neither `/login/wallet` nor
  `/login` → Crypto wallet renders a `dfx-passkey-wallet` tile, that no button contains `Alby`,
  that no `dfx-wallet` tile is rendered, that `Hardware wallet` has no image and shows the wallet fallback icon,
  that exactly six images use `/images/wallets/` and decode with non-zero
  dimensions, that `MetaMask or Rabby` contains exactly `metamask.svg` and `rabby.svg`, that no image uses
  `dfx.swiss/images/app/`, and that at phone width the combined MetaMask/Rabby logo and each of its images measure
  32 and 20 px respectively. It also proves that the hardware sub-page shows
  BitBox, Ledger and Trezor, the Monero sub-page shows Cake Wallet, Monero Wallet and the command-line wallet, and the
  TRON sub-page shows Trust Wallet, TronLink and the command-line wallet, with each local logo path present and
  decoding, and that clicking `DFX Web Wallet` on `/connect` opens `/wallet` with the `feature` parameter kept and
  the idle passkey card. It does not prove the rule of a host that is no test network host while `walletEntryPoints`
  is off (no tile without `?feature=Passkey`; the unit test `src/__tests__/wallet-ungated.test.tsx` covers it on
  `/connect` with a replaced page host and that switch set by the test), a real API, a real browser passkey report, a passkey ceremony, or that a logo file shows
  the brand named by its path (the screenshots cover the rendered appearance).
- **The embedded-title visual spec answers the API itself and stores a synthetic account token.**
  `e2e/embedded-title.spec.ts` first opens the app origin in the top page and then loads the home and account routes
  in a same-origin iframe. It fulfils geolocation and every `/v1/**` and `/v2/**` request with local fixtures; the
  account case plants a synthetic unsigned JWT in `dfx.authenticationToken` before navigation and uses synthetic user
  data with the account screen's trading limit and volume fields. Account list endpoints return arrays, while the
  referral and profile endpoints return objects. After each screenshot, the spec also checks that the dev server's
  error overlay is absent inside the iframe. A green run proves that the embedded home page and the loaded signed-in
  account page render exactly `DFX` in the header, never `DFX services`, with the home toolbox and account activity
  content visible and without that iframe error overlay. It does not prove a real API, production authentication, an
  embedding partner's host page or permissions, or any account data.
- **The signed-out navigation-menu visual spec answers the bootstrap itself.**
  `e2e/navigation-menu.spec.ts` fulfils geolocation-db with `CH`, the bootstrap GETs with fixtures and every `/v2/**`
  call with 401, then opens the burger menu on the loaded home page. A green run proves that the signed-out menu is
  visible at 1280×1040, contains the `Login` action but no `Logout` action, and that its first SVG uses the wallet
  accent fill `rgb(30, 110, 247)`. It does not prove a real API, a real session, the destinations behind the menu
  entries, or the signed-in menu.
- **The full-stack wallet selection case runs on the stack hostname.**
  In `e2e-stack/specs/auth.spec.ts`, `/login/wallet` opens on the stack frontend host (default
  `frontend.e2e.test`), which is not a test network host, so the host does not show the DFX Web Wallet tile by itself.
  Without `?feature=Passkey` the case runs with the switch `walletEntryPoints` on (test.json) and expects no tile, since
  the login's selection never offers it; with `?feature=Passkey` the case switches `walletEntryPoints` off, so only the
  flag can show it, finds no tile on `/login/wallet` and then opens the tile on `/connect`, which offers it. A green run
  proves on that hostname that `/login/wallet` offers no DFX Web Wallet tile, that the flag shows the tile on `/connect`
  with `walletEntryPoints` off, that neither the DFX Bitcoin app nor Alby is offered, and that the tile opens `/wallet`
  with `feature` kept. Its absence without flag
  and switch is the case "with the switch off a normal visitor sees no entry point" of
  `e2e-stack/specs/wallet-entry-points.spec.ts`. It does not prove the DEV/STG hosts, which only the unit test with a
  replaced `isTestNetwork` covers, or a passkey ceremony behind `/wallet`.
- **`src/__tests__/wallet-entry.test.tsx`: link tile.**
  The Wallet link tile is a literal in the mocked page tree and `navigate` is a `jest.fn`; a
  green run proves only that a tile with `link` calls `navigate` with that route, carries its
  title as alt text, and is hidden on its own route. It does not prove the real router or the
  real feature tree (`src/__tests__/feature-tree.test.tsx` checks the real tree entry and its
  flag gate).
- **The sitemap visual spec answers the bootstrap itself and plants an admin token.**
  `e2e/sitemap.spec.ts` fulfils geolocation-db, the bootstrap GETs and `/v2/**`, and stores
  a synthetic Admin JWT. The shell's pictures from dfx.swiss come from their copies in
  `e2e/fixtures/external/`. A green run proves the sitemap renders the Passkey login
  (`/wallet`) link from that fixture. It does not prove a real admin session, a real API, or
  what the image host serves today.
- **The connect-screen unit test replaces every wallet tile.**
  `src/__tests__/connect-wrapper.test.tsx` replaces `@dfx.swiss/react`, the other modules the wallet
  context imports, the settings context, the component stack, and each connect tile, including the passkey tile, with a stub. The app-handling context is replaced and its `isEmbedded` flag is set by the test. A green run proves
  the wrapper renders the stub named by every value of the real `WalletType` with the wallet,
  blockchain and connect flag it was given, passes the cancel handler through, and renders nothing for
  an unknown type or the removed Alby wallet. When that flag is set, every wallet type except the
  passkey renders its own connector and no "Open in its own tab" link, and the passkey case renders
  the frame note (its two texts and the link to `/wallet` in a new tab) and not the passkey stub. The
  source scan parses every `.ts`, `.tsx`, `.js` and `.jsx` file under `src/` outside the `__tests__` folders (test
  files are not a render path) and finds `connect-passkey` named as a module only in `connect-wrapper.tsx`, through
  an import or export declaration,
  `import = require`, or an `import()` or `require()` with a string literal; it does not prove that no render path
  reaches the component through a computed specifier or without importing it by name. It
  does not prove the real tiles, a real session, a real translation, the published stack, or the real
  embedding detection.
- **The wallet-context unit test replaces the SDK hooks.**
  `src/__tests__/wallet.context.test.tsx` replaces `@dfx.swiss/react` auth, session and user hooks with
  in-memory stubs. A green run proves the context calls those stubs for login, logout and storage.
  It does not prove a real login or the published SDK.
- **The feature-tree unit tests replace the flag hook and the SDK enum.**
  `src/__tests__/feature-tree.test.tsx` replaces `@dfx.swiss/react`, the feature-flag hook and `isTestNetwork` from
  `src/util/test-network.ts`. A green run proves the passkey nodes follow the stubbed flag, and that the
  DFX Web Wallet tile of the wallet selection also shows when the stubbed host check reports a test network.
  It does not prove the real flag service, the real page host or the published SDK; the real flag hook and
  host check against a replaced `window.location` run in `src/__tests__/wallet-ungated.test.tsx`.
- **The install-hint unit test replaces device detection and the component library.**
  `src/__tests__/install-hint.test.tsx` replaces `react-device-detect`, `react-i18next`, the settings
  context (the key is the text), `@dfx.swiss/react`, the other modules the wallet context imports, and
  `@dfx.swiss/react-components`. A green run proves the hint branch follows the stubbed device flags.
  It does not prove a real browser, a real translation or the published components.
- **The entry unit test replaces the font package.**
  `src/__tests__/index.test.ts` replaces `@fontsource-variable/inter` with an empty module.
  A green run proves the entry imports that module before startup. It does not prove a browser loads
  the font file.
- **The KYC wallet-mismatch visual spec answers the user endpoint itself.**
  `e2e/kyc-wallet-mismatch.spec.ts` fulfils the user routes with a built user and the placeholder
  address `0x1111111111111111111111111111111111111111`, and does not call a live API. A green run
  proves the mismatch hint renders for that fixture. It does not prove that the hint comes from a
  real session or a real API response.
- **The KYC link prompts visual spec answers the user endpoint itself.**
  `e2e/kyc-link-prompts.spec.ts` fulfils the user routes with a built user whose KYC code is
  `handbook`, opens `/kyc` with a placeholder code of another account and with a step parameter, and
  does not call a live API. A green run proves the account prompt and the step confirmation render
  for that fixture. It does not prove a real session, a real KYC response, or what the buttons do.
- **The KYC screen flow unit test replaces the SDK, the app contexts, navigation and the components.**
  `src/__tests__/kyc-screen-flow.test.tsx` renders the real `KycScreen` in a memory router with in-memory
  session, auth, user and KYC hooks, a stubbed navigation hook (routed to the memory router in some
  cases), stubbed settings and app-handling contexts and passthrough components. A green run proves the
  screen's branches against those stubs: which KYC code it uses, when it asks before using a link's code
  or starting a step, and which results it drops. It does not prove a real session or account change, a
  real KYC response, the real navigation hook, or the real timing of the SDK's user and session updates.
- **The KYC helper hook unit test replaces the SDK, the settings context and navigation.**
  `src/__tests__/kyc-helper.hook.test.tsx` runs the real `useKycHelper` with mirrored SDK enums, an
  in-memory user, an identity translation and a recorded `navigate`. A green run proves the formatting
  functions and the location and router state `startStep` asks for. It does not prove the real
  translations, that the router delivers that state to the KYC screen, or a real step start.
- **The account screen coverage test replaces the SDK and the component library.**
  `src/__tests__/account-screen-coverage.test.tsx` replaces the user, auth, session, API and
  transaction hooks with in-memory stubs, and replaces the styled components with passthrough
  markup. A green run proves those stubs exercise the profile, address, referral and PDF branches.
  It does not prove a live user, a live transaction list, a real address switch, or that the
  production components render.
- **The support-issue screen panels test replaces the API hooks, the session, the router and the child
  components.** `src/__tests__/support-dashboard-issue.screen.panels.test.tsx` replaces
  `@dfx.swiss/react` (session and enums), the component library, `useParams`, the guard, navigation,
  layout, split-pane, draft and staff-name hooks, the settings context, the support-dashboard and
  compliance API hooks, and the formatting, draft, placeholder, file and shortcut helpers. The info
  panels, message list, file preview, limit-request decision form, note panel, template pickers and
  error hint are stand-ins that expose their callbacks; the blob URL functions are stubbed. A green run
  proves that the screen follows those stubs through its branches. It does not prove a real API,
  session or navigation, or that the real child components or helpers work; the real tests are in
  `e2e-stack/specs/support-dashboard.spec.ts`.
- **The order form coverage test replaces the order hook and the SDK.**
  `src/__tests__/order-interface.test.tsx` supplies a hand-built order state and replaces the SDK
  enums, the order hook, the debounce hook and the payment-info component. A green run proves the
  form follows that stub, including which address label it shows. It does not prove a live quote,
  a live balance lookup, or a real payment-info request.
- **The full-stack harness answers Scorechain through the API's loc mock.** The harness enables the Scorechain,
  risk-status, buy-gate, sell-gate, debug-endpoint and RealUnit-customer-export processes, the payment-link processes
  and the fiat balance process of the "Known gaps" entry below, and permits the request side of the tax
  self-certification, which stays off outside its own spec (same entry) (`DISABLED_PROCESSES=*,!Scorechain,!UserDataRiskStatus,!Buy,!Sell,!SupportDebug,!PaymentLinkPayment,!Lightning,!PaymentAddressPool,!BuyFiatOutput,!RealUnitCustomerExport,!FiatBalance,!KycTaxResidence`, set for the api service in
  `e2e-stack/compose.yml`, which overrides the same value in `e2e-stack/env/api.env`), and `e2e-stack/env/api.env`
  maps the address of
  `testWallet(7700001)` to the mock form `SanctionList` and the address of `testWallet(7700002)` to the
  mock form `NoCoverage` in `SCORECHAIN_LOC_MOCK`; every other address gets `NoRisk`. `Buy`, `Sell`, `PaymentLinkPayment` and `RealUnitCustomerExport` are the request gates the API checks on the buy, sell, payment-link pay and RealUnit customer export routes, not
  jobs, so the processing chain still never executes on that API (the payment chain's own API, `api-payments`, is the
  exception: see the entry on the payment chain). The mock answers after `SCORECHAIN_LOC_MOCK_DELAY_MS` (5 s),
  and the tests prove the form is usable before that answer arrives.
  `e2e-stack/specs/sell-swap.spec.ts` proves that the sell page shows no banner for `Ok` and the
  banner for `LikelyReturn`, through the real API and database. A third test opens the sell page on
  Ethereum with the `NoCoverage` address, which Scorechain has no data on, and proves the API answers
  `Ok` (a sell precheck treats `NoCoverage` as evaluable "no data"), shows no banner and stores the
  precheck screening with severity `NoCoverage`. The `Unknown` answer is not reachable on a sellable
  chain in this harness: the `loc` sell chains are all covered by Scorechain except Monero, which the
  EVM command-line login cannot use. `Unknown` is covered only by the unit test of
  `src/components/sell-address-check-hint.tsx` (`src/__tests__/sell-address-check-hint.test.tsx`),
  which replaces the API and is not a full-stack case.
  A green run does not prove what the real Scorechain returns for an address, or that the API stays
  within its 15-second bound against the real provider.
- **The full-stack harness stores support and KYC blobs in memory, not in object storage.** With `ENVIRONMENT=loc`, the API's
  storage factory returns `MockStorageService` (`e2e-stack/compose.yml` has no object-storage service).
  `e2e-stack/specs/support-dashboard.spec.ts` transfers an umlaut-named support attachment into the KYC
  file through the real screen, API and Postgres, and verifies the resulting `kyc_file` row and message
  link. A green run proves that path and its naming; it proves neither the object-storage PUT of the support
  attachment nor the object-storage PUT of the KYC copy with the percent-encoded `originalFileName`
  metadata header, which is the transport that failed before backend#6162. Production object storage is not
  only S3/MinIO: the backend storage factory can also write to Azure Blob Storage (`STORAGE_WRITE_MODE=azure`).
- **The sell address check visuals answer the API themselves.** `e2e/sell-address-check.spec.ts` uses a synthetic
  unsigned JWT and fulfils the sell bootstrap calls and `GET /v1/sell/address-check` with `LikelyReturn` and
  `Ok`. It also answers `PUT /v1/sell/paymentInfos` (and `PUT /v1/sell/quote`) with a synthetic quote so the
  sell form shows its normal exchange rate and payment information. A green run proves how the sell page renders
  the banner and its absence for those answers. It does not prove production auth, that the API answers
  `LikelyReturn` for a real address, or that the API returns that quote.
- **The sell KYC-0 link visual answers the API itself.** `e2e/sell-kyc0-link.spec.ts`
  (`Sell - KYC level 0 without bank account`) passes a synthetic unsigned JWT as `session` and fulfils the bootstrap
  GETs (`/v1/language`,
  `/v1/fiat`, `/v1/asset`, `/v1/country`, `/v1/setting/infoBanner`), `GET /v1/bankAccount` with an empty list,
  `GET /v1/sell/address-check` with `Ok`, `GET /v2/user` with KYC level 0 and the capability
  `canLinkVerifiedAccount` the API derives from it (the link follows only an explicit `true` of the capability; a
  missing or malformed field hides it, whatever the level) and `POST /v1/log/clientError`. Unmatched
  `/v1/**` and `/v2/**` calls get `501`. A green run proves how `/sell` renders the "I am already verified with DFX"
  link below the IBAN selection for those answers. It does not prove production auth, that the API returns them, or
  that the link works; the full-stack case in `e2e-stack/specs/sell-swap.spec.ts` follows it.
- **The tax residence trade visuals answer the API themselves.** The quote-hint cases of
  `e2e/kyc-tax-residence.spec.ts` (`installTradeApi`) fulfil the trade bootstrap GETs, `GET /v1/sell/address-check`
  with `Ok`, `GET /v1/buy/personalIban` with an empty list and `GET /v2/user` with a synthetic customer at KYC level
  50 whose `capabilities` are the API's answer for that level (`requestLimitIncrease` available,
  `canLinkVerifiedAccount` false), and they answer every quote with `TaxResidenceRequired`. Unmatched `/v1/**` and
  `/v2/**` calls get `501`. A green run proves how buy, sell and swap render the tax residence hint for those answers,
  without the link to an already verified account. It does not prove production auth or that the API returns those
  capabilities or that quote error.
- **The full-stack `/sell` link case ends at "No matching account was found."** The case in
  `e2e-stack/specs/sell-swap.spec.ts` that follows "I am already verified with DFX" from `/sell` sets the KYC level
  to 0 by SQL through `createUser`, which also sets a mail, so ContactData is already complete and `/link` shows "No matching account was found." instead of the mail form (the same finding as
  the `/link` cases in `e2e-stack/specs/kyc.spec.ts`). Its Back runs the same return to `/sell` as the OK after the
  merge mail was sent. A green run of that case does not prove the mail form on `/link`, the merge mail or its
  confirmation; the merge case below covers those.
- **The full-stack `/buy` link cases cover KYC level 0 and 30 after a rejected quote.** The cases in
  `e2e-stack/specs/buy.spec.ts` drive a CHF-to-ETH quote through the real screen, API and database. The KYC-0 case
  follows "I am already verified with DFX" to `/link`, reaches "No matching account was found." because `createUser`
  sets a mail, and proves that Back returns to `/buy` with the amount after `KycRequired` or `KycDataRequired`. The
  KYC-30 case receives `KycRequired` and proves the link stays absent. A green run does not prove the mail form,
  merge mail or confirmation, or that trade approval was obtained through the product path.
- **The full-stack `/sell` merge case models the partner WebView and the mail app with two browser contexts.**
  The case in `e2e-stack/specs/sell-swap.spec.ts` that enters the mail of a verified account on `/link` signs up a
  fresh wallet without a mail as the KYC level 0 account and takes the verified account from `createUser`, which sets
  its KYC level to 50 and its personal data by SQL. The test page stands for the partner's WebView: it opens `/sell`
  with `address` and a `signature` the harness signs for that wallet, the amount, the asset and the partner redirect
  URI. Because `/link` is opened from `/sell` with `setRedirect`, the app sends the `/sell` page as `redirectUri` with
  the contact data, and the case checks that body and that the merge mail's `return-url` equals it (backend
  `develop` since DFXswiss/backend#6352). The case reads the merge mail from the `notification` table and opens its
  link in a new browser context (`browser.newContext()`), which shares no cookies, `localStorage` or
  `sessionStorage` with the WebView: it stands for the mail app or another browser where nobody is signed in. Opening
  the link only shows the preview; the case clicks "Add wallet address", then asserts the confirmation and that
  "My account" opens `/account` with the verified account's `code`, not the `return-url`. Back on the WebView, OK
  reloads the user with the session of the merged-away account, which the API rejects with 401. Since SEC-084 the app
  never sends the launch signature a second time: the case asserts that no `POST /v1/auth` follows, that the session
  ends and that the page goes to `/login`, and that the launch signature is in neither `localStorage` nor
  `sessionStorage`. A green run does not prove that a mail reaches a mailbox, that a real
  mail app or WebView keeps its storage as a browser context does, what `/account` shows without a session (the case
  checks only the target the button opens), or that a verified account reaches level 50 through the product path.
- **The full-stack `/sell` merge case with a session confirms the mail in the signed-in browser context.** A second
  case in `e2e-stack/specs/sell-swap.spec.ts` starts like the partner case above (two new accounts of the same kind, the `/sell`
  launch with `address`, `signature`, amount, asset and partner redirect URI, the mail form on `/link`, the
  `redirectUri` check and the merge mail from the `notification` table), but opens the mail's link in a new page of
  the WebView's own browser context (`page.context().newPage()`). That page shares the cookies and `localStorage`,
  and with them the signed-in session, but starts with its own empty `sessionStorage`. The case clicks
  "Add wallet address" on the preview, asserts the confirmation and the completed `account_merge` row, then clicks
  "My account" and expects `/sell` with the amount,
  the partner redirect URI in `sessionStorage`, no `session` left in the address bar and a session whose `account` is
  the verified account's `userDataId`. A green run does not prove that a real mail app opens the link in the browser
  where the partner WebView is signed in, that a mail reaches a mailbox, or what the WebView page itself shows after
  the confirmation in the other page.
- **The single-use sign-in challenge (SEC-084) runs full-stack only against a backend that issues none.** The
  harness builds the backend from `develop`, which does not issue the challenge of DFXswiss/backend#6214 yet. The
  full-stack cases of `e2e-stack/specs/auth.spec.ts` that log in with the command-line wallet and with an injected
  wallet read the answer of `GET /v1/auth/signMessage` and the body of `POST /v1/auth` and accept both shapes: the
  challenge signed and sent back when the API issues one, the static message without a `challenge` when it does not.
  A green run against today's backend proves only the second shape. The cases for a custodial Lightning address
  (static message, no `challenge`, a second sign-in with the stored signature), for a failed sign-in and for the
  expiry of the shown challenge (the page clock moved forward) branch on the issued shape: against today's backend
  they prove that the static message stays and is sent without a challenge, not that a new challenge replaces the
  old one. The challenge path is proven by `src/__tests__/wallet-context.test.tsx`,
  `src/__tests__/connect-cli.test.tsx` and `src/__tests__/sign-in-challenge.hook.test.ts` against a replaced API;
  they do not prove that the backend accepts what the app sends.
  No pull request of this app is paired with DFXswiss/backend#6214 or waits for it (see
  [No app pull request waits for the backend](../CONTRIBUTING.md#no-app-pull-request-waits-for-the-backend)); this
  repository has no `e2e-companion.json`. Because the cases accept both shapes, the same cases prove the challenge
  shape in the stack once the backend's `develop` issues it. Until then that shape is not proven full-stack.
- **A widget ignoring a stale redirect URI in the session store is proven by the unit test only.**
  `src/__tests__/app-handling-context.test.tsx` ("does not take the redirect URI an earlier widget left in the
  session store") puts a value in `sessionStorage['dfx.srv.redirectUri']`, mounts the real app-handling context in
  widget mode and checks that `redirectUri` stays unset and `canClose` false. `e2e-stack/specs/widget.spec.ts` has no
  full-stack case for it, because the difference is not visible from outside the closed shadow root: in widget mode
  `closeServices` and `handOff` never navigate to or call the redirect URI, and the back buttons that read `canClose`
  are hidden for every embedded app. A stale value only makes `canSendTransaction()` true without an active wallet,
  which changes the submit label on `/sell`, `/swap`, `/sell/info` and the order payment information, and makes the
  submit call the host's `onClose` callback instead of showing the deposit details. Both need a logged-in user to
  fill and submit a form inside the shadow tree. The shipped root is closed; only the test-only `forceOpenShadowRoots`
  lets Playwright reach it, and no full-stack case fills a form inside the widget as a logged-in user yet.
- **The widget session full-stack cases plant the stored state and read the session from outside the shadow root.**
  The SEC-076 cases in `e2e-stack/specs/widget.spec.ts` get the JWT straight from the API (`signatureLogin`), write
  `dfx.authenticationToken` or `dfx.srv.queryParams` (with `redirect`, `type` and a prefill mail, as builds before
  the fix stored them) into the host page's `localStorage` as the starting state, and judge "logged in" by API
  requests carrying that token, by that key and by `dfx.srv.activeWallet`, never inside the closed shadow tree. That
  a host-URL `redirect` or `type`, a stored `redirect` or prefill data, or a host-URL `?feature=` changes nothing is
  proven by the unit tests (`app-handling-context.test.tsx`, `feature-flag.test.ts`) only. A green run does not
  prove which screen the widget shows, that a stored `redirect` does not navigate it, or that a real earlier widget
  version wrote those values.
- **The sell-info visuals answer the API themselves.** `e2e/sell-info.spec.ts` passes a synthetic unsigned JWT
  (`alg: none`, role User, Ethereum wallet address, expiry one hour ahead) as `session`, so it needs no live login,
  and fulfils the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`, `/v2/user`), `PUT /v1/sell/paymentInfos` with a quote carrying `AmountTooLow` or
  `KycRequired`, and `POST /v1/log/clientError`. Unmatched `/v1/**` and `/v2/**` calls get `501`. A green run proves
  how `/sell/info` renders those two answers. It does not prove production auth, that the API returns them for a
  given amount or account, or that the client-error endpoint stores the report.
- **The wallet sell bank-account dialog visual answers the DFX API itself.**
  `e2e/wallet-sell-bank-account-dialog.spec.ts` opens the fixture DFX Web Wallet of `e2e/helpers/passkey-wallet.ts`
  (its wallet-api answers and in-page authenticator) and answers the wallet's DFX sign-in itself:
  `GET /v1/auth/signMessage` with the local API's login text for the address asked (`[loc]_` prefix), which the
  wallet's SDK signs, and `POST /v1/auth` with a synthetic unsigned JWT (`alg: none`, role User) for the address that
  signed. It fulfils `GET /v2/user` with a synthetic customer at KYC level 30, `GET /v1/asset` (one BitcoinRegtest
  BTC), `GET /v1/fiat`, `GET /v1/bankAccount` with an empty list, `GET /v1/sell/address-check`, the sell quote
  (`PUT /v1/sell/paymentInfos` or `/v1/sell/quote`) from `quoteFixture` and `POST /v1/log/clientError`; any other
  `/v2/**` call gets `404` and fails the test. A green run proves how the add-bank-account dialog of `/wallet/sell`
  renders over the sell form and that its close control, Escape and its backdrop return to the form with the amount
  kept. It does not prove a DFX sign-in or its signature check, a quote, that a bank account is stored, or any sell.
  Its over-balance case answers `GET /v1/bankAccount` with one synthetic active account instead and fills an amount
  above the fixture wallet's 150,000 sats; a green run proves only how the blocked state renders (balance message,
  no payment text, no general error, a disabled confirmation with its disabled colour), not the balance wallet-api
  reports, a quote or that nothing is sent. The same spec opens the app's own `/sell` with a synthetic unsigned session JWT (`alg: none`, role User, Ethereum
  address) and fulfils `GET /v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount` (one synthetic account),
  `/v1/country`, `/v1/setting/infoBanner`, `/v1/sell/address-check`, `/v2/user`, `PUT /v1/sell/paymentInfos` from
  `quoteFixture` and `POST /v1/log/clientError`; any other `/v1/**` or `/v2/**` call gets `501` and fails the test. A
  green run proves how the full-screen bank-account list renders below the app header and that its close control and
  Escape return to the form; it does not prove the session, the account list of a real customer or a quote. The real
  test of the wallet dialog's ways back is the `/wallet/sell` case of `e2e-stack/specs/passkey-wallet.spec.ts`.
- **The wallet trade-unavailable visuals answer the DFX API themselves.** `e2e/wallet-trade-unavailable.spec.ts`
  opens the fixture wallet of `e2e/helpers/passkey-wallet.ts` and answers its DFX sign-in like the wallet sell
  bank-account dialog visual: the login text of the wallet's own address and a synthetic unsigned JWT
  (`alg: none`, role User, BitcoinRegtest). It fulfils `GET /v2/user` with a synthetic customer at KYC level 30,
  `GET /v1/asset` with one BitcoinRegtest BTC that is not sellable (sell page) or not buyable (buy page),
  `GET /v1/fiat`, `GET /v1/bankAccount` and `GET /v1/buy/personalIban` with an empty list and
  `POST /v1/log/clientError`; any other `/v1/**` or
  `/v2/**` call outside `/v1/wallet/` gets `404` and fails the test. A green run proves how `/wallet/sell` and
  `/wallet/buy` render their notice instead of the form. It does not prove what the real API reports for a chain;
  the closed-chain case of `e2e-stack/specs/passkey-wallet.spec.ts` drives both notices against the real API.
- **The visuals of a changed offer on the other sale pages answer the DFX API themselves.** Three cases of
  `e2e/wallet-sell-flow.spec.ts` pay from the same fixture wallet on the app's sell form (`switchSellFlowOff`), on
  `/sell/info` with the link parameters the wallet was opened with, and on the sale into a fiat balance. They answer
  `PUT /v1/sell/paymentInfos` or `PUT /v1/fiatBalance/sell` with an offer and with a lower one at the confirmation, and
  the question of `/sell/info` whether the sale arrived with `404`. A green run proves that each page shows the new
  offer with its notice and that no payment is prepared. It does not prove a quote, a balance or a payment of the real
  APIs.
- **The wallet sell flow visuals answer the DFX API and wallet-api themselves.** `e2e/wallet-sell-flow.spec.ts` opens
  the fixture wallet of `e2e/helpers/passkey-wallet.ts` and answers the DFX API of `/wallet/sell` with the synthetic
  fixtures of `e2e/helpers/wallet-sell-fixtures.ts`: the DFX sign-in as for the wallet buy (or a `503` for the sign-in
  case), `GET /v2/user` (KYC level 50, or 10 for the verification case and the case of the screening notice, with the
  `capabilities` the API derives from that level, which the wallet reads instead of the level), `GET /v1/asset` with
  one BitcoinRegtest BTC (not sellable for the case of the chain DFX sells nothing on), `GET /v1/fiat` (CHF and EUR),
  `GET /v1/bankAccount` with two accounts of placeholder IBANs of zeros (or none, or a `503`),
  `PUT /v1/bankAccount/:id`, `/v1/sell/address-check`, `PUT /v1/sell/paymentInfos` with a quote whose deposit is the
  fixture wallet's payment destination (or `AmountTooLow`, `KycRequired`, `LimitExceeded`, a `400`, a `503`, or no
  answer at all) and `POST /v1/log/clientError`; any other call outside `/v1/wallet/` gets `404` and fails the test.
  wallet-api is the fixture wallet's: it prepares a payment of 0.0005 BTC the device verifies, confirms it with the
  desk passkey and accepts its submit (or refuses it, answers that the payment can no longer be sent, or leaves it
  without a definite answer for the kept payment; one case answers the confirmation with a lower offer), and
  after the submit its account answer names the payment as broadcast. A green run proves that every step and state of
  the sale fits the ten sizes of the wallet buy without scrolling, that on its eleven low sizes the content area may
  scroll and nothing is cut off, that the open account menu lies inside the window, and how the screens look. It does
  not prove a quote, a fee, a bank account or a payment of the real API and wallet-api, nor that DFX books the sale; a
  refused DFX login (`401`) is no state of the page here, since the app ends the session, and
  `src/__tests__/wallet-sell-flow.test.tsx` covers its notice. The real tests are the sell cases of
  `e2e-stack/specs/passkey-wallet.spec.ts` and `e2e-stack/specs/passkey-transaction-confirmation.spec.ts`, which quote
  against the real API and pay the quoted deposit address from a real regtest wallet; no real bank payout is part of
  either. The sell cases of `passkey-wallet.spec.ts` start the sale only once wallet-api has read every address the
  wallet asked about after its reload, so they do not prove a sale pressed before that, which wallet-api refuses with
  `409 AccountSyncPending` and the page answers with its sentence. The cases of the app's sell form in the wallet page (`e2e/wallet-sell-bank-account-dialog.spec.ts`, the sell
  case of `e2e/wallet-trade-unavailable.spec.ts` and the failed sign-in of `e2e/passkey-wallet-states.spec.ts`) set
  `window.__dfxWalletSellFlowOff` before the page loads (`switchSellFlowOff`), so they show `/wallet/sell` as a build
  with the switch `walletSellFlow` off has it.
- **The wallet swap visuals answer the DFX API and wallet-api themselves.** `e2e/wallet-swap-flow.spec.ts` opens the
  fixture wallet of `e2e/helpers/passkey-wallet.ts` with the fixtures of `e2e/helpers/wallet-swap-fixtures.ts`:
  `GET /v1/wallet/config` with `assetList` on and `dfxSwap` on (or off), `GET /v1/wallet/swap/assets` with one source
  (Bitcoin Onchain) and one target (the Lightning balance, Spark), or none, the DFX sign-in as for the wallet sell and
  for the Spark address, and `PUT /v1/swap/paymentInfos` with an order (or `AmountTooLow`, `KycRequired`,
  `LimitExceeded`, a `400`, a `503`, an order that runs out after four seconds, or no answer at all). wallet-api's
  prepare and submit of the Bitcoin payment are answered by the desk routes of the fixture wallet; the Spark session is
  a script (`window.__dfxHandbookSpark`) that only names the wallet's Spark address and sends nothing. A green run
  proves that the steps and states fit the display, how they look, that the order names the two assets and the amount
  without `includeTx`, and that without the feature or without a pair the wallet shows no entry, leaves `/wallet/swap`
  and asks for no order. It does not prove a rate, a fee, a signature or a payment of the real services, nor that DFX
  carries a swap out.
- **The unit tests of the wallet swap script the DFX API, wallet-api and the wallet's signer.** `passkey-swap`,
  `wallet-swap-logic`, `wallet-swap-bitcoin`, `wallet-swap-flow` and `wallet-swap-page` in `src/__tests__/` prove which
  pairs are offered (only those paid from Bitcoin), how an order and its refusals are read, that a prepared payment
  whose destination or amount differs from the order is never signed, that an order which runs out during the
  confirmation is not signed, that a payment whose answer was lost is followed by its own transaction and frees no
  second payment until it is confirmed or cancelled, that a tab loaded again finds a payment on its way in wallet-api's
  account answer (the rows with `swap`) and stores nothing about it on the device, and what each end of a payment
  shows. They do not prove the shape of a real answer, nor that a real wallet-api lists such a row after a reload. The sign-in of the Spark address for a swap into the Lightning balance is proven only there
  (`passkey-dfx-account`), against scripted answers of the DFX API's login.
- **The full-stack case of the wallet swap answers the order of the DFX API inside the browser.**
  `e2e-stack/specs/passkey-swap.spec.ts` runs the DEV build against wallet-api in DEV with its Spark simulator. It reads
  wallet-api's features `dfxSwap` and `assetList` and checks the position it finds, for a passkey wallet and, while
  `emailPasswordLogin` is on, for an e-mail account. Off (or absent, as in a wallet-api without the feature), a green run
  proves that a wallet with a Lightning balance has no entry, that `/wallet/swap` leads to its home, and that neither the
  pairs nor an order are asked for. On, it proves the same three things, because the wallet pays a swap only from
  Bitcoin and the harness names no such pair: its DFX API lists `Spark/BTC` as not buyable, so wallet-api names no
  Lightning balance as a target; the case fails when wallet-api names a pair paid from Bitcoin, so that the payment gets
  its own case then. So it proves no order, no signature and no payment of a swap, nor a rate, a fee or a limit of the
  real DFX API, that DFX books a payment or pays anything out, nor the one entry of the swap in the history. The page
  visit of `/wallet/swap` in the loc pair, whose wallet-api has the feature off, proves only that the wallet leads to
  its home.
- **The checks of the wallet's glass look answer every API themselves.** `e2e/wallet-glass-look.spec.ts` walks through
  the pages of `/wallet` (`e2e/helpers/wallet-walk.ts`) with the fixture wallet of `e2e/helpers/passkey-wallet.ts` and
  the fixtures of the buy, the sell, the support, the recommendations and the hardware wallets named in this list. It
  reads computed styles, places and sizes in Chromium and takes two pictures, Buy with more contrast and with forced
  colours. A green run proves that with the glass
  effect off no surface of these pages has a dark edge and every element keeps the place, size and text it has with the
  effect on, that surfaces are outlined where more contrast or forced colours are asked for, the measures of Buy, Sell
  and the fields, that `jsqr` reads the drawn payment QR codes, and the order and times of the sliding selection on
  Playwright's clock. The block `the red notices` of the file proves for eight notices, at 390 and 1280 px, that the
  explaining text is black and that the heading, where the notice has one, is red. It reaches them with failed answers
  of the DFX API (the sign-in on Send, Buy, Sell and the identity check, and the recommendations) and of wallet-api (a
  wallet that does not load, a refused destination), with a blocked code file of the send pages, and with a stand-in for
  the browser's QR detector that reads the refused code. A green run does not prove that a bank's app reads a code of
  the real API, that a real camera reads a code, how smooth the selection is on a device, or how Safari on an iPhone
  draws the glass.
- **The wallet buy flow visuals answer the DFX API themselves.** `e2e/wallet-buy-flow.spec.ts` opens the fixture
  wallet of `e2e/helpers/passkey-wallet.ts` (its login routes load CHF and EUR at the start) and answers the DFX API of
  `/wallet/buy` with the synthetic fixtures of `e2e/helpers/wallet-buy-fixtures.ts`: the DFX sign-in as above (for the
  two sign-in cases its signature request without an answer, or a `503`),
  `GET /v2/user` (KYC level 50, or 20 for the unverified case, 10 for the verification case, with the `capabilities`
  `canRequestPersonalIban`, `screeningNoticeRequired`, `requestLimitIncrease` and `canLinkVerifiedAccount` the API
  derives from that level, which the wallet reads instead of the level), one BitcoinRegtest BTC,
  `GET /v1/fiat` (CHF and EUR with `personalIbanAvailable`, CHF marked `false` for the case of the link's selector that does
  not apply), `GET /v1/asset` (or no answer at all for the case of the catalog that does not come),
  `GET /v1/bankAccount`, `GET /v1/buy/personalIban` (empty, one Yapeal IBAN for the personal IBAN cases, or no answer
  for the case of the open choice of the provider),
  `PUT /v1/buy/paymentInfos` with a quote whose bank details are placeholders of zeros (`AmountTooLow` below 10,
  `AmountTooHigh` above 50 000, or `KycRequired`, `TradingNotAllowed`, a provisional approval, a personal Bank Frick or Yapeal IBAN, a
  personal Bank Frick IBAN with the collection account and its payment request next to it, the
  collection account for the automatic Bank Frick request, a `400` with the code `KycRequired` for the Bank Frick
  request of the case of the refused personal IBAN and the collection account for its request without a provider, a
  quote without an IBAN, a `503`, a `401`, or no answer at all; without an answer within the quote deadline
  `QUOTE_TIMEOUT_MS` of 30 s the page says DFX could not be reached and offers to try again, which the spec drives with
  Playwright's clock; the one exception is the estimate below, whose deadline leaves the verification notice without a
  price), `PUT /v1/buy/quote` for the estimate, `PUT /v1/buy/paymentInfos/:id/confirm` (`200`, `500`, `409`
  already confirmed with the code `TRANSACTION_REQUEST_ALREADY_CONFIRMED`, `400` expired, `503` `TRANSACTIONS_PAUSED` of a paused buy, or no answer) and
  `POST /v1/log/clientError`; any other call outside `/v1/wallet/` gets
  `404`. The payment request is built from the final fields of the fixture's quote (its IBAN, BIC, remittance info,
  empty for a personal IBAN without one, and currency), as the DFX API builds it, and only for a valid quote or a
  provisional approval: for CHF an SVG of the Swiss QR code of its SPC text, drawn by the fixture with the app's own QR
  encoder (`qr.js`), for every other currency a GiroCode text with that currency in its amount line. The sizes are
  measured, and a screenshot at 390×844 is taken, for exactly these states: the DFX sign-in of `/wallet/buy` while it
  waits and when it fails; the wallet's config read that failed (`GET /v1/wallet/config` with `500` after the
  registration: the sentence and Try again in the buy's fitted screen); step 1 without an amount, with an offer (details
  closed, open, and open in EUR), with an offer while the choice of the provider is open (the account's personal IBAN
  rows without an answer: price and rate, Continue to transfer off; Playwright's clock stops the page's time once it
  shows, so neither the rows' own limit of 10 s nor that of the session's user passes, and every size checks the open
  state), with the held
  transfer whose confirmation has an unknown result (its figures, the inputs held, its notice and Continue to transfer), while the offer loads (details closed and open), below the
  minimum (details closed and open), above the maximum, an amount the buy does not take, verification first, trading not
  allowed for a complete account (`TradingNotAllowed`: the app's verification sentence without a button), DFX not
  reachable, the catalogue that does not come, incomplete bank details, the three notices of the personal IBAN (the
  link's Bank Frick selector for a currency `GET /v1/fiat` marks `personalIbanAvailable: false`, CHF here with EUR as
  the API's list the sentence names, no quote asking for a provider; the Bank Frick answer not verified; the link's
  provider not recognized; Bank Frick is asked only for the currencies of that list, as on the buy page);
  step 2
  as details, as the CHF QR bill and as the EUR GiroCode, of a provisionally approved and unverified account, with the
  personal IBAN and with the legacy Yapeal IBAN (no collection IBAN of the wallet's own), with the collection account the
  quote names next to a personal Bank Frick IBAN (`collectionAccount` with a placeholder IBAN of zeros and its own
  payment request, `wallet-buy-transfer-collection-390`), after a refused personal IBAN (asked again
  without one, the collection account, with the hint that the payment details show the IBAN DFX offers), while the switched provider answers, after a
  failed confirmation, after a confirmation that meets a paused buy (the API's message, no unknown result), when Check
  again meets the same pause while the result of an earlier attempt stays unknown, with the result unknown, and of an
  offer no longer valid; the confirmation and the purchase confirmed before. Some of them also have a screenshot at
  320×568 or held across at 844×390. The exceptions: the refused DFX login (`401`) has a single screenshot and no size
  check, because the app locks the wallet and shows its login card instead of the buy; the two deadline cases (the quote
  without an answer, the switched provider without an answer) check their notice and button only, without a screenshot;
  the deadline of the estimate has no visual case at all: after it the verification notice stays without a price and
  never says DFX could not be reached, which `src/__tests__/wallet-buy-quote.hook.test.tsx` checks. One case holds the
  DFX sign-in and the quote back in turn and compares where every part of step 1 stands on the ten sizes: the form with
  placeholders, the form while the offer loads and the form with the offer stand in the same places (`layoutOf` of
  `e2e/helpers/trade-fit.ts`; the same case for the sale in `e2e/wallet-sell-flow.spec.ts`). While the switched provider
  answers, the transfer keeps its places too, and no IBAN, BIC or recipient of the old quote is in the document; that no
  other old detail and no QR code is, `src/__tests__/wallet-buy-flow.test.tsx` checks. A green run proves
  that each of these states fits the ten sizes of `SIZES`
  without scrolling (320×568 to 1440×900), with one exception: step 2 with the unknown
  result of an earlier attempt next to the message of a paused buy may scroll its content area on 320×568, 667×375 and
  844×390 (`PAUSED_UNKNOWN_MAY_SCROLL_SIZES`), so for that state a green run on those three sizes proves the emergency
  scroll below, not the fit; that on the sizes of
  `MAY_SCROLL_SIZES` (568, 640 and 740 × 320, 667×250, 568×300, 400×321, 360×330, 430×360, 480×360, 568×321 and
  640×360) everything either fits or only the content area scrolls, where even the compact step does
  not fit (the limit is measured, not a fixed height), the document does not, nothing is
  cut off, every element can be reached and the title bar and the main button stay in sight, that in the QR view the
  amount and its currency show on every size, that nothing sticks out of the window, no amount is cut off, and how the screens look. It
  does not prove a quote, a fee, a QR bill or bank details of the real API, nor that the confirmation sets the order to
  waiting for the payment; a `401` of the fixture shows only that the app locks the wallet. The real tests are the buy
  cases of `e2e-stack/specs/passkey-wallet.spec.ts` and `e2e-stack/specs/passkey-password-wallet.spec.ts` below; no
  real bank transfer is part of either. One more case shows the page with the switch `walletBuyFlow` off
  (`wallet-buy-app-form-390`): it sets `window.__dfxWalletBuyFlowOff`, the runtime switch-off that only a development
  build and a build of the test switch set read (`walletBuyFlowOn` of `src/config/feature-flags.ts`), and opens
  `/wallet/buy` with the same fixtures (the scenario of an offer, an account of KYC level 30). The page then holds the
  app's buy form in the wallet's page, with the amount it starts with and the payment details of the fixture's quote;
  the case also checks that the wallet's two steps and their fitted page are absent and that the style sheet of
  `wallet-trade-kit` is not in the document. It has one screenshot at 390×844 and no size check, because the app's form
  scrolls like every other wallet page. The gate builds with the switch on, so the shot does not prove a build whose
  switch set has it off; the real case is PW-TR-022 of `e2e-stack/specs/passkey-wallet.spec.ts`, which uses the same
  override on the harness build.
- **The full-stack wallet buy plants the starting state of a purchase.** The buy cases of
  `e2e-stack/specs/passkey-wallet.spec.ts` (a PRF session) and `e2e-stack/specs/passkey-password-wallet.spec.ts` (a
  password session) share `e2e-stack/specs/fixtures/wallet-buy.ts`. The account the wallet's sign-in opened starts
  without KYC, as a new visitor's: its quote must ask for verification, which proves the notice without a way into the
  app. The figures beside that notice are checked against the real answers the page fetched for the amount and the
  currency it shows (recorded, never intercepted): with the app switch `buyPriceEstimate` on in the test switch set,
  "You get about", the exchange rate and the fees of the details are those of `PUT /v1/buy/quote`; with it off,
  "You get about" is the `estimatedAmount` of the answer of `PUT /v1/buy/paymentInfos` that decided the page, and
  empty when that answer names none or is a refusal. Then `makeBuyReady` writes by SQL what no public endpoint sets: KYC level 50, complete personal data and a
  deposit limit; it adds an IBAN through the API (`TEST_IBAN`, invented per run) and starts the DFX session again with
  a reload and the sign-in of the session kind. Each quote the cases read is the exact-price answer of
  `PUT /v1/buy/paymentInfos` picked by its own request (amount, currency, `exactPrice`), and the confirmed request is
  checked on the quote's own route (`routeId`), never as the newest buy of the user. In the CHF case every copy button
  of the transfer is pressed and the browser's clipboard (permissions `clipboard-read` and `clipboard-write` of the
  page's origin) read back against the API's answer. Its confirmation carries the one intervention of these cases: the
  first `PUT /v1/buy/paymentInfos/<id>/confirm` goes to the real API unchanged (`route.fetch`), only its answer is held
  past the wallet's deadline (`CONFIRM_TIMEOUT_MS`, 20 s), so the wallet shows the result as unknown; "Check again" then
  confirms the same quote id, and the real API answers `409` with the code `TRANSACTION_REQUEST_ALREADY_CONFIRMED`
  (the wallet reads the code, not the text). This proves
  that the wallet reads a late answer as unknown, offers no second transfer, checks the same quote again and takes the
  API's real 409 as confirmed before, and that the first request did confirm the quote (`WaitingForPayment` on its own
  route). The first answer, released only after that, changes nothing: the first definite answer of a quote stays. It
  does not prove a slow API or a lost network answer as such: the delay is made in the browser, after the API answered.
  How the page treats late answers otherwise (step 1 after Back shows the held transfer with its inputs held until a
  definite answer comes; a late success leads to the confirmation from there too; a late answer during "Check again"
  waits for that attempt to end; the busy state stays with the attempt that set it and ends with the page) is checked
  by `src/__tests__/wallet-buy-flow.test.tsx`, on the late answers `src/__tests__/wallet-buy-quote.hook.test.tsx`
  proves the hook gives, not here. Further planted starting states of
  `passkey-wallet.spec.ts`: a provisional approval (KYC level 30, no trade approval, the approval set through the API's
  own support endpoint `support/<userDataId>/provisionalApproval`, as `buy.spec.ts` does); a quote confirmed through the
  API before the wallet confirms it (the real 409); a quote made older than the API's waiting days by SQL (the real 400
  `Transaction request is expired`), after which "New offer" on step 2 brings a fresh quote of another id whose
  transfer opens, and that quote, made older too, after Back the main button "New offer" on step 1, with again a fresh
  quote of another id (the answers recorded, never intercepted); and, for the Bank Frick default, an active Bank Frick and a legacy Yapeal row in
  `virtual_iban` with IBANs invented per run. These rows feed the wallet's choice of the provider
  (`GET /v1/buy/personalIban`) and the quote without a selector, which answers the account's active receiving personal
  IBAN of the currency (DFXswiss/backend `resolveBankInfo`, `getActiveReceivingForUserAndCurrency`): the planted Bank
  Frick IBAN. Only the Frick request does not read them: the stack has no Bank Frick service, so the API answers it with
  its collection account (`getOrCreateFrickForUser`, `frickVibanProvider.isAvailable()`, then
  `collectionAccountOrThrow`), which the wallet does not take as Bank Frick and asks to acknowledge; the switch to the
  legacy Yapeal IBAN on step 2 therefore does not run in the stack. A green run proves quotes, fees, QR codes, the Bank
  Frick request with its acknowledgement, the quote to the planted personal IBAN, its transfer with the collection
  account the API names next to that personal IBAN (`collectionAccount` and `collectionPaymentRequest`,
  `resolveCollectionAlternative` of `buy.service.ts`: its IBAN, BIC and bank, the same remittance info and its QR code,
  never an account of the wallet's own; the choice kept over Back by the arrow of the title bar and Continue to
  transfer, with the same quote id; and back again), and the confirmation of exactly that quote id by the real API
  for an account in those planted states; it does not prove how an account reaches them, a personal IBAN issued by a
  provider, the provider switch, or a bank transfer. A link whose personal IBAN selector names no known provider
  (PW-TR-017, `walletUnrecognizedProviderCase`, PRF session, an account made ready) is entered by a real navigation to
  `/wallet/buy?personal-iban=unknown` and the wallet's unlock with the passkey, no `pushState`. The quote requests are
  recorded from before the address is entered until the answer to the click on "Continue without personal IBAN": no
  quote is sent before that click, the first one after it carries no provider, and none carries the provider
  `unknown`; the wallet shows that the provider is not recognized, and the transfer of the real answer shows its IBAN
  and remittance info. No answer is intercepted. A green run proves the notice, the absence of a quote for the unknown
  selector and the real quote without a selector after it; it does not prove a link opened from another app.
- **An offline wallet keeps the held transfer.** PW-TR-018 (`walletOfflineHeldTransferCase` of
  `e2e-stack/specs/passkey-wallet.spec.ts`, PRF session, an account made ready) takes the browser offline
  (`context.setOffline`) while step 2 holds a real quote: the page keeps the transfer with its IBAN and remittance info
  instead of the offline view, and once online again the confirmation of exactly that quote id reaches the real API,
  whose transaction request then waits for the payment. A green run proves that the held transfer survives a lost
  connection; it does not prove a transfer of money.
- **A paused buy during the confirmation.** PW-TR-019 (`walletPausedConfirmationCase`, in its own serial file
  `e2e-stack/specs/passkey-wallet-buy-paused.spec.ts`) sets the API's `disabledProcess` setting to `Buy` after step 2
  holds a real quote, waits until the API answers its quotes with `503` `TRANSACTIONS_PAUSED`, and confirms: the wallet
  shows the API's message as a failure, not an unknown result. Its `finally` restores the setting and waits until the
  API answers a quote with a success (2xx) again, so no other buy runs while the pause holds. A green run proves the answer of the real API to a
  paused buy and the wallet's message; it does not prove a pause that ends during the confirmation.
- **A refused personal IBAN.** PW-TR-020 (`walletRefusedPersonalIbanCase` of `e2e-stack/specs/passkey-wallet.spec.ts`,
  PRF session) makes the account ready, so the session's user carries the capability `canRequestPersonalIban`, then
  lowers its KYC to 30 by SQL and sets a provisional approval through the API's support endpoint, without a new
  sign-in. The link's selector `?personal-iban=Frick`, reached inside the app, asks for Bank Frick; the stack issues no
  Frick vIBAN and refuses the account below KYC 50 with `400` and the code `KycRequired` (`collectionAccountOrThrow` of
  `buy.service.ts` in DFXswiss/backend). The quote requests are recorded in the order the page sends them, from the
  link on (the tile's own quote answered before): first the Bank Frick request(s), each `400` `KycRequired`, then exactly
  one pair without a provider (the quote and its exact price), both answered, and none after it; the IBAN and
  remittance info of step 2 are those of the exact answer of that pair, the provisional quote, shown with the fallback
  hint. No answer is intercepted. A green run proves the real refusal, the single fallback without a personal IBAN and
  the hint; it does not prove a refusal of another kind (the wallet falls back alike from every 4xx of a quote that
  asked for a personal IBAN provider, except a `401`, which ends the DFX login first; a quote without a provider does
  not fall back; `src/__tests__/wallet-buy-quote.hook.test.tsx` checks this).
- **Bank Frick only for the currencies of the API list.** PW-TR-021 (`walletPersonalIbanCurrenciesCase` of
  `e2e-stack/specs/passkey-wallet.spec.ts`, PRF session, an account made ready with the capability
  `canRequestPersonalIban` loaded) reads `GET /v1/fiat` first: CHF with `personalIbanAvailable` true, AED (sellable
  through `e2e-stack/scripts/up.sh`) with false. The link's selector `?personal-iban=frick`, reached inside the app,
  then asks for Bank Frick in every CHF quote, and in no AED quote. Each request is recorded with its amount, currency,
  provider and `exactPrice`; for a new amount of 120 the case waits for both CHF requests (the quote and its exact
  price), each asking for Bank Frick, before it changes the currency. For AED step 1 asks before
  the offer to acknowledge the selector with the sentence that names the API's list, and the main button stays off,
  also after the API's answer came. After "Continue without personal IBAN" the page shows that answer, the real `400`
  `PersonalIbanCurrencyNotSupported` with its message. No answer is intercepted. A green run proves that the wallet
  follows the API's flag per currency, the acknowledgement before the offer and the API's refusal after it; it does not
  prove a currency without the flag that the API pays out to, nor the list a retry fetched
  (`src/__tests__/wallet-buy-quote.hook.test.tsx` checks it).
- **The wallet KYC page visuals answer the DFX API themselves.** `e2e/passkey-wallet-states.spec.ts` ("Passkey KYC
  page states") opens the fixture wallet of `e2e/helpers/passkey-wallet.ts` and answers the DFX sign-in of
  `/wallet/kyc` like the trade-unavailable visuals (the login text of the wallet's own address, never for the
  connecting shot, `503` for the failed one, and a synthetic unsigned JWT), `GET /v2/user` with a synthetic customer at
  KYC level 0, the history grant and its link, `GET /v2/kyc` with a synthetic status of four steps (all open, or all
  completed at KYC level 50), `PUT /v2/kyc` with the contact step as the current step (or `403 TFA_REQUIRED`), the
  contact data with a failed step `AccountMergeRequested` and `POST /v1/log/clientError`; any other `/v1/**` or
  `/v2/**` call outside `/v1/wallet/` gets `404` and fails the test where the case checks it. The mail is a placeholder
  (`wallet.kyc@example.com`). A green run proves how the page renders those states inside the wallet; it does not prove
  the session, the KYC state of an account or that the API sends a mail. `e2e-stack/specs/passkey-kyc.spec.ts` runs the
  page against the real API.
- **The wallet KYC full-stack case writes the verified account itself.** `e2e-stack/specs/passkey-kyc.spec.ts` creates
  the account whose mail the wallet enters with `createUser` (KYC level 50 and complete personal data written by SQL,
  as the merge cases of `e2e-stack/specs/sell-swap.spec.ts` do), because no identification runs in the stack. Its
  `plantVerified` then writes a trade approval date and completed contact, personal, nationality (CH), tax residence,
  identification, financial data and DFX approval steps, every step the API's ladder asks of a personal account with a
  trade approval, so the merged account's status is complete and the page offers Continue. After OK the DFX logout
  locks the wallet, and the case opens it again with the passkey (and the password of a password wallet) before the
  wallet signs in again. A green run proves the wallet page, the contact step, the merge mail with its `return-url`,
  the merge, the lock, the new sign-in and the return through the screens, the API and the database; it does not prove
  how that account reached its level.
- **The wallet KYC full-stack cases after the identification plant the earlier steps, the two-factor log and the
  answers.** The two-factor case and the last-step case of `e2e-stack/specs/passkey-kyc.spec.ts` write, on the
  wallet's own DFX account, a placeholder mail, complete personal data, KYC level 30, a trade approval and completed
  contact, personal, nationality and identification steps (as `e2e-stack/specs/kyc-continue-race.spec.ts` does). The
  two-factor case then enters the code of the verification mail, read from its stored notification as
  `e2e-stack/specs/account.spec.ts` reads it (the harness sends no mail out). The last-step case writes a strict
  two-factor log (`kyc_log` `TfaLog`) for the IPs the API may see the browser by instead, and saves every answer of the
  financial data but the change notice through the API's step URL. A green run proves the two-factor step inside the
  wallet with the mail code up to the financial data, the change notice without a link, Back inside the steps, the
  completed step and the return to the opening wallet page through the screens, the API and the database; it does not
  prove the identification itself or that a mail reaches an inbox.
- **The account-merge visual answers the API itself.** `e2e/account-merge.spec.ts` opens
  `/account-merge?otp=synthetic-merge-otp&lang=en` without a session and without a real login, and fulfils the
  bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset` with an empty list, `/v1/country` with an empty list,
  `/v1/setting/infoBanner` with `null`), `GET /v1/auth/merge?code=synthetic-merge-otp` with a synthetic open
  preview (one masked address, a masked account mail, reason `Mail`), a `Completed`, `Rejected`, `Expired` or unknown status,
  a `404`, a `500`, or no answer at all (the loading state), `POST /v1/auth/merge/confirm` with a synthetic `kycHash`
  and no `accessToken` (a confirmation from a mail app where nobody is signed in) or with a `409` or one of two
  `400` answers, `POST /v1/auth/merge/reject` with an empty `201`, and `POST /v1/log/clientError`. Unmatched
  `/v1/**` and `/v2/**` calls get `501`; without a token the app requests no user, KYC or bank accounts. A green run
  proves how `/account-merge` renders each of those answers (one baseline per visual state, one of them the open
  preview with `loginKey`, which adds the line about a login key), that opening the link
  calls neither confirm nor reject, that "Add wallet address" sends one confirm and shows "Wallet address added" with the
  "My account" button, that "Reject wallet address" sends one reject and shows that nothing was merged, and that the final
  states show no buttons. It does not prove production auth, that the API answers a real merge link that way, or
  where "My account" leads; the full-stack merge cases in `e2e-stack/specs/auth.spec.ts` and
  `e2e-stack/specs/sell-swap.spec.ts` cover that. The case with a login key writes the `key_pair` row of the added
  account in SQL, because through the product a key opens an account of its own only. While the DFX API does not have
  the key pair login it records the position `api:keyPairLogin=off` from `GET /v1/auth/invite/config`
  (`keyPairLoginOffered()`) and ends there; otherwise it proves the line in the preview, the merge and that the key
  then opens the remaining account.
- **The compliance account-merge visual answers the API itself.** `e2e/compliance-account-merge.spec.ts`
  passes a synthetic unsigned JWT (`alg: none`, role Admin, expiry one hour ahead) as `session` and fulfils
  `GET /v1/support/322301` and `GET /v1/support/322302` with synthetic dossiers, `GET /v1/support/issue/clerk`,
  and the bootstrap GETs `/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner` and `/v2/user`. `PUT /v1/userData/322301/operatorMerge` always gets
  `400 Verified name mismatch`. Unmatched `/v1/**` and `/v2/**` calls get `501`. A green run proves how the
  merge form renders the verified-name preview and the name-mismatch confirmation for those answers. It does not
  prove production auth, that the API refuses differing verified names, or that a confirmed merge goes through and
  keeps the master's name; the full-stack test
  `… merges accounts with different verified names after the clerk confirms it` in
  `e2e-stack/specs/compliance.spec.ts` covers that.
- **The wallet rejection unit test answers for the wallets and their SDKs.**
  `src/__tests__/connect-wallet-rejection.test.tsx` renders the real connect components, wallet hooks,
  `ConnectBase` and `ConnectError` with the real viem (its mock installs Node's `TextEncoder` and
  `TextDecoder` from `util` on the jsdom global, which has none), but replaces the injected EIP-1193 provider
  with an object that rejects the way an injected wallet does, `@wagmi/core` with functions that throw the real
  viem `UserRejectedRequestError` with a fixed connected account and one WalletConnect connector, the wagmi
  config with a placeholder project id, and the Solana and Tron wallet adapters with objects that throw the real
  adapter error classes. The wallet context, `@dfx.swiss/react` with its session contexts and copies of its
  `AssetType` and `Blockchain` values, translation, styled controls, `SignHint` and the client-error reporter
  are replaced as well; the app's web3 hook has a fixed chain mapping, the Solana and
  Tron hooks are empty, `ethers.encodeBase58` returns a placeholder, device detection and the Tron wallet and
  in-app detection are fixed, `global.fetch` rejects the WalletConnect wallet list and `console.warn` is
  silenced. A green run
  proves that a cancel shaped that way shows and reports nothing and goes back to the wallet selection, and that
  other failures on the same paths are still shown and reported. It does not prove that a real wallet,
  extension or app rejects with exactly that shape or code, that the real reporter sends the report, that the
  wallet list loads, that a real WalletConnect connector or session is used, the chain mapping, the signature
  encoding, the wallet and mobile detection, the SDK's enum values, that viem
  encodes and decodes with the browser's own `TextEncoder` and `TextDecoder` as it does with Node's, or that a
  real login completes.
- **The wallet cancel full-stack cases replace the wallet extensions with injected wallets.**
  `e2e-stack/specs/fixtures/injected-wallet.ts` installs `window.ethereum` with `addInitScript`: an EIP-1193
  object marked `isMetaMask` whose answers come from the test process through `page.exposeFunction`, which
  rejects with a plain object (code 4001 with MetaMask's `data` for a cancel, code -32603 for a failure),
  answers Ethereum (`0x1`) as the chain, fixed fee data (`eth_gasPrice`, `eth_maxPriorityFeePerGas`,
  `eth_estimateGas`, `eth_getTransactionCount`, `eth_getBlockByNumber`) instead of a chain node, answers
  `wallet_switchEthereumChain`, `wallet_addEthereumChain` and `eth_sendTransaction` as the test decides, and
  signs the login message with the dedicated test wallet's key. `e2e-stack/specs/auth.spec.ts` uses it for six
  MetaMask cases on `/login`, two of them rejecting the account request as still pending (code -32603 with
  `Already processing unlock. Please wait.`, and code -32002 with
  `Already processing eth_requestAccounts. Please wait.` and data), and installs in-page objects for Phantom
  (`window.phantom.solana`), Trust
  (`window.trustwallet.solana` and `window.trustwallet.tronLink`) and TronLink (`window.tronLink`, older
  protocol, and `window.tron`, newer protocol) that reject the connection with code 4001, or with another code
  for the failure cases, including a Phantom connect rejected with `Already processing connect. Please wait.`.
  `e2e-stack/specs/sell-swap.spec.ts` logs in through the injected MetaMask and lets it reject the chain switch,
  the request to add an unknown chain (after code 4902 for the switch), or the transaction of "Complete transaction
  in your wallet" on `/sell`; in one case it accepts the transaction with a
  fixed hash and answers `eth_getTransactionReceipt` with a mined, successful receipt instead of a chain node.
  A green run proves, through the real
  frontend, API and Postgres, that a cancelled connection in each of those wallets and a cancelled MetaMask
  login signature return to the wallet selection with no error and no `POST /v1/log/clientError` or
  `POST /v1/auth`, that a connection the wallet is still processing shows the hint to confirm or close the pending
  request and reports exactly that hint, that a retry signs in and creates the user row, that a cancelled chain
  switch, add-chain request or transaction keeps the user on the sell form without "Transaction failed", and that a
  failing wallet still shows its error and is reported to the API. It does not prove that a real wallet extension or
  app rejects with exactly those shapes, codes and messages, including the `Already processing … Please wait.` text,
  or answers an unknown chain with 4902 before the add-chain request, that a transaction reaches a chain, a signature
  or transaction cancel in the Solana and Tron wallets, or the swap screen; WalletConnect has its own suite
  (`e2e-stack/specs/wallet-connect.spec.ts`).
- **Browser wallet login uses simulated extensions and advances the browser clock.**
  `e2e-stack/specs/wallet-login.spec.ts` supplies EIP-6963 providers for MetaMask and Rabby and injects a Phantom
  provider for Solana. The timeout cases advance the browser clock by 121 seconds past a 120-second deadline.
  The API clock stays unchanged. A passing run does not prove how real extensions keep pending requests open,
  how long a real wait lasts or when the API expires a request. While `walletLoginResilience` is off, the cases prove
  the earlier screens instead and end.
  `e2e-stack/specs/wallet-login-metrics.spec.ts` also injects its wallet and cannot verify a real extension. While
  `walletLoginResilience` or `walletLoginMetrics` is off, it proves that the login sends no record.
- **The WalletConnect full-stack cases replace the relay, the wallet app and the chain node.**
  `e2e-stack/specs/fixtures/wallet-connect.ts` answers every WebSocket the page opens to
  `wss://relay.walletconnect.org` with `page.routeWebSocket`, a relay in the test process that keeps the
  messages of a topic until a subscriber other than the sender takes them and subscribes the proposer to the pairing
  topic of `wc_proposeSession`; the wallet app on the other end is a peer in the test process that speaks the
  WalletConnect v2 sign protocol (X25519, HKDF-SHA256, ChaCha20-Poly1305 envelopes of type 0), pairs with the URI the
  login shows (copied with the copy button on its QR code, recorded from the page's `copy` event), approves a session
  with the chains the test chooses (Ethereum and Polygon, or Polygon alone), signs with the dedicated test wallet's
  key, and answers `eth_sendTransaction` (recorded, with a fixed hash), `wallet_switchEthereumChain` and
  `wallet_addEthereumChain` as the test decides, rejects with WalletConnect's code 5000, sends the session event
  `chainChanged` and the session update `wc_sessionUpdate` (new chains) when the test says so, and ends the session with
  `wc_sessionDelete`. Every JSON-RPC POST to a host outside the stack (the chains' public RPC URLs) gets fixed answers
  instead of a chain node: fee data, 21000 gas for a coin send, 65000 for a token transfer, `decimals()` 6 and
  `transfer(...)` true, also inside Multicall3's `aggregate3`. `e2e-stack/specs/wallet-connect.spec.ts` signs in
  through it on `/login` (a new account, and a signature rejected in the wallet) and sells ETH and a sellable
  Ethereum token on `/sell` (the token is the first one, stablecoins first, whose sell quote the API accepts for the
  customer), and a sellable Polygon asset (the coin first, then the tokens, the first whose sell quote the API accepts).
  A green run proves, through the real frontend with its real WalletConnect SDK and wagmi connector, the
  real API and Postgres, that the login signs the API's text and creates the user row, that a rejected signature
  returns to the wallet selection without `POST /v1/auth` or a client-error report, that the coin send estimates its
  gas before it asks the wallet and pays the deposit address of the API's sell route, that the token send asks for a
  transfer of the sold amount to that address, that after the wallet changed itself to a chain outside the session
  (Gnosis) the connection and the account stay and an ETH sell completes on Ethereum, that a Polygon sell while the
  session is active on Ethereum completes on Polygon with only the send reaching the wallet, that an ETH sell with a
  session on Polygon only completes on Ethereum when the wallet answers the switch with 4902, adds the chain and reports
  the new chain only after its answer, that after a reload of `/sell` the session is restored without a new pairing or
  signature and an ETH sell completes (each of these four shows "Nice! You are all set!" and the wallet gets exactly one
  `eth_sendTransaction` on the expected chain), that a rejected transaction keeps the form without an error, that a
  chain switch the wallet cannot make shows "Transaction failed. Click Retry …", and that after the wallet ended the
  session a token send shows that message and a coin send ends as a cancel, both without asking the wallet. It does not
  prove that the real relay delivers, stores or orders messages that way, that a real wallet app pairs, approves,
  signs, rejects, adds a chain, updates the session or reports a chain change with exactly those payloads, codes and
  timing, that the visitor's wallet app reads the QR code, that a transaction reaches a chain, the real gas, the token's
  real decimals, or the swap screen.
- **The Trezor full-stack cases replace Trezor Suite.** `e2e-stack/specs/fixtures/trezor-suite.ts` answers the
  WebSocket that Trezor Connect 10 opens to Suite desktop (`ws://127.0.0.1:21335/connect-ws`) inside the page with
  `page.routeWebSocket`, so no socket leaves the browser: it answers the handshake and pings, leaves a cancel
  (`core-call-cancel`) unanswered as Suite desktop does, and derives the addresses and signs the login message with the
  keys of the public development seed (`test … junk`), as native SegWit mainnet addresses with BIP-137 compact
  signatures for Bitcoin and as `personal_sign` signatures without `0x` for EVM; in one case it answers the first call
  like a closed Suite dialog (`Method_Interrupted`, "Popup closed"), in another it leaves the first call open and
  answers each later call only after 25 seconds, longer than the 20 seconds Connect waits for the answer to a message
  without a deadline of its own before it closes the socket, and in a third it keeps each signature open until the case
  confirms it, while the case advances the browser clock by 121 seconds past the 120-second deadline of the signature
  (the API's clock stays where it is). Without Suite desktop it
  answers `https://suite.trezor.io` (the Suite Web popup and its hidden bootstrap frame) with a page that refuses the
  handshake of the bootstrap frame (`storage-access-denied`). `e2e-stack/specs/trezor-suite.spec.ts` uses it, and so
  do the Trezor cases of `e2e-stack/specs/hardware-wallet.spec.ts` (see "The Trezor cases of the hardware wallet page
  replace Trezor Suite and have no device"). A green
  run proves, through the real frontend, the real Trezor Connect 10 in the page, the API's signature check and
  Postgres, that a Trezor signs in on Bitcoin with an address chosen from the loaded address list and on an EVM chain
  (Arbitrum), that a closed Suite dialog returns to the wallet selection with no error, no `POST /v1/log/clientError`,
  no `POST /v1/auth` and no user row, that a retry behind a call Suite leaves open signs in on the same socket although
  Suite confirms it only after 25 seconds, that a signature left open past its deadline shows the timeout text instead of
  the signing hint, that a retry in the same screen signs in once while Suite's late answer to the timed-out call signs
  nothing in, and that a
  refused Suite Web handshake is shown and reported. It does not prove how long a real wait lasts, when the API expires a
  request, and
  that real Trezor Suite (desktop or Suite Web) or a Trezor device answers with exactly these shapes and codes, the
  Suite permission prompt, device choice and passphrase in Suite, Chrome's local network access prompt, quitting
  Suite desktop during a request, a popup the browser blocks, or a successful call through the Suite Web popup.
- **The EVM payment-link full-stack cases replace the in-app wallet and start from SQL rows.**
  `e2e-stack/specs/payment-links.spec.ts` ("Payment links: EVM payment to the own address of the quote") opens the
  pay page with a MetaMask-mobile user agent and installs the injected EIP-1193 wallet of
  `e2e-stack/specs/fixtures/injected-wallet.ts` with its own answers (`injectInAppWallet`): the account (the funded
  `0x…0E2E01`, or `0x…0e2e00`, which the API's chain stand-in answers with no token and no coin) and the chain the
  test sets (Ethereum `0x1`, Avalanche C-Chain `0xa86a`, which is no payment-link chain, or `0x0`, which the API
  refuses); `eth_sendTransaction` is recorded and answered with the hash the test chooses, with the EIP-1193 cancel
  (code 4001) or with a wallet error, at once or held back until the test releases it; the test emits the wallet's
  `chainChanged` or `accountsChanged` event itself (`emitWalletEvent`) when it switches the chain or the account.
  `createPaymentLink` writes the `route` row with the label that the pay request reads for every payment link it
  creates, with the `pl_` id the API's lnurlp forwarder routes; `payableLink` gives the factory's payment link, for pay
  to address, the standards OpenCryptoPay and PayToAddress, with SQL; `createPaymentLinkPayment` writes the link's next pending payment with SQL, the way the
  factory writes the first. The API runs with its `loc` stand-ins for the Alchemy address watching, the EVM chain
  node (in-process JSON-RPC, which answers every `balanceOf` with one million tokens, the coin balance of an unfunded
  account with 0 and knows no transaction the browser's wallet sends) and the payment-link fees (declared in the
  backend's `docs/test-reality`), and `e2e-stack/compose.yml` opens the processes PaymentLinkPayment, Lightning,
  PaymentAddressPool and BuyFiatOutput. The API records every report of a wallet's account unless its node shows that it cannot be the
  account's transfer, and answers `Sent` for a recorded report; the stand-in knows no transaction the injected wallet
  answers, so every report of a real Pay is recorded unproven (`provenDate` null; the API checks it again later). A
  green run proves, through the real frontend, API and Postgres, that pay to address shows the address the API
  assigned to this quote and no other quote holds; that the in-app wallet sends exactly the transaction the API builds
  (the dEURO contract's transfer of the amount to the quote's own address, on chain `0x1`, from the wallet's account,
  without a gas price), that the page reports its hash with the account, that the API records one report for the
  payment's quotes (a row of `payment_quote_wallet_report` with the account, `provenDate` and `refusedDate` null) and
  answers `Sent`, and that the page then shows "Payment sent, waiting for its confirmation." without Pay and holds no
  hash (`dfx.paymentLinkReport` in the session store is empty), also after a reload, without reporting again; that a
  transfer the visitor cancels in the wallet ends without an error, a report or a held hash, and the next tap pays;
  that another wallet error of a tap (code -32603) shows with Pay, nothing is reported or held, and the next tap
  sends the API's transaction, is recorded and shows the payment as sent; that such an error is dropped once the
  wallet reports a switch of its network or account, and the page shows the new check's answer instead; that a wallet
  still processing an earlier request (`Already processing … Please wait.`, code -32603), rejecting the account request
  or the transfer of a tap, shows the hint to confirm or close the pending request instead of its text, with no wallet
  check after the refused account request and with Pay, nothing reported and nothing held after the refused transfer;
  that the message of a report the API refuses (400, reached here with an invalid transaction id) is shown, holds
  nothing, and the next tap pays; that a report lost on its way (answered once with 503 by the browser's own
  `page.route`, so it never reaches the API) shows its error and "Report the payment again" instead of Pay, and that
  this action sends the same report again, after which the page shows the payment as sent while the wallet sent one
  transfer only; that a wallet whose account holds nothing gets the insufficient-balance text and no Pay, and Pay once
  the wallet reports its switch to the funded account; that a wallet check the API refuses (400 "Invalid chain" for
  the chain `0x0`) shows the API's message without Pay; that a wallet on a chain that is no payment-link chain gets
  "Selected blockchain is not supported" and no Pay, and Pay once the wallet reports its switch back to Ethereum; that
  once the merchant cancels a payment whose report was lost, the page shows CANCELLED, drops the held hash and offers
  the link's next payment; that a hash the wallet releases after the merchant cancelled its payment holds nothing and
  marks nothing on the link's next payment and shows no message; and that a wallet error that arrives after the
  merchant replaced the payment is not shown. It does not prove a proven report (the API's node showing the account's
  transfer to the quote address; DFXswiss/backend proves it on Postgres in
  `src/subdomains/core/payment-link/__tests__/ocp-payer-wallet.customer-flow.spec.ts`, cases "answers an in-app wallet
  from the real database: Payable, the transaction to the quote address, then Sent after its report" and "keeps an
  in-app wallet from paying again when its report arrives after its quote expired, on the real database"), a coin
  payment, or a reverted, misdirected or foreign-account transaction (the stand-in holds every token of every other
  account and knows no browser transaction; the unit tests of this repository and of the backend cover these answers),
  that a real MetaMask or another in-app wallet answers these calls this way, that a transfer reaches a chain, that
  Alchemy watches the address or reports a pay-in to it, that a mined pay-in completes the payment, or the fee a live
  chain asks.
- **The wallet cancel visual spec answers the wallet and the API itself.** `e2e/wallet-cancel.spec.ts`
  installs an in-page injected wallet and fulfils the bootstrap GETs; `POST /v1/log/clientError` is answered
  with 201 and recorded. For the login page the wallet rejects the account request (code 4001 with data, code
  -32603, and code -32603 with `Already processing unlock. Please wait.`). For the sell form it signs any message
  with a fixed signature, the sign message and the sign-in
  are answered with a synthetic message and an unsigned JWT, the address check, the quote, the payment
  information, the bank-account update and `GET /v2/user` are answered with synthetic data, and the wallet
  accepts the chain switch, answers fixed fee data and rejects `eth_sendTransaction` (code 4001 with data, and
  code -32603). Unmatched `/v1/**` and `/v2/**` calls get `501`. A green run proves how the login page renders
  the cancelled connection (back at the wallet selection, no report), the failed one ("Connection failed!"
  with the wallet's message, one report) and the one the wallet is still processing (the hint to confirm or close
  the pending request instead of the wallet's text, one report), and how the sell form renders a cancelled
  transaction (form kept, no
  error, no report) and a failed one ("Transaction failed"). For the timeouts of #2225 a MetaMask leaves the
  network change or the signature open, and a Phantom leaves the signature open, for good; `GET /v1/auth/signMessage`
  is answered with a synthetic message, and the case advances the browser clock by 121 seconds past the 120-second
  deadline. A green run proves which text each of these timeouts shows. It does not prove that a real wallet rejects
  that way or how long it keeps a request open, production auth, that the API returns real bootstrap data or that
  quote, or that the real client-error endpoint receives the report.
- **The partner wallet-selection visual spec answers the bootstrap and the client-error report itself.**
  `e2e/partner-wallet-selection.spec.ts` fulfils the bootstrap GETs `GET /v1/language` (German and
  English), `GET /v1/fiat` (CHF), `GET /v1/asset` (one ETH coin), `GET /v1/bankAccount` and
  `GET /v1/country` (empty lists), and `GET /v1/setting/infoBanner` (no banner); `POST /v1/log/clientError`
  is answered with 201 and recorded. Any other `/v1/**` and every `/v2/**` call gets `501` instead of being
  continued, and the app is opened with `lang=en` in the partner modes `bitcoinonly`, `kevinsoell` and
  `lightning-wallets`. A green run proves how three screens render with those answers and no Alby tile: the
  bitcoinonly sell wallet list, the kevinsoell sell hardware-wallet selection (reached through the Bitcoin
  Lightning tile), and the `lightning-wallets` Bitcoin Lightning wallet list, each without "Oh, sorry,
  something went wrong" and with no client-error report. It does not prove the API's real answers, a real
  wallet connection, or anything beyond how these three screens render.
- **The MetaMask rejection hook test replaces the injected provider.**
  `src/hooks/wallets/__tests__/metamask-rejection.hook.test.ts` runs `useMetaMask` with the real
  `injected-rpc.ts` and viem against an in-memory EIP-1193 provider (and a legacy `sendAsync` provider) that
  answers or rejects each method, and replaces the app's web3 hook with a fixed chain mapping, device detection,
  and `@dfx.swiss/react` with copies of its `AssetType` and `Blockchain` values. A green run proves that a
  rejection by the user keeps its EIP-1193 code although it is not an Error, that a pending request rejected with
  code -32002 ends in the pending-request key, that a plain rejection with the pending-request text and data keeps
  that text, while other failures keep the message web3 built for them. It does not prove that a real wallet rejects with that shape, the chain mapping,
  the SDK's enum values, or that a transaction reaches a chain.
- **The MetaMask calls hook test replaces the injected provider.**
  `src/hooks/wallets/__tests__/metamask-calls.hook.test.ts` runs `useMetaMask` with the real `injected-rpc.ts`
  and viem against an in-memory `window.ethereum` with fixed answers (accounts, chain, balance, token calls,
  signatures and a mined receipt), a replaced `timeout`, `window.location`, `navigator.userAgent` and device
  detection, the app's web3 hook with a placeholder chain mapping, `@dfx.swiss/react` with copies of its
  `AssetType` and `Blockchain` values, and a `setTimeout` that fires at once so the two-minute status poll ends
  immediately. A green run proves which requests the wallet receives, with which parameters, and how the hook
  treats their answers. It does not prove that a real wallet answers like that object, the chain mapping, the
  SDK's enum values, the real poll timing, the detection of a wallet app by its user agent, or that a page
  reload happens.
  Known defect: `waitForCallsStatus` asks the wallet for the status of the calls up to 120 times, with a pause of one
  second after each answer that is not final, so the confirmation reaches the user through a timer, which breaks the
  [hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).
- **The injected wallet request test replaces the injected provider.**
  `src/hooks/wallets/__tests__/injected-rpc.test.ts` runs the requests of `injected-rpc.ts` with the real viem
  against in-memory EIP-1193 and legacy `sendAsync`/`send` providers with fixed answers and failures, and a
  `setTimeout` that fires at once so the receipt poll ends immediately. A green run proves the requests and
  parameters the wallet receives (the ones web3 1.x sent), how results are formatted and how failures are passed
  on. It does not prove that a real wallet answers like those objects, that a transaction reaches a chain, or the
  real poll timing.
  Known defect: `waitForReceipt` asks the wallet for the receipt once and then up to 751 more times, with a pause of one
  second before each of them, which breaks the same
  [hard rule](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).
- **The Solana wallet hook test replaces the wallet adapters and the Solana hook.**
  `src/hooks/wallets/__tests__/solana-wallets.hook.test.ts` runs `usePhantom` and `useTrustSol` against
  hand-written Phantom and Trust adapter objects that answer or reject `connect`, `signMessage` and
  `signTransaction`, a replaced `useSolana` (transaction building and broadcast), a replaced `delay`,
  `ethers.encodeBase58` and
  `@dfx.swiss/react` with a copy of its `AssetType` values. A green run proves how the hooks map the adapters'
  results and errors, including the 4001 code kept as the adapter's `error`. It does not prove that the real
  adapters or wallets answer with those shapes, that a message is signed, or that a transaction is built or
  broadcast.
- **The Tron wallet hook test replaces the wallet adapters and the Tron hook.**
  `src/hooks/wallets/__tests__/tron-wallets.hook.test.ts` runs `useTronLinkTrx` and `useTrustTrx` against
  hand-written TronLink and Trust adapter objects that answer or reject `connect`, `signMessage` and
  `signTransaction`, replaced wallet and mobile detection, a replaced `useTron` (transaction building and
  broadcast), a replaced `delay`, and `@dfx.swiss/react` with a copy of its `AssetType` values. A green run proves
  how the hooks map the adapters' results and errors, including the adapters' connect message "The user rejected
  connection." only on connect. It does not prove that the real adapters or wallets answer with those shapes or
  that text, the detection of the extension or app, that a message is signed, or that a transaction is built or
  broadcast.
- **The WalletConnect hook test replaces the wagmi actions and the wallet list.**
  `src/hooks/wallets/__tests__/wallet-connect.hook.test.ts` replaces `@wagmi/core`, the wagmi config, the
  WalletConnect connector and its provider (whose `request` answers the chain switch as each test decides),
  `global.fetch` for the WalletConnect wallet list, the app's web3 hook with a fixed chain-id mapping and device
  detection, `@dfx.swiss/react` with copies of its `AssetType` and `Blockchain` values, silences `console.warn`,
  and replaces `setTimeout` so the wait after a chain switch ends at once;
  it keeps the real viem, whose mock installs Node's `TextEncoder` and `TextDecoder` from `util` on the jsdom
  global, which has none. A green run proves which wagmi actions the hook calls and how it maps their results and
  errors. It does not prove that a WalletConnect session is established, that the real connector's provider
  forwards the switch to the wallet, that a wallet answers or rejects that way, that the wallet list API returns that JSON, the chain-id mapping, the SDK's enum values, the real wait after
  a switch, or that viem encodes and decodes with the browser's own `TextEncoder` and `TextDecoder` as it does with
  Node's.
- **The sell and swap hand-off full-stack cases answer the integrator's redirect target themselves.**
  `e2e-stack/specs/sell-swap.spec.ts` opens `/sell`, `/sell/info` and `/swap` with a `redirect-uri` on
  `app.coinsnap.io`, a known return target, and answers every request to that host with 204. The sell reload case there confirms once,
  reloads the page with `page.reload()` and confirms again, all on that answered host. The completed-sell case there
  lets the injected MetaMask accept the transaction and closes the completion screen, whose redirect two seconds
  later goes to that answered host as well. The `/sell/info` case confirms without an active wallet, whose redirect
  two seconds later goes to that answered host too. The `/sell/info` amount-error case clicks Close, whose redirect
  goes to that answered host as well. With the swap unavailable in the harness, the swap hand-off, reload and
  completed-swap cases end at the unavailable answer (404, or 503 `TRANSACTIONS_PAUSED`) on screen
  (`swapQuoteUnavailable`). A green run does not prove that a wallet
  intercepts the redirect, opens a send screen or sends a transaction, nor how a WebView behaves, nor how a
  wallet's WebView reloads a page.
- **The full-stack harness SQL-seeds the sell minimum.** `e2e-stack/scripts/up.sh` inserts the
  `transaction_specification` row `Ethereum`/`ETH`/`In` with `minVolume` 0.05 and `minFee` 0, if there is none,
  before the API's final start, because the API reads those rows into memory at boot. The `/sell/info` amount-error
  case in `e2e-stack/specs/sell-swap.spec.ts` depends on it. A green run does not prove the production minimum
  values or how they are maintained.
- **The full-stack harness SQL-seeds AED as a buy currency.** `e2e-stack/scripts/up.sh` runs
  `UPDATE fiat SET sellable = true WHERE name = 'AED'` in its boot seed, before the API's final start, because the
  API and front-api cache GET /v1/fiat. The case
  `/buy/info: no personal IBAN is requested for a currency GET /fiat flags without one` in
  `e2e-stack/specs/buy.spec.ts` depends on it as the payable currency without a personal IBAN.
  A green run does not prove that a real fiat becomes sellable through the configuration of a deployed environment,
  nor which currencies production offers on the buy screen.
- **The personal-IBAN and collection-account full-stack cases SQL-seed the personal IBAN.**
  `seedPersonalIban` in `e2e-stack/specs/buy.spec.ts` inserts an active CHF `virtual_iban` row of the account at
  Bank Frick or Yapeal (`INSERT INTO virtual_iban`) and removes it after the test. The cases
  `/buy/info: next to a personal IBAN DFX holds, the collection account and BIC shown are the ones the quote names`
  and `/buy/info: the automatic Frick default for a legacy Yapeal holder follows canRequestPersonalIban` use it as
  their starting state. A green run does not prove that the product's own issuance creates the virtual IBAN.
- **The sell redirect-session full-stack case opens the later page as a second page of the same browser
  context.** The case in `e2e-stack/specs/sell-swap.spec.ts` that leaves `/sell` with a `redirect-uri` without
  confirming opens `/buy` and then `/` with a plain `goto`, without `session`, `address`/`signature` or
  `redirect-uri`, in a new page that shares `localStorage` and the login token but starts with an empty
  `sessionStorage`. The case registers `isolateFromExternalHosts` on that page as well, so every host outside the
  stack is answered with an empty 200 there too. It does not cover a launch with `session` (the cases in
  `e2e-stack/specs/cross-cutting.spec.ts` do). A green run does not prove how a real wallet's WebView handles
  `sessionStorage`.
- **The mail-login redirect full-stack case opens the login link as a second page and answers the redirect
  itself.** The new-tab case in `e2e-stack/specs/auth.spec.ts` starts `/login/mail` with `PARTNER_RETURN_URI`
  (`e2e-stack/specs/fixtures/partner-redirect.ts`) as `redirect-uri`, reads the login link from the
  `notification` row and opens it in a new page of the same browser context. The `page` fixture registers
  `isolateFromExternalHosts` (`e2e-stack/specs/fixtures/index.ts`) on its own page only, so the case registers it
  on the new page before the first `goto`; it answers the partner host with an empty 200 there. A green run does
  not prove how a real mail client or browser opens the link, nor how a wallet handles the redirect.
- **The verification-call return full-stack case starts from a typed address and reads the sign-in link from the
  database.** The case in `e2e-stack/specs/account.spec.ts` that opens `/settings?a=call` without a session types
  that address instead of following a verification-call mail of the API, reads the sign-in link from the
  `notification` row and opens it in the same page. A green run does not prove that the API's verification-call
  mails carry `/settings?a=call`, that a mail reaches a mailbox, nor how a mail client opens the link.
- **The verification-call reload case stands a reload of `/login` in for the return of an external wallet.** The case
  in `e2e-stack/specs/account.spec.ts` that reloads `/login` before the command-line wallet login proves that a page
  load of the tab keeps `/settings?a=call` (the `dfx.login.return` entry of `sessionStorage`) and that the sign-in
  removes it. A green run does not prove how a real wallet app returns to the browser, nor that it returns to the same
  tab; a return in another tab starts without the entry, as every new tab does.
- **The verification-call passkey case signs in with the virtual authenticator on the loc relying party.** The case in
  `e2e-stack/specs/account.spec.ts` for `/login/passkey` opens the app on `PASSKEY_PAGE_ORIGIN` with a PRF passkey of
  Chromium's virtual authenticator (`e2e-stack/specs/fixtures/passkey-wallet.ts`). A green run does not prove the
  passkey dialogs of a real device or browser.
- **The payment-link result redirect full-stack case answers the redirect itself and names the status in the
  URL.** The case in `e2e-stack/specs/payment-links.spec.ts` opens `/pl/result` with `status=Completed` and
  `PARTNER_RETURN_URI` as `redirect-uri`, without a payment; the harness answers the partner host
  with an empty 200. A green run does not prove that a payment completes, that a payment app opens that URL, nor
  how a partner site handles the redirect.
- **The sell-info unit test replaces the SDK, the app contexts and the wallet.**
  `src/__tests__/sell-info-screen.test.tsx` renders the real screen, countdown and completion component against
  stubbed `@dfx.swiss/react` hooks, components, app parameters, transaction helper and app-handling context, with
  fake timers. A green run proves which quote the screen passes to `closeServices` and when it asks for a new one.
  It also proves that an amount or KYC error in a quote replaces the payment view and that the amount error cancels.
  The wallet's events are replaced too (`passkey-live.ts`: the stream the page opens and the version an announcement
  raises). A green run proves that a payment of the DFX Web Wallet that is or may be on its way opens that stream and
  is followed by wallet-api's row of its transaction. Next to that row, and alone where the page cannot read it (no
  known transaction, a locked wallet), it asks the DFX API for its sale once and again only at an announcement, a return
  or a click, never by a timer, and a known transaction stays the one it shows and follows; an
  answer for an order the page no longer follows, or after the completion, changes nothing. It also proves that such a
  page without any announcement (a stream that stays silent, a locked wallet) asks once when the window gets the focus, the
  network is back or the tab shows again and on the customer's "Check again", which stands in the place of the
  payment button, and so finds a sale that arrived after the first `404`; and that nothing asks in between. Three of
  these cases run the page on the real `passkey-live.ts`, over a replaced wallet-api config and stream: with an open
  wallet the live updates announce a return themselves, with and without the stream, and one return or event is
  exactly one question. It does
  not prove that wallet-api sends an announcement when the sale arrives. That a wallet-api config which cannot be
  read opens the stream all the same and is read again until it answers is the proof of `src/__tests__/passkey-live.test.tsx`.
  It does not prove that the API returns or expires such a quote, that a wallet sends, or that a redirect happens.
- **The account-changing link parameter cases write their starting state and log in through the injected
  MetaMask.** `e2e-stack/specs/url-params-account.spec.ts` (SEC-082, SEC-075) clears `user_data.mail` and sets the
  account's `ContactData` row of `kyc_step` back to `InProgress` without a result, with SQL, for the two mail cases,
  inserts a `Discount` fee row with a `specialCode` for the special-code case, writes the
  parameters an older app version stored into `localStorage` `dfx.srv.queryParams` with `page.evaluate`, and
  replaces the first account's login token with an expired, unsigned JWT-shaped token carrying its claims before
  the second account logs in through the injected MetaMask (`e2e-stack/specs/fixtures/injected-wallet.ts`). The
  purchase mail case opens the completion at `/buy/success` without a card payment id, the page a card purchase
  returns to, instead of making a purchase first. Every request it checks and every outcome - no
  `PUT /v2/user/mail`, `POST /v1/user/data` or `PUT /v1/user/specialCodes` without the customer's action, the
  pre-filled KYC and mail forms, the mail, names and fee the customer's submit writes, the stored parameters - comes
  from the real frontend, API and Postgres. A green run does not prove that a browser keeps an expired token exactly
  that way, that an older app version stored exactly that shape, that the API opens the contact step of an account
  without a mail, how the special code changes a later quote, or
  that a bank-transfer purchase reaches the same mail form.
- **The account-changing link parameter unit tests replace the SDK and the app contexts.**
  `src/__tests__/app-handling-account-params.test.tsx`, `mail-parameter-retry.test.tsx`,
  `settings-organization-country-prefill.test.tsx`, `special-code-confirmation.test.tsx`, `mail-edit.test.tsx`,
  `kyc-prefill.hook.test.tsx` and the cases added to `kyc-screen-forms-identity.test.tsx`, `wallet-context.test.tsx`
  and `wallet.context.test.tsx` stub `@dfx.swiss/react` (session, auth session, user, KYC and settings hooks) and
  the app parameters; `kyc-screen-forms-identity.test.tsx` also sets the country lists of the settings late and the
  connection country of the API in its session fixture. A green run proves which calls the code makes and what it
  stores for the given hook values. It does not prove that the real SDK reports the account of an expired token, that
  the API accepts those calls, that the API names the right country for a connection, or that a visitor sees the
  result; the full-stack cases above are the real tests of these functions.
- **The special-code confirmation visual spec answers the API itself.**
  `e2e/special-code-confirmation.spec.ts` plants a synthetic unsigned JWT, fulfils the bootstrap GETs and
  `GET /v2/user` with fixtures, holds `PUT /v1/user/specialCodes` open for the adding shot and answers it with a
  400 for the error shot. It only brings the confirmation into each state for the handbook. A green run does not
  prove that the API adds or rejects a code, or a real session; the full-stack special-code case above is the real
  test.
- **The link pre-fill visual spec answers the API itself.** `e2e/link-prefill.spec.ts` opens the KYC contact and
  personal-data steps with a synthetic KYC code and the purchase completion with a synthetic unsigned JWT, fulfils
  the bootstrap GETs, the KYC step GETs (with a `connectionCountry`) and `GET /v2/user` with fixtures, and
  photographs each form pre-filled from the link. It submits nothing. A green run does not prove what a submit sends
  or that the API accepts it; the full-stack mail and KYC cases above are the real tests.
- **The payment-link foreign-host full-stack cases abort the requests to that host.** The SEC-080 cases in
  `e2e-stack/specs/payment-links.spec.ts` open `/pl` and `/pl/pos` with a `lightning=` link to
  `https://attacker.example`, or put that address into `sessionStorage` before `/pl` loads, and abort every request
  to that host while recording it. A green run proves that the page asks that host nothing and shows the refusal.
  It does not prove what the page would show for a foreign host that answers.
- **The payment-link origin unit tests replace the SDK, the network and the session store.**
  `src/__tests__/payment-link-origin.context.test.tsx` renders the real `PaymentLinkProvider` with the real LNURL
  helper against stubbed `@dfx.swiss/react` hooks, `fetchJson`, polling, navigation and session store. A green run
  proves that a foreign link, stored address, callback or polled callback is neither fetched nor kept. It does not
  prove what the API answers. `src/__tests__/payment-link-origin.test.ts` checks the address rule alone.
- **The payment-link POS context unit test replaces the SDK and the network.**
  `src/__tests__/payment-link-pos.context.test.tsx` renders the real `PaymentLinkPosContext` against a stubbed
  `useApi().call`, `fetchJson` and the SDK reads `getPaymentLinkHistory` and `waitForPaymentLinkPayment`. A green run
  proves which requests the context sends for a link, a key, a payment and a cancellation, what it asks the two SDK
  reads for, and that a foreign link is never loaded. It does not prove the paths of the two SDK reads, which the mock
  names itself, or what the API answers.
- **The payment-link POS screen unit test replaces the POS context, the SDK components and the form library.**
  `src/__tests__/payment-link-pos.screen.test.tsx` renders the real `PaymentLinkPosScreen` against an in-memory context.
  A green run proves what the checkout shows for each state of the payment, the history and the sign-in, and what it
  hands to the context. It does not prove a request, the form validation of the browser or the layout.
- **The payment-link wallets hook unit test replaces the payment-link context and the network.**
  `src/__tests__/payment-link-wallets.hook.test.ts` renders the real `usePaymentLinkWallets` against an in-memory pay
  request and answers `fetch` with a wallet list and a payment callback. A green run proves how the wallets are sorted
  and which deeplink each kind of wallet gets. It does not prove what the API answers or that a deeplink opens a wallet.
- **The device hook unit test replaces the pointer of the browser.**
  `src/__tests__/payment-link-device.hook.test.ts` renders the real `useIsHandheld` against a fake `window.matchMedia`. A
  green run proves that a coarse pointer means a phone or tablet and that a change of the pointer reaches the page. It does
  not prove which pointer a real device reports, for example a real iPhone with "Request desktop site".
- **The payment-link MetaMask asset-order unit test replaces the SDK, MetaMask and the network.**
  `src/__tests__/payment-link-metamask-asset-order.context.test.tsx` renders the real `PaymentLinkProvider` in the
  in-app browser state with stubbed `@dfx.swiss/react` assets, a stubbed `useMetaMask` and `fetchJson`. A green run
  proves that the balances are read dEURO first, wherever the pay request lists dEURO, and which asset is chosen. It
  does not prove what a wallet reports or that a payment is sent.
- **The staff hardware-key handbook spec answers the API and the local signing helper itself.**
  `e2e/staff-hardware-key.spec.ts` opens `/compliance`, `/sitemap`, `/hardware-key/add`, `/hardware-key/approve` and
  `/admin/hardware-keys` with synthetic unsigned JWTs (a pending account token and a proven Admin token), fulfils `auth/hardwareKey/*`,
  `hardwareKey`, `/v2/user` and the boot lists with fixtures, and answers `http://127.0.0.1:48217` (status, sign,
  attestation) or refuses the connection. A green run proves that each state of the gate and the admin lists and
  dialogs render those fixtures, also the renewal over `/sitemap` shortly before the proof runs out, both on its
  waiting screen (a page in the background) and on the touch screen while the browser waits for the touch (a page in
  front, the stubbed prompt stays pending). It does not prove that the API returns those states or error codes, that a
  helper signs, that Chrome lets the page reach the loopback helper, or that a signature or attestation is valid.
- **The hardware-key unit tests replace the SDK, the API client and the helper.**
  `src/__tests__/hardware-key-gate.test.tsx` runs the real gate and its hook against a small React auth state, a
  stubbed `useHardwareKeyAuth` and stubbed helper calls, with fake timers for the automatic re-checks and the
  renewal. A green run proves which screen each answer leads to and that the staff screen stays mounted during a
  renewal. It also proves how a running renewal reacts when the test's auth state sets a new proven token (the tests
  call it "another tab"): it ends to the open screen without a further prompt while it checks or reads its status,
  waits for the page to come in front, loads its login options or verifies a touch, also after the fall-back from an
  outdated helper to WebAuthn (waiting on `confirm`, or loading the login options while the API's approval switch is
  on); its open prompt is aborted (the stubbed prompt's `AbortSignal`) without a cancelled screen; a signature of the
  helper and a WebAuthn registration of a renewal run on. These tests prove the gate's reaction only: the gate of a
  running tab today does not see a token another tab renewed (`@dfx.swiss/react` reads the stored token only while its
  tab has none, and the one path that takes the stored token into a running tab, `src/contexts/wallet.context.tsx` after
  a failed passkey wallet sign-in, is started where no gate is mounted). It does not prove the API's answers, the
  helper's behaviour or the browser's access to the loopback port.
  The outdated helper is a stubbed status without `namespaces` and a stubbed refusal with the code `namespace_refused`;
  a green run proves which path and which screens follow from those answers, not that a real outdated helper gives
  them. `src/__tests__/hardware-key-helper.test.ts` runs the real helper client against a stubbed `fetch`, including
  answers whose body never arrives; it does not prove how a browser's `fetch` ends such a read.
  `src/__tests__/hardware-key-add-screen.test.tsx` runs the real page for a further YubiKey and its hook the same way.
  `src/__tests__/hardware-key-approve-screen.test.tsx` does so for the page that approves a YubiKey registered on the
  dashboard, with a stubbed signal `keySelfApproval`, stubbed approval routes, helper, browser prompt and open connection
  of the list; a green run proves which screen each answer, refusal code and new list leads to and that nothing of a
  session stays or arrives late once the test's auth state holds another token. The signed-in account beside the list
  comes from the real `SessionUserProvider` over a stubbed `getUser`. The other tab of its cases is a token
  written to or removed from `localStorage` by the test: they prove that the page's own sign-in and "Sign in again" leave
  that change as it is, not how a real second tab behaves. They do not prove that the API offers the routes, that
  a helper signs the namespace of the approval or that the approved key opens the dashboard.
  `src/__tests__/hardware-key-approval-stream.test.ts` runs the real reader of that connection against a stubbed `fetch`
  in the API's format: the reconnect, its delays, the refusals and the stop. It does not prove that the API sends a list
  with each change.
  The staff sign-in has no switch of this app; it follows the API's switch `hardwareKeyLogin` through the status
  answer `required` and the pending session the API mints only while that switch is on. `hardware-key-gate.test.tsx`
  covers both answers of `required` with a stubbed status, and `pending-hardware-key-redirect.hook.test.tsx` a session
  with and without the pending claim; a green run proves what the app does with those answers, not that the API gives
  them.
  Known defect: while a key waits for the approval of an admin, the gate asks the API again by itself, and each re-check
  starts 15 seconds after the previous one ended (`HARDWARE_KEY_POLL_MS`), so the approval reaches the waiting person
  through a timer, which breaks the
  [hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based).
- **The full-stack hardware-key cases replace the local signing helper and the YubiKey, and plant the keys.**
  `e2e-stack/specs/fixtures/hardware-key.ts` answers the helper's loopback routes in the browser with a real
  Ed25519 key and real SSHSIG signatures. `e2e-stack/specs/fixtures/hardware-key-webauthn.ts` stands in for the
  YubiKey of the WebAuthn fallback: the page's `navigator.credentials.create/get` hand the options to Node
  (`page.exposeFunction`), which answers as a YubiKey does (packed attestation signed with the attestation key of this
  run's FIDO test chain, x5c holding that certificate alone; authenticator data with the SHA-256 of the RP ID, flag UP
  without UV, the counter and the COSE key; assertions signed by the credential's own P-256 key with a growing
  counter). Unlike a browser, it also answers `get()` with a credential that `allowCredentials` does not name, which
  the wrong-key case uses. A case can switch it to answer `NotAllowedError`, as a browser does for a cancelled or
  timed-out prompt. Keys are planted in `hardware_key` as the starting state, one wallet per case:
  - a helper key (`plantHardwareKey`, `specs/fixtures/hardware-key-proof.ts`: method `PivSshSignature`, Pending,
    Active or Revoked, firmware `5.7.4`, a fixed serial, placeholder attestation and intermediate);
  - a WebAuthn credential of a stand-in YubiKey (`plantWebAuthnKey`: method `WebAuthn`, its credential id, its real
    P-256 public key and fingerprint, `signCount` 0, the YubiKey 5 AAGUID, placeholder attestation). The API verifies
    every assertion against that key.

  **The WebAuthn ceremonies run against a second API process.** The API takes WebAuthn from the first entry
  of `SERVICES_URL`, where that is https or localhost, and from the staff dashboard. That entry also builds every link
  the API writes (mail login, KYC, transaction status). The `api` service keeps `http://frontend.e2e.test` there, so it
  takes WebAuthn from the dashboard only (`http://localhost:3002`). `api-webauthn` (`e2e-stack/compose.yml`)
  is the same image on the same database with `SERVICES_URL=http://localhost:3001;http://frontend.e2e.test`, so its
  origin is the page the WebAuthn cases open and its RP ID `localhost`, with `CRON_ROLE=api` and
  `SQL_SYNCHRONIZE=false`. It trusts the root of a FIDO attestation test chain that every `scripts/up.sh` generates in
  memory (`scripts/fido-test-chain.mjs`, never committed) as `LOC_TEST_WEBAUTHN_ROOT_PEM`, which the API honours in loc
  only. `useWebAuthnApi` sends the page's API requests (`http://localhost:3000`, except `/v1/wallet`) there instead of
  front-api. A green run therefore does not prove the WebAuthn routes behind front-api, nor a WebAuthn origin taken
  from the `api` service's own configuration.

  **Which position of the API's `hardwareKeyLogin` switch runs where.** The `api` service runs the backend's `loc`
  file, where the switch is on; its staff login gives a pending account token. Every case of
  `e2e-stack/specs/hardware-key.spec.ts` outside its describe "API switch hardwareKeyLogin off" runs in that position.
  That describe runs against `api-switch-off` (`e2e-stack/compose.yml`), a third process of the same image on the same
  database with `LOC_HARDWARE_KEY_LOGIN=off`, which the API honours in `loc` only and which turns the switch off for that
  process. Its staff login gives the role token itself, and `useSwitchOffApi`
  (`specs/fixtures/hardware-key-switch-off.ts`) sends the page's API requests there (`http://localhost:3000`, except
  `/v1/wallet`). Covered there, each case first checking that the API answers `required: false` for its role token:
  - the pass-through: a Support role token opens `/support/dashboard` without a screen of the gate, no challenge
    request and no `hardware_key_login` row;
  - the staff sign-in (`proofFor`): a Compliance account without a key registers its first YubiKey through the helper
    (test-chain attestation, `Active`, `PivSshSignature`) and proves the role token; the page keeps the minted token,
    which carries `hardwareKey` with that key's id, and the compliance dashboard opens;
  - the admin page (`proofFor: ['Admin', 'SuperAdmin']`): an Admin with an active helper key is proven by the gate by
    itself, one `hardware_key_login` row, and the key administration lists the key;
  - a client-side navigation from the open sitemap (gate without `proofFor`, unproven Admin role token) by its link
    "Hardware keys": the gate of `/admin/hardware-keys` proves through the helper before the key list shows. The
    verification is the first answer, every key-list request after it answers 200 with the proven token, the list
    shows the key and no "The hardware keys could not be loaded.", one `hardware_key_login` row;
  - the same by the sitemap's link "Staff sign-in": the gate of `/hardware-key` proves through the helper, and only
    then the staff home redirect sends the Admin back to `/sitemap` with the minted token (`hardwareKey` with the key's
    id), one `hardware_key_login` row.

  The admin route depends on its `key` in `App.tsx` (its gate has the type of the sitemap's gate); the element of
  `/hardware-key` is `HardwareKeyScreen`, so React mounts a new gate there anyway. The gate's check also starts again
  when `proofFor` changes; `hardware-key-gate.test.tsx` re-renders one gate with another `proofFor` and
  `app-routes.test.tsx` checks the admin route's key.

  No case of the spec skips but the four approvals of a key registered on the dashboard (see `/hardware-key/approve`
  below). Outside describe 'approval by an admin' the cases run on processes that force the API
  switch `hardwareKeyAdminApproval` off (`LOC_HARDWARE_KEY_ADMIN_APPROVAL=off` in `e2e-stack/env/api.env`), so no
  registration there waits for an approval;
  an Active key the harness plants is approved by default (`approvedAt` set, no admin of the run gave it), so it counts
  in both positions of the switch; a case that needs a planted Active key without approval plants it so (`approved`
  false); keys planted Pending, Revoked or Rejected carry none. Describe 'approval by an admin' covers the switch, on
  `api-approval` (the one process without the off override) unless named otherwise, with the wallets 9400 to 9438
  (`HARDWARE_KEY_STAFF_WALLETS` in `specs/fixtures/test-data.ts`, one per account of a case). `useApprovalApi`
  (`specs/fixtures/hardware-key-approval.ts`) sends the page's API requests (`http://localhost:3000`, except
  `/v1/wallet`) there instead of front-api. A green run therefore does not prove the approval routes (the status with
  `approvalRequired`, the refusal `HardwareKeyApprovalPending`, the registration answered without a token) behind
  front-api, nor the switch as the `dev`, `stg` or `prd` environment file of the API sets it (`api-approval` is the one
  process without the off override, which runs the switch as backend `src/config/environments/loc.ts` sets it). This
  dependence of the approval cases on the backend's loc value is a declared deviation from A38 rule 6 (a test that pins
  the shipped value of a real switch), named under "Declared deviations" in the pull request text:
  - the admin page (on `api`, with `LOC_HARDWARE_KEY_ADMIN_APPROVAL=off`; the API stores an approval with or without
    that override) approves the waiting active key of another
    account: `approvedAt`, `approvedBy` = the admin's account, one `Approved` row in `hardware_key_event`, the row
    names "by #<account>" and offers no Approve any more; for a key of the admin's own account it shows the refusal
    `HardwareKeySelfApproval`, no approval is stored on the key, the key stays `Active` and no `Approved` event is
    written;
  - the admin page (on `api`) with a waiting key that another admin approves meanwhile (`PUT hardwareKey/:id/approve` on
    `api-approval` with that admin's proven session): Approve on the page answers 409 `HardwareKeyStatusConflict`, the
    page shows its text for a key no longer in a state for the change, the other admin's approval stays and the
    reloaded list shows it approved;
  - the admin page (on `api`) with a waiting key whose rows are removed meanwhile: Approve is refused with no code the
    page names, the page shows its general text ("The change could not be saved. …"), the reloaded lists no longer show
    the key and stay usable;
  - the admin page (on `api`) whose admin's own proving key no longer counts at the decision: the harness sets that key
    `Revoked` with SQL inside the page's route of `PUT hardwareKey/:id/approve`, right before the request goes on, so
    the API's re-read of the proof in the decision (`assertProven`) refuses it with `HardwareKeyProofRequired` while its
    allowlist (refreshed every 30 seconds) still names the key. Should a refresh fall into that gap, the API refuses the
    token before the decision with 401 and drops the key from its allowlist; it looks a missing key up again only on a
    request whose token names that key, at most once per 5 seconds per key. Only on a 401 does the harness retry: it
    sets the key `Active` again, waits 6 seconds, sends one `GET auth/hardwareKey/status` with the page's proven token
    (the `Authorization` header of the intercepted approval, whose `hardwareKey` claim names the key; the first-factor
    token of the sign-in names none, so the API would look nothing up for it) to the same API (`api`), which must answer
    200 with `proven: true` (its lookup, or a refresh in between, re-admits the key), then sets the key `Revoked` and
    sends the approval again, at most three attempts in all; the page only receives the last answer. Every earlier
    answer must be a 401, every re-admission 200 with `proven: true`, and the last answer 403
    `HardwareKeyProofRequired`. The page shows its text that the sign-in no longer counts and asks to sign out and
    in again with a YubiKey that counts (a reload would keep the proven token and confirm nothing again), and nothing
    is approved (no `approvedAt`, no `Approved` event);
  - the admin page (on `api`) approves a waiting browser (WebAuthn) key: the dialog asks for the confirmation of the
    registration in the browser (no ssh-keygen code), `approvedBy` = the admin's account, the row names "by #<account>";
  - without the helper, an account whose only key is revoked (status `nextStep: Register`, `paths: []`): the
    registration screen at once, no request for the WebAuthn login options and no "Connection problem"; the touch
    stores the new YubiKey, which waits for an admin, and the revoked key stays `Revoked`;
  - a key without approval (status `nextStep: Approval`), plugged into the helper: the wait on the helper path, no
    signature, no login row, the session stays pending; after another admin approved it (`PUT hardwareKey/:id/approve`
    with that admin's proven session) "Check again" signs in through the helper (one login signature, one login row,
    the role token names the key);
  - the same status (the account's only active key waits) with a helper YubiKey that is no key of the account: the
    wrong-key screen with the link to `/hardware-key/add`, without the wait, no login challenge request, no signature
    and no login row;
  - a YubiKey added in the browser: the registration answers without a token, the page waits, the key is stored
    `Active` without approval and without a login row; after the approval "Check again" leads to the touch, which signs
    in;
  - the same with an outdated helper (it lists both namespaces and refuses the registration namespace,
    `refuse-enrollment`): the registration screen with the hint to set the helper up again, the browser registration
    answers without a token and the page waits; two re-checks by themselves (15 seconds each) read the status and send
    no other hardware-key request: no request to the helper, no signature, no `POST auth/hardwareKey/challenge`, no
    registration challenge, no request for the WebAuthn options, no login row, and the waiting screen is the only screen
    of the gate the page shows ("Checking your YubiKey" never); after another admin approved the key, the next re-check
    by itself shows the confirmation with the hint, still without a request to the helper. The page is visible without
    focus, so its prompt waits; once the spec gives the page the focus, the prompt starts by itself and the touch signs
    in (one login row, the role token names the key). Known defect, here and in every case below in which a re-check by
    itself shows the approval or the revocation: that news waits for a timer, since a re-check starts 15 seconds after
    the previous one ended, which breaks the
    [hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based);
  - the same wait of an outdated helper after the browser registration, but the helper is quit (the stand-in helper's
    mode `down`) and "Check again" is pressed: its status read answers and the waiting screen stays; that check
    forgets the outdated helper, so after another admin approved the key the next re-check by itself shows the
    confirmation without the hint to set the helper up again; once the page gets the focus, the prompt starts by itself
    and the touch signs in (one login row, no helper signature, the role token names the key);
  - the same wait of an outdated helper after the browser registration (wallet 9434) whose status reads get no answer
    (`route.abort('connectionreset')` on the way): an aborted re-check by itself keeps the wait, asks the helper nothing
    and asks for no challenge, and the next re-check reads the status again; the aborted status read of "Check again"
    (which asks the helper) shows the connection problem, which looks again by itself without the helper and
    returns to the wait; after another admin approved the key, the next re-check by itself shows the confirmation with
    the hint, still without a further request to the helper; once the page gets the focus, the prompt starts by itself
    and the touch signs in (one login row, the role token names the key);
  - the same wait of an outdated helper after the browser registration (wallet 9437), the helper quit (mode `down`),
    and the status read of "Check again" aborted (`route.abort('connectionreset')`): the probe found no helper, so the
    connection problem shows without the hint to set the helper up again (the probe's answer counts although the status
    read failed); it looks again by itself and returns to the wait; after another admin approved the key the next
    re-check by itself shows the confirmation without the hint; once the page gets the focus, the prompt starts by
    itself and the touch signs in (one login row, no helper signature, the role token names the key);
  - an approved PIV key of the account (not plugged in) and the account's own `Pending` PIV key in the outdated helper
    (`refuse-enrollment`, wallet 9438; status `nextStep: Login`, `paths: ['Piv']`): the signed sign-in is refused with
    `HardwareKeyPending`, the helper refuses the registration namespace, and the WebAuthn login options of that step
    are aborted on the way: the connection problem with the hint; across two re-check intervals (32 seconds) the page
    sends no hardware-key request and no request to the helper by itself (no status read, no helper probe, no
    challenge, no login options); "Try again" runs the step once (one status read, login challenge, verification,
    registration challenge and login options, one more login signature and refused registration namespace), and the
    answered login options lead to the registration screen in the browser with the hint; the `Pending` key stays
    `Pending`, no login row;
  - the wait on the helper path (wallet 9435) whose re-check's status read is held on the way (`page.route` without an
    answer) while the browser's clock moves past the end of the sign-in token (`page.clock.fastForward`): "Please sign
    in again"; the held read, released then (`route.fetch()` to `api-approval`), moves nothing (no wait again, no
    hardware-key request of the page, no signature, no login row). A green run does not prove the page when the API
    itself refuses the late read (401): only the browser's clock passes the end of the token, the API still accepts it;
  - the first YubiKey added through the helper: registered (enrollment signature only, no login signature), stored
    `Active` without approval, the wait, no login row;
  - `/hardware-key/add` through the helper: "added", with the text that the new YubiKey waits for an admin, stored
    without approval; the staff sign-in after it waits for that key after one signed sign-in, and its re-check reads
    the keys of the account (`GET auth/hardwareKey`) and signs nothing more; in the browser: answered without a token,
    the same text, the session stays the pending one;
  - the end of that wait without a click: once another admin approved the new YubiKey, the re-check signs in with it
    (a second login signature, its login row, the role token names the key); once another admin revoked it
    (`PUT hardwareKey/:id/revoke` with that admin's proven session), the re-check signs again (a second login
    signature) and the wrong-key screen shows without the link to `/hardware-key/add`, no login row, the session stays
    pending;
  - `/hardware-key/add` through the helper whose status read after the registration gets no answer: the registration
    reaches `api-approval` (`route.fetch()`) and its answer the page, the status read after it is aborted on the way
    (`route.abort('connectionreset')`); "added" with the neutral text, neither "counts at once" nor the wait, the key
    stored without approval and without a login row;
  - `/hardware-key/add` through the helper (wallet 9436) whose status read after the registration is held on the way
    while the browser's clock moves past the end of the sign-in token: "Please sign in again" (the page's own timer at
    the token's end, since the token's expiry is read at render only); the held read, released then, moves nothing (no
    "added" in any of its three texts), the key stored without approval and without a login row. A green run does not
    prove the page when the API itself refuses the late read (401): only the browser's clock passes the end of the
    token, the API still accepts it;
  - mixed keys: a waiting helper key next to an approved WebAuthn key (status `paths: ['WebAuthn']`) waits instead of the
    wrong-key screen, without a signature; with the same keys, a helper YubiKey that is no key of the account (the login
    challenge still answers `HardwareKeyApprovalPending`) gets the wrong-key screen with the link to
    `/hardware-key/add`, without the wait and without a signature; with the same keys, a revoked helper key of the
    account (the login challenge still answers `HardwareKeyApprovalPending`) gets the wrong-key screen without that
    link, without the wait and without a signature, and stays `Revoked`; with the same keys, the account's own `Pending`
    helper key (the login challenge still answers `HardwareKeyApprovalPending`) gets the wrong-key screen with the link,
    without the wait and without a signature, and the link opens `/hardware-key/add`, whose helper registration
    activates that key (`Pending` to `Active`, the same row, without approval) and says it waits; the account's own
    helper key, active without approval next to an approved WebAuthn key, whose refused login challenge
    (`HardwareKeyApprovalPending`, read with `route.fetch()`) reaches the page only after another admin approved the key,
    signs in with exactly one login signature and one login row; a revoked helper key of an account with an approved
    WebAuthn key and no active helper key (the login challenge answers `HardwareKeyNotRegistered`) gets the wrong-key
    screen without the link; without the helper, an approved and a waiting WebAuthn credential of the account, the
    browser holding the waiting one and offering, as a browser does, no credential the login options do not name: the
    options name the approved credential only, the touch ends like a cancelled prompt without an assertion, the page
    reads the keys of the account once and shows "The confirmation was cancelled" with "Try again", the link to
    `/hardware-key/add` and the conditional sentence that a recently added YubiKey opens the staff area only after an
    administrator approved it, no waiting screen, no login row; after another admin approved the waiting credential,
    "Try again" touches it again, now named by the login options, and signs in (one login row, of that credential; the
    role token names it); without the helper, an account with an approved WebAuthn credential only whose prompt is
    cancelled: one read of the keys of the account (the approved credential only), the cancelled screen with "Try
    again" and the link, without that sentence and without the wait; a new browser credential next to an approved helper key is registered once,
    then the page waits, still 17 seconds later (past one re-check interval), and does not offer that registration
    again;
  - on `api` (with `LOC_HARDWARE_KEY_ADMIN_APPROVAL=off`): a key without approval signs in at once.

  Covered on the staff sign-in on `api`, which runs `hardwareKeyLogin` as backend `src/config/environments/loc.ts` sets
  it, with `LOC_HARDWARE_KEY_ADMIN_APPROVAL=off`:
  - Self-registration through the helper for real. Every `scripts/up.sh` generates a fresh PIV attestation test chain
    in memory (`scripts/piv-test-chain.mjs`, never committed). It passes the root certificate to the API, whose local
    environment alone trusts it, and the f9 certificate and key to the tests. The stand-in's `/attestation` answers a
    slot certificate signed with that f9 key (`specs/fixtures/hardware-key-attestation.ts`). The API checks it, stores
    the key Active without an approval, and the gate signs in with it at once (enrollment, then login signature).
  - A revoked key: the person adds a new YubiKey through the helper as the first key again; the revoked row stays.
  - The revoked YubiKey stays plugged in (with a genuine test-chain attestation): its registration answers
    `HardwareKeyAlreadyRegistered` (409), "This is not your registered YubiKey" without the link to `/hardware-key/add`
    (that page would refuse it as well), no new `hardware_key` row, no login row. The stand-in then answers with a genuine new YubiKey, and the re-check of that screen signs in by itself:
    a new `Active` row with its login row, the revoked row unchanged.
  - A YubiKey planted `Active` on another staff account, plugged in for an account with its own active key: the login
    answers `HardwareKeyNotRegistered` and the sign-in registers nothing (owner decision 2026-12-12: no further key on
    the sign-in); the wrong-key screen with the link to `/hardware-key/add`, and nothing is written (no row for the
    account, no second row of that YubiKey, no login row on either account).
  - A blocked staff user (its `user` row set `Blocked` after the first factor, restored at the end of the case): the
    login challenge answers `HardwareKeyUserInactive` (403), "The staff area is not available for your account", no
    signature and no login row.
  - A signature the API refuses: the stand-in signs another text than the challenge with the registered key, the
    verification answers `HardwareKeySignatureInvalid` (401), "The sign-in with your YubiKey did not go through", no
    login row and no retry by itself; "Try again" with a correct signature signs in.
  - A Pending key of the account and another plugged-in YubiKey: the API stores the new key Active, again without an
    approval, and leaves the Pending row `Pending`.
  - The account's own Pending YubiKey plugged in, once as the only key of the account and once next to another active
    key (the login answers `HardwareKeyPending`): the gate registers it through the helper and signs in. The same row
    is `Active`, its `Registered` event goes from `Pending` to `Active`, and a `hardware_key_login` row exists; no
    second row.
  - Another genuine YubiKey than the registered one, for an account with an active helper key: the login answers
    `HardwareKeyNotRegistered`, the wrong-key screen with "Try again" and the link to `/hardware-key/add`, no add
    button, no enrollment request, no row and no login row; the registered one then signs in with "Try again".
  - A registration the API refuses with `HardwareKeyAttestationInvalid` (placeholder certificates), which writes no
    key.
  - A registration the API refuses inside the helper sign-in (the only one left there: the account's own Pending key,
    next to an active key): its attestation names a third key. The login answers `HardwareKeyPending`, the
    registration `HardwareKeyMismatch` (400): "The YubiKey could not be registered", the Pending row stays, no login
    row. "Try again" runs the helper path again and, with the registered YubiKey plugged in, signs in.
  - A missing YubiKey, and a helper whose status route fails: both ask to plug in the YubiKey and continue by
    themselves.
  - A person who lost the YubiKey, on a computer with the helper: the pending session (an active key of the account
    planted, not in the helper) opens `/hardware-key/add` by its address; the page load signs nothing, the click
    registers the helper's new YubiKey (test-chain attestation): an `Active` row with one `Registered` event, the old
    key unchanged. "Continue" opens the staff sign-in, which proves with the new key by itself (login row of the new
    key, none of the old one).
  - An account whose keys are WebAuthn credentials only (one planted), on a computer with the helper: the sign-in
    signs and registers nothing ("This is not your registered YubiKey", "Try again", no add button, no enrollment
    request, no row, no login row; owner decision 2026-12-12); its link opens `/hardware-key/add`, whose click
    registers the helper's YubiKey (one `Registered` event), and "Continue" proves through the helper with it; the
    WebAuthn credential stays `Active`.
  - A helper that refuses the signature with an error status: its own screen, asked again only with "Try again".
  - An outdated helper. A current helper lists the namespaces it signs in and its contract version in
    `GET /status`; the stand-in's mode `outdated` lists neither, signs in the login namespace only and refuses every
    other namespace with 400 `{"error":"namespace_refused"}`; the mode `refuse-enrollment` lists both and still refuses
    the registration namespace that way. The first YubiKey of an account (both modes): the gate asks the API for the
    registration challenge, never has the helper sign it in another namespace (`outdated`: not at all;
    `refuse-enrollment`: once, in the registration namespace), shows "Add your YubiKey" with the hint to set the
    helper up again instead of "The DFX YubiKey app refused the request", and the touch stores a `WebAuthn`/`Active`
    row with its login row. An account with an active helper key still signs in through the outdated helper (login
    namespace), without the hint. The account's own Pending YubiKey next to an active helper key (`outdated`): the
    login answers `HardwareKeyPending`, the only signature is the login one, the register screen shows the hint, and
    the touch stores a `WebAuthn`/`Active` row with its login row while the Pending key stays `Pending`.
    `/hardware-key/add` with an outdated helper (both modes): the click signs nothing (`refuse-enrollment`: one refused
    request in the registration namespace), the page offers the touch with the hint, and the second click adds a
    `WebAuthn`/`Active` row, the registered credential unchanged. A green run does not prove that a real helper from before the namespace contract answers exactly this
    way (a status without `namespaces`, 400 with `namespace_refused` for the registration namespace); the stand-in
    follows that description, not the helper program.
  - The end of the sign-in token with "Sign in again", and the renewal shortly before the proof runs out. These two
    move only the browser's clock (`page.clock`); the API's clock and token checks stay real, so they do not prove
    that the API refuses a token that ran out.
  - The WebAuthn fallback (helper not running). The browser offers WebAuthn only in a secure context, and the stack's
    app host (`http://frontend.e2e.test`) is none. So these cases, and the end of the sign-in token, open the staff
    sign-in through the loopback forwarder (`ensurePasskeyPage()`, `PASSKEY_PAGE_ORIGIN` = `http://localhost:3001`).
    Real ceremonies against `api-webauthn`:
    - the first YubiKey of an account added with one touch: row `WebAuthn`/`Active` with the stand-in's credential id
      and fingerprint, a `hardware_key_login` row, the compliance dashboard opens, no second touch;
    - a sign-in with the touch of a registered credential: a `hardware_key_login` row, and the stored `signCount`
      grows from 0 to the stand-in's counter;
    - an account with a WebAuthn credential: the prompt of its confirmation starts by itself, without a click, and the
      sign-in registers nothing (no `navigator.credentials.create`, owner decision 2026-12-12); after its touch the
      proven session opens the menu entry "Add a further YubiKey"
      (`/hardware-key/add`) and adds another YubiKey: the options exclude the registered credential, a second
      `WebAuthn`/`Active` row with its login row, the page keeps the token minted with the new key, the first
      credential unchanged;
    - the answer of a credential that is not the account's: `HardwareKeyNotRegistered` (403), the wrong-key screen
      without an add button and with the link "Add a further YubiKey", no login row and no counter change;
    - that link, followed by the pending session (a person who lost the YubiKey): `/hardware-key/add` adds the
      touched YubiKey, a second `WebAuthn`/`Active` row with its login row, the registered credential unchanged;
    - a cancelled prompt (the stand-in answers `NotAllowedError`), then "Try again": for a sign-in (its screen names
      the page for a further YubiKey and has no add button) a `hardware_key_login` row of the registered credential,
      for a first registration the new `WebAuthn`/`Active` row with its login row;
    - `/hardware-key/add` with the registered YubiKey plugged in: the stand-in answers `InvalidStateError` for the
      excluded credential, the already-registered screen, no new row; "To the staff sign-in" leads to the
      confirmation, whose prompt starts by itself, and the touch signs in;
    - a first registration whose answer is lost: `POST /v1/auth/hardwareKey/webAuthn/registration` reaches
      `api-webauthn` (`route.fetch()`), the answer to the page is aborted. "Connection problem", exactly one
      `WebAuthn`/`Active` row with the login row of the registration; "Try again" reads the status (no touch by
      itself) and leads to "Confirm with your YubiKey", whose prompt starts by itself once the page is in front and
      whose touch writes a second `hardware_key_login` row. The browser's clock is held (`page.clock`), so the gate
      does not retry by itself first;
    - the prompt of the confirmation starts by itself, without a click, and once per arrival: a page in the background
      keeps the confirmation waiting without a button, a visible page without focus as well, and the focus starts the
      touch (the page's visibility and focus are set by the spec); after a cancelled prompt nothing starts by itself,
      and "Try again" starts the touch;
    - `/hardware-key/add`, cancelled at the prompt: no new row; "Try again" is the touch again and adds the YubiKey
      (`WebAuthn`/`Active` with its login row), the registered credential unchanged;
    - the renewal by touch: with the helper down, the browser's clock (`page.clock`) moves to shortly before the
      proof runs out while the page is in the background, the confirmation waits over the page without a button, and
      once the page is in front its prompt starts by itself and the touch writes a second `hardware_key_login` row
      while the page stays loaded.

    Two cases cover a key set up for the helper only (no WebAuthn credential) while the helper is down:
    - in a browser without WebAuthn (the plain http app host, no stand-in), the explanation stays past the re-check of
      that screen without offering a touch or asking a WebAuthn route, and the gate signs in by itself once the helper
      answers;
    - with the `api` service behind the page, the registration options answer, the registration from this page's origin
      is refused with `HardwareKeyClientDataInvalid` (401) and stores nothing, the page says that it did not go through,
      and the page opened again signs in through the helper once it runs. "Try again" on that screen offers the touch
      again and does not ask the helper; the case does not press it.

  A pending session goes to the staff sign-in by itself (describe "pending session"): from the home page to the
  staff home, from `/buy` and from `/account` back to that page after the proof, with no `POST /v1/user/change` sent
  with the pending token; `/hardware-key/add` is a page of the staff sign-in and keeps the pending session. The menu
  entries "Hardware keys" (proven admin) and "Add a further YubiKey" (proven session) are clicked, not opened by URL;
  the entry "Staff sign-in" of a pending session has no full-stack case, since every page sends that session to
  `/hardware-key` before the menu can be opened (`navigation.test.tsx` covers it).
  `/hardware-key/approve` (wallet 9440) proves the session through the helper, stays on the page and follows the signal
  `keySelfApproval` the run's API answers: without it the page says it is not available and calls no approval route,
  with it the list is empty. Four cases on `api-approval` (wallets 9441 to 9443 and 9445) register a YubiKey with the
  requests the dashboard sends (`fixtures/hardware-key-dashboard.ts`, origin `http://localhost:3002`) and approve it on
  the page: with two touches after a helper that cannot sign the approval, with one touch in a session proven in the
  browser, and twice through a helper that signs it; the database then names the owner as the approver with the method
  `Self`, the list is empty and the key signs in. In the second one the key is registered while the page is open and
  appears there without a reload, over the open connection of the list. In the fourth one "Check again" follows the
  choice: one read of the list, no approval request, no choice and no approval in the database; the key chosen again is
  approved. They skip while the API of the run does not send `keySelfApproval: true`, so such a run does not prove an
  approval; every case records the position as `api:keySelfApproval=on|off`, and the others run in both. The case of the
  unproven role token (`api-switch-off`, wallet 9444) proves the way to the staff sign-in and back, or without the
  signal that nothing is offered. No case opens the real dashboard.
  The admin page approves and rejects a Pending key and revokes an active key on `api` (which runs `hardwareKeyLogin`
  as backend `src/config/environments/loc.ts` sets it). The admin role check for a non-admin role runs on `api` only:
  the gate proves first (by itself), then the page's role check refuses.
  The gate of another staff area runs on `api`, its pass-through on `api-switch-off` (which forces `hardwareKeyLogin`
  off with `LOC_HARDWARE_KEY_LOGIN=off`). All of
  them need an API that serves the hardware-key routes. A green run does not prove:
  - the switch-off position as an environment file of the API would configure it: `api-switch-off` runs the `loc`
    file with only this switch turned off, so every other setting of those files is not exercised;
  - the cases outside describe 'approval by an admin' with the API switch `hardwareKeyAdminApproval` as backend
    `src/config/environments/loc.ts` sets it: every API process but `api-approval` turns it off
    (`LOC_HARDWARE_KEY_ADMIN_APPROVAL=off` in `e2e-stack/env/api.env`), and an Active key the harness plants is
    approved by default (`approvedAt` set, no admin of the run gave it), so the approval of those keys is a starting
    state, not a tested outcome (a case that needs a planted Active key without approval plants it so (`approved`
    false); keys planted Pending, Revoked or Rejected carry none); only the approval cases on `api-approval` (the one
    process without that override) exercise the switch without the override, and none exercises it as the `dev`,
    `stg` or `prd` environment file of the API sets it;
  - which refusal a real API sends for a key that disappears: the case for the general refusal text of the admin page
    deletes the key's `hardware_key_event` and `hardware_key` rows with SQL while the page lists it, and the product
    never deletes a key;
  - that a revocation through the product reaches a decision of the revoked admin in the same way: the case for the
    text of `HardwareKeyProofRequired` sets the admin's own key `Revoked` (and, after a refused token, `Active` again)
    with SQL, without a `Revoked` event, the allowlist update of a revocation or the role of another admin;
  - what the page shows when the API itself refuses a late read with 401: the cases of wallets 9435 and 9436 move
    only the browser's clock past the end of the sign-in token (`page.clock.fastForward`), and the API still accepts
    the token;
  - the browser's own WebAuthn: the stand-in replaces `navigator.credentials`, so the browser's prompt, its handling
    of `allowCredentials` and `excludeCredentials` and its client data are not exercised;
  - that a real YubiKey's attestation chains to a Yubico root, or a FIDO attestation of a real YubiKey;
  - the helper program, Chrome's access to the loopback port, or a YubiKey itself.

- **`loginAs` proves the staff sessions of the other full-stack suites itself.** While the API requires the
  hardware-key proof, a staff login gives a pending token; `e2e-stack/specs/fixtures/hardware-key-proof.ts` plants a
  deterministic key per wallet (Active, placeholder attestation) and turns the token into the proven role token
  through the API's challenge and verification. A green run of those suites does not prove the guided proof in the
  browser; `hardware-key.spec.ts` covers that. The compliance case that logs its staff wallet in through the browser
  (`/compliance/pending-merges` after a real login) confirms the gate with the stand-in helper and that planted key.
- **The existing staff handbook specs carry a proven session.** The synthetic staff tokens of the specs under `e2e/`
  that open a staff screen (`compliance-account-merge`, `compliance-bank-tx-unassigned`, `compliance-call-queue-list`,
  `compliance-call-queue-outcome`, `compliance-review-kyc-status`, `compliance-tag-list`, `compliance`,
  `dashboard-financial-kundengelder`, `dashboard-financial-log-validity`, `realunit-compliance`, `realunit-dashboard`,
  `realunit-quotes`, `realunit-referral`, `realunit-support`, `sitemap`, `support-debug` and `support-message-origin`)
  name a hardware key, so the gate lets them through without asking the API. A green run of them does not prove
  anything about the gate.
- **`e2e-stack/specs/pwa-shell.spec.ts` takes the network away with Chromium's offline mode.** The offline case calls
  `context.setOffline(true)`, which the harness applies to the worker too
  (`PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS` in `e2e-stack/compose.tests.yml`), instead of losing a real
  connection. A green run does not prove how a phone that loses its
  network behaves.
- **`e2e-stack/specs/pwa-shell.spec.ts` starts the app offline only from files it loaded under the worker before.** The
  worker keeps the main script and style on install and the other files of the build only once a page loads them
  under it. A green run does not prove that a screen whose split file no page loaded under the worker opens offline;
  it does not (see the Installable app section of CONTRIBUTING.md).
- **`e2e-stack/specs/pwa-shell.spec.ts` runs in Chromium only.** The iPhone case gives Chromium the user agent, screen
  and touch of an iPhone. A green run does not prove how Safari on iOS or iPadOS installs the wallet, keeps its worker
  or treats `maximum-scale=1`.
- **`e2e-stack/specs/pwa-shell.spec.ts` is served by the harness's nginx, not Cloudflare Pages.**
  `e2e-stack/images/frontend/nginx.conf` serves the build in place of Pages. A green run of this spec does not prove
  the headers of `public/_headers` (`no-cache` on `/service-worker.js`), the 404 of `public/_routes.json` for a missing
  worker, or the Pages rewrite of `/wallet`; `pwa-update.spec.ts` and `pwa-main-app.spec.ts` run on `frontend-pages`,
  which applies them (below).
- **`e2e-stack/specs/pwa-shell.spec.ts` runs one build.** The spec opens only the `loc` build (`frontend`, built with
  the run's switch set). The harness also builds the app for STG (`frontend-stg`) and DEV (`frontend-dev`) for `passkey-wallet-hosted.spec.ts`,
  `passkey-reload.spec.ts`, `passkey-wallets.spec.ts`, `passkey-wallets-scan.spec.ts`, `passkey-wallets-recognition.spec.ts`,
  `passkey-password-once.spec.ts`, `passkey-password-manager.spec.ts`, `passkey-imports-password.spec.ts`,
  `passkey-custom-fee.spec.ts`, `passkey-custom-fee-entry.spec.ts`, `passkey-fiat-values.spec.ts`,
  `passkey-fiat-values-bound.spec.ts`, `passkey-cancel.spec.ts`, `passkey-tx-links.spec.ts`,
  `passkey-spark-identity-proof.spec.ts` (also the STG build), `passkey-password-wallet.spec.ts`, `passkey-reload-pages.spec.ts`,
  `passkey-load-reload-pages.spec.ts`, `passkey-business-history.spec.ts`, `passkey-business-history-cases.spec.ts`,
  `passkey-offline-kept.spec.ts`, `passkey-offline-password.spec.ts`, `offline-start.spec.ts`,
  `passkey-btc-amount.spec.ts`, `passkey-fiat-values-cases.spec.ts`, `passkey-custom-fee-cases.spec.ts`,
  `passkey-contacts.spec.ts` and `passkey-cancel-cases.spec.ts`, and the password wallet cases of `passkey-last-passkey.spec.ts` and
  `passkey-exit.spec.ts`. Of these only
  `passkey-reload-pages.spec.ts` and the PRF wallet case of `offline-start.spec.ts` (each waits until the DEV build's
  worker controls the page and reloads offline under it) and the app-shell case of `passkey-offline-kept.spec.ts`
  (PW-XI-003, a start while the browser is offline, checking that the document came from the worker; the start is an
  opening and shows the passkey sign-in or, with `walletPasskeyOnOpen` off, the offline view) use the worker; none
  checks an update of the worker or its removal. The update from one build to the next and the removal of the worker
  by a build with `pwaAppShell` off are the cases of `pwa-update.spec.ts` (below).
- **`e2e-stack/specs/pwa-update.spec.ts` and `pwa-main-app.spec.ts` run on wrangler's local Pages runtime, not on
  Cloudflare's edge.** `frontend-pages` (`e2e-stack/images/frontend-pages`) serves the builds with `wrangler pages dev`
  and this repository's `public/_headers`, `public/_redirects`, `public/_routes.json` and `functions/`. A green run
  does not prove what only the edge does: its cache (the four-hour floor of `public/_headers`, a stale copy at the
  edge, a purge), HTTP/2 or HTTP/3, the certificate, or how long a deploy takes to reach every edge location. A deploy
  here is one switch of the live build, at once for every request.
- **The next deploy of `pwa-update.spec.ts` is the same commit with one change.** Build `b` is the commit under test
  with one statement added to the buy screen (`next-deploy.mjs`) and its own build ID; `b-broken` is `b` without one
  file of the shell, `off` is `a` with `pwaAppShell` off in the switch set of the run. A green run proves the update between
  two builds of one commit that differ in the main script, the worker and one split chunk; it does not prove the update
  between two real releases, whose code differs in more places, or what a rollback to a deployment from before the
  worker does to an installed worker; the way back the cases prove is a build with the switch off. With a switch set
  that has `pwaAppShell` off no build brings a worker: the cases then prove only that, and no update.
- **The offline cases of `pwa-update.spec.ts` and `pwa-main-app.spec.ts` take the network away twice.** Chromium's
  offline mode (`context.setOffline`) does not reach the browser's own update check of the worker script, so
  `whileOffline` (`e2e-stack/specs/fixtures/pages-host.ts`) also has `frontend-pages` end every connection unanswered.
  A green run does not prove how a phone that loses its network, or a network that answers slowly, behaves.
- **The browser of `pwa-update.spec.ts` and `pwa-main-app.spec.ts` checks for a new worker only when a page starts.**
  The cases start a page after each deploy; they do not wait for the browser's own periodic check or its 24-hour limit
  on the HTTP cache of the worker script.
- **The installed-app case of `pwa-main-app.spec.ts` installs through the DevTools protocol.** It installs and launches
  the wallet with `PWA.install` and `PWA.launch` in a headless Chromium with a profile on disk (a Playwright context is
  incognito, where Chromium installs no app). A green run does not prove the install prompt a person sees, an install
  on Android, or Safari's Add to Home Screen on iOS and iPadOS.
- **The frame case of `pwa-main-app.spec.ts` frames the app from a page on the loopback.** The partner page is served
  by the test process at `http://127.0.0.1:3005`, another site than `http://localhost:3004`, so Chromium partitions the
  frame's storage as for a partner site; a public partner page could not frame a loopback host in Chromium. A green
  run does not prove other browsers' rules for a worker in a frame.
- **The main-app pages of `pwa-main-app.spec.ts` are opened, not used.** The case opens `/`, `/login`, `/buy`, `/sell`,
  `/swap`, `/kyc`, `/support`, a deep link and a path the app does not have under the worker, checks that each document
  comes from the network and renders without a page error, and signs in and out under the worker. The functions of
  those screens are tested by their own suites on `frontend`, without the worker; a green run does not prove each of
  them under the worker.
- **`e2e-stack/specs/wallet-entry-points.spec.ts` switches `walletEntryPoints` off at runtime, not by a build.** With
  the test switch set `test.json`, where the switch is on, the cases with the switch off set
  `window.__dfxWalletEntryPointsOff` before the app starts (`src/hooks/feature-flag.hook.ts` reads it only in a
  development build and a build of the test switch set). A build of the set `prd` ignores that switch-off, so a run with
  that set declares the cases only in the position its file holds. A green run does not prove a build whose file holds
  the switch off, unless the set of the run does; the unit tests of `src/__tests__/feature-flag.test.ts` cover that position of the file. Since the
  login's selection never shows the DFX Web Wallet tile, the cases that prove the redirect-uri rule and `walletEntryPoints`
  off for that tile check it on `/connect`.
- **`e2e-stack/specs/passkey-open.spec.ts` plants the sessionStorage mark of a restored tab.** The cases of a reopened
  tab and of a reopened browser write the mark `dfx.wallet.reload.tab.v1` (a fresh time and the end of the kept entry)
  into the first document of the new page, as a browser that restores the tab restores its sessionStorage; Playwright
  cannot run a browser's own session restore. A green run does not prove what each browser restores; no browser's session
  restore was measured (Chromium, Firefox and WebKit), nor a duplicated tab: by the rule that the stricter behaviour
  wins, such a load counts as an opening unless all three conditions of a reload hold (CONTRIBUTING.md, "Passkey on
  every opening").
- **`e2e-stack/specs/passkey-open.spec.ts` runs Chromium only, and its reopened browser is a second Playwright browser
  with the same profile directory.** The installed app started again is a new page at the start URL of the manifest, not
  an installed app of the operating system, and a phone that swipes the app away is not run. A green run does not prove
  how Firefox or Safari report a reload, a restored tab or an installed app's start; the unit tests of
  `passkey-opening.ts` cover each combination of what a browser can report.
- **`e2e-stack/specs/passkey-open.spec.ts` copies the passkey into each new page and reports one PRF result there.**
  Chromium's virtual authenticator lives in one page and cannot export the secret of its PRF output, so a PRF wallet's
  pages report a fixed PRF result (as a synced passkey answers the same on every device), as
  `passkey-wallet-lock.spec.ts` does. The signatures stay the authenticator's own. A green run does not prove a synced
  passkey of a real provider.
- **`e2e-stack/specs/passkey-open.spec.ts` switches `walletPasskeyOnOpen` off at runtime, not by a build.** Its case
  with the switch off sets `window.__dfxWalletPasskeyOnOpenOff` for every page of the browser before the app starts
  (`passkey-opening.ts` reads it only in a development build and a build of the test switch set). A green run does not
  prove a build whose file holds the switch off; the unit tests of `passkey-opening.ts` and `passkey-reload.ts` cover
  that position.
- **`e2e-stack/specs/passkey-open-bfcache.spec.ts` uses the full Chromium build with the back/forward cache allowed
  for its cache cases.** Playwright starts Chromium with `--disable-back-forward-cache`; that file runs
  `channel: 'chromium'` without it and its first case fails unless the page really came back from the cache. Playwright
  takes `channel` and `launchOptions` only at the top level of a file, so these cases are a file of their own, with the
  helpers they share with `passkey-open.spec.ts` in `e2e-stack/specs/fixtures/passkey-open.ts`. The Back case of
  `passkey-open.spec.ts` loads the page again.
  The case of a reload whose restore still waits for wallet-api holds the token check with the page's route while the
  visitor leaves and comes back; Chromium may keep no page in its cache while a request is still out, so that case
  does not require the cache and records which way the page came back. The restore in a cached page at each of its
  waiting steps (token check, reload secret, the password part) is covered by the unit tests of `passkey-reload.ts`
  and `connect-passkey.tsx`.
- **`e2e-stack/specs/passkey-open.spec.ts` takes wallet-api away in two ways only.** The opening while wallet-api cannot
  be reached runs with front-api answering 503 and with Playwright's `setOffline` after the app-shell worker kept the
  wallet's files (a reload of the open tab under the worker). Three cases are covered only by the unit tests of
  `passkey-reload.ts`. A wallet-api that hangs: a sign-out without an answer within `RESTORE_CHECK_MS` is held and sent
  again at the next `online` event, a late answer of that attempt holds nothing again and leaves a newer session alone,
  and with the switch off the sign-out is not bounded. An offline opening before the worker kept the wallet's files:
  the removal's device part fails, only the marker goes, and the removal runs again at `online` and when a session
  opens on the page under both invariants of CONTRIBUTING.md "Passkey on every opening" (also with a localStorage that
  cannot be read, while another tab holds the wallet's Web Lock and while it does not). A reload marker that cannot be
  read or is no number at an opening, a lock of a tab before its own entry was written (also while another tab writes
  its entry meanwhile), a sign-in that finds an entry it did not read first, a delayed end skipped because its token is
  the stored entry again, and a held sign-out skipped for the same reason: unit tests only. A page closed before it is
  back online, or within `REPLACED_SESSION_DELAY_MS` after an opening: the session stays live on wallet-api until it
  ends (CONTRIBUTING.md, "Passkey on every opening"), which no full-stack case waits for.
- **`e2e-stack/specs/passkey-open.spec.ts` runs the delay of Invariant B forward with Playwright's clock, and keeps the
  real navigation timing.** The clock belongs to the browser context and is installed once per context (`installClock`),
  so running it forward in one page runs every page of that context forward. Playwright 1.56.0 replaces `performance`
  when the clock is installed, and its `getEntriesByType('navigation')` answers an empty list, which would make every
  load an opening for `passkey-opening.ts`; a context script before the clock keeps each document's real navigation
  entries and one after it answers them again. Where an opening ends the session of the closed tab's entry, the case
  first checks that the session is still live, then runs the clock two minutes forward and checks it revoked. A green
  run does not prove that a real page waits two minutes in the browser's own timers, nor what a browser does with a page
  closed or frozen within the delay; the unit tests of `passkey-reload.ts` cover the delay, the skip of a token that is
  stored again and the held sign-out.
- **The browser-level assumptions of `e2e-stack/specs/passkey-open.spec.ts` were probed in a work VM** with the pinned
  Playwright 1.56.0 and its Chromium 141 (full build in its headless mode, on arm64; the headless shell the suite uses
  by default could not be installed there), on plain pages of a local server, not on the app. Without the clock: a
  reload reports `reload` with `unloadEventEnd` above 0, a new tab and a first load `navigate` with 0, Back after a load
  of another origin `back_forward` with 0, and loading the same address again `navigate` with an unload time above 0.
  With the clock alone: no navigation entry at all. With the clock once per context and the entries kept as above: the
  same answers as without the clock for a reload, a new page of the context and its reload, and Back, and a
  `setTimeout` of two minutes fires after `clock.runFor('02:01')` in that page and in another page of the context.
  `context.setOffline(true)` and then `false` fires one `online` event in the page. With the back/forward cache allowed
  (`channel: 'chromium'` without `--disable-back-forward-cache`), Back after a load of another origin brings the same
  document back with `pageshow` `persisted` true, also while a request of the page was held by a route when it left,
  and also with the clock installed as above. The time of the tab mark (a probe on the same plain pages, a
  mark written at `pagehide` as `performance.timeOrigin + performance.now()` and as `Date.now()`, read by the next
  document): over two runs of 20 reloads the mark lay 2.3 to 6.5 ms after the start of the reload's navigation
  (`performance.timeOrigin`) and from 0.1 ms after to 0.7 ms before the end of the unload of the document it replaced
  (`timeOrigin + unloadEventEnd`); after leaving to another site, Back with a page whose script did not run, and a
  reload at once, the mark of the first `pagehide` lay 20.5 to 26.4 ms before the start of the reload's navigation (75
  and 522 ms with a wait of 50 and 500 ms). With the clock installed, `Date.now()` was 242 s ahead after two
  `runFor('02:01')`, and the fake `performance` had no usable time origin; with the real time origin and
  `performance.now` kept and answered again as `installClock` does since Review 2 on `3a631c3b`, a reload's mark lay
  inside its navigation as without the clock, also after `runFor`, the gap above lay 29 ms before the start, and a
  two-minute `setTimeout` still ran forward. Not probed: the app itself, the virtual authenticator, the app-shell
  worker offline, wallet-api, and the session restore of a browser.
- **`e2e-stack/specs/passkey-open.spec.ts` closes the holding tab before Use here in one new-tab case.** The new tab
  shows "Your wallet is open in another tab.", the tab that held the wallet is closed (a close, no lock), and Use here
  signs in with the passkey: the case checks that both sessions are live right after the sign-in, runs the page clock
  past `REPLACED_SESSION_DELAY_MS` (two minutes) and then checks that exactly one session stays live and that one more is
  revoked in wallet-api's `wallet_session` rows, for a PRF wallet and a password wallet kept unlocked. That a tab still in
  a payment keeps its session until the delay ends is covered by the unit tests of `passkey-reload.ts` only. Like the
  other cases it was written against the harness and type-checks; it runs in the full-stack runs outside the CI.
- **`e2e-stack/specs/passkey-open.spec.ts` spends the reload proof with a token check its page's route answers with
  500, and leaves the wallet by the browser history.** The case reloads the open tab while the route answers
  `GET /v1/wallet/credentials` with 500 (wallet-api itself is not touched, and the sign-out reaches it), checks the
  sign-in, the entry gone from IndexedDB and the session revoked in `wallet_session` once the page clock ran past the
  delay of Invariant B, then opens another page of the app
  and `/wallet` again by `history.pushState` and a `popstate` event, as a link inside the app does, with the route
  removed: the sign-in again, no passkey ceremony. A green run does not prove the other ways a restore ends without
  holding the entry (no answer, 408, 429, 502 to 504 without a display copy, Close or unmount while the restore runs,
  `walletOfflineView` off), which the unit tests of `connect-passkey.tsx` and `passkey-reload.ts` cover, nor a navigation
  by the app's own links; a proven reload of a page without the wallet screen, which keeps the proof unspent until the
  first restore in that document, is covered by no case. Like the other cases it was written against the harness and
  type-checks; it runs in the full-stack runs outside the CI.
- **What the passkey reload keeps on the device, key by key, and the unit cases that prove each removal leaves nothing
  behind** (switch `walletPasskeyOnOpen` on unless a case says otherwise; "reload tests" is
  `src/__tests__/passkey-reload-cases.ts`, whose cases run from `passkey-reload.test.ts`,
  `passkey-reload-password.test.ts`, `passkey-reload-prf.test.ts` and `passkey-reload-idle.test.ts` beside it). The time of
  activity exists only together with the marker (the rule in the header of `passkey-reload.ts`); `src/__tests__/passkey-reload-marker.test.ts` parses `passkey-reload.ts` and
  `passkey-opening.ts` with the TypeScript compiler and fails on any node whose text is `localStorage` or
  `sessionStorage` (an identifier, a string literal or a template without substitutions) other than the storage of a
  direct call of its own method with its own key in an accessor function, on any computed access (`[…]`) on `window`,
  `globalThis` or `self`, on a `writeActive` call that removes the time outside `clearMarker` or writes it outside
  `keepOpenPasskey` and `noteActivity`, and on a `clearMarker('keep')` outside `keepOpenPasskey`.

  | Key                                                                        | Written by                                                                                                                              | Removed by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Proven left empty by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
  | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | IndexedDB `dfx-wallet`, `passkey-open-session` / `current` (the entry)     | `keepTask` (a sign-in, `keepOpenPasskey`)                                                                                               | Under the switch every removal runs in `removeQueued` (its retry `removeAgain`): `forgetOpenPasskey` for a lock, sign-out, revoke or DFX logout, the restore of an entry without its marker, of an idle entry and of an entry the reload proof does not name (Invariant C), the end timer of a kept session (`removeAt` with its token, or without a token for an entry that is not idle) and a page into the back/forward cache that kept a session (`markOnPageHide`); `forgetEntryAt` for an opening (`forgetAtOpening`), the restore at an opening (`forgetEntryAt(end, true)`), the end of a reload (`endReloadOfDocument`) and a page into the back/forward cache with the entry of its reload; `forgetRestoredEntry` for the lock of the offline view; `forgetRestored` for a reload secret wallet-api refuses and words that do not open (the session ends at once); `dropEntry` (no session ends) for a token check wallet-api refuses, an entry that is no record or has ended, the idle end (`removeAt`) and an ended marker at the start (`followEnd`); `keepTask` itself (no record, a sign-out during the write). With the switch off, the queued step of `forget` and, with `walletReload` off, `forgetOpenPasskey()` at the start | reload tests "an opening removes the entry a closed tab left, with its display copy, …", "the device after the restore removed the entry of the reload" (idle, refused secret, secret that does not open, the retry), "a sign-out before the own entry was written", "the end of a reload in this document", "a page that goes into the back/forward cache …", "another tab's entry at its idle end", "removes an entry without its marker and ends its session, without opening it", "removes the entry when wallet-api refuses the token (%i)", "a restore at an opening opens nothing, removes the entry, ends its session and asks wallet-api nothing" |
  | IndexedDB `dfx-wallet`, `wallet-display-cache` / `current` (display copy)  | `keepWalletDisplay` (after a sync of the kept or restored session)                                                                      | every removal of the entry above (`deleteDisplay`), a new sign-in (`keepTask`), `dropDisplayUnlessOf` when the entry that stays is of another account, `sweepDisplay` at the start                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | reload tests "an opening removes the entry … with its display copy", "a sign-out before the own entry was written" (the copy written meanwhile goes), "removes a copy left without an entry, and ends no session", describe "display copy" ("is removed with an entry that ended or that wallet-api refuses", "removes at the start a copy whose reload entry is gone, …")                                                                                                                                                                                                                                                                                 |
  | localStorage `dfx.wallet.reload.v1` (the marker)                           | `setMarker` only (the sign-in at once and after its write; the switch-off lock gives a stored entry of another session its marker back) | `clearMarker` only, called by every path of the entry above and by a lock before the own entry was written, a keep that left the store alone or failed, the restore of an entry the proof does not name (Invariant C), `forgetRestoredEntry`, and a removal or retry that finds no entry while no marker in the future names an entry kept elsewhere                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `passkey-reload-marker.test.ts`; reload tests describe "the time of activity goes with every clear of the marker (switch on)" and every case of the entry above, which checks the marker as well                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
  | localStorage `dfx.wallet.reload.active.v1` (the time of activity, SEC-260) | `writeActive` from the sign-in (`keepOpenPasskey`) and `noteActivity` (only while the marker is this page's)                            | `clearMarker`, in the same step as the marker; kept only when a marker in the future of another kept entry remains (`clearAfterRemoval`) or the store holds another tab's entry (`keepOpenPasskey`'s give-up)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | reload tests describe "the time of activity goes with every clear of the marker (switch on)": an opening that finds a marker and a time without an entry, a proven reload in that state with `endReloadOfDocument(true)`, a sign-in whose write fails (also after the page's lock), a lock before the own entry was written, the retry that finds no entry, and the controls (another tab's entry, marker and time stay; the switch off as `develop`)                                                                                                                                                                                                      |
  | sessionStorage `dfx.wallet.reload.tab.v1` (the tab mark)                   | `markOpenTab` at `pagehide` while the marker is the end of the entry this tab holds                                                     | `takeTabMark` at the first decision of every load, `clearOpenTabMark` at a `pagehide` of a tab without an entry and at one into the back/forward cache; a closed tab's sessionStorage goes with it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `src/__tests__/passkey-opening.test.ts` "takes the mark of this tab once, …" and "holds the time of the pagehide and the end of the entry, nothing else, and goes again"; reload tests "at pagehide" ("a tab that holds no entry, or whose entry another tab replaced, removes its mark") and "a page that goes into the back/forward cache …"                                                                                                                                                                                                                                                                                                             |

  What stays after a removal path, by design: the entry and its display copy of a removal whose device part failed, held
  in memory for `removeAgain` (the next load removes them), and another tab's entry, marker and time while that tab keeps
  them (Invariant A). A reopened tab whose browser restores its sessionStorage finds a mark that opens nothing:
  its load is no reload with a replaced document (`unloadEventEnd` 0), and the restored mark lies outside its navigation;
  `takeTabMark` removes it.

- **`e2e-stack/specs/wallet-entry-points.spec.ts` checks the DFX Web Wallet tile's position of the switch on
  `frontend.e2e.test`, and creates its wallets on `localhost`.** Of the hosts this spec uses, only `localhost` is a
  relying party (the simulated DEV and STG hosts of `passkey-wallet-hosted.spec.ts` are others the spec does not use),
  and there the tile shows in either position of `walletEntryPoints` (a local page host) in every selection whose tile list
  holds `dfx-passkey-wallet` but the login's, which never shows it; `frontend.e2e.test` is no test network host but
  runs no passkey ceremony. A green run does not prove a wallet created from that tile on a production host. One
  case checks the login's selection (`/login` → Crypto wallet, `/login/wallet`) with its tiles in order and without the
  tile. Further cases check the view and the tiles only: other spellings of the login's URLs for a standalone visitor
  (`/login/`, `/login/wallet/`, `/Login/Wallet`), `/login/wallet/` framed by another site and with a redirect-uri, and
  the wallets allowlist `Passkey,MetaMask` in the login's selection and on `/connect`, and the login's selection as the
  older tile grid of `?borderless=1` and `?headless=true` (both entries: MetaMask or Rabby shows, no DFX Web Wallet tile).
  Every one of these cases runs in
  both positions of `walletEntryPoints`.
- **The widget mail-code test forces the closed shadow root open.** `forceOpenShadowRoots`
  (`e2e-stack/specs/fixtures/shadow-root.ts`) patches `Element.prototype.attachShadow` in the test
  browser so every root is attached open; `e2e-stack/specs/widget.spec.ts` (mail login by code)
  uses it to reach inside `<dfx-services>`. The shipped widget keeps `shadow: 'closed'`. A green run
  does not prove anything that depends on the root being closed, such as the host page being unable
  to read or restyle the widget's content.
- **The stack's widget build takes the frontend's origin as its public URL.**
  `e2e-stack/images/frontend-widget/Dockerfile` sets `REACT_APP_PUBLIC_URL=http://frontend.e2e.test`
  and loads its chunks from `http://frontend-widget/widget/`, because the API rejects a login
  redirect on the TLD-less `http://frontend-widget`. `e2e-stack/specs/widget.spec.ts` asserts that
  the mail-code request carries `http://frontend.e2e.test/buy`. A green run does not prove that the
  API accepts the public URL of a deployed widget build; that depends on the deployed `SERVICES_URL`.
- **The widget mail-code test submits `000000` as the wrong code.** `e2e-stack/specs/widget.spec.ts`
  cannot know the mailed code, so it sends the fixed value `000000` and expects the API's 401. The API draws each code uniformly from `000000` to `999999`, so
  a green run does not prove that `000000` is always rejected: it equals the mailed code with a
  probability of one in a million per request, and such a run would log in instead of failing the
  attempt.

- **The invitation-link cases plant their referrer, invitation wallet and other referrer by SQL.**
  `e2e-stack/specs/fixtures/invitation.ts` (`createInvitationWallet`, used by `auth.spec.ts`, `widget.spec.ts`,
  `passkey-wallet.spec.ts` and the invitation merge case of `sell-swap.spec.ts`) sets the referrer's `user.ref`, sets the referrer's `user_data.tradeApprovalDate` and `user_data.buyVolume`, and
  inserts a `wallet` row with `usedRef` set to that ref and `autoTradeApproval` false. The case of an existing
  customer with another referrer in `auth.spec.ts` also sets that other referrer's `user.ref` and the customer's
  `user.usedRef`, and the case of an existing customer with trades sets the customer's `user_data.buyVolume`. A
  green run proves what the API does for an account signing in through such a wallet, not that a
  real referrer gets trade approval or that staff create an invitation wallet through the product.

- **The delivered-invitation case ends the DFX session by deleting its token.**
  `e2e-stack/specs/passkey-wallet.spec.ts` ("a delivered invitation signs in no more on its own…") removes
  `dfx.authenticationToken` from `localStorage` by script before it opens the link again, so the wallet starts without
  a DFX session but keeps the stored parameters and the delivery marker. A green run proves what the wallet does in
  that state, not what a real logout does: a logout ends the invitation (SEC-275; `auth.spec.ts` covers it for a
  pending invite, `app-handling-context.test.tsx` and `app-handling-invite-ends.test.tsx` at unit level).
- **The in-app browser case sets its user agent and clipboard by script.** The same file's case "the link an in-app
  browser hands to the system browser…" adds `Telegram` to `navigator.userAgent` and replaces
  `navigator.clipboard.writeText` with a function that keeps the copied text, in a second browser context that stands
  for the messenger's in-app browser. A green run proves that the copied link carries the invitation to a browser with
  its own storage, not how a real messenger detects or opens the page.
- **The wallet login regression suite answers the DFX API and the browser wallets itself.** `e2e/wallet-login/`
  (`docs/wallet-login-regression.md`, #2225) answers every `/v1/` and `/v2/` request with `ApiDouble` (a single-use
  challenge, a sign-in that accepts the fake signature over it, an unsigned test token, a fixed user) and every wallet
  request with `WalletDouble` (fake signatures, no key), shaped like Rabby 0.94.20 and MetaMask 13.61.0. A green run
  proves what the app's screens, router, session handling and metrics do with those answers, not that the DFX API
  issues them, verifies a signature or stores a session, nor that another wallet or version injects the same shapes;
  the opt-in project `extensions` checks the shapes against the pinned real extensions only.
- **The payment chain runs on an API of its own with a limited process list and a planted starting state.**
  `e2e-stack/specs/buy-payment-chain.spec.ts` and `e2e-stack/specs/sell-payment-chain.spec.ts` run against
  `api-payments` on `db-payments` (`e2e-stack/compose.yml`),
  never the `api` service, with `DISABLED_PROCESSES` of `e2e-stack/env/api-payments.env`: every process off but
  `Buy`, `Sell`, `SparkDepositPool`, `BankTx`, `TransactionRegistration`, `PayInRegistration`, `PayInBitcoinRegtest`,
  `PayInForwarding`, `BuyCrypto`, `AutoAmlCheck`, `BuyCryptoRefreshFee`, `BuyCryptoLiquidity`, `DexPurchaseOrder`,
  `CryptoPayoutBitcoinRegtest`, `PayOutBitcoinRegtest`, `BuyFiat`, `BuyFiatSetFee`, `BuyFiatOutput`, `FiatOutput`,
  `FiatOutputAssignBankAccount`, `FiatOutputReadyDate`, `FiatOutputRemittanceFill`, `FiatOutputFrickTransmission`,
  `FiatOutputFrickStatusCheck`, `FiatOutputBankTxSearch`, `Scorechain` (from the loc mock) and `BlockchainFeeUpdate`.
  The all-chain lines
  `PayIn`, `PayOut` and `CryptoPayout` stay off, so a green run proves the processing chain of BitcoinRegtest/BTC against
  CHF through one bank only, not of another chain, asset, currency, bank or payment method, nor a job that is off here
  (mails, refunds, ledger booking, monitoring).
  The bank is the loc stand-in of the bank's API inside `api-payments` (DFXswiss/backend#7162; the API's bank client
  points at the bank's test address, which the loc environment answers in-process, with a throwaway RSA signing key
  `e2e-stack/scripts/up.sh` generates per run): it lists the bookings the API's BankTx job imports, takes the payment
  orders of the fiat-output jobs and executes an approved order itself. A green run therefore proves the API's side of
  the bank interface against that stand-in, not the real bank's answers, signatures, cut-off times or rejections. The
  buy's external payment is the customer's credit booked at the stand-in through its loc route
  `POST /v1/bank/frick/loc/bookedTransactions`, and the sell's payout is read through `GET /v1/bank/frick/loc/paymentOrders`;
  both need an Admin session, which a test account on `db-payments` gets as starting state (role Admin and a verified
  name with SQL, and, while the API asks staff for the hardware-key proof, a planted deterministic key proven through the
  API's own challenge; `paymentsAdminJwt` in `specs/fixtures/payments.ts`). Those routes are elevated: the API admits
  the account only once its staff KYC clearance, derived from role and verified name by a job every minute and
  reloaded by the serving process every 30 seconds, has arrived, so the starting state waits until
  `GET /v1/bank/frick/loc/paymentOrders` answers 200 with the final session (up to 150 seconds) before the buy's single
  booking. It is used for the bank's side only and never changes a row or a transaction of the API.
  The rest of the starting state that the API holds in memory is either written before the restart of `api-payments`
  (prices, deposit minimums, the bank's asset, country CH; read at boot or through caches emptied by the restart) or
  read fresh from the database by the request or job that uses it (the customer's KYC data, limit and approved IBAN,
  read by the quote, whose valid answer each case waits for before its feed-in, and by the AML check of the jobs).
  The starting state is written before the external payment is fed in and never after it: the customer's KYC level 50
  with KYC type DFX, a deposit limit of 100000, complete personal data with a Swiss address, a verified name equal to the
  bank sender's name, and the customer's own synthetic IBAN as an approved `bank_data` row (BankIn), which the AML check
  of a bank credit requires of its sender (SQL on `db-payments`, `specs/fixtures/payments.ts`,
  `createPaymentsCustomer`), because no endpoint sets them without the whole KYC flow and a compliance decision; after
  the customer's last sign-in, the country CH on its `ip_log` rows (by its address and its account; `setSignInCountry`
  in the same file), because the AML check of a buy by bank transfer holds it with `IpCountryMismatch` when a sign-in of
  the last three days came from another country than the customer's, and under `ENVIRONMENT=loc` the API records every
  sign-in as `INTERN` instead of looking its address up, so no request can carry the country a Swiss customer's sign-in
  has (the rule itself and the call-confirmation date that would skip it stay untouched, so a green run does not prove
  the country lookup of a real address); the
  stand-in bank's CHF account (`bank` 9002) linked to its own bank asset 412 (the seed's Frick/CHF asset; BitcoinRegtest
  BTC is asset 424) with a liquidity balance of 100000 CHF on that asset owned by DFX; a constant price on every price
  rule of `db-payments`, with every check and sell source cleared, so the quote and the jobs price with the same numbers
  and no price provider is called (the seed links no rule to a reference, so each asset or currency is priced by its
  one rule): rule 11 (BitcoinRegtest BTC) at 100000 USDT per BTC, rules 2 (CHF) and 37 (Frick/CHF, asset 412) at 0.8 CHF
  per USDT, rule 39 (EUR, which the jobs' AML checks and stored EUR amounts read; no fee of the two cases is in EUR) at
  0.85 EUR per USDT, rules 1 (USD) and 40 (USDT) at 1 USD per USDT, every other rule at its seed price, and `up.sh`
  fails when a rule still names another source; the minimum of a CHF and of a BitcoinRegtest BTC deposit in `transaction_specification` and
  `country.yapealEnable` of CH (SQL in `e2e-stack/scripts/up.sh`, read by the API at boot); and a mined 50 BTC coinbase
  in the API's wallet `dfx-payments-out` (`scripts/up.sh`), the liquidity of the payout. The chain is a regtest node of
  the payment chain alone, `bitcoind-payments` (`e2e-stack/compose.yml`), fresh at every `scripts/up.sh` together with
  `db-payments` and used by nothing but `api-payments` and the two cases; it runs with `-txindex=1`, which the API's
  pay-in job needs to read a deposit's sender addresses. The API prices the network fee with the node's fee estimate
  (`estimatesmartfee 1`) and only without one with its regtest fallback of 1 sat/vB; Bitcoin Core gives an estimate
  once it has seen enough payments confirm, which the wallet specs can cause on the shared `bitcoind`. On the fresh
  node, funded with coinbase outputs only, the estimator sees just the few payments of the two cases and has none, so
  the rate is 1.5 sat/vB (the fallback times the regtest fee multiplier 1.5). `scripts/up.sh` checks that the fresh node
  has no estimate, and each case checks it before its quote, after the buy's payout and after the sell's deposit block
  (the fee steps ran or run only then, and the estimator changes only when a block is connected) and at its end
  (`expectNoNodeFeeEstimate`); a node with an estimate fails there with the rate the API would send with. The network
  fee of BitcoinRegtest BTC is a stored `blockchain_fee` row of asset 424 (0.168 CHF: 140 vB at 1.5 sat/vB, 210 sats at
  80000 CHF per BTC; SQL in `scripts/up.sh`), because the quote reads that row and takes 0 when it is missing or older
  than 30 minutes, while the jobs compute the fee live; `BlockchainFeeUpdate` refreshes it with the jobs' own
  computation on the 10-minute grid, and each case checks before the quote that the row holds exactly that fee and stays
  valid for the whole case (`expectFreshNetworkFee`); a row too old for that, because a grid tick fell into the restart
  of `api-payments` in `scripts/up.sh`, is waited for until the job's next run, within 3 minutes. The amounts and fees are checked against
  the final quote, the answer of the page's exact-price request, not the preliminary one: the stored network fee and
  total fee equal the quote's fees, and the stored output equals the quote's estimate, each within the quote's own
  rounding (5 significant digits of an asset amount or fee, cents of a fiat amount, a CHF fee up to the next cent); the
  BTC the chain delivers equals the stored output to the satoshi. A green run therefore does not prove the KYC flow that
  reaches level 50, the approval of a sender IBAN, real prices or network fees or their sources, a network fee from a
  node's fee estimate, how a deployed
  environment funds its payout wallet, or that those rows exist elsewhere.
  After the feed-in the cases only read `db-payments`, the chain and the bank stand-in, and mine regtest blocks whenever
  a transaction waits in the mempool, so the confirmation times of a real chain are not proven. Each wait of the chain
  has a time limit sized to the job runs of its step (`e2e-stack/specs/fixtures/payment-chain.ts`: 20.5 minutes for the
  buy, 24.5 for the sell, each with the 2.5 minutes of the Admin session's clearance and the 3 minutes of the wait for
  a fresh network fee), so a slower chain is not proven either. The cases need an API
  image with the stand-in of DFXswiss/backend#7162 and the three loc switches of DFXswiss/backend#7168; both are merged
  into the backend's `develop`.
- **The customer KYC gate cases write the KYC level and remove the mail by SQL.**
  `e2e-stack/specs/customer-kyc-capabilities.spec.ts` sets `user_data.kycLevel` to 0, 10, 20, 30 or 50 through
  `createUser`, which also sets a mail and, from level 30 or with `completePersonalData`, the personal data, and for
  the level-50 accounts writes `user_data.depositLimit` (1,000,000,000, the factory's default for level 50), and its
  `clearMail` sets `user_data.mail` to `NULL` and the account's `ContactData` row of `kyc_step` back to `InProgress`
  without a result for the accounts without a mail on `/contact` and `/support/issue`. The notice on `/buy` stands next
  to the payment details, so its two accounts (level 0 and 30) get the provisional approval through the staff route a
  support agent uses. A green run proves that each screen shows what the real API answers for an account in that state,
  not that the KYC flow itself raises the level, that a level-50 account gets its deposit limit through a limit request,
  that an account can lose its mail through the product, or that a verified quote without the provisional approval shows
  the notice.
- **The CoinTracking cases write an old wallet key, and the one-key case leaves the key-list capability out.**
  `e2e-stack/specs/transactions.spec.ts` writes `user.apiKeyCT` and `user.apiFilterCT` of the signed-in address by SQL
  as the starting state of its Cointracking cases (`seedWalletKey`), because no customer route creates a wallet key any
  more. The case "Cointracking without the key-list capability ..." also removes `capabilities.canManageHistoryApiKeys`
  from every `GET /v2/user` answer of the real API before the page receives it, whatever position the API runs with:
  the harness's API takes the switch `historyApiKeyList` from its `loc` file (`src/config/environments/*.ts` of
  DFXswiss/backend) and honours no override for it; every other request,
  among them the deletes and the generate of `POST` and `DELETE /v1/user/apiKey/CT`, which the switch does not guard,
  reaches the real API and its database unchanged. A green run proves the one-key view of an answer without the field
  (an API that does not know the switch), not that the API with the switch off sends the field `false`, nor how a
  wallet key came about in production.

## Known gaps

All seven points below concern the full-stack harness.

- **The invitation link's phone-call exemption is not driven here.** No case runs the AML check that drops the
  compliance call for a referrer's customers (the processing chain is off on the shared API, see the next point, and
  the payment chain's own API does not run that case). It is proven by the
  flow specs of the backend pull request DFXswiss/backend#6710, against a real database; a green run here does not
  prove it. The account merge is driven: `e2e-stack/specs/sell-swap.spec.ts` ("an invitation link before a partner launch whose
  account is merged…") merges an invited launch account into a verified one through the merge mail.
- **On the shared API no layer verifies a payment end to end.** For the `api` service and its database `db`, which
  every spec but the payment chain uses (and the further API processes share), the harness sets
  `DISABLED_PROCESSES=*,!Scorechain,!UserDataRiskStatus,!Buy,!Sell,!SupportDebug,!PaymentLinkPayment,!Lightning,!PaymentAddressPool,!BuyFiatOutput,!RealUnitCustomerExport,!FiatBalance,!KycTaxResidence` (`e2e-stack/compose.yml`, which
  overrides `e2e-stack/env/api.env`); what that switches off in the API is described in the companion document
  there — every process-gated cron job but the payment address pool and the fiat balance jobs — so on that API the
  processing chain never executes;
  transaction states are inserted with SQL instead. What is verified is the synchronous path:
  interaction, HTTP, validation, authorisation, persistence, display. (A cron without a `process` field
  is not covered by that switch and keeps running — see the companion document in `DFXswiss/backend`.)
  Eleven processes are enabled: Scorechain answers from the API's loc mock (`SCORECHAIN_LOC_MOCK`,
  `SCORECHAIN_LOC_MOCK_DELAY_MS`), so no provider is called; `UserDataRiskStatus` only opens the
  risk-status endpoint, `Buy` and `Sell` only open the request gates of the buy and sell routes, and
  `SupportDebug` only opens the structured debug endpoint `POST /v1/support/debug`, `RealUnitCustomerExport` only
  opens the customer export of the RealUnit compliance page; `PaymentLinkPayment` opens
  the request gate of payment-link payments: the pay request (`GET /v1/lnurlp/:id`, `GET /v1/paymentLink/payment`),
  creating and confirming a payment (`POST /v1/paymentLink/payment`, `PUT /v1/paymentLink/payment/confirm`, which
  sets `isConfirmed`) and the lnurlp callback, tx, wait and cancel routes with their activation requests;
  `Lightning` opens the Lightning request gates and client (its jobs also need `PayInRegistration`, which stays off);
  `PaymentAddressPool` runs one job, every minute, that fills the pool of per-quote EVM payment addresses (the API's
  loc stand-in watches them in place of Alchemy). It is not part of the processing chain: no pay-in, payout or
  booking runs, so the processing chain stays off on that API; no payment-link payment is settled. `BuyFiatOutput` is the
  payout step of a sale: the API offers a payment link on a sell route no method, so no quote, while it is off
  (DFXswiss/backend#7310). It runs no job there: its steps belong to the jobs of `BuyFiat`, which stays off. `FiatBalance` opens the
  request gate of the fiat balance routes under `/v1/fiatBalance` (`e2e-stack/specs/fiat-balance.spec.ts`; it needs the
  DFX API's feature `fiatBalance`) and runs their minute jobs, which find no funded balance, because no spec credits
  one, so no fiat balance order is executed. One more, `KycTaxResidence`, is permitted by the list and switched off at
  runtime: it is the request side of the tax self-certification (the KYC step `TaxResidence` in the ladder, its data
  routes and the quote gate; it needs the DFX API's switch `kycTaxResidence`) and runs no job.
  `e2e-stack/scripts/up.sh` lists it in the setting `disabledProcess` before the API restart, so no other spec meets
  the step in the KYC ladder, and `e2e-stack/specs/kyc-tax-residence.spec.ts` takes it out of that setting for its own
  cases and writes the setting back afterwards. The hourly job of the self-certification
  (`KycTaxResidenceInvitation`), its review job (`Kyc`) and its mails (`KycMail`) stay off. A process added to the API
  later is off under the star unless it is exempted here.
  The harness now has a second, separate API for this gap, `api-payments` on its own database `db-payments`
  (`e2e-stack/compose.yml`, `e2e-stack/env/api-payments.env`; `e2e-stack/README.md`, "The payment chain"), whose
  processing chain for one BitcoinRegtest buy and one BitcoinRegtest sell is on, and
  `e2e-stack/specs/buy-payment-chain.spec.ts` with one complete buy (CHF bank credit to a BitcoinRegtest BTC payout)
  and `e2e-stack/specs/sell-payment-chain.spec.ts` with one complete sell (BitcoinRegtest BTC deposit to a CHF bank
  payout), each moved by the API's own jobs from the external payment to the completed transaction and checked against
  its quote and fees. A green run of both closes this gap for that one pair against the bank stand-in of the API's loc environment (see the reality-declaration
  entry on the payment chain); for every other chain, asset, currency, bank and payment method, and for the other specs,
  the gap stands as written above.
- **No swap quote or swap payment information is served.** The API's `loc` environment keeps swap off through its
  feature flag `swap: false`, whatever `DISABLED_PROCESSES` says, and does not mount the swap routes; the swap quote
  and payment-info cases end at the unavailable answer, HTTP 404 while the routes are unmounted or HTTP 503
  `TRANSACTIONS_PAUSED` with the flag on and the process off (see the reality-declaration entry on the swap cases).
- **The harness does not exercise the migration chain.** It builds the schema from the entities,
  because one migration requires a seed row that does not exist at migration time on a fresh
  database. Migrations are covered in `DFXswiss/backend` instead.
- **The harness lives in the wrong repository.** It tests the API as much as this frontend, but only
  this repository has its workflow. See the target below.
- **The suite is serialised.** All specs but the payment chain share one database and one API instance — the
  `api` service and its `db` in `e2e-stack/compose.yml`, which the further API processes of the hardware-key and DEV
  cases share as well; only `specs/buy-payment-chain.spec.ts` and `specs/sell-payment-chain.spec.ts` have their own
  (`api-payments` on `db-payments`) — with
  no per-test isolation, so it runs on a single
  worker with retries disabled (`workers: 1` and `retries: 0` in `e2e-stack/playwright.config.ts`, whose
  comment states the reason): a retry would mask exactly the order-dependent failure this arrangement
  produces. It bounds how far the suite can grow.
- **The embedded mail login by code cannot be completed.** The API neither stores nor logs the
  6-digit code it mails (the mail text is marked sensitive, and under `loc` no mail leaves the API),
  so `e2e-stack/specs/widget.spec.ts` drives the code step only as far as a wrong code, a resend and
  back. Entering the correct code and the logged-in state that follows are covered by the unit tests
  in `src/__tests__/connect-mail-code.test.tsx` only.

## Target architecture

_Target — not built yet._ In the order the work should happen:

1. **Per-worker isolation** (a schema or database per worker), so the suite can be parallelised. Cheap
   while it is small.
2. **Move the harness out of this repository** — into `DFXswiss/backend` or a repository of its own,
   consuming published frontend and API images by tag instead of sibling checkouts. The stage depends
   on the applications, never the reverse.
3. **Adopt a coverage ratchet for the unit layer**, replacing a rule that CI cannot enforce with one
   that can only move upward.

Each step is additive; none requires discarding what exists.

## Keeping this document honest

Every **measured** number carries the commit it was measured on and the command that produces it; that
is what keeps the figures maintainable. Counts that a reader can verify by looking — how many entries an
adjacent list has, for instance — need no stamp. When a layer changes what it proves, or a fake is added,
removed or altered, this document changes in the same pull request.
