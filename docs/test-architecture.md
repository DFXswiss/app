# Test architecture

This document describes the test layers **this repository** owns, with measured numbers for the
current state. The canonical, cross-repository description of all layers — what each one proves, what
it deliberately does not prove, and the reality-declaration requirement — lives in
`DFXswiss/backend` under `docs/test-architecture.md`. Read that one first if you need the whole picture.

Current state and target are kept apart on purpose. Sections marked _target_ describe what is not
built yet; nothing here may describe a capability as existing when it does not.

## The layers this repository owns

| Layer              | Location                        | What it proves                                                               | What it cannot prove                                                                                                          | Runs in CI                                                                                       |
| ------------------ | ------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Unit               | `src/`                          | the logic of a component, hook or utility, with its surroundings replaced    | that any two parts fit together                                                                                               | drafts run (forks may wait as `action_required`); suite full / related / none                    |
| Handbook deep-link | `scripts/handbook/deep-link.js` | `?shot=` / `?group=` / hash isolate one handbook card in a fake document     | the browser after Basic Auth, or that nginx serves the query                                                                  | `handbook-check.yaml` (drafts that touch handbook paths; Ready does not start CI)                |
| Full-stack E2E     | `e2e-stack/`                    | the seam between frontend, API and database: screens, contracts, persistence | any money movement — listed jobs are off, `PasskeyRegistration` stays on, and a green run does not prove every process is off | drafts run (job `mode=none` without `ci:full`); stack only with `ci:full` / main / bare dispatch |
| Visual regression  | `e2e/`                          | appearance against committed screenshot baselines                            | function                                                                                                                      | no                                                                                               |

The processing chain behind the API — incoming transfers, AML, purchase calculation, liquidity,
payout, ledger booking — is **not** testable from this repository. It belongs to the integration
layer in `DFXswiss/backend`, which runs against a real database. Do not try to cover it from here.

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
"Coverage": every file a pull request touches must reach 100 % on
all four metrics, and CI does not enforce it — it is a review gate. With the repository at 18 %, that
means touching a long-neglected file makes its whole coverage your obligation. Plan for it rather
than discovering it in review.

### Handbook deep-link — `node --test scripts/handbook/deep-link.node-test.cjs`

Five cases in `scripts/handbook/deep-link.node-test.cjs`: query over hash, `?group=`, id prefixes,
isolate, and clearing a previous `handbook-target`. This is not the Jest suite. It runs in
`handbook-check.yaml` before the image build. A green run does not prove the live page after
Basic Auth.

### Full-stack E2E — `npm run e2e:stack`

This layer arrived with #1288 and lives in `e2e-stack/`.

Measured on the head of that pull request, `acb6814a`, in CI: 223 tests, of which 219 passed, 3 were
skipped and 1 failed, in 9.6 minutes on a single worker. The failure was the route gate doing its job —
the merge target had gained a route the registry did not claim yet. Re-measure after any change to the
suite; the number of tests is not pinned anywhere.

The harness runs the following for real: Postgres, the API, this frontend, a browser. It fakes every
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
whatever the caller's environment holds — and the CI workflow sets it when it brings the stack up (full run).
Develop PRs without `ci:full` never set it; `ci:full`, PRs into `main`, and a bare `workflow_dispatch`
(empty `base_ref`) force that full invocation.
Adding a route therefore means adding a claim in `e2e-stack/specs/registry/` and a test that navigates
there.

That gate is the pattern the reality declaration follows: **measure the run, do not trust the
declaration.** Anything its parser cannot resolve is a hard failure rather than a silent omission.

## Reality declaration — hard requirement

Full definition, including the categories that count as a fake and the mandatory fields per entry, is in
`DFXswiss/backend` under `docs/test-architecture.md` — that document owns the taxonomy, and its exact extent
is not verifiable from this repository. The short form that binds every pull request here:

Whenever you introduce, remove or change a fake — a faked external provider, a disabled cron job, a
schema built without the migration chain, state written directly with SQL, a placeholder value that
looks real, a suppressed side effect, or a seed correction that bends reality — the declaration
changes in the same pull request, and each entry says in one plain sentence what a green run does
**not** prove. A pull request that adds a fake without its declaration is incomplete regardless of
whether CI is green.

Write the declaration entry **before** building the fake. Reversed, it becomes documentation written
from memory, with omissions.

## Reality declaration — entries

