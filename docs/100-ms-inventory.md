# 100 ms inventory of app.dfx.swiss

The pages of the app and the API calls their visits made, with their measured figures, and the calls that cannot
answer within 100 ms by their nature, for the rule in [100-ms-rule.md](100-ms-rule.md).
A violation stays listed until its repair is merged. A figure that only a held heavy run can deliver may be missing
while the owner holds the heavy runs; the page or call is then listed in "Not measured while the heavy runs are held"
([100-ms-rule.md](100-ms-rule.md), section 4).

## Last load time of every page

The last measured time of every page is in `docs/response-times.csv`: one row per page, `duration_ms` measured as
[100-ms-rule.md](100-ms-rule.md), section 2 says, `measured_at` in UTC. The time of `/mail-login` also holds the full
load of the app at `/account`, where the sign-in ends. Both columns are `0` while no such measurement is recorded: never
measured and therefore due, not a load of 0 ms. A median or a time without its timestamp is left out. The file is
renewed from recorded lines, never by hand:

```sh
node scripts/response-times/update.js requests.log
```

The last column `ignored_until` is empty, or the time until which the row holds nothing back; only the script sets it
([CONTRIBUTING.md](../CONTRIBUTING.md#heavy-tests-and-response-times)).

The script reads lines with a record `response-time <time> <duration>ms <status> <page>`, replaces a row only with a
newer record (of two of the same millisecond the slower one counts), keeps the other rows, gives a page the code adds a
row and drops the row of a page the code no longer has. `--check` fails when a page has no row or more than one, a row
has no page or cannot be read, or the rows are out of order; the light check "Check route ownership" runs it for every
pull request. A missing or old measurement never fails it. Only a page the code has reaches the file, with its parameters
as `{name}`, so it holds no identifier. Failed and aborted loads and records with a time that does not exist or is still
to come are left out and counted in the output, those over 100 ms on a line of their own.

`node scripts/response-times/measure.js` measures a page on a small stack of its own and hands its record to the script
above ([how](../e2e-stack/README.md#measuring-the-load-time-of-a-page)). That stack holds few rows, so such a time
shows how fast the page is with little data; it is not the measurement at a volume like production's that
[100-ms-rule.md](100-ms-rule.md), section 4 asks for. Each value is one single load, and single loads of the same page
scatter widely (on 2026-12-24 `/pl` took 383.5 and 162.8 ms, `/wallet/tx/{txid}` 62.5 and 298.7 ms), so a row says how
long the last load took, not how long the page usually takes. Production serves the pages as static files and records
no page load, so its logs fill no row today.

## Known violations and calls at the bound

| What                                                                                                              | Figures                                                                                                                                                                                                                                                        | Cause                                                                                                                                                                                    | Repair                                               |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `GET /v1/sell/address-check`                                                                                      | 5,019 ms and 5,023 ms, 2 of 20 requests (backend's own time); the others 8 to 14 ms                                                                                                                                                                            | calls the screening provider inside the request (deadline 15 s)                                                                                                                          | a pull request of the DFX API, DFXswiss/packages#373 |
| Page `/dashboard/financial/history` (staff)                                                                       | median 81.1 to 82.3 ms, slowest 109.7 ms (1 visit of 10 over 100 ms)                                                                                                                                                                                           | the browser's work after its data is there; its requests take 2 to 9 ms                                                                                                                  | DFXswiss/app#2207                                    |
| `GET /v1/transaction/detail`, waited for by `/tx`                                                                 | median 46.1 ms, slowest 72.0 ms at the backend (77.5 ms in the browser)                                                                                                                                                                                        | over the 50 ms of a request a page waits for; reads every transaction of the account in one unpaged answer                                                                               | none yet                                             |
| Page `/account`                                                                                                   | median 63.1 to 66.8 ms, slowest 97.2 ms                                                                                                                                                                                                                        | 3 ms under the bound at its slowest visit; waits for its requests one after another                                                                                                      | none yet                                             |
| `GET` and `PUT /v2/kyc` of a customer with a mail, waited for by `/kyc`, `/contact`, `/profile` and `/link`       | at the seeded volume: median 134.3 ms, slowest 273.2 ms at the backend, 35 of 35 requests over 50 ms (section "Pages of the customer's KYC capabilities at a seeded volume")                                                                                   | looks up the accounts with the same mail by a scan of `user_data`, which has no index on its mail; about 100 ms per statement                                                            | none yet                                             |
| `GET /v1/transaction/detail` and `GET /v1/transaction/unassigned`, waited for by `/account`                       | at the seeded volume: detail median 99.3 to 124.5 ms, slowest 169.5 ms; unassigned median 62.5 to 63.3 ms, slowest 85.7 ms at the backend; 27 of 30 requests over 50 ms                                                                                        | not traced                                                                                                                                                                               | none yet                                             |
| `GET /v2/user/ref`, `GET /v2/user`, `GET /v2/kyc/2fa` and the staff account's `GET /v2/kyc`                       | at the seeded volume: slowest 68.9, 51.4, 51.6 and 96.2 ms at the backend; 9 of 40 requests over 50 ms                                                                                                                                                         | not traced; they ran on one core beside the slower calls                                                                                                                                 | none yet                                             |
| Pages `/kyc`, `/profile`, `/contact` and `/link` of a customer, `/account` and `/support/issue` of a staff member | at the seeded volume: medians 147.4, 281.0, 386.6, 389.9, 151.8 and 58.3 ms; slowest 191.2, 295.2, 490.1, 392.5, 275.6 and 102.0 ms (`/contact` and `/link` led to `/account`, `/support/issue` to `/2fa`)                                                     | wait for the calls above                                                                                                                                                                 | none yet                                             |
| `GET /v1/fiat`, waited for by `/buy` and `/buy/info`                                                              | with every cache refilled in the request: p99 63.2 ms, over the 50 ms of a request a page waits for; 1 of 500 requests over 100 ms (119.1 ms at the backend)                                                                                                   | the backend refills its fiat, country and specification caches inside the request                                                                                                        | none yet                                             |
| `PUT /v1/buy/paymentInfos` (buy quote)                                                                            | over the 50 ms of a request a page waits for: p99 60.8 ms with warm caches, 55.7 ms with the bank cache refilled (the count over 50 ms was not recorded); 2 of 300 requests over 100 ms (173.9 and 171.3 ms), 1 of 100 with the bank cache refilled (107.1 ms) | not found yet: a p99 over 50 ms and three requests over 100 ms in the quote's own work; one of the three waited 81 ms for one COMMIT; none in a read the quote's collection account adds | none yet                                             |
| TaxResidence calls of DFXswiss/backend#6927                                                                       | `PUT /v1/kyc/admin/step/:id` on a TaxResidence step and `PUT /v2/kyc/data/tax/:id` of the largest passive entity: 26 of 6,200 requests over 100 ms with control routes in turns, 7 of 3,100 alone, slowest 191.9 ms; at the backend, not through front-api     | while the API process collects its heap, the collector's helper threads take the one core of the machine (1 core, 2 GiB) from the request; no statement took longer than 39.3 ms         | none yet                                             |
| `GET /v2/kyc/data/tax/:id`, waited for by the step `TaxResidence` of `/kyc`                                       | over the 50 ms of a request a page waits for: slowest 51.9 ms of 600 requests in a run of the TaxResidence calls alone (0 over 100 ms); with control routes in turns 0 of 1,200 over 100 ms, slowest 30.8 ms; at the backend, not through front-api            | not recorded by the backend's inventory (DFXswiss/backend#6927 at cc8fea14); 3 statements                                                                                                | none yet                                             |
| Pages over 100 ms in [response-times.csv](response-times.csv)                                                     | the time in their rows, one load each with the code of the page already there                                                                                                                                                                                  | not traced; the database, the backends and the browser of the small stack share one core                                                                                                 | none yet                                             |

## Not measured while the heavy runs are held

Pages and calls a pull request added or changed whose figure only a heavy run can deliver, entered while the owner
holds the heavy runs ([100-ms-rule.md](100-ms-rule.md), section 4). Each entry names the page or call, the reason it is
not measured, the run that will deliver the figure and the pull request that entered it. A missing figure here does not
block the merge. When the owner releases the heavy runs, every entry is measured and leaves this list with its figures;
a value over the bound goes into the known violations.

| Page or call                                                                                                                                                                                                                            | Reason it is not measured                                                                                                                                                                                     | Run that will deliver the figure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Entered by        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Page: the step `TaxResidence` of `/kyc`                                                                                                                                                                                                 | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| Page: the staff tab "Steuerlicher Wohnsitz" (`/compliance/user/:id/kyc`)                                                                                                                                                                | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                              | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| `PUT /v2/kyc/data/tax/:id`                                                                                                                                                                                                              | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| `PUT /v1/kyc/admin/step/:id` on a TaxResidence step                                                                                                                                                                                     | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| `POST /v1/kyc/admin/log` of the tab                                                                                                                                                                                                     | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| `GET /v1/support/pending-reviews/items` of the type `TaxResidence`                                                                                                                                                                      | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                                                       | DFXswiss/app#2038 |
| Page: `/buy` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/buy/paymentInfos`                                                                                                                                           | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/buy` opens the page with the refused quote                                                                                                                                                                                                                  | DFXswiss/app#2038 |
| Page: `/buy/info` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/buy/paymentInfos`                                                                                                                                      | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/buy/info` opens the page with the refused quote                                                                                                                                                                                                             | DFXswiss/app#2038 |
| Page: `/sell` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/sell/paymentInfos`                                                                                                                                         | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/sell` opens the page with the refused quote                                                                                                                                                                                                                 | DFXswiss/app#2038 |
| Page: `/sell/info` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/sell/paymentInfos`                                                                                                                                    | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/sell/info` opens the page with the refused quote                                                                                                                                                                                                            | DFXswiss/app#2038 |
| Page: `/swap` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/swap/paymentInfos`                                                                                                                                         | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and an API that has DFXswiss/backend#6927 and serves swaps (feature flag `swap`, process `Swap`), at a volume like production's, that records this time, started by a person once the owner releases the heavy runs; the `/swap` case of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the page with the refused quote and is skipped against the harness's API, which mounts no swap routes: no case has opened it                                                   | DFXswiss/app#2038 |
| Page: `/safe` with the hint of `TaxResidenceRequired` in its order form (deposit, withdrawal, swap); the form waits for the custody order, `POST /v1/custody/order` or, for an account with an id, `POST /v1/custody/account/:id/order` | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and an API that has DFXswiss/backend#6927 and takes custody orders (feature flags `custody` and `custodyWalletLogin` with their processes; for the swap also `swap`), at a volume like production's, that records this time, started by a person once the owner releases the heavy runs; the Safe cases of `e2e-stack/specs/kyc-tax-residence.spec.ts` open the three forms with the refused order and are skipped against the harness's API: no case has opened them yet | DFXswiss/app#2038 |
| Page: `/wallet/buy` (the buy form of the passkey wallet, `src/components/home/wallet-trade.tsx`) with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/buy/paymentInfos`                                                       | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/wallet/buy` opens the page with the refused quote while the app switch `walletTradePages` is on                                                                                                                                                             | DFXswiss/app#2038 |
| Page: `/wallet/sell` (the sell form of the passkey wallet, `src/components/home/wallet-trade.tsx`) with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/sell/paymentInfos`                                                    | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/wallet/sell` opens the page with the refused quote while the app switch `walletTradePages` is on                                                                                                                                                            | DFXswiss/app#2038 |
| Page: the step `TaxResidence` of `/profile` (the same KYC screen as `/kyc`); it waits for `GET /v2/kyc/data/tax/:id`                                                                                                                    | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; no case of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the step on this route                                                                                                                                                                                                                                                  | DFXswiss/app#2038 |
| Page: the step `TaxResidence` of `/contact` (the same KYC screen as `/kyc`); it waits for `GET /v2/kyc/data/tax/:id`                                                                                                                    | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; no case of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the step on this route                                                                                                                                                                                                                                                  | DFXswiss/app#2038 |
| Page: the Pending Reviews overview of `/compliance` with the row TaxResidence; it waits for the existing `GET /v1/support/pending-reviews`                                                                                              | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the case "staff find a pending self-certification in the Pending Reviews overview and open it from its row" of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens it                                                                                                                                                                  | DFXswiss/app#2038 |
| Page: the other review tabs of `/compliance/user/:id/kyc` (the save path, the staff actions and the panel they share with the tab "Steuerlicher Wohnsitz"); they read the account with the screen's existing load                       | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([100-ms-rule.md](100-ms-rule.md), section 1); that harness is a heavy suite held by the owner | a run of `full-stack-e2e.yml` with `app=2038` and `backend=6927` at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the case "staff see no tab Steuerlicher Wohnsitz for an account without the step, also when the URL names it" of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the screen with its other tabs, and no case of that spec saves on another tab                                                                                     | DFXswiss/app#2038 |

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
- A volume like production's in the run of 2026-12-17: the harness database held only the rows of the measuring
  accounts. Six pages were measured at a synthetic volume in the section "Pages of the customer's KYC capabilities at
  a seeded volume".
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
- Pages whose state the measuring accounts did not reach: `/support/tickets` and `/account/mail` led to `/2fa`,
  `/account-merge` to `/kyc`, `/recommendation` to `/account`; pages with an id in the path were not opened.
  `/support/issue` is measured in the section "Support ticket form".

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

## Support ticket form

The account's ticket form `/support/issue` (DFXswiss/app#2197). The rows of `/support/issue` in the table above are
from the run of 2026-12-17, whose accounts landed on `/2fa`.

Measured 2026-12-23 on the app of DFXswiss/app#2197 (9486454) built as the harness's frontend image builds it (API
`http://localhost:3000`, feature set `test`; without source maps, type check and lint, which change no emitted code),
DFXswiss/backend `develop` (e399d87) and DFXswiss/front-api `develop` (4aa6d9c), with the harness's API environment
(`e2e-stack/env/api.env`), its seed and its boot-cached rows, on PostgreSQL 16.16 and a work machine of 1 ARM core and
2 GiB that ran the database, the API, front-api, the app's files and the browser (Chromium 159, headless) together. The
API was compiled with `tsc --noCheck` (the emitted code is that of a full build). wallet-api did not run; no visit
called `/v1/wallet/*`. The data is the harness's, far below production's volume: the accounts hold no transaction.

Two customers (role User), created as the harness's `createUser` creates them (sign-up by signature login, the mail by
`PUT /v2/user/mail`): one at KYC level 0, one at KYC level 50 with the deposit limit 1,000,000,000, both written by
SQL as the starting state of `e2e-stack/specs/customer-kyc-capabilities.spec.ts` writes them. Both reached the form
without 2FA. The method is that of "How it was measured", from `/account`: one warm-up visit and five measured ones;
the visit's end also waits for the last change of the page's DOM, so a visit without a request lasts until the form
is rendered. The browser's time of a request is its request timing from the start to the last byte; the backend's is
its access line.

| Opened by         | Account      | Landed on | Median ms | p95 ms | Max ms | API requests per visit |
| ----------------- | ------------ | --------- | --------: | -----: | -----: | ---------------------: |
| in-app navigation | KYC level 0  | same      |       3.9 |    4.8 |    5.0 |                      0 |
| in-app navigation | KYC level 50 | same      |       8.2 |   17.5 |   19.6 |                      0 |

The warm-up visits took 20.5 and 16.9 ms. Opened in the app, the form sends no request: the user and its capabilities
are those the app loaded at its start. The page holds the bound in these visits.

### Cold load of `/support/issue`

A full load of the address in a new tab is no in-app visit; its bounds are those of the build ([100-ms-rule.md](100-ms-rule.md),
section 2), so these figures are reported beside the page's, not as a violation of the page bound. Measured in the same
run and the same way, with the full load in place of the in-app navigation:

| Opened by                | Account      | Landed on | Median ms | p95 ms | Max ms | API requests per visit |
| ------------------------ | ------------ | --------- | --------: | -----: | -----: | ---------------------: |
| full load of the address | KYC level 0  | same      |     147.8 |  179.8 |  185.0 |                     10 |
| full load of the address | KYC level 50 | same      |     146.8 |  185.4 |  193.8 |                     10 |

The warm-up loads took 173.3 and 167.0 ms. A full load starts the app and waits for the shell's calls (both accounts,
ten measured loads):

| Call                         | Requests | Backend median ms | Backend max ms | Browser median ms | Browser max ms | Over 50 ms |
| ---------------------------- | -------: | ----------------: | -------------: | ----------------: | -------------: | ---------: |
| `GET /v1/setting/infoBanner` |       10 |              23.3 |           31.5 |              36.6 |           58.6 |          1 |
| `GET /v2/user`               |       20 |               7.7 |           19.9 |              37.6 |           56.2 |          3 |
| `GET /v1/bankAccount`        |       10 |              12.5 |           26.3 |              37.6 |           55.2 |          1 |
| `GET /v1/language`           |       10 |               0.4 |            2.9 |              20.2 |           41.5 |          0 |
| `GET /v1/auth/invite/config` |       10 |               1.1 |            2.9 |              23.5 |           37.8 |          0 |
| `GET /v1/asset`              |       20 |               4.5 |            8.7 |              19.2 |           36.5 |          0 |
| `GET /v1/fiat`               |       10 |                 - |              - |               2.0 |           20.0 |          0 |
| `GET /v1/country`            |       10 |               4.0 |            5.8 |               7.2 |           14.9 |          0 |

No request took over 100 ms. front-api answered `GET /v1/fiat` from its cache (no access line) and forwarded
`GET /v1/country` to the API, because its own database read of the country failed (front-api `develop` reads the
column `country.taxTinIndividual`, which backend `develop` does not have). The 50 ms of a request a page waits for
apply at its server: at the backend every call stayed within them (at most 31.5 ms); front-api's own time was not
recorded in this run, and the five requests over 50 ms are browser times, from the start of the request to its last
byte on a machine that also ran the browser, an upper bound of the server's time. The pages of the table "Pages" were opened only in the app, so no other page has a cold-load
figure to compare. Not measured: a staff account (role Admin, which needs a proven hardware key), a volume like
production's and production hardware.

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

## Pages of the customer's KYC capabilities at a seeded volume

The pages DFXswiss/app#2197 changes or links to, `/account`, `/kyc`, `/contact`, `/profile`, `/link` and
`/support/issue`, measured at a synthetic volume shaped like production's.

Measured 2026-12-23 on the app sources of DFXswiss/app#2197 (a30c57e, whose production files under `src/` equal
9e7c7bc; only the test file `src/__tests__/support-issue-receiver-iban.test.tsx` differs), DFXswiss/backend
`develop` (d8f619e) and DFXswiss/front-api `develop` (ef53aa6), built and run as in the section "Support ticket form"
(the same harness environment, PostgreSQL 16.16, Chromium 159 headless, `tsc --noCheck` for the API, no wallet-api),
on a work machine of 1 ARM core and 2 GiB that ran all of them together. Before the API started, a synthetic seed
(no production data; written by SQL with triggers off) added to the harness's rows: 370,000 accounts (`user_data`),
450,000 users, 1,480,000 KYC steps (four per account), 1,000,000 transactions, 150,000 buy routes, 80,000 sell and
40,000 swap routes (`deposit_route`) and 200,000 bank accounts (`bank_data`), then `ANALYZE`. The measuring accounts
themselves hold no transaction.

The method is that of "How it was measured": in-app navigation from `/account` (a visit of `/account` from
`/sitemap`), one warm-up visit and five measured ones per page and role; the end also waits for the last change of the
page's DOM. Role User is a customer created by the harness's `createUser` (sign-up by signature login, mail set, KYC
level 0); role Admin is the harness's staff account (no mail set). Per request the backend's access line and the
browser's request timing through front-api; front-api's own time was not recorded.

| Page             | Role  | Landed on  | Median ms | p95 ms | Max ms | API requests per visit |
| ---------------- | ----- | ---------- | --------: | -----: | -----: | ---------------------: |
| `/contact`       | User  | `/account` |     386.6 |  490.1 |  490.1 |                      7 |
| `/link`          | User  | `/account` |     389.9 |  392.5 |  392.5 |                      8 |
| `/profile`       | User  | same       |     281.0 |  295.2 |  295.2 |                      2 |
| `/account`       | Admin | same       |     151.8 |  275.6 |  275.6 |                    6–7 |
| `/kyc`           | User  | same       |     147.4 |  191.2 |  191.2 |                      1 |
| `/support/issue` | Admin | `/2fa`     |      58.3 |  102.0 |  102.0 |                    1–2 |
| `/profile`       | Admin | same       |      60.3 |   97.5 |   97.5 |                      2 |
| `/link`          | Admin | same       |      67.4 |   74.6 |   74.6 |                      2 |
| `/contact`       | Admin | same       |      56.1 |   56.9 |   56.9 |                      2 |
| `/kyc`           | Admin | same       |      36.8 |   45.1 |   45.1 |                      1 |
| `/account`       | User  | same       |       6.9 |   14.1 |   14.1 |                      0 |
| `/support/issue` | User  | same       |      11.6 |   14.3 |   14.3 |                      0 |

Every API call of the measured visits (browser times per address, `GET` and `PUT` together):

| Call                              | Role  | Requests | Backend median ms | Backend max ms | Over 50 ms | Browser median ms | Browser max ms |
| --------------------------------- | ----- | -------: | ----------------: | -------------: | ---------: | ----------------: | -------------: |
| `GET /v2/kyc`                     | User  |       30 |             134.3 |          273.2 |         30 |             140.0 |          286.6 |
| `PUT /v2/kyc`                     | User  |        5 |             126.4 |          130.2 |          5 |             140.0 |          286.6 |
| `GET /v1/transaction/detail`      | User  |       10 |              99.3 |          169.5 |         10 |             115.1 |          204.2 |
| `GET /v1/transaction/detail`      | Admin |        5 |             124.5 |          154.9 |          5 |             139.6 |          179.7 |
| `GET /v2/kyc`                     | Admin |       25 |              24.7 |           96.2 |          5 |              27.0 |          102.1 |
| `GET /v1/transaction/unassigned`  | User  |       10 |              63.3 |           85.7 |          8 |              87.7 |          106.8 |
| `GET /v1/transaction/unassigned`  | Admin |        5 |              62.5 |           77.1 |          4 |              82.9 |          112.5 |
| `GET /v2/user/ref`                | Admin |        5 |              47.6 |           68.9 |          2 |              52.8 |           76.9 |
| `GET /v2/kyc/2fa`                 | Admin |        5 |              10.8 |           51.6 |          1 |              19.1 |           59.9 |
| `GET /v2/user`                    | User  |        5 |              40.7 |           51.4 |          1 |              49.6 |           60.7 |
| `GET /v2/user/ref`                | User  |       10 |              20.0 |           43.9 |          0 |              33.0 |           52.2 |
| `GET /v2/user/profile`            | User  |       10 |              12.1 |           35.0 |          0 |              33.2 |           41.9 |
| `GET /v2/user/profile`            | Admin |        5 |              25.9 |           30.1 |          0 |              43.4 |           55.3 |
| `PUT /v2/kyc`                     | Admin |       15 |              18.4 |           29.9 |          0 |              27.0 |          102.1 |
| `POST /v2/kyc/2fa`                | Admin |        5 |               9.4 |           17.0 |          0 |              19.1 |           59.9 |
| `GET /v1/balance/pdf/blockchains` | Admin |        5 |               0.5 |            4.0 |          0 |              32.2 |           41.5 |
| `GET /v1/balance/pdf/blockchains` | User  |       10 |               0.3 |            1.9 |          0 |              26.2 |           29.6 |
| `GET /v1/country`                 | Admin |        1 |               1.2 |            1.2 |          0 |               7.2 |            7.2 |

Every request listed was waited for by the visit it belongs to. The customer's `/contact` and `/link` led to
`/account` in this run, and the visit then loaded the account page's data; `/support/issue` of the staff account led
to `/2fa`. Opened in the app, the customer's `/account` and `/support/issue` sent no request.

Cause of `/v2/kyc` for the customer: every `GET` and `PUT /v2/kyc` of an account with a mail looks up the accounts with
the same mail in `user_data` (mail and four states); without an index on `user_data.mail` in the harness's database
of backend `develop` (d8f619e), PostgreSQL scans all 370,000 rows, about 100 ms per statement (its log, one probe account, three
requests: 195.7, 98.8 and 102.5 ms). The staff account has no mail and stays at 18 to 36 ms on `/kyc`, `/contact`,
`/profile` and `/link`. `GET /v1/transaction/detail` and `GET /v1/transaction/unassigned` answer `304` and still take
their time at the backend; their statements were not traced. Side findings of the run: front-api `develop` logged that
its database read of `/v1/country` failed on the column `country.taxTinIndividual`, and that its cache refresh of
`/v1/statistic` timed out at this volume.

Not measured here: production's own volume and hardware, a customer at a higher KYC level, a customer holding
transactions, and front-api's own time. Figures of these pages on the app's `develop` at the same volume are missing,
so whether DFXswiss/app#2197 makes any of them slower than `develop` is not known. The pages over the bound are listed
under "Known violations and calls at the bound" with their cause and "none yet" as repair; nothing was built for speed.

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

## TaxResidence step and review tab

The pages and calls DFXswiss/app#2038 adds for the KYC step `TaxResidence` (the tax self-certification), which the API
hands out only while its switch `kycTaxResidence` is on (DFXswiss/backend#6927), and the pages it changes: with that
switch on, a quote refused with `TaxResidenceRequired` shows a hint on eight pages and the Pending Reviews overview
shows the row TaxResidence; the other review tabs of the staff screen share the changed save path and panel. The table
has fourteen pages and five calls.

| Page or call                                                                  | Where the app sends or shows it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Measured from the app |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Page: the step `TaxResidence` of the KYC screen (`/kyc`)                      | the form of `src/components/kyc-tax-residence.tsx`; it waits for `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | no                    |
| Page: the staff tab "Steuerlicher Wohnsitz" (`/compliance/user/:id/kyc`)      | the review tab of `src/screens/compliance-review.screen.tsx`; it reads the account with the screen's existing load and adds no request; an overview item opens it on its own step (`?tab=taxResidence&step=<id>`), which the screen resolves in that same load                                                                                                                                                                                                                                                                                                | no                    |
| `GET /v2/kyc/data/tax/:id`                                                    | the form info, once when the step opens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | no                    |
| `PUT /v2/kyc/data/tax/:id`                                                    | the submission of the self-certification ("Next")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | no                    |
| `PUT /v1/kyc/admin/step/:id` on a TaxResidence step                           | the staff decision of the tab ("Speichern": `Completed`, or `Failed` with a reason code)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | no                    |
| `POST /v1/kyc/admin/log` of the tab                                           | the KYC log entry with the review record and the stored status, sent after the step update answered and the screen's load read the step back                                                                                                                                                                                                                                                                                                                                                                                                                  | no                    |
| `GET /v1/support/pending-reviews/items` of the type `TaxResidence`            | the items of the TaxResidence row of the Pending Reviews overview (`/compliance`), on a click; the row comes from the existing `GET /v1/support/pending-reviews`, which gets no new request                                                                                                                                                                                                                                                                                                                                                                   | no                    |
| Page: `/buy` with the hint of `TaxResidenceRequired`                          | `src/screens/buy.screen.tsx`: a quote the API answers with `TaxResidenceRequired` in its `error` field shows the hint and "Declare tax residence" (`src/components/quote-error-hint.tsx`); the quote request `PUT /v1/buy/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                          | no                    |
| Page: `/buy/info` with that hint                                              | `src/screens/buy-info.screen.tsx`, the same; the quote request `PUT /v1/buy/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                        | no                    |
| Page: `/sell` with that hint                                                  | `src/screens/sell.screen.tsx`, the same; the quote request `PUT /v1/sell/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                           | no                    |
| Page: `/sell/info` with that hint                                             | `src/screens/sell-info.screen.tsx`, the same; the quote request `PUT /v1/sell/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                      | no                    |
| Page: `/swap` with that hint                                                  | `src/screens/swap.screen.tsx`, the same; the quote request `PUT /v1/swap/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                           | no                    |
| Page: `/safe` with that hint in its order form (deposit, withdrawal, swap)    | `useOrder` (`src/hooks/order.hook.ts`) reads the same error from the custody order the form waits for (`src/hooks/safe.hook.ts`: `POST /v1/custody/order` or, for an account with an id, `POST /v1/custody/account/:id/order`); the request is unchanged                                                                                                                                                                                                                                                                                                      | no                    |
| Page: `/wallet/buy` with that hint                                            | `src/screens/buy.screen.tsx` in the wallet mode of `src/components/home/wallet-trade.tsx`, the same; the quote request `PUT /v1/buy/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                                                                                                                | no                    |
| Page: `/wallet/sell` with that hint                                           | `src/screens/sell.screen.tsx` in the wallet mode of `src/components/home/wallet-trade.tsx`, the same; the quote request `PUT /v1/sell/paymentInfos` is unchanged                                                                                                                                                                                                                                                                                                                                                                                              | no                    |
| Page: the step `TaxResidence` of `/profile`                                   | the same KYC screen as `/kyc` (`src/screens/kyc.screen.tsx`); it renders the form when the step the API hands out on this route is `TaxResidence`, and waits for `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                                                                                                                                                                                   | no                    |
| Page: the step `TaxResidence` of `/contact`                                   | the same KYC screen as `/kyc` (`src/screens/kyc.screen.tsx`); it renders the form when the step the API hands out on this route is `TaxResidence`, and waits for `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                                                                                                                                                                                   | no                    |
| Page: the Pending Reviews overview of `/compliance` with the row TaxResidence | `src/components/compliance/pending-reviews-section.tsx` shows the row TaxResidence only when the summary of the existing `GET /v1/support/pending-reviews` names the step; no request is added                                                                                                                                                                                                                                                                                                                                                                | no                    |
| Page: the other review tabs of `/compliance/user/:id/kyc`                     | `src/screens/compliance-review.screen.tsx` and `src/components/compliance/compliance-review-panel.tsx`, shared by every review tab: a save reads the step back with the screen's load before its KYC log entry instead of after it, and shows the stored status and what failed; the staff actions reload and report only on their own account; the selects of the panel are named. No request is added while the account stays open; a save that ends after the clerk left its account reads that account once (`GET /v1/support/:id`) for the stored status | no                    |

None of these was measured from the app, neither the fourteen pages nor a call through front-api. The full-stack harness
(`e2e-stack/`) that could measure them is a heavy suite a person starts, and it needs the API of DFXswiss/backend#6927,
which is not merged. So this pull request shows no figure of its own that these pages and calls hold the bound.
[100-ms-rule.md](100-ms-rule.md), section 4: a violation is documented, not rebuilt right away, also for a call or page
that the pull request itself adds or changes; a value over the bound goes into the known violations of this file with
its cause and does not block the merge, and its repair starts only when it is ordered. The same section asks a pull
request that adds a page or a call to measure it at a volume like production's and to record the figures: the
measurement from the app is still open for the pages and calls of this table, and the figures recorded here are the
backend's own.

Each page and call of this table is entered in "Not measured while the heavy runs are held" with its reason and the run
that will deliver its figure.

What is known comes from the backend's own inventory (`docs/100-ms-inventory.md` of DFXswiss/backend#6927 at its head
cc8fea14, "The same calls in the compiled application"), measured at the backend with the compiled API and PostgreSQL 16
on one machine of 1 core and 2 GiB, at 275,387 accounts, not through front-api:

- Known violation: `PUT /v1/kyc/admin/step/:id` on a TaxResidence step and `PUT /v2/kyc/data/tax/:id` of the largest
  passive entity (10 states, 20 controlling persons) took longer than 100 ms in 26 of 6,200 requests of two runs with
  control routes in turns and in 7 of 3,100 requests of a run of these calls alone; the slowest took 191.9 ms. It is
  listed under "Known violations and calls at the bound"; its repair: none yet.
- `GET /v2/kyc/data/tax/:id` there: 0 of 1,200 requests over 100 ms in turns (slowest 30.8 ms) and 0 of 600 alone
  (slowest 51.9 ms, over the 50 ms of a request a page waits for). It is listed under "Known violations and calls at
  the bound"; its repair: none yet.

Not measured anywhere: `POST /v1/kyc/admin/log` and `GET /v1/support/pending-reviews/items` for this step, the browser's
time of the fourteen pages, production hardware and production's own latency view. The two calls and the fourteen
pages wait for the runs named in "Not measured while the heavy runs are held".
