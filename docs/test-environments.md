# Test environments: ci, dev, stg, prd

The full-stack tests under `e2e-stack/` can run in four places. This document says why, which tests may run where and
what is planned. The technical reference is `e2e-stack/README.md`, section "Where a test runs: ci, dev, stg, prd".

**Exists:** `e2e-stack/test-environments.json`, the list of allowed requests `e2e-stack/allowed-requests.json`, the
run mode `e2e-stack/playwright.environments.config.ts` with its request guard and log, the three first tests, the
shared tests of the DFX Web Wallet below, the reading tests of [prd](#tests-on-prd), and those of the signed-in
[test customer](#the-dedicated-test-customer) on dev and prd, which run once its key is set.
Which spec file runs where is only in `e2e-stack/test-environments.json`.

## Purpose

- The **test stack** (`ci`) shows whether the code is right: the real services with synthetic data, on every change.
- A **run against a running system** (`dev`, `stg`, `prd`) shows whether that system works right now, as a visitor
  sees it.

## Principle

Every test exists once. `e2e-stack/test-environments.json` has one line per spec file with an explicit `true` or
`false` for each place, like the feature switches:

```
"new-case.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false },
```

`ci` is the test stack in Docker, run outside the CI by the full-stack runs; `dev`, `stg` and `prd` are the running
development, staging and production systems. The light check requires a line for every spec file and names the line
to add. A run treats a spec file without its line as `ci` only (never dev, stg or prd) and prints a notice naming it.
A line without its file, a missing or unknown value, a duplicate line or lines out of order stop every run and name
the line to fix.

## Start values

Every spec file starts with `ci` true and `dev`, `stg` and `prd` false. Switching a test on for dev, stg or prd is one
reviewed line in `test-environments.json`, ordered by the owner.

## When a test may run on dev, stg or prd

Only when every answer is yes:

1. It only reads.
2. It needs no customer data and no database. The dedicated test customer's own data is allowed.
3. It triggers nothing: no mail, no payment, no compliance check, no stored change on the server.
4. It is fast and stable.

One "no" keeps it off. Registration, KYC, buys and sells stay in the test stack. The exceptions are, on dev only, the
passkey wallet with the functions of the DFX Web Wallet, the key pair login and the company sign-in, and, on dev and prd,
the sign-in of [the dedicated test customer](#the-dedicated-test-customer), all below. What holds on prd on top:
[Tests on prd](#tests-on-prd).

## What counts as live coverage of an endpoint

An endpoint may move from the DFX API to front-api only when a live test checks its use around the clock on dev and
prd. A live test counts as coverage of an endpoint when it checks all of this:

1. **A real flow of the app.** The test opens a page as a person does, and the request it checks is the one the app
   itself sends there, to the API of the environment and answered by it directly. A request the test sends itself, a
   mock, a rerouted request, an answer of another origin and one behind a redirect do not count.
2. **The status** of that answer.
3. **The content:** a filled list or object with the fields the app uses, and at least one entry that must be there. An
   HTTP 503 or an empty list of this endpoint alone turns the test red.
4. **What the app does with it:** the page shows the answer, or behaves by it. A test that checks the answer alone is no
   full coverage. Where no page shows a list to a visitor without a session, the signed-in [test
   customer](#the-dedicated-test-customer) checks the display, and the endpoint counts only where both tests hold.
5. **After the endpoint moved, the header** `x-front-api`: `hit` from front-api's cache, `db` from its database. An
   answer without it came from the DFX API. Before the move the test must not demand it.

An opened page or a redirect alone is no coverage: the app starts and leads to the login also while one of these
answers is missing.

The checks of such a test are functions of a module in `e2e-stack/specs/fixtures/`, and a ci-only spec proves on the
same functions that a 503 and an answer without content fail them: `master-data-proof.spec.ts` for
`shared/master-data.spec.ts` (`fixtures/master-data.ts`) and `test-customer-proof.spec.ts` for
`shared/test-customer.spec.ts` (`fixtures/test-customer.ts`). For a list that is never empty an empty one must fail too,
and the display of the currencies and the assets is proven to fail on its own. For the assets both checks also demand
that the app's request carries `includePrivate=true`, and a request without it must fail. That an answer of another
origin or behind a redirect fails both checks is proven against the local stand-in (`environment-run.spec.ts`). Only the
ci-only spec may change an answer or a request.

### Endpoints and their live tests

"Answer checked" is points 1, 2, 3 and 5, "display checked" is point 4. `master-data` and `test-customer` are
`shared/master-data.spec.ts`, without a session, and `shared/test-customer.spec.ts`, signed in.

| Endpoint                                            | Answered by, without a session           | Answer checked, dev and prd              | Display checked                                                                                            | Full coverage on dev | Full coverage on prd |
| --------------------------------------------------- | ---------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------- | -------------------- |
| `GET /v1/language`                                  | front-api                                | yes, with header (`master-data`)         | yes, dev and prd: a link with `lang=de` opens the login in German (`master-data`)                          | yes                  | yes                  |
| `GET /v1/country`                                   | front-api                                | yes, with header (`master-data`)         | yes, dev and prd: the ticket form takes a Swiss IBAN and refuses one of an unknown country (`master-data`) | yes                  | yes                  |
| `GET /v1/fiat`                                      | front-api                                | yes, with header (`master-data`)         | signed in only, once the key is set: the currency selection of `/buy` (`test-customer`)                    | once its key is set  | once its key is set  |
| `GET /v1/asset?includePrivate=true`                 | the DFX API, forwarded: no header        | yes (`master-data`)                      | signed in only, once the key is set: the asset selection of `/buy` (`test-customer`)                       | once its key is set  | once its key is set  |
| `GET /version`                                      | front-api (`x-front-api: local`)         | yes (`shared/front-api-version.spec.ts`) | the page of front-api itself, no page of the app                                                           | yes                  | yes                  |
| `GET /v1/asset` without `includePrivate=true`       | front-api                                | no: no page sends it without a session   | no                                                                                                         | no                   | no                   |
| `GET /v1/setting/infoBanner`                        | the DFX API, forwarded: no header        | yes, a banner or nothing (`master-data`) | yes, dev and prd: a support page shows the banner's text exactly when the answer has one (`master-data`)   | in part              | in part              |
| `GET /v1/statistic`, `GET /v1/coin`, `GET /v1/bank` | front-api (`/v1/coin`: 503 `not served`) | no: the app does not call them           | no                                                                                                         | no                   | no                   |

The key is `E2E_TEST_CUSTOMER_KEY_DEV` on dev and `E2E_TEST_CUSTOMER_KEY_PRD` on prd. While it is unset,
`test-customer` is skipped there, and `GET /v1/fiat` and `GET /v1/asset` have their answers checked and nothing more:
no full coverage.

What each display check proves:

- **Languages.** Without a session no page lists the languages; the login follows the list, because the app shows a page
  in a language only when the list offers it. With a 503 or an empty list the German login does not appear. The list as a
  selection is on `/settings`, where `test-customer` compares it with the answer as well.
- **Countries.** No page lists the countries without a session, and none that the test customer can open without a write:
  the selections of countries stand in KYC steps, refunds and the forms of payment links. The ticket form follows the
  list: it takes an IBAN only from a country that is open for KYC. With a 503 or an empty list it refuses the Swiss IBAN.
- **Currencies and assets.** `/buy` is opened signed in with `amount-in=0&blockchain=Ethereum`. Its currency selection
  must show exactly the sellable currencies of the answer the page received, its asset selection exactly the public,
  buyable assets of that blockchain that are not only announced: the page's own rule (`src/screens/buy.screen.tsx`). A 503,
  an empty list or a missing entry fails the test.
- **Info banner.** The app loads it at every start and shows it on the support pages only. The DFX API answers 200 both
  times: the object `{ id, de, en, fr, it }` while a banner is set or on a bank holiday, and no body at all otherwise.
  The test opens the ticket form of a quote link in English and demands the status, one of these two forms and nothing
  else (a list, `null`, a text, a banner without its `id` or one of its four texts fail), and that the page shows the
  English text of the banner, or no banner where the answer has none. It is "in part", because an empty answer is a
  correct one: a banner wrongly missing is not noticed. On 2027-01-02, a bank holiday, dev answered a banner and the
  page showed it.
- **Which answer is shown.** The signed-in app asks for the currencies, the languages and the countries with an
  `Authorization` header, and for the assets with `includePrivate=true`. front-api forwards all four, so the signed-in
  checks prove that the app shows the lists of a forwarded answer. The answer front-api gives itself, with its header, is
  checked without a session only. No test sees both in one page, because no page shows the currencies without a session.

The signed-in reads, all by `shared/test-customer.spec.ts` as [the dedicated test
customer](#the-dedicated-test-customer). The DFX API answers every one of them today, so the test demands no
`x-front-api`: front-api forwards each request with an `Authorization` header, and it does not serve `GET /v2/kyc`, which
carries the header `x-kyc-code` instead. This is the ground for moving such an endpoint later, and only a "yes" is: "in
part" misses a point of the list above and is no proof for a move. "Yes" holds once the customer's key is set; until then
the tests are skipped and cover nothing.

| Endpoint                                                   | What the test checks                                                                                                            | dev     | prd     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| `GET /v2/user`                                             | the account is the customer's own; `/account` shows its address and volume, `/settings` and `/buy` its currency                 | yes     | yes     |
| `GET /v1/transaction/detail`, `/v1/transaction/unassigned` | `/tx` lists the answered transactions by month, or says that there are none; the customer has none, so an empty list passes     | in part | in part |
| `GET /v2/kyc`                                              | `/kyc` and `/account` show the answered level and limit and the button the steps lead to                                        | yes     | yes     |
| `GET /v1/country`                                          | sent with the customer's session on `/settings`; status and a filled list with Switzerland open for KYC; no display signed in   | in part | in part |
| `GET /v1/bankAccount`                                      | `/settings` says that there is no bank account exactly when the answer has none; the customer has none, so an empty list passes | in part | in part |
| `GET /v2/user/ref`                                         | status and numbers on `/account`; the page shows them only for an account with a referral code                                  | in part | in part |
| `GET /v2/user/profile`                                     | status and form on `/account`; the profile of an account without personal data is empty, so no content can be demanded          | in part | in part |
| `GET /v1/balance/pdf/blockchains`                          | status and a filled list of names on `/account`; the page uses it only for the PDF                                              | in part | in part |
| `GET /v1/buy/personalIban`                                 | status and a list on `/buy`, each entry with its fields; the test customer has none to show                                     | in part | in part |
| `GET /v1/mailPreference`                                   | status and value on `/settings`, by the switch `optionalMails` ([Tests on prd](#tests-on-prd))                                  | in part | in part |
| `GET /v1/auth/signMessage`, `POST /v1/auth/signIn`         | the test sends them itself to sign in, so this is no coverage of the app's login                                                | no      | no      |

In the test stack front-api answers languages and countries from its database (`db`) and the currencies from its cache
(`hit`); on dev, stg and prd it answered all three from its cache on 2026-12-31. The test takes both values everywhere
and refuses an answer without the header.

### Remaining gaps

- **Currencies and assets while the customer's key is unset.** Without a session no page shows them: Buy, Sell, Swap and
  the settings lead to the login, and a payment link needs a pending payment. So on dev and on prd their display is
  checked only once the key of that environment is set; until then only the answer is.
- **An empty list in place of a filled one.** No transaction, no bank account and no personal IBAN is a correct answer
  for the test customer, which is to have none. So a list wrongly empty is not noticed there, and these endpoints are
  covered in part only; a 503 and an answer that is no list are noticed.
- **Signed-in pages no live test opens.** `/sell`, `/swap`, `/profile`, `/contact`, `/tx/:id` and the buy form with an
  amount: opening them stores or starts something ([The dedicated test customer](#the-dedicated-test-customer)).
- **What the signed-in pages send while the customer's key is unset.** Until the first run with a key nobody sees whether
  a signed-in page sends a read that is missing from the list of prd. The guard would block it and turn the run red, never
  falsely green; the list then needs that read.
- **`GET /v1/asset` as front-api answers it.** The app always asks for the full list with `includePrivate=true`
  (`src/App.tsx`), which front-api forwards. Only the retry of the wallet's purchase form asks without the private
  assets (`wallet-buy-quote.hook.ts`), after a failure of the first list.
- **`GET /v1/setting/infoBanner`.** The app loads it at every start, but an empty answer is a valid one: no banner. So
  the test demands a banner with its texts or the empty answer, and the page that belongs to it, and cannot notice a
  banner that is wrongly missing. Of the paths below `/v1/setting`, the app calls only this one.
- **The countries, signed in.** Signed in, the countries are used only in forms that lead to a write: a new bank
  account, the KYC steps, a refund. So the signed-in test checks that the request carries the session, its status and
  its list, and not what a page does with it; that is checked without a session, with the same code of the app.
- **A browser's own preflight on dev, stg and prd.** No page test sees one there, and the preflight tests send theirs
  from the test process. Only the test stack lets the browser's own one out, for four reads
  ([The preflight of a list](#the-preflight-of-a-list)).
- **`GET /v1/statistic` and `GET /v1/coin`.** Neither the app nor a DFX package it uses calls them
  (`@dfx.swiss/react`, `@dfx.swiss/core`, `@dfx.swiss/react-components`, `@dfx.swiss/wallet`).
- **`GET /v1/bank`.** `@dfx.swiss/react` has a function for it (`useBank().getBanks`), which the app never calls. The
  app uses only `PUT /v1/bank/receiveIban` of the same hook, the check of a receiver IBAN in the ticket form.

### The preflight of a list

The app sends `Authorization` (empty without a session) and `Content-Type: application/json` with every GET
(`buildInit` of the API hook of `@dfx.swiss/react`). Neither is a CORS-safelisted header, so a browser sends a preflight
before each of these GETs: an `OPTIONS` request to the same address that asks whether the origin of the app may send
that method and those headers. Only after an answer that allows them does it send the GET. A wrong answer to the
preflight breaks the app for every visitor, whatever the GET would have answered.

**Why no page test sees it.** The request log of a run holds no `OPTIONS` of a page, and not because none is needed.
Every page of a run is behind the route of the request guard, and while a route is set Playwright answers each preflight
of Chromium itself, with a 204 that allows everything, and hands it to no route and no request event (`playwright-core`
1.56.0, the version `e2e-stack/package.json` pins: `lib/server/chromium/crNetworkManager.js`, where a request that is
an intercepted `OPTIONS` preflight is fulfilled at once; the API documentation in its `types.d.ts` does not mention
preflights). Measured on dev on 2027-01-02 with that version and the Chromium build it installs (141.0.7390.37), on the
ticket form of a quote link, with the DevTools protocol beside Playwright's own events:

| Page                    | Preflights in the browser's network log                                       | `request` events for `OPTIONS` | `OPTIONS` seen by the route |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------ | --------------------------- |
| without a route         | 7, one per GET of the app, with the API's answer: 204 and its CORS headers    | 0                              | no route                    |
| with a route for `**/*` | 7, each a 204 without a header of the API and without sent headers of its own | 0                              | 0 of 7 requests, all GET    |

So in a run the real preflight never leaves the browser, and a page test stays green while the API refuses it.

**How the preflight tests see it.** `shared/preflight.spec.ts` sends the preflight itself, with the `request` fixture of
the test: the guard checks it against the list like every request and logs it as a line of its own (`OPTIONS`, with
status and time). It goes to the API of the run, directly, without a redirect, with the headers Chromium sent on dev
on 2027-01-02 without a route (read over the DevTools protocol): `Origin` of the app, `Referer`,
`Access-Control-Request-Method: GET`, `Access-Control-Request-Headers: authorization,content-type`, `Accept: */*`,
`Sec-Fetch-Dest: empty`, `Sec-Fetch-Mode: cors`, `Sec-Fetch-Site: same-site`. Each test demands what a browser demands
before it sends the GET, and that the answer names GET:

- a status of 200 to 299;
- `Access-Control-Allow-Origin` is `*` or the origin of the app;
- `Access-Control-Allow-Headers` names `authorization` and `content-type` (`*` stands for `content-type`, never for
  `authorization`);
- `Access-Control-Allow-Methods` names `GET` or `*`.

`preflight.unit.spec.ts` (light checks) proves on the same check that a 503, a redirect and an answer with one of these
faults fail it. This is the one check that is a request the test sends itself, against point 1 above, because the real
one cannot be seen; it is no coverage of a GET, which `master-data` and `test-customer` check in the app. Not proven: a
difference between this request and a browser's own that no header shows.

**The browser's own preflight, in the test stack only.** `master-data-browser-preflight.spec.ts` opens the pages of the
languages, the countries, the currencies and the info banner in a browser context without any route, so Chromium's
preflight leaves the browser and reaches the API of the stack, which is another origin than the app there. Each case
demands the data on the page with the checks of `master-data`, and reads the browser's network log over the DevTools
protocol, which reports and intercepts nothing: the preflight of the app's GET left the browser from the origin of the
app, was answered over a connection to the API with the four demands above, and the GET was answered 200 after it. A
control case opens the same page behind a route and demands that its preflight never left the browser and that the
check fails on it. `browser-preflight.unit.spec.ts` (light checks) proves on recorded logs that each demand fails on
its own. It is ci only, because on dev, stg and prd every browser context is behind the request guard, which is a route
and refuses a DevTools protocol session. Without a route nothing answers a host outside the stack for these pages; such
a request cannot leave, because the browser's container is on the stack's internal network alone. Not covered this
way: the assets, every signed-in read, and the API of a running system.

| Preflight of                                | Covered | Why                                                                                 |
| ------------------------------------------- | ------- | ----------------------------------------------------------------------------------- |
| `GET /v1/language`                          | yes     | the app asks at every start                                                         |
| `GET /v1/country`                           | yes     | the app asks at every start                                                         |
| `GET /v1/fiat`                              | yes     | the app asks at every start                                                         |
| `GET /v1/asset?includePrivate=true`         | yes     | the app asks at every start, with this query, so the preflight goes to this address |
| `GET /v1/setting/infoBanner`                | yes     | the app asks at every start                                                         |
| `GET /v1/asset` without the query           | no      | the app sends it only in the retry of the wallet's purchase form                    |
| `GET /v1/statistic`, `/v1/coin`, `/v1/bank` | no      | the app does not call them                                                          |
| `GET /version`, `GET /`                     | no      | opened as a page, which needs no preflight                                          |

On 2027-01-02 the DFX API answered all five on dev, forwarded by front-api: 204, `access-control-allow-origin: *`,
`access-control-allow-headers: authorization,content-type`, `access-control-allow-methods:
GET,HEAD,PUT,PATCH,POST,DELETE`, no `x-front-api`.

`OPTIONS` counts as a read on every list (`REAL_ENVIRONMENT_METHODS`): it asks what is allowed and the API answers it
before a request reaches a controller. The lists of dev and prd name it for exactly these five paths, and
`specs/test-environments.unit.spec.ts` pins that set.

### Who answers, and the one step that demands it

Some answers come from the DFX API today and may come from front-api later. Their checks do not demand the header
`x-front-api` today and do not refuse it either. The reason: the app and front-api are deployed on their own. A check
that demanded today's origin (no header) would turn red the moment front-api starts to answer, and a check that
demanded tomorrow's would be red until then; either way the 24 hours of green a move needs would start anew for a
change that is correct. Every other demand of these checks (status, content, display, the CORS headers) holds before
and after, so nothing is loosened. Once front-api answers, one step makes the check demand the header, and from then on
an answer without it is red:

| Check                                            | The one step                                                                             | Then demanded |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------- |
| preflight of a list (`shared/preflight.spec.ts`) | `frontApi: true` in the path's line of `PREFLIGHTS` (`fixtures/preflight.ts`)            | `local`       |
| a browser's own preflight, test stack only       | `frontApi: true` in the read's line of `READS` (`master-data-browser-preflight.spec.ts`) | `local`       |
| info banner (`master-data`)                      | `INFO_BANNER_FROM_FRONT_API = true` (`fixtures/master-data.ts`)                          | `hit` or `db` |
| signed-in `GET /v1/fiat` (`test-customer`)       | `'/v1/fiat': true` in `SIGNED_IN_FROM_FRONT_API` (`fixtures/test-customer.ts`)           | `hit` or `db` |
| signed-in `GET /v1/country` (`test-customer`)    | `'/v1/country': true` in `SIGNED_IN_FROM_FRONT_API`                                      | `hit` or `db` |
| signed-in `GET /v1/language` (`test-customer`)   | `'/v1/language': true` in `SIGNED_IN_FROM_FRONT_API`                                     | `hit` or `db` |

Until that step each preflight test records who answered as the annotation `answered-by` of the test. The step is taken
in the change that follows the move, after the environment shows the header; `local` is the value front-api gives an
answer it builds without its cache or database, and the step's change corrects it if front-api chooses another.

## Tests on prd

- A shared test that only reads may be `true` for prd, after the four criteria above, a check of each of its requests
  against the prd list, and of its behaviour with the switches of `src/config/features/prd.json`.
- prd has one dedicated DFX test customer. Live tests may sign it in and read its own data
  ([The dedicated test customer](#the-dedicated-test-customer)).
- That sign-in is the one write on prd, and only the test itself may send it, once per run; a page never sends a write
  there. Nothing else is stored or triggered there: no buy, sell, swap or payment, no KYC
  submission, no mail, no support ticket and no other stored change.
- The prd list names each read by its exact path; only the app's own static files and its pictures have a `/*`.
- A run stays below 200 s, so that it fits the pace of the live check: on dev that starts a run every 5 minutes, and prd
  is to follow at the same pace ([Planned, not built](#planned-not-built)). On dev, stg and prd Playwright stops a run
  that reaches 200 s (`globalTimeout` of `e2e-stack/playwright.environments.config.ts`, `RUN_LIMIT_MS`), besides the
  60 s of each test. The run then fails with the result `timedout`, and its first problem names the limit, the test it
  stopped and the tests that never started. The stopped test still cleans up and writes its request log, for which the
  run waits at most 60 s more (`STOPPED_TEST_MS`), so it is over before the next one starts.
- Two runs against one environment overlap when one starts before the other ended: a run started by hand or on another
  machine beside the live check. Neither waits for the other nor is refused, because a run that is late or red for that
  says nothing about the environment. Each run has an output directory of its own,
  `e2e-stack/environment-results/<environment>/<run ID>/`, so none deletes the evidence, the temporary files or the
  wallet marker of another one. A run removes at its start the directories of runs that started more than an hour ago.
  What two runs at once share is the environment itself: each signs the test customer in once, and on dev each that
  starts in an even 5-minute slot registers a wallet, which counts towards wallet-api's limit per address.

Every shared file was checked on its own, in both positions of the switch it follows. The run reads the position from
`src/config/features/prd.json`, so switching stays one line there and changes no test, list or document. These files run
on prd, and none is skipped there but `test-customer`, while its key is not set:

- **No switch:** `account-signed-out`, `buy-signed-out`, `email-links`, `front-api-version`, `master-data`,
  `point-of-sale`, `preflight`, `sell-signed-out`, `start-page`, `swap-signed-out`.
- **`rootLoginRedirect`:** `app-start` (`/`), `bank-transfer` (the staff pages), `buy-payment-result` (a result without a
  payment), `invoices` and `stickers` (Back), `login` (the way back to `/`), `payment-link-pages` (a link without its
  details). On, each must lead to the login; off, to `/`, the home screen.
- **`agentWalletLogin`:** `key-pair-login`. On, the tile opens the page, Back leads to the login, and the form shows
  exactly when the DFX API offers this login; off, neither tile nor form may exist.
- **`walletEntryPoints`:** `sell-wallet-partners`. On, the Bitcoin-only partner must show the DFX Wallet and the hardware
  wallets; off, the hardware wallets alone.
- **`optionalMails`:** `test-customer`. On, `/settings` reads the mail preference, whose status and value are checked;
  off, it must not ask for it.

These stay `false` for prd:

| Shared file                | Why                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `key-pair-new-customer`    | opens a new DFX account in every run                                                                                      |
| `wallet-partner-dashboard` | the company sign-in is a `POST` and stores an `ip_log` row; the challenge it needs is kept in the API's memory            |
| `wallet-signed-out`        | `/wallet` opens the passkey prompt by itself, whose `POST /v1/wallet/authenticate/begin` stores a challenge at wallet-api |
| `wallet-account`           | registers a wallet and signs it in at DFX, which creates an account                                                       |
| `wallet-desk`              | registers a wallet                                                                                                        |
| `wallet-receive`           | registers a wallet                                                                                                        |
| `wallet-security`          | registers a wallet                                                                                                        |
| `wallet-send`              | registers a wallet and sends `POST /v1/wallet/destination`                                                                |
| `wallet-settings`          | registers a wallet and stores its settings and a diagnostic                                                               |
| `wallet-unlock`            | registers a wallet, ends its session and stores a new one                                                                 |
| `wallet-z-sell`            | registers a wallet and signs it in at DFX, which creates an account                                                       |
| `wallet-z-total`           | registers a wallet                                                                                                        |

## The passkey wallet on dev

Owner decision of 2026-12-27: the live check on dev walks the sale of the DFX Web Wallet with a fresh passkey wallet,
so no person has to test it by hand. `shared/wallet-z-sell.spec.ts` does it. Since the owner order of 2026-12-28 the
wallet is the run's one wallet of the fixture `runWallet`, which every test of the area Wallet shares
([The DFX Web Wallet on dev](#the-dfx-web-wallet-on-dev)). The sale is the one tile of that wallet that also depends
on the DFX sign-in and on the sale's own code, so its file sorts after every other file of the run's wallet but the
total balance (`wallet-z-total.spec.ts`, which also depends on wallet-api's prices and comes last): a failed sale ends
Playwright's worker and the wallet with it, and takes only that last check along. Where the sale page
shows a failure state instead of the form, the test fails at once and names the state with the failed answers, failed
loads and console errors of the page since Send.

- It breaks criteria 1 to 3 on purpose, on dev only: a run creates at most one new wallet at wallet-api and, with the
  wallet's sign-in, a new DFX account. It adds no bank account, asks for no offer and sends nothing; no mail, no KYC
  and no payment follows.
- The list of dev in `e2e-stack/allowed-requests.json` may therefore name writes (`WRITING_ENVIRONMENTS` in
  `e2e-stack/specs/fixtures/test-environments.ts`). Each write is an entry of its own whose reason starts with the
  test and says `a write (owner decision of 2026-12-27, dev only)`, or for a write of the wallet functions
  `a write (owner order of 2026-12-28, dev only)`. None of these writes may stand on the lists of stg and prd: stg
  takes reads only, prd besides them only the sign-in of the test customer, and loading the lists refuses every other
  write there.
- A write names its exact path, never all of `/v1/wallet/*`: the dev list holds for every spec switched on for dev, so
  it allows only what these tests send. Everything else of wallet-api that writes - submitting, preparing or speeding
  up a transaction, blocking a passkey, storing words, keys or addresses of another wallet - stays blocked before it
  leaves. `specs/test-environments.unit.spec.ts` pins the whole set of writes; a new one is a decision of the owner and
  a change of that test.
- The test enters the sale as a customer does (Send, then "To bank"; in the glass design "Send or sell", then Sell, or
  by the address `/wallet/sell` where the welcome view stands in place of the actions), and needs the switches `walletTradePages` and
  `walletSellFlow`. Where one is off it is skipped, so a run never reports a sale it did not check as passed.
- The passkey comes from the fixture `runWallet` of `e2e-stack/specs/fixtures/environment.ts`, whose page has a
  Chromium virtual passkey device that answers every passkey prompt by itself (the fixture `virtualPasskey` gives one
  to a page of its own). The spec gets no DevTools session.
- It stays `false` for stg and prd: a run would store a wallet and an account there. On prd that is customer-like data
  on the production system, which criteria 2 and 3 forbid.
- It runs in `ci` as well. A passkey belongs to its relying party, so the test opens the wallet at
  `runEnvironment().passkeyAppUrl`: the app itself on dev, and in the test stack `http://localhost:3001`, the only
  address whose passkeys the stack's wallet-api takes (`specs/global.setup.ts` forwards it to the stack's app). The
  sale with a balance and a bank account stays in the ci-only passkey specs.

## The DFX Web Wallet on dev

Owner order of 2026-12-28: every function
of the DFX Web Wallet at `/wallet` on dev is checked by the live check, one tile per function, in the area Wallet of
`e2e-stack/live-topics.json`. The files are `shared/wallet-*.spec.ts`, `true` for ci and dev, `false` for stg and prd.

- A run registers at most one wallet: the fixture `runWallet` of `e2e-stack/specs/fixtures/environment.ts` opens it
  once and every test of the area shares its page, which starts and ends at the desk. wallet-api takes 10 registrations
  per address and hour; the fixture creates the wallet only in a run that starts in an even 5-minute slot, so at most
  seven in any 60 minutes (start delays included; six per clock hour), and skips the tests of the other runs, naming
  the budget.
  Only `shared/wallet-signed-out.spec.ts` opens a page of its own, without registering. How the fixture keeps the
  wallet, restores the desk before each test and skips the rest once the wallet is lost:
  [`e2e-stack/README.md`, "The run's wallet (`runWallet`)"](../e2e-stack/README.md#the-runs-wallet-runwallet), with
  its rules in `e2e-stack/specs/fixtures/run-wallet.ts` and `e2e-stack/specs/environment-checks/run-wallet.check.ts`.
- A test never opens a page of the wallet again (each opening is a passkey sign-in), reloads it at most, and needs no
  fixed wait: the whole run stays below its 200 s. One exception: after Sign out, `shared/wallet-unlock.spec.ts` waits
  1.5 s once every logout it saw was answered, because the app sends the logout twice and the second can leave after
  the first answer (the test takes every answer: at least one 2xx, a repeat only as 401 `SessionInvalid`).
- What a test changes it changes back in the same test. A step that cannot be undone is walked up to its confirmation
  and cancelled there. Nothing moves value, sends a mail, starts KYC, pays or opens a support ticket.
- A tile whose page is switched off is skipped with `featureSwitch()`; what wallet-api offers is read from its answer.
- In the glass design the app greets the new wallet with its welcome view only where wallet-api can know that it is
  empty, so only where its sync service syncs the wallet's Bitcoin chain. wallet-api of dev held no Bitcoin chain on
  2026-12-30 (`GET /v1/wallet/esplora/Bitcoin/blocks/tip/height` answered 503 `ChainNotSynced`): every new wallet there
  keeps the normal desk. The files that check the desk or start from it (`wallet-desk`, `wallet-receive`,
  `wallet-send`, `wallet-unlock`, `wallet-z-sell`, `wallet-z-total`) ask for that answer first and then demand the one
  desk that belongs to it (`newWalletDesk` of `e2e-stack/specs/fixtures/run-wallet-desk.ts`): the welcome view where the chain is synced, else
  the actions, the total and the history. Once dev syncs the chain, they demand the welcome view by themselves.

The writes of the wallet functions on the dev list, each `a write (owner order of 2026-12-28, dev only)` where the table
names no other decision:

| Write                                   | Test                      | Why                                                                                                 |
| --------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------- |
| `POST /v1/wallet/settings`              | `wallet-settings.spec.ts` | the display currency and expert mode, set and reset                                                 |
| `POST /v1/wallet/diagnostics`           | `wallet-settings.spec.ts` | "Record diagnostic" stores one diagnostic of the wallet                                             |
| `POST /v1/wallet/destination`           | `wallet-send.spec.ts`     | Send checks the wallet's own address as destination                                                 |
| `POST /v1/wallet/logout`                | `wallet-unlock.spec.ts`   | "Sign out" ends the wallet's session                                                                |
| `POST /v1/wallet/authenticate/finish`   | `wallet-unlock.spec.ts`   | "Log in" opens the wallet again with its passkey                                                    |
| `POST /v1/wallet/ultra/Bitcoin/account` | `wallet-security.spec.ts` | DFX Ultra asks for the multisig wallets of the wallet; it only reads (owner decision of 2026-12-29) |

The reads `GET /v2/user/ref` (Recommendations) and `GET /v1/support/issue` (Support) were added as well. Every other
write of wallet-api and the DFX API stays blocked; `specs/test-environments.unit.spec.ts` pins the set and names
examples that must stay blocked (revoking a passkey, imported seeds, xpubs, addresses, private keys, the order of a
bank purchase, a support ticket, a mail, KYC and the app's error report).

### Inventory

"ci" names the main ci-only specs that check the function in the test stack today, not all of them; "dev" the tile of this order, or the gap
with its reason and what an owner decision would allow.

| Function                                                                    | ci today                                                                                                                                                                  | dev                                                                                                                                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed out: open or create a wallet                                         | `passkey-open.spec.ts`, `passkey-wallet.spec.ts`                                                                                                                          | Wallet / Signed out: "Wallet offers to open or create a wallet"                                                                                                |
| Link to a new wallet (`/wallet/new`)                                        | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Signed out: "New wallet link opens the welcome step"                                                                                                  |
| Desk: balance and actions                                                   | `passkey-wallet.spec.ts`, `passkey-portfolio.spec.ts`                                                                                                                     | Wallet / Desk: "New wallet shows its actions and total or the welcome view"                                                                                    |
| Desk: total of a new wallet                                                 | `passkey-portfolio.spec.ts`                                                                                                                                               | Wallet / Desk: "Total balance of a new wallet is zero" (`wallet-z-total.spec.ts`, after every other file of the run's wallet)                                  |
| History                                                                     | `passkey-business-history.spec.ts`, `passkey-tx-links.spec.ts`                                                                                                            | Wallet / Desk: "New wallet shows no transactions"                                                                                                              |
| Cash balances (EUR, CHF)                                                    | `passkey-fiat-balances.spec.ts`, `fiat-balance.spec.ts`                                                                                                                   | Wallet / Desk: "New wallet shows EUR and CHF"                                                                                                                  |
| Receive: Bitcoin address                                                    | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Receive: "Receive shows the wallet's Bitcoin address"                                                                                                 |
| Receive: buy by bank transfer                                               | `passkey-wallet-buy-paused.spec.ts`                                                                                                                                       | Wallet / Receive: "Receive offers to buy Bitcoin by bank transfer" (the button; the form is a gap)                                                             |
| Send: address and amount                                                    | `passkey-btc-amount.spec.ts`, `passkey-custom-fee.spec.ts`                                                                                                                | Wallet / Send: "Send refuses an amount above the balance"                                                                                                      |
| Sell (To bank)                                                              | `passkey-wallet.spec.ts`                                                                                                                                                  | Sell / Passkey wallet: "New passkey wallet: the sale form opens"                                                                                               |
| Settings and their groups                                                   | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Settings: "Settings open with their groups"                                                                                                           |
| Display currency                                                            | `passkey-fiat-values.spec.ts`                                                                                                                                             | Wallet / Settings: "Display currency changes and changes back"                                                                                                 |
| Expert mode and network                                                     | `passkey-wallet-networks.spec.ts`                                                                                                                                         | Wallet / Settings: "Expert mode turns on and off again"                                                                                                        |
| Glass effect                                                                | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Settings: "Glass effect turns off and on again"                                                                                                       |
| Reload data                                                                 | `passkey-reload.spec.ts`                                                                                                                                                  | Wallet / Settings: "Reload data loads the wallet again"                                                                                                        |
| Passkey status                                                              | `passkey-last-passkey.spec.ts`                                                                                                                                            | Wallet / Settings: "Passkey status names the passkeys"                                                                                                         |
| Diagnostic                                                                  | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Settings: "A diagnostic is recorded"                                                                                                                  |
| Recovery phrase                                                             | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Security: "Recovery phrase shows its 12 words"                                                                                                        |
| Recovery word check ("Check my words")                                      | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Security: "Check my words confirms the written words" (runs in the page, sends nothing)                                                               |
| Wallet data for other apps (exit)                                           | `passkey-exit.spec.ts`                                                                                                                                                    | Wallet / Security: "Wallet data for other apps is shown"                                                                                                       |
| Block passkey                                                               | `passkey-wallet-block.spec.ts`                                                                                                                                            | Wallet / Security: "Block passkey asks first and can be cancelled"                                                                                             |
| Imported wallets                                                            | `passkey-imports.spec.ts`                                                                                                                                                 | Wallet / Security: "Imported wallets list opens"                                                                                                               |
| Further wallets                                                             | `passkey-wallets.spec.ts`                                                                                                                                                 | Wallet / Security: "Further wallets list opens"                                                                                                                |
| Hardware wallets                                                            | `hardware-wallet.spec.ts`, `passkey-wallet.spec.ts`                                                                                                                       | Wallet / Security: "Hardware wallets page offers the devices"                                                                                                  |
| DFX Ultra                                                                   | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Security: "DFX Ultra explains its setups" (where wallet-api offers them, the wallets of own keys among them)                                          |
| Recommendations                                                             | `passkey-referral.spec.ts`                                                                                                                                                | Wallet / Account: "Recommendations ask for a verified account"                                                                                                 |
| Support tickets                                                             | `wallet-support.spec.ts`                                                                                                                                                  | Wallet / Account: "Support lists the tickets"                                                                                                                  |
| New support ticket                                                          | `wallet-support.spec.ts`                                                                                                                                                  | Wallet / Account: "New ticket asks for an e-mail address first"                                                                                                |
| Reload keeps the wallet open                                                | `passkey-reload.spec.ts`, `passkey-reload-pages.spec.ts`                                                                                                                  | Wallet / Session: "Wallet stays open after a reload"                                                                                                           |
| Sign out and log in again                                                   | `passkey-wallet-lock.spec.ts`, `passkey-open.spec.ts`                                                                                                                     | Wallet / Session: "Wallet locks and opens again with its passkey"                                                                                              |
| Bank purchase form (`/wallet/buy`)                                          | `passkey-wallet-buy-paused.spec.ts`                                                                                                                                       | gap: it asks for a quote and payment details at once (`PUT /v1/buy/quote`, `PUT /v1/buy/paymentInfos`); an owner decision on these writes would allow the form |
| KYC (`/wallet/kyc`)                                                         | `passkey-kyc.spec.ts`                                                                                                                                                     | gap: no link of the wallet leads there and it starts a KYC step; KYC of a person is excluded                                                                   |
| Language                                                                    | `passkey-wallet.spec.ts`                                                                                                                                                  | gap: signed in at DFX it stores the language (`PUT /v2/user`); a decision on that write would allow it                                                         |
| Testnet                                                                     | `passkey-wallet-networks-dev.spec.ts`                                                                                                                                     | gap: another network and account; funds only from a faucet                                                                                                     |
| Payments, fees, confirmation, cancel, speed-up, Lightning, Spark            | `passkey-speed-up*.spec.ts`, `passkey-cancel*.spec.ts`, `passkey-custom-fee*.spec.ts`, `passkey-transaction-confirmation.spec.ts`, `passkey-spark-identity-proof.spec.ts` | gap: they move value; dev runs Bitcoin mainnet                                                                                                                 |
| A transaction (`/wallet/tx/:txid`), CoinTracking export                     | `passkey-tx-links.spec.ts`, `passkey-business-history-cases.spec.ts`                                                                                                      | gap: the run's wallet has no transaction                                                                                                                       |
| The page of an asset (`/wallet/asset/:asset`)                               | `passkey-asset-details.spec.ts`                                                                                                                                           | gap: no row links there yet (DFXswiss/app#2694 rebuilds the rows)                                                                                              |
| Deep links `/wallet/receive/address`, `/wallet/send/address`                | `passkey-reload-pages.spec.ts`                                                                                                                                            | gap: opening them is a second passkey sign-in of the run                                                                                                       |
| Cash order page (`/wallet/fiat-balance`)                                    | `fiat-balance.spec.ts`                                                                                                                                                    | gap: it asks for deposit and order details                                                                                                                     |
| Scanning a code                                                             | `passkey-send-scan.spec.ts`, `passkey-wallets-scan.spec.ts`                                                                                                               | gap: needs a camera                                                                                                                                            |
| Password wallet, change password                                            | `passkey-password-*.spec.ts`, `passkey-imports-password.spec.ts`                                                                                                          | gap: a second registration per run would exceed the budget                                                                                                     |
| E-mail account                                                              | `passkey-email.spec.ts`                                                                                                                                                   | gap: it registers a mail                                                                                                                                       |
| Invitation                                                                  | `passkey-invitation.spec.ts`                                                                                                                                              | gap: needs a verified referrer                                                                                                                                 |
| Unknown passkey, use another passkey                                        | `passkey-open.spec.ts`                                                                                                                                                    | gap: needs a foreign credential; sign-out and log-in cover the passkey prompt                                                                                  |
| Offline view, idle lock, several tabs                                       | `passkey-offline*.spec.ts`, `passkey-wallet-lock.spec.ts`, `passkey-open-bfcache.spec.ts`                                                                                 | gap: the guard allows no rerouted request and no second page                                                                                                   |
| Renaming a further or imported wallet                                       | `passkey-wallets.spec.ts`                                                                                                                                                 | gap: it stores the name (`POST /v1/wallet/wallets/:id/name`), which no list allows; an owner decision on that write would allow the tile                       |
| Adding imported seeds, xpubs, private keys                                  | `passkey-imports.spec.ts`, `passkey-wallets.spec.ts`                                                                                                                      | gap: they store keys of another wallet                                                                                                                         |
| Connecting a hardware wallet                                                | `hardware-wallet.spec.ts`                                                                                                                                                 | gap: needs a device                                                                                                                                            |
| DFX Ultra with a key of DFX: activation                                     | none                                                                                                                                                                      | gap: not offered yet                                                                                                                                           |
| A multisig wallet of own keys: set up, take over, receive, send, remove     | none                                                                                                                                                                      | gap: setting up and sending need devices; the writes of the rest come with their own tile (`docs/own-key-wallets.md`, 6.5)                                     |
| Blocking the passkey itself                                                 | `passkey-wallet-block.spec.ts`                                                                                                                                            | gap: cannot be undone                                                                                                                                          |
| Referral link and invitations of a verified account; sending a ticket, chat | `passkey-referral.spec.ts`, `wallet-support.spec.ts`                                                                                                                      | gap: a verified account is KYC; a ticket reaches support                                                                                                       |
| Pull to refresh, installable app, platform views                            | `passkey-wallet.spec.ts`, `passkey-wallet-hosted.spec.ts`                                                                                                                 | gap: Chromium only, no touch, no install prompt                                                                                                                |
| Unknown path below `/wallet`                                                | `passkey-wallet.spec.ts`                                                                                                                                                  | gap: its error screen sends `POST /v1/log/clientError`, which the guard blocks and which fails the run                                                         |

## The company sign-in on dev

Owner order of 2026-12-27: the live check on dev proves that a company wallet sees the
WalletPartner dashboard at `/partner-dashboard`, and that another wallet does not see it. `shared/wallet-partner-dashboard.spec.ts` does it.

- It breaks criterion 3 on purpose, on dev only: a company sign-in is part of the ordered check, and every company
  sign-in stores one row of table `ip_log` (`IpCountryGuard` on `POST /v1/auth/signIn` calls `IpLogService.create`,
  which saves the row with the IP, its country, the result, the path and the company wallet's address). That row is
  the one stored change of this test on dev: one per sign-in, so one every 5 minutes once the key is set and none while
  the case is skipped. The challenge stores nothing: the API keeps the challenge of `GET /v1/auth/challenge` in its
  memory and drops it at the sign-in (`AuthService.getCompanyChallenge` and `companySignIn` of DFXswiss/backend), and
  the refused challenge of a fresh key stores nothing either. No mail, no KYC and no payment follows.
- The company sign-in is a write on the list of dev: `POST /v1/auth/signIn`, an entry whose reason says
  `a write (owner decision of 2026-12-27, dev only)` and also names the sign-in of dev's test customer. The entry matches
  method and path only, so it would let any other sign-in through too; this spec sends only the company sign-in.
- The run needs a company wallet: one row of table `wallet` with `address` = the EIP-55 address of a key made for this
  check and `isKycClient` false (role ClientCompany, the least that passes the summary route). No seed of the backend
  creates one, and the seed script refuses dev; the admin route `POST /v1/admin/wallet` creates it, by a person with the
  role Admin.
- The key reaches the run in the variable `E2E_COMPANY_WALLET_KEY` (64 hex digits). Without it the test is skipped
  with a message naming what it needs; the other tests of the file run. The test holds the key in Node
  (`specs/fixtures/evm-signer.ts`, only `crypto`) and signs the challenge for the page's wallet; the key never enters
  the page or the log. It signs only the challenge the API issued for its account, in a 200 answered directly by the
  address the page asked, and only for the one request open. Any redirect gets no signature: one the browser recorded,
  whatever header the answer carries, one the guard followed (its header `x-e2e-guard-final-url`), and a round trip
  that ends at the address asked.
- The test reads the position from the sign-in's answer, not from the environment, and records it as an annotation
  `switch`: with `capabilities.canViewPaymentSummary` true it expects the dashboard and a payment summary answered
  with 200; otherwise the screen of an unknown path in its layout and no summary request. The check of the summary
  without a session expects 401 and is skipped with the annotation `switch` where the route answers 404 (the product
  switch `partnerPaymentSummary` off). The file stays false for stg and prd: no company sign-in is allowed there.

## The dedicated test customer

By the owner's decisions of 2026-12-31 prd has one DFX account made for the live tests. They may sign it in and read its
own data; what holds on prd besides is under [Tests on prd](#tests-on-prd). dev has such an account of its own.
`shared/test-customer.spec.ts` uses it to check what a signed-in customer sees: the account, the transactions, the KYC
status, the settings and the buy form.

**What a run does**

- It signs the customer in once per run and never a second time, in Node
  (`e2e-stack/specs/fixtures/test-customer.ts`): `GET /v1/auth/signMessage`, then `POST /v1/auth/signIn` with the
  address and the signature and nothing else. The tests of the file share that session. A failed test ends Playwright's
  worker and the session with it. Every signed-in test after it, and a retry, then fails with a message that says so, and
  sends nothing. Before its first request the sign-in leaves a marker with the ID of the run, the test and the time and
  no secret, so a failed sign-in counts as the one too (`claimSignIn`, proven in
  `specs/test-environments.unit.spec.ts`).
- This also holds while two runs overlap. Each run has an ID of its own (`E2E_RUN_ID`, new at every start and inherited
  by its workers), and its marker is a file named after it in `e2e-stack/environment-results/sign-ins/`, beside the
  output directories of the environments. No run reads or removes the marker of another one, except those of runs that
  started more than a day ago. Such a run is refused a sign-in anyway, so removing its marker gives it none.
- Each sign-in stores one row of table `ip_log` (`IpCountryGuard`) and the change log row of that insert where the
  change log triggers are installed. A login event is sent to the fraud screening provider where it is configured: its
  delivery is attempted once, and a failed delivery can store an error row. No mail, no KYC and no payment follows. From an IP on the DFX API's block list (setting `ipBlacklist`) a sign-in also sets `hasIpRisk` on
  the account, and it stays set. This is the one write on the list of prd, an entry whose reason says
  `a write (owner decision of 2026-12-31, prd: this one write only)`.
- On prd the entry alone lets nothing through. The guard sends this write only for the one request the helper above starts
  after it took the run's sign-in (`sendClaimedWrite`), with exactly that method and address. The same `POST` from a page,
  from `fetch` or from any other request is blocked before it leaves and fails the run. Whose sign-in it is the guard
  cannot tell, because it compares method and address only; that it is the test customer's is kept by the helper and its
  review.
- `signIn` never opens an account: an unknown address gets a 404 and the test fails. `POST /v1/auth` and
  `POST /v1/auth/signUp`, which do open one, are not on the list of prd.
  `ALLOWED_WRITES` in `e2e-stack/specs/fixtures/test-environments.ts` names the one write, loading the lists refuses every
  other one, and `specs/test-environments.unit.spec.ts` pins it with examples that must stay blocked.
- Every test proves that its page sent nothing but reads. The only thing pressed is a selection, to open it, read its
  entries and close it: the languages on `/settings`, the currencies and the assets on `/buy`. That sends no request. No
  entry is chosen, because `/settings` saves a choice (`PUT /v2/user`), and nothing is filled in or saved.

**What the pages must show.** Each test compares the page with the answers the page received. It demands no fixed level,
volume or empty list, only that the account is the customer's own.

**Pages that stay out**, because they write or may write by themselves:

| Page                         | Why                                                                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/sell`                      | `GET /v1/sell/address-check` can start a screening of the address at an outside provider and store it, and repeats while it runs |
| `/swap`                      | requests payment information for its default amount (`PUT /v1/swap/paymentInfos`)                                                |
| `/buy` without `amount-in=0` | requests payment information (`PUT /v1/buy/paymentInfos`), which stores a route and an order                                     |
| `/profile`, `/contact`       | send `PUT /v2/kyc` when they open                                                                                                |
| `/kyc` with `step=`          | `GET /v2/kyc/<step>` opens that KYC step; without `lang=` the page may save the language (`PUT /v2/user`)                        |
| `/tx/:id`                    | asks again and again                                                                                                             |

None of these writes is on the list of prd, so a page that sent one would fail the run.

**The key and the session**

- The key reaches the run in `E2E_TEST_CUSTOMER_KEY_PRD` for prd and `E2E_TEST_CUSTOMER_KEY_DEV` for dev: a secp256k1
  private key, 64 hex digits, with or without `0x`. A run reads only the variable of its own environment. Without it the
  tests are skipped with a message naming it; everything else runs.
- The key signs one text only, the DFX API's sign-in message for its own address, compared letter by letter before.
- That message never changes, so neither does its signature: whoever has the signature can sign in, as with the key.
  Key, signature and session stay out of every address, message, step and log line. The session goes from Node into the
  app's storage (`dfx.authenticationToken`), on the app's static file `/robots.txt`, not into a link. A failure screenshot shows the page, so the customer's
  address and level, never the key or the session.
- In `ci` the tests are skipped: the stack has no such customer, and a shared test may not make one.
  `test-customer-proof.spec.ts` runs the same sign-in and checks there with an account of its own.

**How to create the customer**, once per environment, before the first run, by the person who runs the live check:

1. Make a fresh Ethereum key for this purpose alone, a different one for dev and prd. It never holds funds.
2. Register its address by signing in once with that wallet in the app of the environment (`https://app.dfx.swiss/login`,
   on dev `https://dev-app.dfx.swiss/login`), opened directly and not through a partner's or a referral link. The app
   sends `GET /v1/auth/signMessage` and `POST /v1/auth` with address and signature. The same without the app:
   `POST /v1/auth/signUp` with `{ "address", "signature" }` and nothing else, the signature being the `personal_sign` of
   the message `GET /v1/auth/signMessage?address=<address>` answers; it answers 409 when the address is registered.
3. Do nothing else with the account.
4. Set the key in the variable above where the live check runs.

Creating the account stores a row of `user_data` and one of `user` (the address, its signature, the IP and its country),
the `ip_log` row, and their change log rows as above. An account event is sent to the fraud screening provider where it
is configured: its delivery is attempted once, and a failed delivery can store an error row. It sends no mail.

The account must have one address, the default wallet, and no referral or invitation. It must have no mail and no KYC
step: with a finished contact step `GET /v2/kyc` also looks for other accounts with the same mail. It must have no
transaction, no bank account and no funds, and must never be deactivated: a sign-in reactivates a deactivated account,
which is a stored change. An account merged into another one can no longer sign in. It must never be registered or signed
in from an IP on the DFX API's block list, so the address the live check runs from must not be on it: that sets
`hasIpRisk` on the account.

## The key pair login on dev

Owner decision of 2026-12-27: the live check on dev also does the key pair login of a new customer.
`shared/key-pair-new-customer.spec.ts` does it.

- It breaks criteria 1 to 3 on purpose, on dev only: every run makes a fresh Ed25519 key pair and opens one new DFX
  account with it, which stays on dev with its public key. No mail, no KYC and no payment follows.
- The dev list names its two writes with their exact paths, `POST /v1/auth/keyPair/challenge` and
  `POST /v1/auth/keyPair`, by the rules of the passkey wallet above.
- The private key is made in the test, is never entered or stored and is gone with the test. The log of a run shows
  the text of every `fill`, so the test enters the signature without one: the log holds no signature and no token.
- It needs the switch `agentWalletLogin` and a DFX API that offers the login. Without one of them it is skipped before
  it creates anything.
- It stays `false` for stg and prd for the reasons of the passkey wallet. Its line is `ci` false: in the test stack
  `auth.spec.ts` does the same login and also checks the stored rows, the second login and the refusals.

## Shared and ci-only spec files

A test with four yeses is a **shared** test: the same test runs in `ci` and, once switched on, on a running system. It
asserts only what holds everywhere, never a synthetic value of the test stack; a difference between environments
comes from `featureSwitch()` and `runEnvironment()`, not from a branch in the test. Every other test is **ci only**.

- A spec file holds either only shared tests or only ci-only tests, one small file per topic.
- Shared files live in `e2e-stack/specs/shared/`. Only a file there may be `true` for dev, stg or prd, and every file
  there passes the check of a real environment (no database, test data or seeding) even while all its values are
  `false`, so switching it on stays one line. The run that validates `test-environments.json` enforces both.
- **A new test that only reads and needs no test data is written as a shared test, in `e2e-stack/specs/shared/`,
  from the start.**

## Topics of the shared tests

Each shared test is one tile of the live check's dashboard, under its area and group. `e2e-stack/live-topics.json` is
the catalogue: the areas (App, Buy, Sell, Swap, Payments, Account, API, WalletPartner, Wallet) and their groups, in the order
the dashboard shows them. Every shared test names its group and a label with two annotations in its declaration:

```ts
test('…', { annotation: [
  { type: 'topic-group', description: 'App / Start' },
  { type: 'topic-label', description: 'Start page opens' },
] }, async ({ page }) => { … });
```

- The label says in English what works when the tile is green, for an operator who does not know the code: no route,
  switch or file, at most 60 characters, once per group.
- A group holds at most 10 tests and an area at most 10 groups. A full group is split by topic by a person: a new group
  in the catalogue, and the tests moved to it.
- A new group or area is added to the catalogue in the same change as its first test.

The light checks fail, naming the test and the fix, on a missing group or label, an unknown group, a wrong or repeated
label, or a full group or area. The log of a run gives each test its `topic` with its area, group, label and order (area
position × 1000000 + group position × 1000 + position in the group, by file name and then by place in the file).

## Protection

A run on dev, stg or prd may send only the requests its environment's list in `e2e-stack/allowed-requests.json` names,
and those lists take reads only (`GET`, `HEAD`, and `OPTIONS` for [the preflight of a list](#the-preflight-of-a-list)),
except on dev the writes of the passkey wallet and the functions of the DFX Web Wallet,
the key pair login and the company sign-in, and on dev and prd the sign-in of the test customer, all above. Everything else - from the browser, the test or Node - is blocked
before it leaves and fails the run, naming it. The guard also refuses every redirect of a request that carries a
credential, such as a session or the KYC code. On stg and prd the browser sends reads only, whatever the list names: the
sign-in on prd passes only as the one request of the test customer's helper. Before anything is sent, each switched-on spec file is checked: no
database, test data or seeding, and only code the check can follow. Each test starts with a fresh browser and uses the
environment's own feature switches, except a test of the run's one wallet (fixture `runWallet`): it gets the page of
that wallet, which the earlier tests of the run used
([`e2e-stack/README.md`, "The run's wallet"](../e2e-stack/README.md#the-runs-wallet-runwallet)).

The guard protects against mistakes in an honest spec, not against a spec written to evade it; the rest is the
review, with the owners `.github/CODEOWNERS` names. How the guard works and what it checks: `e2e-stack/README.md`,
"Where a test runs: ci, dev, stg, prd".

## Log

Every run is logged as JSON lines: the run (environment, start, end, result, app and API version), each test (with its
topic, above) and step, each console error or warning, and each request on its own line with method, address, status,
size and its times (connection, first byte, download, total). A request above the default maximum response time (500 ms,
`docs/response-time-rule.md`) is marked; a time nobody measured is `null`. Tokens, cookies, authorization headers and
sensitive query values are removed first. An incomplete log fails the run, and so does a version that cannot be read; a
test waits for its requests still running before its log is written, except those of the page of the run's wallet: each
of them is logged where it ends, in the test then running, else in the next test or after the last test, and only the
close of that page at the end of the run waits for them ([`e2e-stack/README.md`, "The run's
wallet"](../e2e-stack/README.md#the-runs-wallet-runwallet)). A failed test keeps its screenshot; no trace is recorded
(with its recording on, a page on dev stopped answering after a navigation). A failed test also keeps where its page
went: every navigation of the main frame with its time, seen by Playwright and reported by the page itself (history
push, replace and popstate), the address the page reads at the end beside the one Playwright holds, its headings
and a picture of each page, as a file beside the screenshot and as `navigation` and `failure-evidence` lines of the log.
These lines stay, so they hold no text that can be data: a heading is written only when it is a fixed text of the app's
translation files without a placeholder, and every other heading is only counted; an address keeps the origin of the
run, the fixed segments of the app's routes, the parameter names the app knows and no value but a language and a route;
an error is one of a few fixed reasons; a stack frame names only a script file of the app's build that the app delivered to the page in this run, with line and
column, never a function; and no title, body, header, cookie or storage is read. The picture shows the page as it is
([`e2e-stack/README.md`, "Where a test runs: ci, dev, stg, prd"](../e2e-stack/README.md#where-a-test-runs-ci-dev-stg-prd)). A blocked error report of the app (POST
/v1/log/clientError) stays blocked, and its line names what the app reported: type, message, route and build, redacted,
never the account or the stack. A run with nothing switched on says so and ends with exit code 3, no pass.

## The first three tests

- `shared/app-start.spec.ts`: the app starts for a visitor without a session; `/` leads to the login page with its
  wallet and mail choices, or to the home screen, as the environment's feature switch says. A link with `?dark=1` turns
  the app dark until a link with `?theme=light` turns it light again.
- `shared/front-api-version.spec.ts`: the API answers its version page in the browser, with its commit and start
  time.
- `price-quote.spec.ts` (outside `shared/`): a public quote for 100 CHF in BTC is valid and plausible (a price within a wide fixed band,
  fees that fit the rate), without an outside price source.

They do not prove a successful login, a complete payment, KYC, or behaviour that differs in Safari (the runs use
Chromium).

The other shared files of `e2e-stack/specs/shared/` followed them, area by area. Which of them a run on dev, stg or prd
takes is only its line of `e2e-stack/test-environments.json`; this list names the first three, not all that run.

The price quote may not be switched on for dev, stg or prd without an owner decision: the quote request can start a
background price refresh on the API that stores the price and, rarely, sends a monitoring mail. That fails criterion 3,
and no list names it (which writes the lists may name: [Protection](#protection)).
Until then it stays outside `shared/`.

## How to switch a test on

1. Check the four criteria. One "no" ends here.
2. The test is a shared test in a file of `e2e-stack/specs/shared/` (above), taking `test`, `expect`,
   `runEnvironment()` and `featureSwitch()` from `e2e-stack/specs/fixtures/environment.ts`, with its topic (above).
3. Name every request it sends in the environment's list of `e2e-stack/allowed-requests.json`.
4. Set the environment to `true` in the file's line of `e2e-stack/test-environments.json`, in a change of its own,
   ordered by the owner.
5. Run it from `e2e-stack/` with the environment named (there is no default):
   `E2E_RUN_ENVIRONMENT=stg npx playwright test -c playwright.environments.config.ts`

## Planned, not built

The live check already runs on dev, every 5 minutes. What this repository still records as planned:

- The same regular run on prd, at the same pace: by a checker of its own, on a separate machine and not on the servers it
  checks, through the public addresses, like a visitor. So an outage of a checked server is noticed by the check itself.
- stg gets no regular run: a run on stg is by hand only.
- A report of each run to the existing uptime monitoring, which raises the alarm when a report is missing.
- The logs stored in the existing log system, at first without alarms.
- A run after each production deployment.

Before the regular run on prd, it must be checked whether Cloudflare lets the test browser through to it.
