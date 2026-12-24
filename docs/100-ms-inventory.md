# 100 ms inventory of app.dfx.swiss

The pages of the app and the API calls their visits made, with their measured figures, and the calls that cannot
answer within 100 ms by their nature, for the rule in [100-ms-rule.md](100-ms-rule.md).
A violation stays listed until its repair is merged.

## Known violations and calls at the bound

| What                                                                                                                                                                                                                  | Figures                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Cause                                                                                                                                                                                                                                                                           | Repair                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/sell/address-check`                                                                                                                                                                                          | 5,019 ms and 5,023 ms, 2 of 20 requests (backend's own time); the others 8 to 14 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                         | calls the screening provider inside the request (deadline 15 s)                                                                                                                                                                                                                 | a pull request of the DFX API, DFXswiss/packages#373                                                                                                              |
| Page `/dashboard/financial/history` (staff)                                                                                                                                                                           | median 81.1 to 82.3 ms, slowest 109.7 ms (1 visit of 10 over 100 ms)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | the browser's work after its data is there; its requests take 2 to 9 ms                                                                                                                                                                                                         | DFXswiss/app#2207                                                                                                                                                 |
| `GET /v1/transaction/detail`, waited for by `/tx`                                                                                                                                                                     | median 46.1 ms, slowest 72.0 ms at the backend (77.5 ms in the browser)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | over the 50 ms of a request a page waits for; reads every transaction of the account in one unpaged answer                                                                                                                                                                      | none yet                                                                                                                                                          |
| Page `/account`                                                                                                                                                                                                       | median 63.1 to 66.8 ms, slowest 97.2 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 3 ms under the bound at its slowest visit; waits for its requests one after another                                                                                                                                                                                             | none yet                                                                                                                                                          |
| `GET /v1/fiat`, waited for by `/buy` and `/buy/info`                                                                                                                                                                  | with every cache refilled in the request: p99 63.2 ms, over the 50 ms of a request a page waits for; 1 of 500 requests over 100 ms (119.1 ms at the backend)                                                                                                                                                                                                                                                                                                                                                                                | the backend refills its fiat, country and specification caches inside the request                                                                                                                                                                                               | none yet                                                                                                                                                          |
| `PUT /v1/buy/paymentInfos` (buy quote)                                                                                                                                                                                | over the 50 ms of a request a page waits for: p99 60.8 ms with warm caches, 55.7 ms with the bank cache refilled (the count over 50 ms was not recorded); 2 of 300 requests over 100 ms (173.9 and 171.3 ms), 1 of 100 with the bank cache refilled (107.1 ms)                                                                                                                                                                                                                                                                              | not found yet: a p99 over 50 ms and three requests over 100 ms in the quote's own work; one of the three waited 81 ms for one COMMIT; none in a read the quote's collection account adds                                                                                        | none yet                                                                                                                                                          |
| `POST /v1/wallet/bitcoin/:blockchain/incoming/:txid/speed-up` (prepare of the passkey wallet's speed-up for a child that pays for an incoming payment, DFXswiss/app#2030)                                             | 180.7 ms once, over the bound: a child of a parent with 24 ancestors of 15,987 bytes, in heavy run 51421961995 of `wallet-api-heavy.yml` on `8011f76`, GitHub-hosted runner, `test/send/bitcoin-speed-up-volume.db-spec.ts` (300,000 rows per table, DFXswiss/wallet-api#257) in the in-band run of the whole sync suite; split not recorded in figures (wallet-api `docs/100-ms-rule.md` at `e2f8b71`, DFXswiss/wallet-api#258)                                                                                                            | not established; the test's output named garbage collection events in the request; missing: repeated runs of the volume test on the CI's runners (at least 15) with the split of each slow request, and a trace                                                                 | DFXswiss/wallet-api#258                                                                                                                                           |
| `POST /v1/wallet/bitcoin/:blockchain/outgoing/:txid/speed-up` (prepare of the passkey wallet's speed-up for an outgoing payment, DFXswiss/app#2030)                                                                   | missing: wallet-api publishes no figure; its volume test holds the route to 100 ms (`BOUND_MS`, `test/send/bitcoin-speed-up-volume.db-spec.ts`, 300,000 rows per table) without publishing it (wallet-api `docs/100-ms-rule.md` at `e2f8b71`, DFXswiss/wallet-api#257); delivered by wallet-api's volume run (job "Sync tests" of `wallet-api-heavy.yml`, its part "volume"), DFXswiss/wallet-api#257                                                                                                                                       | not measured at a volume like production's: the heavy runs are held, and only such a run delivers the figure; the call needs a passkey ceremony, and wallet-api's inventory has no line for this route                                                                          | DFXswiss/wallet-api#257                                                                                                                                           |
| `POST /v1/wallet/bitcoin/:blockchain/submit` (the speed-up's submit, DFXswiss/app#2030)                                                                                                                               | waits up to 5,000 ms; with the wait set to 300 ms and no broadcaster: speed-up 309.0 to 312.0 ms (7.2 to 10.7 ms with the wait set to 0), child 319.1 to 330.9 ms (17.8 to 29.0 ms); wallet-api's volume test on `e32b3b5`, 300,000 rows per table, a work VM of 1 core (DFXswiss/wallet-api#248)                                                                                                                                                                                                                                           | waits inside the request for the broadcaster, up to `DEFAULT_SUBMIT_TIMING.waitMs` (5,000 ms), for every payment                                                                                                                                                                | DFXswiss/wallet-api#248                                                                                                                                           |
| `POST /v1/wallet/bitcoin/:blockchain/account`, waited for by `/wallet/tx/:txid` and by the speed-up review when it opens (DFXswiss/app#2030)                                                                          | against the 50 ms of a request a page waits for: 137.1 ms once in 70 runs with `bitcoinSpeedUp` off (`1b24cc7`); with it on 110.5 ms once in 15 runs (`952a801`) and 163.4 ms once in 15 runs (`9381643`); 300,000 rows per table, a work VM of 1 core; on the CI's runners 113.7 ms once with 100 rows x 200 confirmed inputs (heavy run 51421961995 of `wallet-api-heavy.yml` on `8011f76`, GitHub-hosted runner, the volume test's first execution there) (wallet-api `docs/100-ms-rule.md` at `e2f8b71`, DFXswiss/wallet-api#250, #251) | switch off: every request writes `last_requested_at`, so its COMMIT waits for the WAL flush (123.1 ms in the 137.1 ms request); switch on: not established                                                                                                                      | DFXswiss/wallet-api#250, DFXswiss/wallet-api#251                                                                                                                  |
| `GET /v1/wallet/config`, waited for by `/wallet/tx/:txid`, and by the payment gate of the speed-up's confirmation while it does not know wallet-api's switch `transactionConfirmation` yet (DFXswiss/app#2030)        | 6.1 to 6.7 ms in the browser through front-api, at the harness's volume (wallet-api `docs/100-ms-rule.md` at `e2f8b71`, measured on `b1b46a3`); holds at that volume; at a volume like production's not measured; delivered by the volume part of the "Sync tests" job of `wallet-api-heavy.yml` once it measures the route, DFXswiss/wallet-api#257                                                                                                                                                                                        | listed because the page waits for it before it starts `POST account`; a volume like production's is not measured: the heavy runs are held, and wallet-api's heavy suites have no volume test of this route yet                                                                  | none needed                                                                                                                                                       |
| `GET /v1/wallet/bitcoin/:blockchain/fees`, waited for by the speed-up review when it opens (DFXswiss/app#2030)                                                                                                        | missing: wallet-api publishes no figure (wallet-api `docs/100-ms-rule.md` at `e2f8b71`), and this inventory has none either; Cancel payment of `develop` makes the same call before its confirmation; delivered by the volume part of the "Sync tests" job of `wallet-api-heavy.yml` once it measures the route, DFXswiss/wallet-api#257                                                                                                                                                                                                    | not measured at a volume like production's: the heavy runs are held, and wallet-api's heavy suites have no volume test of this route yet; the call needs a passkey session                                                                                                      | DFXswiss/wallet-api#257                                                                                                                                           |
| `GET /v1/wallet/settings`, waited for by the speed-up review when it opens, only while the app's switches `walletFiatValues` and `walletDataCentral` are on (DFXswiss/app#2030)                                       | missing: wallet-api publishes no figure (wallet-api `docs/100-ms-rule.md` at `e2f8b71`), and this inventory has none either; the desk and the business detail of `develop` make the same call; delivered by the volume part of the "Sync tests" job of `wallet-api-heavy.yml` once it measures the route, DFXswiss/wallet-api#257                                                                                                                                                                                                           | not measured at a volume like production's: the heavy runs are held, and wallet-api's heavy suites have no volume test of this route yet; the call needs a passkey session                                                                                                      | DFXswiss/wallet-api#257                                                                                                                                           |
| `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/cancel`, the release of a prepared speed-up the review no longer shows (another rate, the review closed or ended, a declined confirmation; DFXswiss/app#2030) | missing: wallet-api publishes no figure (wallet-api `docs/100-ms-rule.md` at `e2f8b71`), and this inventory has none either; a declined Cancel payment of `develop` is released with the same call; delivered by the volume part of the "Sync tests" job of `wallet-api-heavy.yml` once it measures the route, DFXswiss/wallet-api#257                                                                                                                                                                                                      | not measured at a volume like production's: the heavy runs are held, and wallet-api's heavy suites have no volume test of this route yet; the call needs a passkey session; the review waits for it only before its next prepare                                                | DFXswiss/wallet-api#257                                                                                                                                           |
| `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/confirm/begin`, the passkey confirmation of the speed-up while wallet-api's switch `transactionConfirmation` is on (DFXswiss/app#2030)                        | missing: wallet-api publishes no figure (wallet-api `docs/100-ms-rule.md` at `e2f8b71`), and this inventory has none either; the payment gate of `develop` makes the same call for a send and for Cancel payment; delivered by the volume part of the "Sync tests" job of `wallet-api-heavy.yml` once it measures the route, DFXswiss/wallet-api#257                                                                                                                                                                                        | not measured at a volume like production's: the heavy runs are held, and wallet-api's heavy suites have no volume test of this route yet; the call starts a passkey ceremony, which no measurement of this inventory ran                                                        | DFXswiss/wallet-api#257                                                                                                                                           |
| Page `/wallet/tx/:txid` (DFXswiss/app#2030)                                                                                                                                                                           | missing: not measured at a volume like production's; the heavy runs are held, and no run times this page yet (the full-stack workflow has no timing step and the harness's data is below production's volume); delivered by the page measurement of DFXswiss/app#2363, a heavy run once released                                                                                                                                                                                                                                            | reads `GET /v1/wallet/config`, then `POST /v1/wallet/bitcoin/:blockchain/account` (the account read depends on the config's networks), the order of `develop` unchanged, again after every end of the speed-up review; the slowest `POST account` above is over the bound alone | DFXswiss/wallet-api#250, DFXswiss/wallet-api#251 (the account call); DFXswiss/app#2363 (the page measurement); a measurement of the page needs a passkey ceremony |

## Open calls

Calls the app makes that cannot answer within 100 ms by their nature. This list grants nothing: only the owner decides
an exemption for each, and until then each one is open ([100-ms-rule.md](100-ms-rule.md), section 3).

| Call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Why it does not answer within 100 ms                                                                   | Proposal                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /v1/sell/paymentInfos/:id/confirm`, `PUT /v1/swap/paymentInfos/:id/confirm` (`confirmSell`, `confirmSwap`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | in their EIP-7702 branch they broadcast a transaction and wait for its confirmation inside the request | accept and return: answer once the transaction is broadcast, and the app follows its status with calls that each answer within 100 ms |
| `GET /v1/paymentLink/payment/wait` (point of sale), `GET /v1/lnurlp/wait/:id` (payment link)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | wait on purpose until the payment resolves, at most 60 s                                               | the opening and the answer once the payment resolved within 100 ms; the wait itself not counted                                       |
| `GET /v1/lnurlp/:id` with `timeout` (payment link, a route the DFX API exempts from the segment `wait`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | waits for a pending payment, up to the `timeout` the app sends (10 s)                                  | the opening and the answer once a payment is pending within 100 ms; the wait itself not counted                                       |
| `GET /v1/lnurlp/tx/:id` (payment link, a route the DFX API exempts from the segment `wait`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | waits for one confirmation of the payer's broadcast                                                    | accept and return: answer at once, and the app follows the status with calls that each answer within 100 ms                           |
| The event stream of wallet-api (switch `walletLiveUpdates`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | a live channel that stays open                                                                         | the opening and the preparation of every event within 100 ms; the time it stays open not counted                                      |
| The file downloads: the transaction, IP-log, onboarding and limit-request PDFs of the compliance screens, invoice and receipt PDFs of a transaction, the invoice of a purchase (`PUT /v1/buy/paymentInfos/:id/invoice`), `GET /v1/balance/pdf`, `GET /v1/custody/pdf`, the transaction CSV (`PUT /v1/transaction/detail/csv`, then `GET /v1/transaction/csv`), the stickers (`GET /v1/paymentLink/stickers`), the account data ZIP (`POST /v1/userData/download`), KYC files (`GET /v2/kyc/file/:id`), message files of support (`GET /v1/support/issue/:id/message/:messageId/file`, `GET /v1/realunit/support/:id/message/:messageId/file`), the RealUnit customer files, dossier ZIP and export (`GET /v1/realunit/compliance/customers/:id/files/:uid`, `GET /v1/realunit/compliance/customers/:id/dossier`, `GET /v1/realunit/compliance/customers/export`), and wallet-api's CoinTracking export and PDF receipt (`GET /v1/wallet/history/:id/receipt`) | a whole file in one answer, its size set by the file                                                   | files small enough to hold the bound, or a bound in bytes for the owner to decide                                                     |

## How it was measured

Measured 2026-12-17 on `develop` of this app (d9564fe), the DFX API (d63cb08), DFXswiss/wallet-api (b1b46a3) and
DFXswiss/front-api (bcad163), in the full-stack harness (`e2e-stack/`, a work machine of 8 ARM cores) with the data
the harness creates, which is far below production's volume. Three runs; the tables are run 3, the violations above
include runs 1 and 2.

- **Pages:** a signed-in customer (role User) and a staff member (role Admin, session proven with a hardware key and
  staff KYC clearance) open each page by an in-app navigation (the router's history), five times after one warm-up
  visit. A visit lasts from the navigation to the first moment at which no API request the visit started is open and
  no loading spinner is shown, stable for 150 ms. "Landed on" names the page the app redirected to. This end point is
  narrower than the rule's (the frame in which the page's content is visible, at a volume like production's), so these
  page figures are a lower bound; the pages were not measured with the rule's own end point.
- **API calls, backend:** the access line of the DFX API, which ends when the headers are written, so
  it is a lower bound of the rule's measure.
- **API calls, browser:** the browser's Resource Timing duration of each request to `api.dfx.swiss` (here front-api on
  the same machine), from the start of the request to its last byte: an upper bound of the server's time.
- **Production, from outside (Zurich, through Cloudflare):** the anonymous calls, 30 requests each and 200 each of the
  quotes, against a 404 of the backend as baseline (median 23.7 ms, slowest 46.9 ms). Every call's median lies within
  3 ms of the baseline; `PUT /v1/buy/quote` slowest 38.7 ms, `PUT /v1/sell/quote` 63.9 ms, `PUT /v1/swap/quote`
  52.1 ms, network included; none of 600 quote requests over 100 ms.

## Not measured

- Production's own server times of the signed-in calls: they are in the backend's latency view, which this measurement
  could not read.
- A volume like production's: the harness database holds only the rows of the measuring accounts.
- The calls only a visitor's action sends (an order and its confirmation, KYC steps, saves, uploads, downloads): the
  visits only opened pages, so the tables hold the reads of the pages and of the shell, and the open calls are listed
  from the code, not measured.
- The passkey wallet's calls to wallet-api (`/v1/wallet/*` beyond `GET /v1/wallet/config`): they need a passkey
  ceremony the measurement did not run.
- The Kundengelder page (`/dashboard/financial/kundengelder`) and its `GET /v1/dashboard/financial/kundengelder`:
  open. The call reads a whole year of `bank_tx` and `buy_crypto` rows on every request, without a cache, and only
  a volume like production's shows its time, which no local stack here holds (production's counts could not be read
  either). DFXswiss/app#2196 makes the page send one request instead of two (it no longer requests `GET /v1/bank`);
  the account completion and the diff names it moves into that call (DFXswiss/backend#7034) add no database
  statement, since the call loads the bank rows already. That added step, timed alone per call on one core:
  median 0.04 ms at the seed's shape (10 banks, 12 sheets, 15 diffs; production's bank table is of that size), 2.3 ms
  (slowest 6.1 ms) at ten times that shape, and 5.6 to 19.9 ms on the first call of a fresh process.
- The notes calls of `/notes` in the harness: the list `GET /v1/support/note` and the single note
  `GET /v1/support/note/:id`, which the page calls when the list carries no text (DFXswiss/backend#7123). They are
  measured in the DFX API's own spec against a real PostgreSQL with production's 368,871 accounts and 222 notes
  (production holds 33, 2026-12-22), as the service call against the database, slowest of 20 runs each: list 8.6 ms,
  search by text 4.9 ms, search by name 4.5 ms, notes of one account 4.4 ms, single note 13.1 ms (DFXswiss/app#2341).
- Pages whose state the measuring accounts did not reach: `/support/tickets`, `/support/issue` and `/account/mail` led
  to `/2fa`, `/account-merge` to `/kyc`, `/recommendation` to `/account`; pages with an id in the path were not opened.

## Pages

| Page                              | Role  | Landed on  | Median ms | p95 ms | Max ms |
| --------------------------------- | ----- | ---------- | --------: | -----: | -----: |
| `/account`                        | Admin | same       |      66.8 |   81.5 |   97.2 |
| `/account`                        | User  | same       |      63.1 |   64.8 |   95.6 |
| `/dashboard/financial/history`    | Admin | same       |      81.1 |   85.6 |   92.0 |
| `/tx`                             | Admin | same       |      63.5 |   63.9 |   71.3 |
| `/recommendation`                 | Admin | `/account` |      64.6 |   67.1 |   68.3 |
| `/recommendation`                 | User  | `/account` |      63.1 |   65.7 |   66.8 |
| `/tx`                             | User  | same       |      48.6 |   49.0 |   65.6 |
| `/support/tickets`                | Admin | `/2fa`     |      49.1 |   58.1 |   65.1 |
| `/sell`                           | User  | same       |      25.2 |   30.3 |   65.0 |
| `/link`                           | User  | same       |      48.5 |   61.6 |   65.0 |
| `/sell`                           | Admin | same       |      30.3 |   31.8 |   65.0 |
| `/routes`                         | Admin | same       |      29.9 |   31.8 |   61.3 |
| `/contact`                        | Admin | same       |      47.8 |   48.0 |   60.4 |
| `/contact`                        | User  | same       |      48.4 |   48.7 |   49.6 |
| `/profile`                        | Admin | same       |      47.7 |   48.5 |   49.1 |
| `/profile`                        | User  | same       |      48.1 |   48.5 |   48.9 |
| `/account/mail`                   | Admin | `/2fa`     |      45.4 |   48.4 |   48.9 |
| `/compliance/pending-chargebacks` | Admin | same       |      31.7 |   32.0 |   48.8 |
| `/support/issue`                  | Admin | `/2fa`     |      48.4 |   48.6 |   48.8 |
| `/link`                           | Admin | same       |      47.2 |   47.9 |   48.5 |
| `/kyc`                            | Admin | same       |      31.9 |   32.4 |   48.3 |
| `/account-merge`                  | Admin | `/kyc`     |      32.4 |   43.4 |   48.2 |
| `/support/tickets`                | User  | `/2fa`     |      32.5 |   32.7 |   47.5 |
| `/compliance`                     | Admin | same       |      31.1 |   31.5 |   47.4 |
| `/account/mail`                   | User  | `/2fa`     |      30.3 |   31.9 |   41.2 |
| `/dashboard/financial/overview`   | Admin | same       |      18.9 |   19.8 |   33.0 |
| `/admin/hardware-keys`            | Admin | same       |      26.1 |   31.9 |   32.5 |
| `/kyc`                            | User  | same       |      31.9 |   32.1 |   32.4 |
| `/realunit`                       | Admin | same       |      29.3 |   30.5 |   32.3 |
| `/support/issue`                  | User  | `/2fa`     |      30.4 |   31.8 |   32.2 |
| `/account-merge`                  | User  | `/kyc`     |      30.2 |   30.6 |   32.0 |
| `/compliance/call-queues`         | Admin | same       |      15.0 |   15.1 |   31.9 |
| `/routes`                         | User  | same       |      15.4 |   26.4 |   31.8 |
| `/compliance/kyc-stats`           | Admin | same       |      29.7 |   30.7 |   30.7 |
| `/safe`                           | Admin | same       |      14.4 |   28.3 |   30.6 |
| `/2fa`                            | Admin | same       |      27.9 |   28.5 |   28.6 |
| `/safe`                           | User  | same       |      14.2 |   14.5 |   27.4 |
| `/compliance/mros`                | Admin | same       |      14.9 |   15.3 |   26.7 |
| `/buy/info`                       | Admin | same       |      14.6 |   14.7 |   26.5 |
| `/compliance/custody-orders`      | Admin | same       |      14.6 |   15.2 |   25.9 |
| `/compliance/recalls`             | Admin | same       |      14.8 |   15.4 |   25.3 |
| `/compliance/kyc-files`           | Admin | same       |      14.7 |   15.2 |   24.7 |
| `/support/dashboard`              | Admin | same       |      13.6 |   13.7 |   24.5 |

Every other page measured stayed at or below 19.0 ms: `/`, `/2fa` (User), `/buy`, `/buy/info` (User),
`/buy/personal-iban`, `/compliance/bank-tx/unassigned`, `/compliance/pending-merges`, `/compliance/transactions`,
`/connect`, `/dashboard/financial/expenses`, `/dashboard/financial/liquidity`, `/dashboard/financial/live`,
`/hardware-key`, `/invoice`, `/kyc/log`, `/login`, `/login/mail`, `/login/wallet`, `/notes`, `/payment-link`, `/pl`,
`/sell/info`, `/sepa`, `/settings`, `/sitemap`, `/stickers`, `/support`, `/support/dashboard/all`, `/support/debug`,
`/swap`, `/templates` and `/wallet`, for both roles where both opened them.

## API calls

The backend's own time (access line) and the browser's time through front-api of every call the visits made, slowest
first. Every call not listed stayed at or below 5.8 ms at the backend and 12.1 ms in the browser.

| Call                                   | Requests | Backend median ms | Backend max ms | Browser median ms | Browser max ms |
| -------------------------------------- | -------: | ----------------: | -------------: | ----------------: | -------------: |
| `GET /v1/transaction/detail`           |       32 |              46.1 |           72.0 |              51.1 |           77.5 |
| `GET /v2/kyc`                          |       76 |              17.5 |           43.9 |              20.1 |           49.7 |
| `GET /v1/paymentLink/config`           |       10 |              10.7 |           36.0 |              15.4 |           41.7 |
| `POST /v1/auth`                        |        2 |              17.8 |           31.8 |                 - |              - |
| `GET /v1/transaction/unassigned`       |       32 |              16.2 |           30.8 |              25.4 |           43.9 |
| `GET /v1/support/pending-chargebacks`  |        5 |              21.6 |           28.8 |              24.1 |           33.0 |
| `GET /v2/user/ref`                     |       22 |              13.9 |           24.5 |              17.0 |           28.3 |
| `GET /v1/fiat`                         |        5 |               5.8 |           24.3 |              33.7 |           33.7 |
| `GET /v1/support/pending-transactions` |        6 |              10.0 |           21.8 |              14.2 |           27.1 |
| `PUT /v2/kyc`                          |       34 |              14.3 |           19.4 |                 - |              - |
| `GET /v1/support/call-queues`          |       11 |               7.4 |           17.4 |              14.6 |           27.3 |
| `GET /v2/kyc/2fa`                      |       30 |              11.7 |           17.3 |              14.1 |           21.5 |
| `GET /v2/user/profile`                 |       22 |               9.3 |           17.0 |              13.6 |           23.0 |
| `GET /v1/sell/address-check`           |       10 |              10.6 |           14.4 |              13.2 |           18.4 |
| `GET /v1/support/pending-reviews`      |        6 |              10.5 |           12.3 |              13.7 |           29.1 |
| `GET /v1/route`                        |       10 |               5.3 |           11.7 |               8.2 |           16.0 |
| `GET /v1/support/issue/clerk`          |        1 |              11.4 |           11.4 |              17.0 |           17.0 |
| `POST /v2/kyc/2fa`                     |       40 |               8.9 |           11.0 |                 - |              - |
| `GET /v1/support/kycFileStats`         |        5 |               9.4 |           10.7 |              12.5 |           15.7 |
| `GET /v1/realunit/admin/transactions`  |        5 |               3.6 |           10.1 |               9.2 |           16.6 |
| `GET /v1/realunit/admin/quotes`        |        5 |               5.9 |            8.7 |              12.8 |           16.0 |
| `GET /v1/bankAccount`                  |        2 |               6.6 |            6.6 |              13.0 |           13.0 |
| `GET /v1/hardwareKey`                  |       10 |               4.9 |            6.5 |               9.1 |           22.1 |
| `GET /v1/mros`                         |        5 |               5.8 |            6.1 |               8.3 |           10.9 |
| `GET /v1/balance/pdf/blockchains`      |       22 |               0.4 |            0.9 |              11.2 |           20.3 |
| `GET /v2/user`                         |        4 |               3.9 |            6.0 |              13.1 |           17.9 |
| `GET /v1/asset`                        |        7 |               1.6 |            2.4 |               6.8 |           15.3 |

The browser does not name the method of a request, so a `PUT` or `POST` shares the browser's row of its path; "-"
marks a call the browser's figures do not separate.

## Support template calls

The three calls of the support template picker, the token picker and the issue composer (DFXswiss/app#2206).
`POST /v1/support/template/resolve` broke the rule until its repair DFXswiss/backend#7131 was merged; the first table
is the measurement through front-api before that repair, the second the repair's own measurement before and after it.

### Before the repair

Measured 2026-12-22 on DFXswiss/backend `develop` (91a1e2e) and DFXswiss/front-api `develop` (4aa6d9c) with the
harness's API environment (`e2e-stack/env/api.env`) and Postgres 16, on a work machine of 1 ARM core and 2 GiB that
ran the database, the API, front-api and the client together. A Support session (proven hardware key) sent each call
100 times after 5 warm-up requests through front-api, one after another, timed from the request to its last byte; the
backend column is the API's access line of the same requests. The account held 1, 100 and 1,000 synthetic completed
buy transactions (one transaction with its `bank_tx` and `buy_crypto` rows, copied by SQL); no production data. The
API then filled a template from the newest 100 transactions of the account, so a larger account read the same rows.

| Call                                                     | Volume             | Median ms | p95 ms | Max ms | Over 100 ms |
| -------------------------------------------------------- | ------------------ | --------: | -----: | -----: | ----------: |
| `GET /v1/support/template/tokens`                        | -                  |       0.9 |    2.4 |    4.7 |     0 / 100 |
| `POST /v1/support/template/placeholders`                 | 76 characters      |       1.1 |    2.7 |    4.3 |     0 / 100 |
| `POST /v1/support/template/placeholders`                 | 3,709 characters   |       1.1 |    2.2 |    5.1 |     0 / 100 |
| `POST /v1/support/template/resolve` (issue)              | 1 transaction      |      41.8 |  173.8 |  220.7 |    11 / 100 |
| `POST /v1/support/template/resolve` (account)            | 1 transaction      |      24.4 |   36.5 |  138.1 |     3 / 100 |
| `POST /v1/support/template/resolve` (issue, transaction) | 1 transaction      |      28.3 |   31.5 |  187.8 |     2 / 100 |
| `POST /v1/support/template/resolve` (issue)              | 100 transactions   |      56.2 |   60.9 |  320.1 |     2 / 100 |
| `POST /v1/support/template/resolve` (account)            | 100 transactions   |      51.9 |   95.8 |  288.9 |     4 / 100 |
| `POST /v1/support/template/resolve` (issue, transaction) | 100 transactions   |      57.3 |   73.9 |  261.3 |     2 / 100 |
| `POST /v1/support/template/resolve` (issue)              | 1,000 transactions |      57.6 |   62.4 |  266.2 |     2 / 100 |
| `POST /v1/support/template/resolve` (account)            | 1,000 transactions |      53.4 |   60.0 |  271.0 |     2 / 100 |

At the backend (access line, all requests of the run): `tokens` 106 requests, slowest 2.8 ms; `placeholders` 210
requests, slowest 2.0 ms; `resolve` 840 requests, mean 50.5 ms, slowest 317.3 ms, 24 over 100 ms. `resolve` broke the
rule. Not measured: the production count of transactions per account (no read of production was available) and the
case with a chosen transaction at 1,000 transactions, whose copied rows share one creation time.

### After the repair (DFXswiss/backend#7131)

DFXswiss/backend#7131 makes `resolve` read only the transactions its placeholders need, each by the account's index
(the chosen one, the issue's, the newest and the oldest), instead of the account's newest 100 with their relations; it
also resolves a chosen transaction older than the newest 100, which was refused with 400 before. Its measurement: the
API's real stack over HTTP (guards, validation, `SupportService` and `TransactionService`) on PostgreSQL 16 with
synthetic rows only (20,004 accounts, 201,101 transactions), on a work machine of 1 ARM core and 2 GiB; server time
per request from the first middleware to the last byte, 120 requests per volume after 10 warm-up requests, 6 request
kinds (account and last, first, issue, the newest chosen, the oldest chosen, a transaction of another account). It was
not measured through front-api.

| Account transactions | Before median / p99 / max ms | Before over 100 ms | After median / p99 / max ms | After over 100 ms |
| -------------------: | ---------------------------: | -----------------: | --------------------------: | ----------------: |
|                    1 |       19.51 / 93.46 / 100.19 |                  1 |        6.15 / 15.39 / 24.02 |                 0 |
|                  100 |       49.02 / 70.10 / 277.69 |                  1 |        5.42 / 38.16 / 62.61 |                 0 |
|                1,000 |      48.76 / 134.92 / 215.91 |                  2 |        5.72 / 16.65 / 21.52 |                 0 |

Not measured there: accounts with more than 1,000 transactions (the newest and oldest reads sort all rows of the
account with only the `userDataId` index), production hardware and production's own latency view.

## Buy quote calls

The two calls the buy screens `/buy` and `/buy/info` wait for to show the payment details: `GET /v1/fiat` (with
`personalIbanAvailable`) and the buy quote `PUT /v1/buy/paymentInfos` (with `collectionAccount` and
`collectionPaymentRequest`), DFXswiss/app#2198. The app sends no other request for these fields; the figures are the
backend's own measurements, not repeated here.

The rows come from DFXswiss/backend#7036 (2026-12-23, its head 1910cec, runs tr-47c69e400ac3 and
tr-c3977df37c30): the API's real stack over HTTP (middlewares, global guard, interceptors, validation pipe and exception
filter) on PostgreSQL 16 with synthetic rows only, on a work machine of 1 ARM core and 2 GiB that ran the database, the
server and the client; server time from the first middleware to the last byte. `GET /v1/fiat` read 200 fiats, 300
countries, 400 transaction specifications and 200 settings. The quote ran with the real guards, `BuyController`,
`BuyService`, `VirtualIbanService` and `BankService` on 1,000,000 accounts with DFX-held personal IBANs; the price and fee
calculation, the payment-info check and the transaction-request write were stubbed.

| Call, setup                                                                | Requests | Median ms | p99 ms | Max ms | Over 100 ms |
| -------------------------------------------------------------------------- | -------: | --------: | -----: | -----: | ----------: |
| `GET /v1/fiat`, caches warm                                                |      500 |      3.90 |  24.57 |  32.13 |           0 |
| `GET /v1/fiat`, every cache refilled in the request                        |      500 |     12.44 |  63.23 | 119.06 |           1 |
| `GET /v1/fiat`, first request after 11 s idle (3 new database connections) |        5 |     14.69 |  20.15 |  20.15 |           0 |
| `PUT /v1/buy/paymentInfos`, bank caches warm                               |      300 |     26.19 |  60.80 | 173.88 |           2 |
| `PUT /v1/buy/paymentInfos`, bank cache refilled in the request             |      100 |     26.46 |  55.71 | 107.10 |           1 |

The `GET /v1/fiat` request over the bound used 146 ms of process CPU against 14 ms at the median refill, with every read
stretched alike. Of the three quotes over the bound one waited 81 ms for one `COMMIT`; the cause of the other two and of
the p99 over 50 ms is not found yet; none of them in a read the quote's collection account adds (an in-memory
account-holder check before the `getBank` read the quote already made). The `GET /v1/fiat` overrun has no repair yet.

Not measured: the browser's time of the buy screens with these fields, production hardware and production's own latency
view, production's row counts (the volumes are assumed upper bounds), and the quote's stubbed price, fee and write path.

## Manual bank transaction call

`POST /v1/bankTx/manual`, which the Admin screen `/sepa/manual` sends (DFXswiss/app#2195, DFXswiss/backend#7033). The
route builds the statement and stores it through the statement import (`BankTxService.storeSepaFile`): it reads the
special external accounts, looks for a `bank_tx` row with the same `accountServiceRef`, classifies the entry by the
known bank IBANs, inserts one `transaction`, one `bank_tx_batch` and one `bank_tx` row in one database transaction and
reads the bank of the account IBAN.

Measured 2026-12-23 on DFXswiss/backend `develop` (f3cf6ac, which holds DFXswiss/backend#7033) and DFXswiss/front-api
`develop` (4aa6d9c) with the harness's API environment (`e2e-stack/env/api.env`) and PostgreSQL 16.16, on a work
machine of 1 ARM core and 2 GiB that ran the database, the API, front-api and the client together. The API was
compiled with `tsc --noCheck` (the type check of the whole backend does not fit into 2 GiB; the emitted code and its
decorator metadata are those of a full build). Synthetic rows only, no production data: 1,000,000 `transaction`,
500,000 `bank_tx`, 50,000 `bank_tx_batch` and 2,000 `special_external_account` rows (200 of them multi-account rows),
the counts DFXswiss/backend#7033 measured with. An Admin session (proven hardware key) sent the call 150 times after 10
warm-up requests through front-api, one after another with a new entry each, timed from the request to its last byte;
the backend column is the API's access line of the same requests. Each request waited for the next full second,
because the statement's identification carries the time to the second and a second entry in the same second is refused
as a duplicate statement (`bank_tx_batch.identification` is unique).

| Call                     | Measured at       | Requests | Median ms | p95 ms | p99 ms | Max ms | Over 50 ms | Over 100 ms |
| ------------------------ | ----------------- | -------: | --------: | -----: | -----: | -----: | ---------: | ----------: |
| `POST /v1/bankTx/manual` | through front-api |      150 |      7.36 |  13.71 |  26.32 |  35.70 |          0 |           0 |
| `POST /v1/bankTx/manual` | backend           |      150 |      5.85 |  10.47 |  16.03 |  17.49 |          0 |           0 |

The first request after the API's start, with every cache refilled in the request, took 23.4 ms at the backend; the
ten warm-up requests 7.6 to 17.1 ms. Every database statement of a request runs inside its request, so none took more
than the request's 17.49 ms at the backend; the times of single statements were not recorded. Not measured: the
liquidity balance update the stored statement publishes after the answer (outside the request), production hardware,
production's own latency view and production's row counts (the volumes are those of DFXswiss/backend#7033, not read
from production).

## Passkey wallet speed-up calls

The calls of the speed-up of the passkey wallet (DFXswiss/app#2030, wallet-api's switch `bitcoinSpeedUp`, off in STG
and PRD) and the page that sends them, `/wallet/tx/:txid` (`passkey-tx-detail.tsx`). Their figures and the missing ones
stand in the known violations above. wallet-api owns the calls; no figure was measured by this app, and none is
invented: each entry names the figure wallet-api published and its source, or says that none is published. Read on
2026-12-24 from wallet-api `develop` (e2f8b71, `docs/100-ms-rule.md`, section "Inventory") and its issues #248, #250,
#251, #257 and #258; the repairs belong to wallet-api. wallet-api's inventory has a line for the incoming prepare route
(180.7 ms on the CI's runners, #258) and none for the outgoing one, nor for `GET fees`, `GET settings`, the release
`POST prepare/:prepareId/cancel` or `POST prepare/:prepareId/confirm/begin`.

While the heavy runs are held, a figure that only such a run delivers may be missing; it is entered here as not
measured, with the reason and the run or issue that delivers it, and does not block the merge; it is measured once the
heavy runs are released. The wallet-api issues stay open under wallet-api's strict rule, and `bitcoinSpeedUp` stays off
in STG and PRD.

- The two prepare routes: once per click on Speed up, Apply or the confirmation of the speed-up review, outgoing for an
  outgoing payment, incoming for a child that pays for an incoming payment.
- `POST prepare/:prepareId/cancel`: the release of a prepared speed-up the review no longer shows, before the next
  prepare, when the review closes or ends, and after a declined confirmation.
- `POST prepare/:prepareId/confirm/begin`: the confirmation, before the passkey ceremony, while wallet-api's switch
  `transactionConfirmation` is on.
- `POST submit`: the confirmation, after the signature, and Try again (also as the outcome of a kept payment, the same
  route with the `prepareId` alone).
- `POST account`: the page at every visit and after every end of the review, and the review when it opens.
- `GET fees`: the review when it opens.
- `GET settings`: the review when it opens, only while the app's switches `walletFiatValues` and `walletDataCentral`
  are on.
- `GET config`: the page at every visit, after every end of the review and at every live event, and the payment gate
  while it does not know wallet-api's switch `transactionConfirmation` yet.

The state module (`passkey-speed-up-state.ts`) makes no call of its own: it reads the switch from the page's config.

Not measured: every figure of these calls end to end at front-api, the page with the rule's own end point, a volume like
production's and production's own figures. The passkey wallet's calls need a passkey ceremony, which no measurement of
this inventory ran (section "Not measured").