This section lists the fakes introduced by this repository's own suites and states what a green
run does not prove for each one; the taxonomy and cross-repository entries live in
`DFXswiss/backend` under `docs/test-architecture.md`.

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
  `GET /v1/realunit/referral/admin/payouts`, and
  `GET/PUT /v1/realunit/admin/buy-limit`) with synthetic fixtures that include
  `userId`, `userName` and `deactivatedAt`.
  They also fulfil staff/bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`,
  `/v1/country`, `/v1/setting/infoBanner`, `/v2/user`) so a synthetic unsigned JWT does not 401.
  The dashboard spec also fulfils `GET /v1/realunit/referral/admin/prize-wallet/alerts`,
  `GET /v1/realunit/account/:address` and `GET /v1/realunit/account/:address/history`,
  and it answers price history, buy volume, holder count, registration, the prize wallet
  and the buy limit with HTTP errors when a scenario asks for the error state.
  The dashboard answers `GET /v1/realunit/admin/holders` itself. Fixture rows carry `mail`
  or null, and the spec also requests `registration=registered` and `registration=unregistered`.
  A green run proves the overview, treasury, insights, holder, transaction and account
  fixtures render, including those error states. It does not prove that the API returns
  those payloads, that the API attaches UserData to the address, that login or token
  verification works, or that the staff, stats, prize-wallet, alert, payout, buy-limit
  or account endpoints return real data.
- **The RealUnit support visual spec answers the issue list and thread itself.**
  `e2e/realunit-support.spec.ts` fulfils the RealUnit support list, counts, activity, clerks,
  issue data and messages with synthetic fixtures. Auth is a synthetic unsigned Admin JWT.
  Staff bootstrap GETs and `GET /v2/user` are fulfilled, unmatched `GET /v1/**` returns `[]`,
  and other unmatched `/v1/**` methods return `{}`. A green run proves those list and issue
  fixtures render. It does not prove production auth, that the API returns those issues, or
  that sending a message reaches the server.
- **The RealUnit referral visual spec answers the relation list and promo list itself.**
  `e2e/realunit-referral.spec.ts` fulfils `GET /v1/realunit/referral/admin/relations` and
  `GET /v1/realunit/referral/promo` with synthetic fixtures: no promo codes for the referral
  list screenshots (that page does not show them) and for the empty promo list, one shareable
  campaign code on the landing-link, QR-dialog and inline-edit variants, plus one deactivated
  code on the activate and no-match variants, five codes covering every derived status on the overview, expired-hidden and
  deactivated-this-visit variants, two promo redemptions of one code (one credited with a
  guest name and a remittance reference, one not credited without a guest name) for the
  redemption search, the credited filter and the incomplete rows hidden by default, and one
  invite with a guest name per review status (Open, Approved, Rejected) on the referral list. It also answers the deactivate call
  (`PUT /v1/realunit/referral/promo/:id/deactivate`) with an empty success, plus a synthetic
  unsigned Admin JWT and staff/bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`,
  `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`, `/v2/user`). The five-code
  variants fix the page clock to 2026-10-02 08:00 UTC with `page.clock.setFixedTime`, because
  the status (Active, Planned, Exhausted, Expired, Deactivated) is derived in the browser from
  the current time. The German variant also answers `GET /v1/language` and gives the user
  German, because the UI only switches language when that language is in the list.
  A green run proves the start-promo form, the empty promo list, the hint when the filters hide
  every code, the promo code list with status, both filters and both sort orders, a filled promo row with `realunit.app/promo/{code}` and QR overlay, an
  inline edit (Save/Cancel), a deactivated row with Activate after turning off the filter, a
  row deactivated in the visit that stays visible, the redeemed promo codes with the search
  over guest name, guest account and remittance info, the credited filter, the redemptions
  without a guest name hidden until "Show incomplete" is ticked, and the
  "x of y shown" counter, the invite-only
  referral table with and without the review filter, and the referral and promo redemption
  detail fixtures render, in English and with the German labels. It does not prove that the
  live promo or relations API returns those payloads, that login or token verification works,
  that create/deactivate succeed against the server, or how the status reads at another time of
  day than the fixed clock.
- **The RealUnit compliance visual spec answers the customer list, Dilisense actions, dossier, and insider mark itself.**
  `e2e/realunit-compliance.spec.ts` fulfils `GET /v1/realunit/compliance/customers`,
  `GET /v1/realunit/compliance/customers/:id`, `PUT /v1/realunit/compliance/customers/:id/insider`,
  `GET /v1/realunit/compliance/name-check`,
  `POST /v1/realunit/compliance/name-check` and `POST /v1/realunit/compliance/customers/:id/name-check`
  with synthetic fixtures (including `addresses`, name-check results, and `realUnitInsider`). Auth is a synthetic Admin
  JWT plus staff bootstrap GETs. Unmatched `GET /v1/**` calls return `[]` and other unmatched
  `/v1/**` methods return `{}`, so a green visual run does not prove which other staff endpoints the
  screen calls. A green run proves those fixtures render, including the Screen / Screen-all confirm
  dialogs, the insider confirm dialog, a marked-insider dossier, and a running-batch state. It does not prove that the API returns that payload, that login
  works, that the server filters to RealUnit wallets, or that `PUT …/insider` persists `realUnitInsider`.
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
  `/v2/user`, `GET /v1/bank`, the year extract and the bookings list with fictional fixtures.
  Other `/v1/**` and `/v2/**` calls return `{}`. A green run proves the T-account, an empty bank,
  a mismatched next-year opening, the booked comparison and the bookings page render those fixtures.
  It does not prove production auth, that the API returns this extract, or that the figures are booked
  balances. The clock is pinned, so a green run does not prove that the year list rolls over. The
  bookings capture expands the page with injected CSS and stitches viewport slices, so a green run
  does not prove native scrolling or an unmodified screenshot.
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
- **The support-issue receiver-IBAN spec pins KYC level and account mail on GET /v2/user.**
  `e2e/support-issue-receiver-iban.spec.ts` rewrites that response so `kyc.level` is high enough for
  the screen guard and `mail` is present if the cached wallet session has none. A green visual run
  therefore does not prove the mail-first redirect, nor that the account actually has mail or a
  completed KYC level.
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
  hidden) variants, and three synthetic transaction comments, `ScorechainHighRisk`,
  `ScorechainUnavailable` and `NameCheckUnavailable`, that are placeholder hold tokens
  rather than a screening result. A green run does not prove live API payloads, that
  Scorechain or the API produced those holds, that the API wrote `NameCheckUnavailable`,
  or that a name-check refresh failed, or that the Editor label is the logged-in staff
  member's `verifiedName`. The spec also answers a synthetic level-0 account without an account
  type that has a `Statutes` step in `ManualReview`. A green run proves that the Statuten tab and
  its decision render for that account. It does not prove that the API returns such an account or
  that the decision is saved; the full-stack case covers the save.
- **The call-queue outcome spec answers staff identity and the dossier itself.**
  `e2e/compliance-call-queue-outcome.spec.ts` fulfils `GET /v1/support/issue/clerk` with
  `{ clerk }`, a differently named fallback on `GET /v1/support/{staffAccount}`,
  `GET /v1/support/{customer}` with a synthetic dossier, empty lookup lists, a null
  info banner, and `GET /v2/user` with a synthetic account. A green run proves the
  outcome form renders that clerk name as a read-only signature and does not request a
  clerks list, not that the API returns those records or the logged-in staff member's
  `verifiedName`. The session is a synthetic unsigned JWT, so a green run also does not
  prove login or token verification.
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
- **Full-stack guest assign/refund specs SQL-write `transaction.actionSecretHash`.**
  `e2e-stack/specs/transactions.spec.ts` (`seedActionSecret`) updates the hash directly. A green run
  does **not** prove that the mail/API path creates, hashes, or delivers the action secret.
- **Full-stack buy specs SQL-write `user_data.depositLimit`.**
  `e2e-stack/specs/buy.spec.ts` (`openQuoteCapableBuy` and older quote cases) updates the limit
  directly so `LIMIT_EXCEEDED` does not hide payment info. A green run does **not** prove that a
  customer reaches that limit through the product path.
- **The full-stack provisional buy spec SQL-clears `user_data.tradeApprovalDate`.**
  `e2e-stack/specs/buy.spec.ts` (`/buy and /buy/info: provisional approval …`) sets the date to `NULL`
  after creating the customer, because the factory may leave one behind. A green run does **not** prove
  that a real KYC-30 customer of that wallet reaches the buy screen without a trade approval.
- **Full-stack continue-race specs SQL-write `user_data.tradeApprovalDate`.**
  `e2e-stack/specs/kyc-continue-race.spec.ts` sets the date so recommendation is skipped. A green
  run does **not** prove that a customer obtains trade approval through the product path.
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
- **Full-stack compliance specs SQL-insert a pending Recommendation step.**
  `e2e-stack/specs/compliance.spec.ts` inserts a `kyc_step` named `Recommendation` in status
  `InternalReview`, on a synthetic account at KYC level 30 with completed personal data. A green run
  does **not** prove that the customer KYC flow creates that open step.
- **Full-stack compliance case specs SQL-insert a Statutes step on an account without account type.**
  `e2e-stack/specs/compliance-cases.spec.ts` inserts a `kyc_step` named `Statutes` in status
  `ManualReview` on a synthetic account at KYC level 0 whose `accountType` stays null. A green run
  does **not** prove how such a step reaches review; the customer KYC flow only offers `Statutes` to
  association accounts.
- **The settings verification-call visual spec answers GET /v2/user itself.**
  `e2e/settings-verification-call.spec.ts` fulfils `/v2/user` with three synthetic kyc payloads
  (`phoneCallAccepted` unset / true / false) and fulfils the Settings bootstrap GETs
  (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`) plus user PUT/PATCH. Unmatched `/v1/**` and `/v2/**` calls
  get `501`. The session is a synthetic unsigned JWT, so a green run does not prove
  login or token verification. A green run proves those three consent states render.
  It does not prove that a live account has those kyc fields, that those bootstrap
  endpoints return real data, that `updateCallSettings` persists, or that
  Completed/Failed hide the section.
- **The settings Danger Zone visual spec answers GET /v2/user itself.**
  `e2e/settings-danger-zone.spec.ts` fulfils `/v2/user` with a synthetic kyc payload
  (`phoneCallStatus: 'Completed'`) and fulfils the Settings bootstrap GETs
  (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`,
  `/v1/setting/infoBanner`) plus user PUT/PATCH. Unmatched `/v1/**` and `/v2/**` calls
  get `501`. The session is a synthetic unsigned JWT, so a green run does not prove
  login or token verification. A green run proves the collapsed, expanded and overlay
  fixtures render. It does not prove that those bootstrap endpoints return real data,
  that a live account has that kyc status, or that `deleteAccount` persists against
  the API.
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
- **The deleted-address visual spec answers GET /v2/user and PUT /v2/user/reactivate itself.**
  `e2e/deleted-address.spec.ts` fulfils `/v2/user` with a synthetic user whose active address
  has status `Deleted`, fulfils `PUT /v2/user/reactivate` with a synthetic 400 error, and
  fulfils the bootstrap GETs (`/v1/language`, `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`,
  `/v1/country`, `/v1/setting/infoBanner`). Unmatched `/v1/**` and `/v2/**` calls get `501`.
  The session is a synthetic unsigned JWT, so a green run does not prove login or token
  verification. A green run proves the notice replaces the app and shows the API error after
  a failed activation. It does not prove that the API marks a deleted address that way, that
  it rejects or accepts a real reactivation, or that a successful activation opens the app.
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
  synthetic step session, `PUT` on that session with a synthetic 400 character-set message,
  `GET /v1/transaction/single` with a synthetic failed buy, the guest refund `GET`/`PUT` under
  `/v1/transaction/uid/:uid/:secret/refund` with synthetic refund details and a synthetic 400
  `iban BIC not allowed`, the external IP geolocation lookup with a synthetic Swiss answer (the KYC
  form prefills its country from it), plus the bootstrap GETs (`/v1/language`,
  `/v1/fiat`, `/v1/asset`, `/v1/bankAccount`, `/v1/country`, `/v1/setting/infoBanner`) and
  `POST /v1/log/clientError`. Unmatched `/v1/**` and `/v2/**` calls get `501`. A green run proves
  that the field error, the character-set hint and the blocked-bank hint render for those
  messages. It does not prove that the API still words its rejections that way, that it rejects
  exactly the characters the form rejects, or that a real bank is blocked; the message sentences
  and the character set (every code point up to U+024F) are pinned in unit tests instead. Nor does it
  prove that the external geolocation service is reachable, still answers in that shape, or maps
  a real client IP to the expected country. It also does not prove that the KYC step, transaction,
  refund and bootstrap endpoints return these payloads for a real account, or that client-error
  reports reach the real endpoint.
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
  `e2e/spar-place-map.spec.ts` fulfils `https://api.opencryptopay.io/map/places?shopName=SPAR&country=CH`
  with the published SPAR shop locations, plus one Liechtenstein SPAR pin and one
  Volg pin that the page must not plot. Names and coordinates are that published list.
  Country is CH on the fixture because the page draws a pin only when country is CH.
  The map does not list shop names. Any other place URL, including `/map/filters`, is answered
  with HTTP 500. It also fulfils `**/v1/**`, `**/v2/**` and `**/paymentLink/**` so `/pl?merchant=SPAR`
  renders without a live DFX API. Map tiles are the live OpenFreeMap Liberty style, not a fixture.
  A green run proves those fixtures render on the whole payment page, with no country or shop
  control and no shop-name list: a map of the Swiss pins, an open shop, an empty list, the load
  error, and the loading state before the places arrive. It does not prove that the
  place API still returns this set, that those rows are stored with country CH, or that the
  DFX payment-link API returns the stubbed merchant.
- **The payment-link stack spec answers the place API itself for the SPAR merchant.**
  `e2e-stack/specs/payment-links.spec.ts` fulfils that same SPAR-Switzerland place URL with one
  synthetic SPAR shop, and answers every other place URL with HTTP 500, while the rest of that
  spec talks to the local API. It also fulfils `https://tiles.openfreemap.org/**` with an empty
  map style, because this harness never reaches that host and an open style request keeps the
  network from going idle. A green run proves the locations block appears for `merchant=SPAR`,
  the request is `shopName=SPAR` and `country=CH`, and the page shows neither a country control,
  a shop control, the load error, nor the empty sentence. It does not prove that the place API
  returns that shop, that OpenFreeMap serves tiles, or that a real map draws the pin.
- **The SPAR place-map unit test replaces fetch and MapLibre.**
  `src/__tests__/spar-place-map.test.tsx` stubs `global.fetch` for the place API and replaces
  `maplibre-gl` with a fake map that records markers. A green run proves the component asks only
  for `shopName=SPAR&country=CH`, never for `/map/filters` or an unfiltered place list, drops pins
  that are not SPAR in CH or are out of range, and shows the empty and error states with no
  country or shop control. It does not prove that a real map draws those pins, that OpenFreeMap
  serves tiles, or that the place API returns that JSON.
- **The payment-link screen unit test replaces the SDK, the context, wallets and the SPAR map.**
  `src/__tests__/payment-link.screen.test.tsx` replaces `useApi` with `mockCall`, the asset
  catalog with `useAssetContext`, the payment-link context and the wallet hook with in-memory
  objects, wallet deeplinks with `mockGetDeeplinkByWalletId`, and `SparPlaceMap` with an empty
  marker. Styled controls, the QR code and `window.open` are fakes too. A green run proves those
  objects render the quote rows, the payment methods, the wallet block and the SPAR locations
  block. It does not prove that the DFX payment-link API returns those payloads, that a wallet
  deeplink opens, that the asset catalog matches production, or that the SPAR map draws the
  place list.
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
- **Passkey wallet handbook hooks are not backed by production data or services.**
  The balance, asset rows, empty, populated, failed and loading history screenshots, and the expanded wallet whose Bitcoin row cannot be derived, pass fixtures through non-production window hooks (`__dfxHandbookPasskeyBalance`, `__dfxHandbookPasskeyAssets`, `__dfxHandbookPasskeyHistory`, `__dfxHandbookPasskeyReceiveError`) to the desk props; the failed page rejects `loadMore` and the loading page never settles it. The receive-error shot sets that hook to `bitcoin`, the only family the wallet-api fixture enables. The fixtures override the wallet-api balance and history where they are set. `__dfxHandbookPasskeySend` replaces payment preparation, review confirmation and the submitted result, while `__dfxHandbookPasskeyAddressBook` supplies fixed entries and a no-op save callback for the address-book UI that has no wallet-api or SDK integration yet.
  A green visual run does not prove a production balance, asset value, rate or transaction-history integration, nor how a real source fails or how long it takes. It does not prove real payment verification, signing or submission, a real address book, or an address-book connection to wallet-api or the SDK.
- **The layout configuration hook unit test replaces its context setter.**
  `src/__tests__/layout-config-hook.test.tsx` uses `mockSetConfig`; a green run does not prove that the real provider updates its context.
- **The passkey sheet unit test replaces the active element in one case.**
  `src/__tests__/passkey-sheet.test.tsx` stubs `document.activeElement`; a green run does not prove browser focus behaviour for that case.
- **The passkey sheet unit test replaces the settings context.**
  `src/__tests__/passkey-sheet.test.tsx` stubs `useSettingsContext` so `translate` returns the key. A green run does not prove a real translation of the Close label.
- **The passkey wallet card unit test replaces the settings context.**
  `src/__tests__/passkey-wallet-card.test.tsx` stubs `useSettingsContext` so `translate` returns the key and `locale` is fixed to `en-US`. A green run does not prove a real translation, the real context wiring, or the number format of another locale.
- **The passkey wallet dialog unit test replaces scrolling.**
  `src/__tests__/passkey-wallet-dialogs.test.tsx` stubs `scrollIntoView`; a green run does not prove that a real browser scrolls the note clear of the sticky title.
- **The passkey wallet dialog unit test replaces the settings context.**
  In `src/__tests__/passkey-wallet-dialogs.test.tsx`, `translate` returns the key, `availableLanguages` is a fixed list of four languages and `changeLanguage` is a stub. A green run does not prove a real translation, the real language list from the DFX API, or that a chosen language is applied and saved.
- **The passkey currency unit test replaces storage.**
  `src/__tests__/passkey-price.test.ts` makes `localStorage` throw in one case; a green run does not prove a real browser storage failure.
- **The passkey chart unit test feeds hand-written wallet-api histories.**
  `src/__tests__/passkey-chart.test.ts` builds balance histories (`points: [{ time, btc, fiat }]`, `testValue`) and BTC price histories (a plain array `[{ time, price }]`) by hand, passes a stub API with `getBitcoinBalanceHistory` and `getBtcPriceHistory` to `loadWalletChart`, and checks that it passes the currency in lower case (`'chf' | 'eur' | 'usd'`) and the period as `'1d' | '1w' | '1m' | '1y' | 'all'`. It checks that an unreadable `fiat` on the last point gives no total rather than an older point's value, and that the chart cache stays in module memory and never reaches `sessionStorage` or `localStorage` in jsdom. The `price` field of a price point is a placeholder value that looks real: it is the field name the app reads, not one a test observed from wallet-api. A green run does not prove the shape of a real wallet-api answer, that the SDK hooks call the right routes, or that a real browser keeps nothing else of the wallet in its storage.
- **The passkey balance chart unit test replaces the settings context.**
  `src/__tests__/passkey-balance-chart.test.tsx` stubs `useSettingsContext` so `translate` returns the key with its placeholders filled and `locale` is fixed to `en-US`. A green run does not prove a real translation, the number format of another locale, how the sparkline looks or that a screen reader announces the summary.
- **The recovery-phrase sheet unit test checks warnings, order and focus in jsdom only.**
  `src/__tests__/passkey-wallet-dialogs.test.tsx` renders the words sheet alone with test callbacks for reveal, done and close and asserts the order of the six warnings, the blocked reveal, the focus on the words heading and the reset after unmount in jsdom. A green run does not prove that a real screen reader announces the warnings, the reveal hint or the words, that the passkey is really asked for, or how the sheet looks.
- **`src/__tests__/passkey-desk.test.tsx`: recovery export substitute.**
  `exportMnemonic` on the replaced wallet client resolves fixed words or rejects with `PasskeyInvalid`. A green run proves that the desk calls it only after every warning is confirmed and drops the words on Done, Cancel, Escape and a ring change; it does not prove the real passkey prompt, the real seed export of the SDK or a real browser error.
- **The history unit test replaces the settings context.**
  `src/__tests__/passkey-wallet-history.test.tsx` stubs `useSettingsContext` so `translate` returns the key. A green run does not prove a real translation.
- **`src/__tests__/connect-passkey.test.tsx` replaces `window.PublicKeyCredential`.**
  `sends prf, os and client capabilities from the platform report` installs an object whose `getClientCapabilities` resolves, `passes prf false and omits os and capabilities when the method is missing` sets an empty object, and `omits prf and capabilities when the report is unknown and no credential exists` deletes the property. A green run does not prove a real browser report.
- **`e2e/passkey-login.spec.ts`: geolocation and bootstrap fixtures.**
  `e2e/passkey-login.spec.ts` answers geolocation with `CH`, bootstrap GETs with fixtures and every `/v2/**` call with 401; a green run does not prove the real geolocation, API payloads or DFX session.
- **`e2e/passkey-login.spec.ts`: pinned logo and wallet background.**
  The browser context fulfils exactly `https://dfx.swiss/images/app/logo-dark.svg` from
  `src/static/assets/logo-dark.svg` and exactly `https://dfx.swiss/images/app/berge.jpg` from
  `e2e/fixtures/passkey/berge.jpg`. Every other request still uses its own route. A green run does not prove
  that the public image host serves those bytes or any other picture.
- **`e2e/passkey-login.spec.ts`: local EUR selection.**
  The EUR shot selects the wallet currency in the wallet settings without a DFX user and keeps it in `localStorage`; a green run does not prove the service saves an account currency.
- **`e2e/passkey-login.spec.ts`: settings language group without a DFX user.**
  The settings-display shot renders the language group from whatever languages the bootstrap fixtures return and never presses a language; a green run does not prove that a language change reaches the DFX API or that the real language list is shown.
- **`e2e/passkey-login.spec.ts`: platform capabilities.**
  The tile shots replace WebAuthn: an available report resolves `PublicKeyCredential.getClientCapabilities` with `extension:prf`, a missing report removes `PublicKeyCredential` or `credentials.create` and `credentials.get`, and the preparing shot leaves `getClientCapabilities` pending; a green run does not prove real passkey support, behaviour when the browser reports `extension:prf` as `false`, or that the platform check eventually finishes.
- **`e2e/passkey-login.spec.ts`: dismissed prompt.**
  The first `credentials.get` rejects with `NotAllowedError` and later calls succeed; a green run does not prove a real dismissal.
- **`e2e/passkey-login.spec.ts`: unknown credential.**
  The wallet-api `authenticate/finish` route (matched by suffix under `/v1/wallet/**`) returns 400 with `Unknown credential`; a green run does not prove the real wallet-api returns that response.
- **`e2e/passkey-login.spec.ts`: registration failure.**
  The error card uses a fixture returning HTTP 500 for `register/finish` and for the fallback `authenticate/finish`. `authenticate/begin` still returns the ceremony challenge, and the first mocked credential read is still dismissed. A 200 on that finish opens the wallet. A green run does not prove that the real API returns that error.
- **`e2e/passkey-login.spec.ts`: missing PRF output.**
  The PRF card uses a fixed authenticator without PRF output; a green run does not prove how a real authenticator behaves without PRF output.
- **`e2e/passkey-login.spec.ts`: in-app and operating-system reports.**
  The in-app, iPhone in-app and old-system shots set user agents for Telegram, iPhone and iOS 16.0; a green run does not prove a real in-app browser, iPhone or running iOS 16.0.
- **`e2e/passkey-login.spec.ts`: recovery-phrase warnings.**
  The recovery shots tick the six warnings with Playwright's `check()` and then press «Show recovery phrase»; the words come from the fixed authenticator below. A green run does not prove that a person read the warnings, a real passkey prompt, or that the words were written down.
  The post-reveal shots `passkey-desk-recovery` and `passkey-wallet-words` mask the `passkey-recovery-words` locator with an opaque neutral box (`#808080`), so those public PNGs do not show the fixture words. The tests still assert each of the twelve list items renders a nonempty word, and the pre-reveal shots are not masked. A green run does not prove the words are hidden in the running app; the mask covers only the screenshot.
- **`e2e/passkey-login.spec.ts`: fixed authenticator and wallet routes.**
  The desk and ceremony shots use a fixed in-page authenticator and one wallet fixture; recovery words and receive addresses derive from the fixed PRF bytes in `e2e/passkey-desk-authenticator.ts`. That authenticator's `credentials.get` ignores `allowCredentials`. A green run does not prove a real WebAuthn signature, authenticator PRF output or wallet address, and it does not prove that the browser offers only the stored credential when locking. `src/__tests__/wallet-client.test.ts` proves only that the wallet client passes the stored credential id to the ceremony; no test proves that the real ceremony sets `allowCredentials` or what a real browser offers.
- **`e2e/passkey-login.spec.ts`: wallet-api fixtures.**
  Every `/v1/wallet/**` call is fulfilled by the spec, matched by path suffix: `config` enables Bitcoin only, register and authenticate finish return a fixed wallet session token, `bitcoin/BitcoinRegtest/account` echoes the posted addresses with the first one used and 150 000 sats in one confirmed incoming transaction, `fees` returns the regtest fallback rates 3/2/1 sat/vB, a POST ending in `bitcoin/BitcoinRegtest/balance-history` returns two points (`[{ time, btc: '0', fiat: 0 }, { time, btc: '150000', fiat }]`) with `complete: true`, `testValue: true` and the `currency` and `period` read from the posted JSON body, where `fiat` is a fixed value per currency (CHF 120, EUR 105, USD 135), `credentials` returns one row, and `addresses` and `diagnostics` answer empty. The fiat values are placeholder values that look real. The desk shows the last point's `fiat` as the total and marks it as a test value; the EUR test asserts 105 and the visible test-value note on the collapsed card. The chart and period controls appear after Show wallet. Because the fixture wallet holds sats, the desk never asks for the BTC price history, and the spec does not answer that route. A trace of the installed SDK shows it POSTs this route for both CHF and EUR, with `currency` and `period` in the JSON body; the fixture reads those two fields and does not read a query string. A green run does not prove the real wallet-api routes (including balance and price history), their paths under `/v1/wallet`, their verbs or response shapes, a real Esplora balance or history, the price-history fallback of an empty wallet in a browser, how the chart looks, or that the SDK release sends exactly these requests.
- **`e2e/passkey-login.spec.ts`: login tile readiness.**
  The initial login screenshot waits for all three rendered tile images. The Crypto Wallet and E-Mail tiles use the actual published DFX image bytes, and the Passkey tile is bundled in the app. Login and wallet API behavior remain fixture-backed.
- **`e2e/passkey-login.spec.ts`: prepare error fixture.**
  The fixture answers `bitcoin/BitcoinRegtest/prepare` with 422, using a fixed regtest destination and the amount 900000. The short case uses the wallet-api response shape with both `code` and `message` set to `InsufficientFunds`. The wrapped case supplies a synthetic `PrepareFailed` code and longer message to exercise the generic alert.

  | Baseline                               | Viewport | Alert in the capture                                                     |
  | -------------------------------------- | -------- | ------------------------------------------------------------------------ |
  | `passkey-desk-send-error`              | 1280×720 | `Insufficient funds` with `Enter a smaller amount.`                      |
  | `passkey-phone-insufficient-funds`     | 390×844  | `Insufficient funds` with `Enter a smaller amount.`                      |
  | `passkey-phone-send-error`             | 390×844  | `Insufficient funds for the amount and the network fee of this payment.` |
  | `passkey-phone-send-error-constrained` | 390×200  | `Insufficient funds for the amount and the network fee of this payment.` |

  The desktop test checks the short alert's appearance and measures it at 350×80 at x465 y266, 8px below the amount field. The short-alert case checks the hold and Continue positions on both viewports. The field receives focus on failure and the test blurs it for both resting-state captures.
  Both wrapped-alert captures check that the alert describes the focused amount field, that the stage can scroll to both ends of the wrapped sentence, and that Continue retries without entering review. The field stays focused on retry and the input remains in sats.
  The review and result shots call `__dfxHandbookPasskeySend` for fixed fast, normal and slow fee summaries. The fixtures prove the rendering and retry path in Chromium. Real wallet-api response text, fee estimates and payment preparation, verification, signing and submission remain unverified.

- **`e2e/passkey-login.spec.ts`: revocation fixtures.**
  The successful-revocation scenes answer `revoke/finish` with `{}`; the revocation-error shot answers it with 400 `PasskeyInvalid`. A green run does not prove what the real wallet-api returns for either case.
- **`e2e/passkey-login.spec.ts` and `e2e/wallet-entry.spec.ts`: DFX account sign-in stays on the QR or camera page.**
  The desk offers two actions, Receive and Send. Receive opens the QR page at `/wallet/receive`. Send opens the camera at `/wallet/send`. The QR footer is Copy, Share when the browser supports it, then `Bank purchase`. The camera footer is Paste, Enter, Address book only when a source is installed, then `Bank account`. There is no choice row and no corner link glyph. The Playwright specs do not reload onto `/wallet/receive/address` or `/wallet/send/address`, because the open passkey does not survive a full navigation. Direct visits to those routes, and Back replacing them with `/wallet/receive` or `/wallet/send`, are in the desk unit test. The Send history spec enters `/wallet` using Receive and its Back control, then verifies that browser Back returns from the camera to the wallet and Forward opens the camera again. Forward returns to `/wallet/send`. The in-app Back control is a separate path and still replaces the page with `/wallet` when the desk was opened on `/login`. Separate specs press both bank tiles while the DFX requests stay unanswered. The URL stays on `/wallet/receive` or `/wallet/send`: it does not become `/wallet/buy`, `/wallet/sell`, `/buy` or `/sell`, and the hand-off spinner is absent. `e2e/wallet-entry.spec.ts` only covers `/wallet` entry states and does not name these pages. A green run does not prove that `LoginAutoSigner` produces a BIP-137 P2WPKH signature the backend accepts, that the SDK accepts the login text the backend sends, or that the app opens the real `/buy` or `/sell` page. It also does not prove a reload on an unlocked subpage followed by a real unlock.
- **`e2e/passkey-login.spec.ts`: wallet subpage baselines are generated on macOS.**
  The baselines for this change cover the direct receive page (`passkey-desk-receive-bitcoin`), its Share variant (`passkey-desk-receive-bitcoin-share`), the phone three-tile Share shot (`passkey-phone-receive-bitcoin-share`), the camera including the denied mobile shot with the bank tile (`passkey-desk-send-denied-mobile`), and the four-slot phone fixture that shows Address book and `Bank account` together (`passkey-desk-send-camera-address-book`). They also cover manual entry, amount, fast/normal/slow review, result, paste-error, empty-clipboard and prepare-error states of the send flow. The prepare-error baselines are listed in the fixture table above. The 390×844 neutral phone amount screenshot (`passkey-phone-send-amount`) captures the amount screen before Continue. A green visual run proves those fixture-driven states match the committed macOS images; it does not prove the production services or browser capabilities replaced by the fixtures in this declaration.
  The receive Share variant installs a recording, promise-resolving `navigator.share` substitute with `page.addInitScript`; a green run does not prove that a real browser opens or completes its sharing menu. The no-share desk shot is the two-tile 256px case. The phone Share shot is three slots. Share on a wide stage is three columns, not the two-tile width.
  The 390×844 live-camera shot `passkey-desk-send-camera-address-book` uses the real German settings selector, a no-frame media substitute and a supplied address book. The separate English address-book sheet test uses the same saved-entry fixture. The live-camera screenshot verifies the camera chrome and four actions under those substitutes. Real camera frames and QR detection remain unverified.
  The blocked-camera screenshots install a detector and reject `getUserMedia` with `NotAllowedError`. An empty address-book fixture displays the optional fourth tile. These screenshots verify the permission-denied layout and do not prove how browser permissions or an address-book service behave. The baselines `passkey-desk-send-denied` at 1280×720 and `passkey-desk-send-denied-mobile` at 390×844 show the blocked camera after the wallet Settings Language control selects Deutsch. Their `/v1/language` fixture includes the four `foreignName` labels Deutsch, English, Français and Italiano. Both tests capture their fixed viewports directly. The real language API's labels remain unverified.
- **`e2e/test-simulation.spec.ts`: simulation fixtures.**
  The spec runs against the local API for the buy and sell routes but fulfils every `**/simulatePayment**` and `**/simulatePayout**` request itself (200 `{}` or a 400 error). A green run shows the buttons, the request body (currency and the per-payment idempotency key) and the three states. It does not prove that the API books a simulated bank payment or payout, the real route path or verb, or that the API rejects the call on PRD.
- **`src/__tests__/passkey-desk.test.tsx`: wallet-api, SDK send, panel and spinner substitutes.**
  `useWalletApi`, `createWalletClient`, `passkeySend`, `usePasskeyDfxAccount`, `checkPasskeyPlatform` and `passkeyDiagnostic` are stubs, and the send and receive panels are replaced by components that record their props. The delayed-send cases answer or reject the stubbed `passkeySend` promise only after router navigation. `StyledLoadingSpinner`, `SpinnerSize` and `SpinnerVariant` remain in the module mock; the desk does not render the spinner. The `getBitcoinBalanceHistory` stub answers two points whose `fiat` is a fixed value per currency (CHF 12, EUR 10.50, USD 13.50 for 15 000 sats) and marks every network but mainnet as a test value; the `getBtcPriceHistory` stub answers fixed prices as a plain array `[{ time, price }]`, and one test lets it reject for an empty wallet to show that the total (`0.00 CHF`) and the test-value note stay on the collapsed card. After Show wallet, the chart says «Chart not available». Both are placeholder values that look real. The settings-context stub has no languages. The QR and camera pages and the page shell are real; the panels inside the desk test are not. The desk mock renders a `Bank purchase` or `Bank account` button from the callback props. The real tiles, including the bank mark and the camera background that stays behind a live video, are tested in `src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-send-scan.test.tsx`. The desk runs inside a `MemoryRouter`; the stubbed `useNavigation` hands every call to that router's `navigate` unchanged, so it does not keep the query string the real hook keeps (`src/__tests__/navigation-link.test.tsx` covers the real hook). A bank tile is checked as a `navigate('/buy')` or `navigate('/sell')` call after the stubbed sign-in, and an old `/wallet/buy` or `/wallet/sell` URL as `navigate` with `{ replace: true }`. A delayed sign-in stays on the receive or send page (the mocked panel stays mounted), the URL does not become `/buy` or `/sell`, and there is no hand-off spinner. When a confirmed wallet send is in flight, the Receive and Send actions and the Buy and Sell handoffs stay disabled. The desk tests keep the same open passkey across an unmount and remount and verify the send is still pending. They also hold a bank sign-in open while confirming a send and verify that the late completion cannot navigate away. Both bank routes can be used again after the send settles. The failed amount screen is restored via its existing route, and starting Send from the wallet home opens a fresh recipient selection. A direct `/wallet/receive/address` or `/wallet/send/address` visit shows that screen, and Back replaces it with `/wallet/receive` or `/wallet/send`. That does not prove the `tx-helper` signing interlock or a real signature. A history entry is checked only as a `navigate('/wallet/tx/<txid>')` call. A green run does not prove a real wallet-api balance or price history or its shape, a real language list, a real wallet-api answer, a real `BitcoinSend`, a real DFX sign-in, the real buy or sell page, the real transaction page, the real query string on a wallet page, or the real panels inside the desk (those are tested in `src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-send-scan.test.tsx`). It does not prove the timing of a real broadcast, browser history while a real payment is in flight, or that a real panel restores the recorded progress prop. There is no hand-off baseline.
- **`src/__tests__/passkey-desk.test.tsx`: held answers, clicks before a render and a click behind a sheet.**
  Some of the stubs above return a promise the test answers or rejects later (`getConfig`, `getBitcoinAccount`, `getBitcoinBalanceHistory`, `syncAddresses`, `credentials`, `diagnostics`), `disconnect` rejects once, and `dfx.wallet.currency` is preset in jsdom's `localStorage`. One test clicks three settings rows inside one `act()`, so the later clicks land before React renders the busy state, and one clicks the card's Settings button behind the open words sheet, which jsdom does not make inert. A green run proves the desk's guards against a second run, a closed sheet, a replaced session and a changed ring in these orders, that «Reload data» and the reload after a send show no total or fiat row from before them from the moment they start (also while `getConfig` and discovery are still open) until the fresh balance history arrives, that such a reload which fails shows «Chart not available» and still no older total, and that the in-memory chart cache is empty after «Use another passkey» and takes no late answer of an older source or an ended session; it does not prove that a real browser can deliver such clicks, the real timing of wallet-api answers, or real browser storage.
- **`src/__tests__/passkey-address-book.test.tsx`, `src/__tests__/passkey-choice-list.test.tsx` and `src/__tests__/passkey-wallet-page.test.tsx`: settings-context substitutes.**
  `useSettingsContext` is stubbed so that `translate` returns the key unchanged in the address-book test and with a `t:` prefix in the choice-list and wallet-page tests. A green run proves that every label, hint and the Back label go through `translate`, and that the page names itself in jsdom's `document.title` and focuses its heading. A green run does not prove real translations of the address-book text, a real settings provider, what a real browser tab shows, or what a screen reader announces.
- **`src/__tests__/passkey-address-book.test.tsx` and `src/__tests__/passkey-transfer.test.tsx`: address-book substitutes.**
  The address-book test passes hand-written entries and test functions for `onSelect` and `onClose`; the transfer test passes an optional source with hand-written entries and a test function for `save`. A green run proves that the components render and select those entries and call the supplied close and save functions; it does not prove a real address-book source, validation or persistence of its entries, or an integration with wallet-api or the SDK.
- **`src/__tests__/passkey-choice-sheet.test.tsx`: settings-context substitute.**
  `useSettingsContext` is stubbed so that `translate` returns the key with a `t:` prefix. A green run proves that every label, hint, note and the title go through `translate`. It does not prove a real translation.
- **`src/__tests__/passkey-tx-detail.test.tsx`: wallet-api account substitute.**
  `useWalletApi` is a stub whose `getConfig` and `getBitcoinAccount` answer fixed rows with `txid`, `confirmed`, `height`, `time`, `confirmations`, `netAmount`, `fee` and `direction`, with `historyComplete` true, false or left out, and the key ring derives fake `bc1qaddress<n>` addresses. A green run does not prove that the real wallet-api caps a history and sets `historyComplete: false`, nor that the real wallet-api returns those fields, those types or that confirmation count, nor that the published SDK types the history row that way.
- **`src/__tests__/passkey-tx-detail.test.tsx`: settings-context and clipboard substitutes.**
  `useSettingsContext` returns the key with `{{count}}` filled in and a fixed `en-US` locale, and `navigator.clipboard` is replaced by a stub that resolves, rejects or is missing. A green run does not prove a real translation, the date format of another locale, or that a real browser grants clipboard access.
- **`src/__tests__/passkey-tx-detail.test.tsx`: block-explorer links are not followed.**
  The test checks only the `href` built for mainnet and testnet4 (`mempool.space`). A green run does not prove that the explorer is reachable or shows that transaction.
- **`src/__tests__/connect-passkey.test.tsx`: route parameter and transaction page substitutes.**
  `useParams` from `react-router-dom` returns a test-controlled `txid`, and the transaction page is a stub that shows the txid and a back button. A green run does not prove the real router passes `/wallet/tx/:txid` to the form or the real page inside it (tested in `src/__tests__/passkey-tx-detail.test.tsx`).
- **`e2e-stack/specs/auth.spec.ts`: the transaction route case stops at the unlock form.**
  The `/wallet/tx/:txid` case opens a synthetic 64-character txid without a passkey session and checks only that the unlock form appears on that URL. The stack does not start wallet-api, so a green run does not prove that a login on that URL opens the transaction page, that a real history contains the txid, or the not-found state against real data.
- **`src/__tests__/passkey-transfer.test.tsx`: send callback substitute.**
  The send callback is a test function that calls `confirm` with a fixed summary, and restored progress carries a hand-built `SendInput`. A green run proves the review, confirm, cancel, fee-change re-preparation, restored-input, error and result states of the panel; it does not prove that the SDK verified the summary, signed the PSBT or that wallet-api broadcast it.
- **`src/__tests__/passkey-transfer.test.tsx`: send-stage scrollport fixture.**
  The amount, review and sent frame reads the layout scrollport from `LayoutContext` and `matchMedia('(max-width: 639px)')`. The tests stub `getBoundingClientRect`, `clientHeight`, `scrollHeight` and `ResizeObserver`. A green run proves the frame writes a px min-height from that stubbed top and height for a phone, for the sent stage at any stubbed width, and for a wide host whose stubbed height is under 720px. It caps and sets `overflow-y: auto` only when the stubbed content is taller, and cancels only the stubbed trailing overflow measured after that cap. It clears the inline size of an amount or review stage when the media query does not match and the stubbed scrollport is at least 720px tall, and in that case sets `data-send-desk`. It does not prove a real scrollport, a real layout, a real 390×844, 844×390, 1280×720 or 700px paint, or that a browser fires `ResizeObserver` for a real host.
- **`src/__tests__/passkey-transfer.test.tsx`: stubbed visual viewport.**
  One send-stage test removes `ResizeObserver` and replaces `window.visualViewport` with a stand-in whose `height`, `offsetTop` and `scale` the test changes, and which records `resize` and `scroll` listeners. It also sets `window.innerHeight` to 960 while the stubbed scrollport runs from y 40 with client height 700. A green run proves the min-height is the intersection of that scrollport remainder and `offsetTop + height` when the rounded visual bottom clips it, that scale 2 does not clip, that a later `scroll` event follows a new `offsetTop`, that closing the stand-in restores the min-height and the negative margin, and that cleanup removes both listeners. The expected open height is not `window.innerHeight` minus the stage top and not the visual height without `offsetTop`. It does not prove a real software keyboard, real browser panning, pinch zoom on a device, or that a layout-viewport resize reproduces this case.
- **`src/__tests__/passkey-payment.test.ts` and `src/__tests__/tx-helper-passkey.test.ts`: BitcoinSend substitute.**
  `createWalletClient().bitcoinSend` returns a stub whose `send` resolves a fixed txid, and `tx-helper` gets every wallet hook as a stub. A green run proves the request the app builds (blockchain, own addresses, change address, destination, sats, fee choice); it does not prove the SDK checks, the signature or the broadcast.
- **`src/__tests__/passkey-send-review.test.ts`, `src/__tests__/passkey-payment.test.ts` and `src/__tests__/passkey-desk.test.tsx`: placeholder PSBT summaries.**
  The verified summaries are hand-built objects whose output addresses have the shape of a real address type (prefix, witness version and length) but placeholder program characters and no valid checksum, and whose inputs carry no scripts. A green run proves the vsize and fee rate the device derives from the input count and the output address types; it does not prove that the published SDK names the output field `address`, that a real signed transaction has exactly that vsize (the review and the fee cap both count each signature at its 72-byte maximum), that the SDK signer never produces a signature longer than 72 bytes, nor how much shorter real signatures are; a real signed transaction can be smaller than the vsize used, or that the network accepts it at that rate.
- **`src/__tests__/tx-helper.test.ts`: wallet-hook, SDK and context substitutes.**
  `useMetaMask`, `useWalletConnect`, `usePhantom`, `useTrustSol`, `useTrustTrx`, `useTronLinkTrx`, `useBlockchainBalance`, `useSell().confirmSell`, `useSwap().confirmSwap`, the auth, balance, app-handling and wallet contexts are `jest.fn` stubs, and the active wallet is a plain string (including a stored `Alby` value that no longer exists in `WalletType`). A green run proves which hook `useTxHelper` calls with which amount, asset and addresses, and which error it raises; it does not prove a real wallet extension, a signed or broadcast transaction, an EIP-7702 or EIP-5792 payment the API accepts, or a real balance read.
- **`src/__tests__/passkey-dfx-account.test.tsx`: sign-in substitutes.**
  `LoginAutoSigner`, `LoginMessageMismatchError`, `walletEnvForHost`, `useWalletContext().login`, `useAuthContext` and `useSessionContext` are stubs, and the login text is a placeholder string. A green run proves which family, address, message and env the app hands to the signer and how it maps a mismatch; it does not prove a valid BIP-137 signature, that the SDK accepts the real DFX login text, or that the DFX API accepts the signature.
- **`src/__tests__/test-simulation.test.tsx` and `src/__tests__/sell-completion.test.tsx`: SDK and gate substitutes.**
  `useBuy`, `useSell` and `isTestNetwork` are stubs, and the completion tests replace the simulation component. A green run does not prove the SDK request or the real host gate inside the completion screens.
- **`e2e/passkey-login.spec.ts`: failed login.**
  The failed-login shot uses a fixed authenticator without PRF output, so login returns a result that does not open the wallet. The idle card shows the existing sentence and stores no session. A green run does not prove a real authenticator without PRF output or that the server rejected the ceremony.
- **`e2e/passkey-login.spec.ts`: send-panel substitutes.**
  The paste-error shot replaces `navigator.clipboard.readText` with a function that rejects `Error('denied')`, and the empty-clipboard shot makes it resolve three spaces. A green run does not prove how a real browser reports an unavailable or empty clipboard.
  The blocked-camera shots reject `getUserMedia` with `NotAllowedError`. The live camera and manual recipient shots
  use a detector that returns no matches and a stub that returns a stream-like object. The German live camera shots
  at 390×844 and 1280×720 show the four actions, including the saved address book. After the German desktop capture,
  the test supplies an empty clipboard and checks that the live hint keeps its font and layer while the status is visible.
  A separate live camera test with the default wallet fixture checks that the address book action is absent.
  The German desktop manual-recipient screenshot uses the truncated display example from the design. This test checks
  the dialog focus and the disabled button before typing, then closes the dialog without submitting that example.
  The independent recipient-to-amount test still uses the complete regtest fixture address.
  The address-book shots set `__dfxHandbookPasskeyAddressBook` to fixed entries or an empty list with a no-op save.
  In the populated German dialog shot, the two strings from the design are display-only and are never selected.
  The address-book unit test checks that choosing a row passes the complete fixture address.
  The empty German screenshot also supplies the no-frame camera stream and uses an empty address list. A separate
  permission-denial fixture checks that the same empty dialog remains available and returns focus on close.
  The German desktop Amount screenshot selects the existing local regtest address-book entry, enters 125 000 sats
  and verifies the displayed name and existing Sats input. It stops before creating a payment.
  The borderless shot fixes `#root` to a 600×700 box inside a 1280×900 viewport and opens the desk with `borderless=1`, so the camera is measured in that fixed box.
  Scrollport geometry, `ResizeObserver` and computed style are faked in `src/__tests__/passkey-send-scan.test.tsx`: fixed `getBoundingClientRect` boxes, a recording observer the test emits, and a real `CSSStyleDeclaration` (or the saved `getComputedStyle` when the mounted node already has inline padding).
  The phone send-action test sets the viewport to 390×844 and measures Amount, Review and Sent against `__dfxHandbookPasskeySend` (15 000 sats, normal fee 141 at 2 sat/vB, destination `bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080`, txid of 64 `a` characters). With no address book it measures the lone Done; it then installs `__dfxHandbookPasskeyAddressBook` and measures Done plus Save address. The shorter-host test keeps that viewport, opens the desk with `borderless=1`, and fixes `#root` to 390×480 and then 390×280 with overflow hidden. The landscape test sets the viewport to 844×390 and measures Continue, review Send and Done inside that scrollport. The 700px test sets the viewport to 1280×1200, opens the desk with `borderless=1`, and fixes `#root` to 600×700 with overflow hidden, matching the dimensions in `widget.html`; it measures those same controls inside that host. The phone test captures all three payment stages and the optional save-address variant. It also measures the Sats input and Send everything button along with Continue. The shorter-host, landscape and 700px tests measure geometry without a screenshot. The 1280×720 form positions stay on the existing desktop shots. The neutral 390×844 amount shot is not an error state. The wrapped prepare-error shots are a separate test and do not replace it.
  The Chromium run measures the actual scrollport and painted layout at the configured fixture sizes. Clipboard, camera, QR detection, the address book and the payment callback use substitutes. These results leave other host sizes, a wallet-api or SDK address book connection, signing and broadcasting unverified.
