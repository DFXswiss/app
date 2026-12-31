# Test environments: ci, dev, stg, prd

The full-stack tests under `e2e-stack/` can run in four places. This document says why, which tests may run where and
what is planned. The technical reference is `e2e-stack/README.md`, section "Where a test runs: ci, dev, stg, prd".

**Exists:** `e2e-stack/test-environments.json`, the list of allowed requests `e2e-stack/allowed-requests.json`, the
run mode `e2e-stack/playwright.environments.config.ts` with its request guard and log, the three first tests, the
shared tests of the DFX Web Wallet below, and the reading tests of [prd](#tests-on-prd).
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
2. It needs no customer data and no database.
3. It triggers nothing: no mail, no payment, no compliance check, no stored change on the server.
4. It is fast and stable.

One "no" keeps it off. Registration, KYC, buys and sells stay in the test stack. The exceptions are the passkey
wallet with the functions of the DFX Web Wallet, the key pair login and the company sign-in on dev, below. What holds
on prd on top: [Tests on prd](#tests-on-prd).

## What counts as live coverage of an endpoint

An endpoint may move from the DFX API to front-api only when a live test checks its use around the clock on dev and
prd. A live test counts as coverage of an endpoint when it checks all of this:

1. **A real flow of the app.** The test opens a page as a person does, and the request it checks is the one the app
   itself sends there. A request the test sends itself, a mock or a rerouted request does not count.
2. **The status** of that answer.
3. **The content:** a filled list or object with the fields the app uses, and at least one entry that must be there. An
   HTTP 503 or an empty list of this endpoint alone turns the test red.
4. **What the app does with it:** the page shows the answer, or behaves by it.
5. **After the endpoint moved, the header** `x-front-api`: `hit` from front-api's cache, `db` from its database. An
   answer without it came from the DFX API.

An opened page or a redirect alone is no coverage: the app starts and leads to the login also while one of these
answers is missing.

The checks of such a test are functions of a module in `e2e-stack/specs/fixtures/`, and a ci-only spec proves on the
same functions that a 503 and an empty list fail them: `master-data-proof.spec.ts` for
`shared/master-data.spec.ts` (`fixtures/master-data.ts`). Only the ci-only spec may change an answer.

### Endpoints and their live tests

| Endpoint                                            | Answered by                              | Live test                                                                                                      | dev     | prd     |
| --------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| `GET /v1/language`                                  | front-api                                | `shared/master-data.spec.ts`: a link with `lang=de` opens the login in German                                  | yes     | yes     |
| `GET /v1/country`                                   | front-api                                | `shared/master-data.spec.ts`: a ticket about an order takes a Swiss IBAN and refuses one of an unknown country | yes     | yes     |
| `GET /v1/fiat`                                      | front-api                                | `shared/master-data.spec.ts`: Buy loads the currencies (points 1, 2, 3 and 5; point 4 is a gap)                | in part | in part |
| `GET /v1/asset?includePrivate=true`                 | the DFX API, forwarded: no header        | `shared/master-data.spec.ts`: Sell loads the assets (points 1, 2 and 3; point 4 is a gap)                      | in part | in part |
| `GET /version`                                      | front-api (`x-front-api: local`)         | `shared/front-api-version.spec.ts`: the page of front-api itself, no page of the app                           | yes     | yes     |
| `GET /v1/asset` without `includePrivate=true`       | front-api                                | none: no page sends it without a session                                                                       | no      | no      |
| `GET /v1/setting/infoBanner`                        | the DFX API, forwarded: no header        | none                                                                                                           | no      | no      |
| `GET /v1/statistic`, `GET /v1/coin`, `GET /v1/bank` | front-api (`/v1/coin`: 503 `not served`) | none: the app does not call them                                                                               | no      | no      |

In the test stack front-api answers languages and countries from its database (`db`) and the currencies from its cache
(`hit`); on dev, stg and prd it answered all three from its cache on 2026-12-31. The test takes both values everywhere
and refuses an answer without the header.

### Remaining gaps

- **Currencies and assets on the page.** Without a session no page shows them: Buy, Sell, Swap and the settings lead to
  the login, and a payment link needs a pending payment. Showing them needs a signed-in customer
  ([Tests on prd](#tests-on-prd)).
- **`GET /v1/asset` as front-api answers it.** The app always asks for the full list with `includePrivate=true`
  (`src/App.tsx`), which front-api forwards. Only the retry of the wallet's purchase form asks without the private
  assets (`wallet-buy-quote.hook.ts`), after a failure of the first list.
- **`GET /v1/setting/infoBanner`.** The app loads it at every start, but an empty answer is a valid one: no banner. So
  no test can demand content while none is set. Of the paths below `/v1/setting`, the app calls only this one.
- **`GET /v1/statistic` and `GET /v1/coin`.** Neither the app nor a DFX package it uses calls them
  (`@dfx.swiss/react`, `@dfx.swiss/core`, `@dfx.swiss/react-components`, `@dfx.swiss/wallet`).
- **`GET /v1/bank`.** `@dfx.swiss/react` has a function for it (`useBank().getBanks`), which the app never calls. The
  app uses only `PUT /v1/bank/receiveIban` of the same hook, the check of a receiver IBAN in the ticket form.

## Tests on prd

- A shared test that only reads may be `true` for prd, after the four criteria above, a check of each of its requests
  against the prd list, and of its behaviour with the switches of `src/config/features/prd.json`.
- prd has one dedicated DFX test customer. Live tests may sign it in and read its own data. No test uses it yet, and the
  prd list takes reads only until one does.
- Nothing else is stored or triggered on prd: no buy, sell, swap or payment, no KYC submission, no mail, no support
  ticket and no other stored change.
- The prd list names each read by its exact path; only the app's own static files and its pictures have a `/*`.
- A run starts every 5 minutes and stays below 200 s, as on dev. Nothing in this repository ends a longer run: each test
  has its limit of 60 s, the run as a whole has none.

Every shared file was checked on its own. These run on prd; a file that follows a switch checks the position of prd,
and none is skipped there:

| Shared file            | With the switches of prd                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| `account-signed-out`   | follows no switch                                                                                              |
| `app-start`            | `rootLoginRedirect` on: `/` must lead to the login card                                                        |
| `bank-transfer`        | `rootLoginRedirect` on: the staff pages must lead to the login                                                 |
| `buy-payment-result`   | `rootLoginRedirect` on: a result without a payment must lead to the login                                      |
| `buy-signed-out`       | follows no switch                                                                                              |
| `email-links`          | follows no switch                                                                                              |
| `front-api-version`    | follows no switch                                                                                              |
| `invoices`             | `rootLoginRedirect` on: Back must lead to the login                                                            |
| `key-pair-login`       | `agentWalletLogin` off: the tile and the form must be absent, so the test holds that the login stays off there |
| `login`                | `rootLoginRedirect` on: the logo must lead to the login card                                                   |
| `master-data`          | follows no switch                                                                                              |
| `payment-link-pages`   | `rootLoginRedirect` on: a link without its details must lead to the login                                      |
| `point-of-sale`        | follows no switch                                                                                              |
| `sell-signed-out`      | follows no switch                                                                                              |
| `sell-wallet-partners` | `walletEntryPoints` on: the Bitcoin-only partner must show the DFX Wallet and the hardware wallets             |
| `start-page`           | follows no switch                                                                                              |
| `stickers`             | `rootLoginRedirect` on: Back must lead to the login                                                            |
| `swap-signed-out`      | follows no switch                                                                                              |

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
  `a write (owner order of 2026-12-28, dev only)`. The lists of stg and prd take reads only, as before, and loading
  the lists refuses a write there.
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

Owner order of 2026-12-28: "ich will volle testabdeckung der dev-app.dfx.swiss/wallet funktionen" - every function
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

The writes of the wallet functions on the dev list, each `a write (owner order of 2026-12-28, dev only)`:

| Write                                 | Test                      | Why                                                     |
| ------------------------------------- | ------------------------- | ------------------------------------------------------- |
| `POST /v1/wallet/settings`            | `wallet-settings.spec.ts` | the display currency and expert mode, set and reset     |
| `POST /v1/wallet/diagnostics`         | `wallet-settings.spec.ts` | "Record diagnostic" stores one diagnostic of the wallet |
| `POST /v1/wallet/destination`         | `wallet-send.spec.ts`     | Send checks the wallet's own address as destination     |
| `POST /v1/wallet/logout`              | `wallet-unlock.spec.ts`   | "Sign out" ends the wallet's session                    |
| `POST /v1/wallet/authenticate/finish` | `wallet-unlock.spec.ts`   | "Log in" opens the wallet again with its passkey        |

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
| Cash balances (EUR, CHF)                                                    | `passkey-fiat-balances.spec.ts`, `fiat-balance.spec.ts`                                                                                                                   | Wallet / Desk: "New wallet shows EUR and CHF or the welcome view"                                                                                              |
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
| DFX Ultra                                                                   | `passkey-wallet.spec.ts`                                                                                                                                                  | Wallet / Security: "DFX Ultra explains its setups"                                                                                                             |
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
| DFX Ultra activation                                                        | none                                                                                                                                                                      | gap: not offered yet                                                                                                                                           |
| Blocking the passkey itself                                                 | `passkey-wallet-block.spec.ts`                                                                                                                                            | gap: cannot be undone                                                                                                                                          |
| Referral link and invitations of a verified account; sending a ticket, chat | `passkey-referral.spec.ts`, `wallet-support.spec.ts`                                                                                                                      | gap: a verified account is KYC; a ticket reaches support                                                                                                       |
| Pull to refresh, installable app, platform views                            | `passkey-wallet.spec.ts`, `passkey-wallet-hosted.spec.ts`                                                                                                                 | gap: Chromium only, no touch, no install prompt                                                                                                                |
| Unknown path below `/wallet`                                                | `passkey-wallet.spec.ts`                                                                                                                                                  | gap: its error screen sends `POST /v1/log/clientError`, which the guard blocks and which fails the run                                                         |

## The company sign-in on dev

The task owner ordered on 2026-12-27 (task 01a2b292) that the check on dev that a company wallet sees the
WalletPartner dashboard at `/partner-dashboard` be written as a spec the live check runs; it also proves that another
wallet does not see it. `shared/wallet-partner-dashboard.spec.ts` does it.

- It breaks criterion 3 on purpose, on dev only: a company sign-in is part of the ordered check, and every company
  sign-in stores one row of table `ip_log` (`IpCountryGuard` on `POST /v1/auth/signIn` calls `IpLogService.create`,
  which saves the row with the IP, its country, the result, the path and the company wallet's address). That row is
  the one stored change of this test on dev: one per sign-in, so one every 5 minutes once the key is set and none while
  the case is skipped. The challenge stores nothing: the API keeps the challenge of `GET /v1/auth/challenge` in its
  memory and drops it at the sign-in (`AuthService.getCompanyChallenge` and `companySignIn` of DFXswiss/backend), and
  the refused challenge of a fresh key stores nothing either. No mail, no KYC and no payment follows.
- The company sign-in is a write on the list of dev: `POST /v1/auth/signIn`, an entry of its own whose reason says
  `a write (owner decision of 2026-12-27, dev only)`. The entry matches method and path only, so it would also let a
  user sign-in through; the spec sends only the company sign-in.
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
  switch `partnerPaymentSummary` off). The file stays false for stg and prd: the list there takes no write.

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
and those lists take reads only (on dev also the writes of the passkey wallet and the functions of the DFX Web Wallet,
the key pair login and the company sign-in, above). Everything else - from the browser, the test or Node - is blocked
before it leaves and fails the run, naming it. Before anything is sent, each switched-on spec file is checked: no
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
(with its recording on, a page on dev stopped answering after a navigation). A blocked error report of the app (POST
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
and the lists of stg and prd take reads only (the list of dev names only the writes of the passkey wallet and the
functions of the DFX Web Wallet, the key pair login and the company sign-in, above).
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

- A regular run every few minutes for dev and prd only, from a separate machine, not from the servers they check:
  each by its own checker in its own virtual machine, through the public addresses, like a visitor. So an outage of a
  checked server is noticed by the check itself.
- stg gets no regular run: a run on stg is by hand only.
- A report of each run to the existing uptime monitoring, which raises the alarm when a report is missing.
- The logs stored in the existing log system, at first without alarms.
- A run after each production deployment.

Before any of this, it must be checked whether Cloudflare lets the test browser through to the running systems.