- **`e2e/passkey-login.spec.ts`: stubbed visual keyboard.**
  The 390×844 and 844×760 Chromium cases override only the height and top offset on the browser's VisualViewport object and dispatch resize without changing the layout viewport. The phone measures the focused amount input and Continue above the stubbed bottom and verifies that the page can still scroll. Removing the override restores the original position, height and slack. The wider layout measures the stage from the visual bottom while the override is active and restores desktop spacing when it is cleared. These cases measure the real DOM at simulated geometry. An operating-system keyboard, panning and pinch zoom remain unverified.
- **`e2e/passkey-login.spec.ts`: Bitcoin account error.**
  The offline shot answers `bitcoin/BitcoinRegtest/account` with 502 `OutboundRequestFailed`; a green run does not prove the real service returns it.
- **`e2e/passkey-login.spec.ts`: paused clock.**
  The offline shot holds the account response and pauses Playwright's clock before releasing it; a green run does not prove how long a real browser shows the toast.
- **`e2e/wallet-entry.spec.ts`: graphics on the signed-out wallet screen.**
  The signed-out screenshot waits for the real navigation logo and the image in the Passkey card's computed
  background to decode. A green run verifies the captured appearance with those assets loaded.
- **`e2e/passkey-login.spec.ts` and `e2e/wallet-entry.spec.ts`: viewport expansion.**
  `shoot` sets overflow to visible, grows the viewport to the document scroll height (capped at 5000) and asserts the named controls sit inside that viewport. The prepare-error shots do not use `shoot`. The desktop shot stays at 1280×720, the two phone shots at 390×844 and the constrained error shot at 390×200. A green run of a `shoot` capture does not prove the picture at the unmodified 1280×720 crop.
- **`e2e/passkey-desk-authenticator.ts`: forced user activation and optional PRF.**
  The init script sets `navigator.userActivation` so `isActive` and `hasBeenActive` are true. When the authenticator is started without PRF, `getClientExtensionResults` returns `{}`. A green run does not prove a real user activation or a real authenticator without PRF.
- **`e2e/passkey-login.spec.ts`: fixture coverage.**
  The shots render the idle, preparing, choice, welcome, invalid-name welcome, unknown, in-app, iPhone in-app, old-system, blocked, error and PRF cards and the desk against fixtures; a green run does not prove a real API.
- **The `/wallet/*` full-stack cases stop at the unlock form.**
  `e2e-stack/specs/auth.spec.ts` opens each wallet subpage (`/wallet/receive`, `/wallet/receive/address`,
  `/wallet/buy`, `/wallet/send`, `/wallet/send/address`, `/wallet/sell`) signed out with the
  virtual authenticator installed and checks that the unlock form keeps the route and consumes the one-shot
  `lang` parameter during initialization. A green run does not
  prove an unlocked subpage, a reload that unlocks and lands on that page, or a bank tile opening `/buy` or `/sell`, because this
  stack does not start wallet-api.
- **`e2e/passkey-login.spec.ts`: fixed clock on the welcome step.**
  The welcome shots fix Playwright's clock to 2026-11-28 09:05 local time so the prefilled name is stable; a green run does not prove the name at another time or time zone.
- **The passkey ceremony full-stack case is skipped.**
  The passkey wallet now runs against DFXswiss/wallet-api, which the stack does not start, so
  `e2e-stack/specs/auth.spec.ts` skips this case unconditionally. A green full-stack run does not
  prove passkey registration, login, the desk, the wallet-api routes or the DFX sign-in of the
  passkey address. The description below is the case as it stood against the DFX API passkey
  routes; it runs again only once the stack starts wallet-api and the case is rewritten for it.
  In `e2e-stack/specs/auth.spec.ts`, `passkeyRegistrationRoute` posts
  `POST /v1/auth/passkey/register/begin` to `E2E_API_URL` (default `http://api:3000`).
  HTTP 404 returns `absent`; any other status returns `present`. Unless
  `E2E_REQUIRE_PASSKEY` is `1`, the test skips when the route is `absent`.
  When that variable is `1`, a 404 fails `expect(route).toBe('present')`.
  Any other status runs the ceremony. The test copies the default wallet row to the passkey
  wallet name because synchronize does not run the wallet migration. It installs a Chromium
  virtual authenticator, removes the PRF extension from the options passed to native
  `credentials.create` and `credentials.get`, and adds fixed PRF output only when that
  authenticator omits it. The page opens at `http://localhost:3001` through a forwarder to the
  frontend, because the relying party is `localhost` and the stack hostname is not that host.
  The legacy DFX API test body asserts the device
  card, the rejected first login without an existing credential, then `Open a new account`, the
  email and Continue, then the unlocked desk and the later login, and that the credential row
  is `Active` in the database. Its Settings interactions look for the visible passkey count
  (`Passkeys on this account: 1.`) and the completion message (`Data reloaded.`) after reload.
  The body also asserts that
  `passkey_address` together with `"user".address` stores one mainnet `bc1q` address
  for the registered mail at path `m/84'/0'/0'/0/0`, that the titled Bitcoin row on the
  expanded list is a testnet receive
  address (`tb1q`) and is not that login address, that no element has the stored login address
  as its `title` attribute, that Receive opens the QR page and shows the same receive address, and that after
  Reload data in Settings and after `Use another passkey` plus a second login, the titled
  Bitcoin row is still that receive address. A green run does not prove that visible page text
  omits the stored login address or that the stored `bc1q` address equals an independently
  derived login address; the test only reads that address from the database and checks title
  attributes. The body also asserts that the EVM address on the Receive page
  matches the derived list row. It does not prove that the list row is the server login
  address, or that a hardware authenticator derived the receive address.
  It does not prove a production sign-in, a real hardware-authenticator PRF, or a transaction
  or purchase.
  It does not prove the ceremony
  when the test skips, the wallet
  migration (the row is copied with SQL, forces `autoTradeApproval`, and clears `ownerId` and
  `address`), authenticator PRF handling (the wrapper removes the PRF request before native
  `credentials.create` and `credentials.get`, inserts fixed bytes when output is missing, and
  forces `extension:prf` when the browser reports false), a real user activation (the harness
  reports it active), a hardware authenticator, the production relying party, or that
  background jobs run.
- **The wallet route full-stack case opens the passkey form on the loc relying party.**
  In `e2e-stack/specs/auth.spec.ts`, the `/wallet` test installs the same Chromium virtual
  authenticator as the ceremony, including fixed PRF bytes when that output is missing, and
  opens `http://localhost:3001` through the forwarder, because the relying party is
  `localhost` and the stack hostname is not that host. The init script forces
  `extension:prf` when the browser reports false and reports user activation as active.
  A green run proves the heading `Log in with your passkey` and the Log in button are
  visible, the email field is absent, the address stays `/wallet`, and the login heading
  is absent. It does not prove a completed ceremony, a
  hardware authenticator, the production relying party, a real user activation, authenticator
  PRF output, or that the email field appears on the stack hostname or when the browser
  reports `extension:prf` as false.
- **`src/__tests__/connect-passkey.test.tsx`: wallet-package substitute.**
  `src/__tests__/connect-passkey.test.tsx` replaces `@dfx.swiss/wallet`. `passkeyDiagnostic` is a stub that returns `stage`, `outcome`, `prf`, `os` and `clientCapabilities` from its input. A green diagnostic test does not prove the wallet package sanitizes that record. A green diagnostic test does not prove a real platform report. A green run does not prove the rest of the real wallet package.
- **`src/__tests__/connect-passkey.test.tsx`: SDK substitute.**
  The test replaces `@dfx.swiss/react`, its auth definitions and `useSessionContext`; a green run does not prove the real SDK or those hooks.
- **`src/__tests__/connect-passkey.test.tsx`: component-library substitute.**
  The component library is replaced; a green run does not prove the published components.
- **`src/__tests__/connect-passkey.test.tsx`: application-hook substitutes.**
  Store, MetaMask and settings hooks are replaced; a green run does not prove those hooks.
- **`src/__tests__/connect-passkey.test.tsx`: application-context substitutes.**
  Balance and app-handling contexts and `src/contexts/wallet.context` are replaced; a green run does not prove those contexts.
- **`src/__tests__/connect-passkey.test.tsx`: browser-language substitute.**
  `browser-lang` is replaced; a green run does not prove browser-language detection.
- **`src/__tests__/connect-passkey.test.tsx`: wallet client, desk and login substitutes.**
  The wallet client (`login`, `register`) and the desk are replaced; a green run does not prove a real ceremony, calls to the real `createWalletClient` or `WalletApiAuth`, or the real desk (tested in `src/__tests__/passkey-desk.test.tsx`).
- **`src/__tests__/connect-passkey.test.tsx`: storage failure spies.**
  Spies make `Storage.prototype.getItem` and `setItem` throw; a green run does not prove a browser's storage failure behaviour.
- **`src/__tests__/connect-passkey.test.tsx`: fake toast timers.**
  Toast tests use Jest fake timers; a green run does not prove when a real browser timer fires.
- **`src/__tests__/connect-passkey.test.tsx`: production environment substitute.**
  `src/__tests__/connect-passkey.test.tsx` and `src/__tests__/passkey-session.test.ts` switch `process.env.NODE_ENV` to `production`; a green run does not prove the behaviour of a production build.
- **`src/__tests__/connect-passkey.test.tsx`: injected history, balance, assets and receive error.**
  Unit tests set `window.__dfxHandbookPasskeyHistory`, `window.__dfxHandbookPasskeyBalance`, `window.__dfxHandbookPasskeyAssets` and `window.__dfxHandbookPasskeyReceiveError`; a green run does not prove real transaction history, a real balance or real asset values exist. A green run does not prove that a real address derivation ever fails, or which message it then shows.
- **`src/__tests__/passkey-transfer.test.tsx` and `src/__tests__/passkey-send-scan.test.tsx`: QR, clipboard, sharing and timer substitutes.**
  The transfer tests stub `react-qr-code`. `passkey-transfer.test.tsx` replaces `useClipboard` with mutable `copy` and `isCopying` values, replaces `navigator.share` with resolving and rejecting test functions, sets the `families` list by hand and changes it and the receive index and return value by rerendering, restores send progress whose `SendInput`, review, result and error objects are built by hand, and uses Jest fake timers for the 1200-ms send-max hold. A green run does not prove a real QR renderer or image, real address discovery, a real wallet-api configuration change, restoration after real navigation, a real send, real clipboard or Web Share integration, a real sharing menu, or 1200 ms of real browser time.
- **`src/__tests__/passkey-send-scan.test.tsx`: camera and video substitutes.**
  The tests render `PasskeySendPanel` directly instead of the desk and replace `navigator.mediaDevices.getUserMedia`, `navigator.clipboard`, `BarcodeDetector`, `window.requestAnimationFrame`, `window.cancelAnimationFrame`, and the `srcObject` setter and `play` of `HTMLMediaElement.prototype`; one detector returns a whitespace-only payload before a fixed address. Scrollport cases replace `getBoundingClientRect` with fixed boxes, replace `ResizeObserver` with a recorder the test emits, and replace `getComputedStyle` with a real `CSSStyleDeclaration` that keeps the fixture's inline padding; the mounted case leaves the saved `getComputedStyle` in place because that node already has inline padding. That mounted case checks the fixed borderless box as classes (`max-sm:rounded-none`, and not `w-screen` or `100dvh`). A green run does not prove a real camera, BarcodeDetector, whitespace payload from a real QR scan, the desk's send page, real scrollport geometry, a real resize observer, real computed padding, or that a borderless host paints that box.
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
  WebAuthn remains stubbed while tests exercise the idle, choice, unknown, welcome and error cards, a late or replaced login result and the revoked notice; a green run does not prove a real ceremony against wallet-api. The guard against a second ceremony is exercised by a click and an Enter key on the welcome step inside one `act` scope while the stubbed `register` promise stays open, so React has not yet rendered the preparing card in between; a green run does not prove that a real browser delivers two activations before it re-renders, nor how the device's passkey prompt reacts to a second request.
- **`src/__tests__/connect-passkey.test.tsx`: wallet name reaches only the stubbed client.**
  The stubbed `createWalletClient().register` records the name the welcome step hands over. A green run proves the trimmed name, the default name and the same name on Try again reach that stub, and that a stub rejection whose `code` names the wallet name (`invalid-wallet-name`) brings back the welcome step with the name kept, the rejection sentence on the focused field and no ceremony until the name changes. It does not prove the code the real `@dfx.swiss/wallet` WalletError carries for an invalid name, nor that the passkey the device saves carries the name (see the wallet-client entry below).
- **`src/__tests__/passkey-welcome.test.tsx` and `src/__tests__/passkey-wallet-name.test.ts`: welcome step without a ceremony.**
  `src/__tests__/passkey-welcome.test.tsx` replaces `StyledVerticalStack` from the component library and stubs `useSettingsContext` so `translate` returns the key with `{{max}}` filled in, and `onCreate` and `onBack` are test functions. jsdom drops the gradient background, so the test checks the shared card background as a value. A green run proves the texts, the focus on the heading and on the invalid field, the validation messages (including the 64-byte limit), that a `nameError` handed in by the parent shows on the focused field and blocks `onCreate` until the name changes, `aria-invalid` and `aria-describedby`, and that a valid name reaches `onCreate` trimmed from the button and from Enter; it does not prove a real translation, the real `StyledVerticalStack` layout, the rendered card picture, the mountain image being served, or that a real browser keeps the click's user activation through to the passkey prompt. `src/__tests__/passkey-wallet-name.test.ts` builds the default name from fixed local `Date` values; a green run does not prove it equals the name the wallet package writes at the same moment or in another time zone. Its length, byte and character cases mirror the rule `@dfx.swiss/wallet` 0.2.0-beta.1 documents for `register({ walletName })` (1–64 code points, at most 64 UTF-8 bytes, no control, separator or bidi characters); a green run does not prove the real SDK accepts and refuses exactly the same names, and its invalid-name cases use hand-written error codes.
- **The history unit test replaces the scroll observer.**
  `src/__tests__/passkey-wallet-history.test.tsx` replaces `IntersectionObserver`; a green run does not prove a real scroll observer. Its settings-context stub is declared above.
- **`src/__tests__/layout.test.tsx`: replaced shell modules.**
  The file replaces `App` routes, `useNavigation`, `useAppParams`, `isWebComponent`, `isNode`, `InfoBannerComponent`, and `Navigation` (`forwardRef`). A green run does not prove those modules.
- **`src/__tests__/layout-redirect.test.tsx`: replaced shell modules.**
  The file replaces `App` routes, `@dfx.swiss/react`, `useAppHandlingContext`, `useAppParams`, `InfoBannerComponent`, and `Navigation` (`forwardRef`). A green run does not prove those modules.
- **`e2e-stack/specs/cross-cutting.spec.ts`: injected transaction errors.**
  The API-error tests fulfil transaction fetches with HTTP 500, 400 and 403 and with the injected message, and one test answers later API calls with 401. The 401 case accepts a Login control or a path of `/` or `/login` as logged out. A green run does not prove the API returns those statuses or that a real session ends that way.
- **The wallet-client unit test replaces the wallet package and the core HTTP client.**
  `src/__tests__/wallet-client.test.ts` replaces `WalletApiAuth`, `BitcoinSend`, `CredentialCache`, `PasskeyCeremonies`
  and `walletApiBitcoinNetwork` from `@dfx.swiss/wallet` and `DfxHttpClient` and `WalletApi` from `@dfx.swiss/core`. It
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
- **The passkey cache cleanup unit test uses hand-written cache entries and storage stubs.**
  `src/__tests__/passkey-cache-legacy.test.ts` runs against jsdom's `localStorage`, injects a fixed clock, and uses
  hand-written `Storage` objects that throw on read, write or delete. The old-app entry keeps the keys and nesting seen
  on stg.app.dfx.swiss with placeholder values; the "current" entry is a guess at what `@dfx.swiss/wallet` writes
  (credentialId, rpId, state), not a value taken from the SDK. A green run does not prove that the published SDK writes
  entries the cleanup keeps, nor how a real browser behaves when storage is full or blocked.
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
  feature tree. `src/__tests__/layout-wrapper.test.tsx` proves against in-memory hooks that logout,
  another account and login after the wallet opened without an account keep the same open passkey
  and do not call `keys.wipe`. It does not prove the real SDK or a real DFX session.
- **The ungated wallet route unit test replaces the session, the connect form and a page-host object.**
  `src/__tests__/wallet-ungated.test.tsx` runs the real home screen, the real feature tree, the real
  feature-flag hook, the real host check from `src/util/test-network.ts` and the real navigation hook
  inside a `MemoryRouter`. It replaces the service names from `App`, `@dfx.swiss/react` (a signed-out,
  initialised session), `react-i18next`, `@dfx.swiss/react-components`, the connect wrapper (a stub that
  prints the wallet type), the custody-asset list, and the layout, settings, wallet, app-handling,
  app-params and resize hooks. Because the flag hook and the host check read `window.location`, each case
  replaces `window.location` with a copy that only changes `hostname`, `host` and `search`
  (`app.dfx.swiss` for PRD, `stg.app.dfx.swiss` for a test network host). A green run proves that every
  route in `WALLET_ROUTES` (the transaction page with a sample txid) opens the passkey stub on the PRD
  host without `?feature=Passkey`, with an unrelated query and with the flag; that on PRD without the
  flag the home Wallet tile, the DFX Wallet tile of the wallet selection and the passkey login tile stay
  hidden; that the home Wallet tile stays hidden on the STG host without the flag; and that the home tile
  and the selection tile navigate to `/wallet` with the query kept (`?feature=Passkey…`) or with no query
  at all on the STG host, where the passkey stub then opens. It does not prove a real browser address bar,
  a real session, the real passkey form or ceremony, the published SDK, or the menu entry (covered by
  `src/__tests__/navigation.test.tsx` and `src/__tests__/navigation-link.test.tsx`).
- **The layout-wrapper unit test replaces DFX session hooks, the layout shell and key destruction.**
  `src/__tests__/layout-wrapper.test.tsx` replaces `useSessionContext` and `useAuthContext`
  from `@dfx.swiss/react` with in-memory objects, replaces `Layout` with a passthrough and uses
  `jest.fn` for `keys.wipe`. A green run proves that logout, another account and login after the
  wallet opened without an account do not call that stub and keep the same in-memory passkey
  object. It does not prove a real DFX session, the published SDK, the real layout shell or
  destruction of actual key material.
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
  The logo, the home tiles, the wallet card background and the
  bottom picture are loaded from the public image host and pinned in the baseline. A green
  run proves `/wallet` renders the spinner, the idle card (`Log in with your passkey` and
  Log in), the blocked card (`This browser has no passkey support` and Close), the signed-in
  wallet without a lock card, and the home services from those fixtures, and that the address
  stays `/wallet`. It does not
  prove a real browser report, a real session, a real passkey ceremony, a real API, or that
  the image host keeps serving the same bytes.
- **The home Wallet tile visual spec answers the bootstrap itself.**
  `e2e/home-wallet-tile.spec.ts` fulfils geolocation-db with `CH`, the bootstrap GETs with
  fixtures and every `/v2/**` call with 401, so the home toolbox stays signed out. The
  navigation test replaces `window.PublicKeyCredential` with a class that reports passkeys as
  available. The BUY, SELL and SWAP images and the bottom picture load from the public image
  host and are pinned in the baselines. A green run proves that the toolbox shows three tiles
  without `?feature=Passkey`, a fourth tile with alt text `Wallet` and the bundled
  `/images/wallet.jpg` after SWAP with it, and that clicking that tile opens `/wallet`
  with the `feature` parameter kept and the idle passkey card. It does not prove a real API,
  a real session, a real browser passkey report, a passkey ceremony, or that the image host
  keeps serving the same bytes.
- **`src/__tests__/navigation.test.tsx`: replaced menu modules and a rewritten address.**
  The file replaces `@dfx.swiss/react`, `@dfx.swiss/react-components`, `isWebComponent`,
  `SUPPORT_DASHBOARD_ROLES`, `useAppHandlingContext`, `useSettingsContext` (the key is the
  label), `useNavigation` and `NavigationLink` with stubs, and fakes `getBoundingClientRect`.
  The feature-flag hook is the real one; the tests set `?feature=` with
  `window.history.replaceState` because the menu reads `window.location.search`, not the
  `MemoryRouter` entry. A green run proves which entries the menu lists for a role, a custody
  user and the passkey flag — including «Wallet» to `/wallet` with the wallet icon right after
  Swap only with `?feature=Passkey`, and never in the small menu. It does not prove the real
  link component, the real router, the translated labels or the published icons.
- **`src/__tests__/navigation-link.test.tsx`: stubbed link component and app-handling context.**
  The file replaces `DfxIcon` and `StyledLink` from `@dfx.swiss/react-components` and
  `useAppHandlingContext` with stubs, and runs the real `NavigationLink` and `useNavigation`
  inside a `MemoryRouter`. A green run proves that a menu click on `/wallet` keeps the current
  query string (e.g. `?feature=Passkey`) and that an absolute URL only closes the menu. It does
  not prove the published link component, a browser address bar or the `/wallet` screen.
- **The login wallet selection visual spec answers the bootstrap itself and runs on a test host.**
  `e2e/login-wallets.spec.ts` fulfils geolocation-db with `CH`, the bootstrap GETs with fixtures
  and every `/v2/**` call with 401, so `/login/wallet` stays signed out. The navigation test
  replaces `window.PublicKeyCredential` with a class that reports passkeys as available. The suite
  runs on `localhost`, which `src/util/test-network.ts` counts as a test network host. The
  MetaMask and hardware-wallet images and the other wallet tiles load from the public image host
  and are pinned in the baseline. A green run proves that the selection starts with a tile with
  alt text `DFX Wallet` and the bundled `/images/wallet.jpg`, followed by MetaMask • Rabby Wallet
  and Hardware Wallets, shows neither the DFX Bitcoin app nor Alby, and that clicking the tile opens
  `/wallet` with the `feature` parameter kept and the idle passkey card. It does not prove the PRD
  rule (no tile without `?feature=Passkey` on a production host; the unit test
  `src/__tests__/wallet-ungated.test.tsx` covers it with a replaced page host), a real API, a real session, a
  real browser passkey report, a passkey ceremony, or that the image host keeps serving the same
  bytes.
- **The full-stack wallet selection case runs on the stack hostname.**
  In `e2e-stack/specs/auth.spec.ts`, `/login/wallet` opens on the stack frontend host (default
  `frontend`), which is not a test network host, so the DFX Wallet tile follows the PRD rule
  there: absent without `?feature=Passkey`, present with it. A green run proves that rule on that
  hostname, that neither the DFX Bitcoin app nor Alby is offered, and that the tile opens `/wallet`
  with `feature` kept. It does not prove the DEV/STG hosts, which only the unit test with a
  replaced `isTestNetwork` covers, or a passkey ceremony behind `/wallet`.
- **`src/__tests__/wallet-entry.test.tsx`: link tile.**
  The Wallet link tile is a literal in the mocked page tree and `navigate` is a `jest.fn`; a
  green run proves only that a tile with `link` calls `navigate` with that route, carries its
  title as alt text, and is hidden on its own route. It does not prove the real router or the
  real feature tree (`src/__tests__/feature-tree.test.tsx` checks the real tree entry and its
  flag gate).
- **The sitemap visual spec answers the bootstrap itself and plants an admin token.**
  `e2e/sitemap.spec.ts` fulfils geolocation-db, the bootstrap GETs and `/v2/**`, and stores
  a synthetic Admin JWT. The shell may load pictures from the public image host. A green
  run proves the sitemap renders the Passkey login (`/wallet`) link from that fixture. It
  does not prove a real admin session, a real API, or that the image host keeps serving the
  same bytes.
- **The connect-screen unit test replaces every wallet tile.**
  `src/__tests__/connect-wrapper.test.tsx` replaces `@dfx.swiss/react` and each connect tile, including
  the passkey tile, with a stub. A green run proves the wrapper renders the stub named by the wallet
  type. It does not prove the real tiles or a real session.
- **The wallet-context unit test replaces the SDK hooks.**
  `src/__tests__/wallet.context.test.tsx` replaces `@dfx.swiss/react` auth, session and user hooks with
  in-memory stubs. A green run proves the context calls those stubs for login, logout and storage.
  It does not prove a real login or the published SDK.
- **The feature-tree unit tests replace the flag hook and the SDK enum.**
  `src/__tests__/feature-tree.test.tsx` and `src/__tests__/feature-tree-passkey.test.tsx` replace
  `@dfx.swiss/react`, and the first file also replaces the feature-flag hook and `isTestNetwork` from
  `src/util/test-network.ts`. A green run proves the passkey nodes follow the stubbed flag, and that the
  DFX Wallet tile of the wallet selection also shows when the stubbed host check reports a test network.
  It does not prove the real flag service, the real page host or the published SDK; the real flag hook and
  host check against a replaced `window.location` run in `src/__tests__/wallet-ungated.test.tsx`.
- **The install-hint unit test replaces device detection and the component library.**
  `src/__tests__/install-hint.test.tsx` replaces `react-device-detect`, `@dfx.swiss/react` and
  `@dfx.swiss/react-components`. A green run proves the hint branch follows the stubbed device flags.
  It does not prove a real browser or the published components.
- **The entry unit test replaces the font package.**
  `src/__tests__/index.test.ts` replaces `@fontsource-variable/inter` with an empty module.
  A green run proves the entry imports that module before startup. It does not prove a browser loads
  the font file.
- **The KYC wallet-mismatch visual spec answers the user endpoint itself.**
  `e2e/kyc-wallet-mismatch.spec.ts` fulfils the user routes with a built user and the placeholder
  address `0x1111111111111111111111111111111111111111`, and does not call a live API. A green run
  proves the mismatch hint renders for that fixture. It does not prove that the hint comes from a
  real session or a real API response.
- **The account screen coverage test replaces the SDK and the component library.**
  `src/__tests__/account-screen-coverage.test.tsx` replaces the user, auth, session, API and
  transaction hooks with in-memory stubs, and replaces the styled components with passthrough
  markup. A green run proves those stubs exercise the profile, address, referral and PDF branches.
  It does not prove a live user, a live transaction list, a real address switch, or that the
  production components render.
- **The order form coverage test replaces the order hook and the SDK.**
  `src/__tests__/order-interface.test.tsx` supplies a hand-built order state and replaces the SDK
  enums, the order hook, the debounce hook and the payment-info component. A green run proves the
  form follows that stub, including which address label it shows. It does not prove a live quote,
  a live balance lookup, or a real payment-info request.

## Known gaps

All four points below concern the full-stack harness.

- **No layer here verifies a payment end to end.** The harness sets an explicit
  `DISABLED_PROCESSES` list in `e2e-stack/env/api.env` and leaves `PasskeyRegistration` off that
  list on purpose, so the loc ceremony can register. The listed jobs do not run, and transaction
  states are inserted with SQL instead. What is verified is the synchronous path: interaction,
  HTTP, validation, authorisation, persistence, display. A green run does not prove that every
  process is off, and it does not prove that a process added later and left off the list stays
  off. A cron without a `process` field is not covered by that list and keeps running — see the
  companion document in `DFXswiss/backend`.
- **The harness does not exercise the migration chain.** It builds the schema from the entities,
  because one migration requires a seed row that does not exist at migration time on a fresh
  database. Migrations are covered in `DFXswiss/backend` instead.
- **The harness lives in the wrong repository.** It tests the API as much as this frontend, and
  `DFXswiss/backend` has to check this repository out to obtain it. See the target below.
- **The suite is serialised.** All specs share one database and one API instance — `e2e-stack/compose.yml`
  declares a single `db` and a single `api` service — with no per-test isolation, so it runs on a single
  worker with retries disabled (`workers: 1` and `retries: 0` in `e2e-stack/playwright.config.ts`, whose
  comment states the reason): a retry would mask exactly the order-dependent failure this arrangement
  produces. It bounds how far the suite can grow.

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
