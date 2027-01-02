# Response time inventory of app.dfx.swiss

The pages of the app and the API calls their visits made, with their maximum and their measured figures, and the calls
that need a higher maximum by their nature, for the rule in [response-time-rule.md](response-time-rule.md).
A violation stays listed until its repair is merged. A figure that only a held heavy run can deliver may be missing
while the owner holds the heavy runs; the page or call is then listed in "Not measured while the heavy runs are held"
([response-time-rule.md](response-time-rule.md), section 4). An entry that broke only the earlier bounds keeps its dated
figures in the section
"[Dated records of the entries that left the violations](#dated-records-of-the-entries-that-left-the-violations)".

## Maximum of every page and call

Every page and every call has a maximum response time of its own. It is the default, 500 ms, for every page and call
this document names, except for the calls under "Calls with a higher maximum", whose rows give the maximum and its
reason. No page has a higher one. The maximum of a page is defined in its row of `docs/response-times.csv` (`max_ms`,
`max_reason`), that of a call in the list of the response times of the repository that serves it: DFXswiss/wallet-api
for `/v1/wallet/*`, DFXswiss/front-api for what front-api answers itself, DFXswiss/backend for the other routes.

Until 2026-12-30 the bounds were 100 ms for every call, page and database statement, and 50 ms at its server for a
request a page waits for. The measurements below that were made before that day are historical: their figures and their
columns "Over 50 ms" and "Over 100 ms" are kept as they were recorded, against the bounds that held then; none of them
is a bound today. This does not concern the figures dated 2026-12-30, of several calls and one page.

The documents of other repositories are named as they are called since then; at the older commits named here they had
the name of the rule in force there.

## Last load time of every page

The last measured time of every page is in `docs/response-times.csv` with the entries in
[response-times/](response-times/README.md) on top: one row per page, `duration_ms` measured as
[response-time-rule.md](response-time-rule.md), section 2 says, `measured_at` in UTC. The time of `/mail-login` also
holds the full load of the app at `/account`, where the sign-in ends. Both columns are `0` while no such measurement is
recorded: never measured and therefore due, not a load of 0 ms. A median or a time without its timestamp is left out.
The file is renewed from recorded lines, never by hand:

```sh
node scripts/response-times/update.js requests.log
```

The column `ignored_until` is empty, or the time until which the row holds nothing back; only the script sets it
([CONTRIBUTING.md](../CONTRIBUTING.md#heavy-tests-and-response-times)). The last two columns are the maximum of the page
in milliseconds, `max_ms`, and `max_reason`, the reason of one above the default. They are changed by hand in that file,
and no measurement changes them.

The script reads lines with a record `response-time <time> <duration>ms <status> <page>`, replaces a row only with a
newer record (of two of the same millisecond the slower one counts), keeps the other rows, gives a page the code adds a
row and drops the row of a page the code no longer has. A renewed row is a new entry, so two pull requests never conflict there.
`--check` fails when a page has no row or more than one, a row has no page or cannot be read, or a maximum is missing or
is above the default without a reason; the light check "Check route ownership" runs it for every pull request. A missing
or old measurement never fails it. Only a page the code has reaches the file, with its parameters as `{name}`, so it
holds no identifier. Failed and aborted loads and records with a time that does not exist or is still to come are left
out and counted in the output, those over the maximum of their page on a line of their own.

`node scripts/response-times/measure.js` measures a page on a small stack of its own and hands its record to the script
above ([how](../e2e-stack/README.md#measuring-the-load-time-of-a-page)). That stack holds few rows, so such a time
shows how fast the page is with little data; it is not the measurement at a volume like production's that
[response-time-rule.md](response-time-rule.md), section 4 asks for. Each value is one single load, and single loads of
the same page scatter widely (on 2026-12-24 `/pl` took 383.5 and 162.8 ms, `/wallet/tx/{txid}` 62.5 and 298.7 ms), so a
row says how long the last load took, not how long the page usually takes. Production serves the pages as static files
and records no page load, so its logs fill no row today.

## Known violations

Calls and pages over their maximum of 500 ms. The recorded violations were judged again on 2026-12-30, when that maximum
replaced the earlier bounds; those within it left this list and stand in the table below it, with their dated records
after it.

| What                                                                                                                                | Figures                                                                                                                                                                                                                                                                                                                          | Cause                                                                                                                                                                                                                                                  | Repair                                               | Maximum ms |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ---------: |
| `GET /v1/sell/address-check`                                                                                                        | 5,019 ms and 5,023 ms, 2 of 20 requests (backend's own time); the others 8 to 14 ms                                                                                                                                                                                                                                              | calls the screening provider inside the request (deadline 15 s)                                                                                                                                                                                        | a pull request of the DFX API, DFXswiss/packages#373 |        500 |
| `PUT /v2/kyc/data/residence/:id`, the upload of the KYC step `ResidencePermit` (`setFileData` in `src/screens/kyc.screen.tsx`)      | 2,469.8 ms, one request, 2026-12-23T14:24:36Z (backend's list `docs/response-times.csv` at `d7424685`, also in its values of production, `docs/production-values.csv`)                                                                                                                                                           | cause not traced; the request uploads the file of the customer to the document storage and then runs the progress step, which can send partner webhooks (`KycService.updateFileData`; backend's `docs/response-time-inventory.md` at `d7424685`)       | none yet                                             |        500 |
| `PUT /v2/kyc/data/name/:id`, the upload of the KYC step `NameChange` (`setNameChangeData` in `src/screens/kyc.screen.tsx`)          | 1,103.0 ms, one request, 2026-12-23T15:40:50Z (backend's list `docs/response-times.csv` at `d7424685`, also in its values of production, `docs/production-values.csv`)                                                                                                                                                           | cause not traced; the request uploads the file of the customer to the document storage and then runs the progress step, which can send partner webhooks (`KycService.updateNameChangeData`; backend's `docs/response-time-inventory.md` at `d7424685`) | none yet                                             |        500 |
| `PUT /v2/kyc/data/additional/:id`, the upload of the KYC step `AdditionalDocuments` (`setFileData` in `src/screens/kyc.screen.tsx`) | 547.5 ms, one request, 2026-12-24T21:38:05Z (backend's list `docs/response-times.csv` at `d7424685`)                                                                                                                                                                                                                             | cause not traced; the request uploads the file of the customer to the document storage and then runs the progress step, which can send partner webhooks (`KycService.updateFileData`; backend's `docs/response-time-inventory.md` at `d7424685`)       | none yet                                             |        500 |
| `POST /v1/wallet/ultra/:blockchain/submit` of a payment of a 2-of-3 wallet of own keys (`/wallet/ultra`, DFXswiss/app#2686)         | 627.3 to 1,316.4 ms with 200 inputs, the most a payment has, in 15 of 15 runs; 8.2 to 19.1 ms with 1 input (wallet-api `docs/response-time-rule.md` at `875a3a6`, "Known violations")                                                                                                                                            | the PSBT library validates the public keys of every input at each step of the combining (same document); the wait for the broadcaster ended with DFXswiss/wallet-api#401                                                                               | none yet                                             |        500 |
| Pages over their maximum in [response-times.csv](response-times.csv)                                                                | the time in their rows, one load each with the code of the page already there; 19 pages on 2026-12-30, slowest `/buy/personal-iban` (8,062.6 ms), `/realunit/insights` (2,652.1 ms), `/account` (1,862.1 ms), `/buy` (1,459.6 ms) and `/wallet/send/address` (1,394.1 ms); `node scripts/response-times/check.js` names each one | not traced; the database, the backends and the browser of the small stack share one core                                                                                                                                                               | none yet                                             |        500 |

New among the pages over their maximum on 2027-01-02: `/realunit/referral`, 623.0 ms in one load (small page stack, test
run tr-b3042c1415d4, DFXswiss/app#2856). Its load before, on 2026-12-30, took 44.5 ms. The cause is not traced, and there
is no repair yet.

### Within the maximum since 2026-12-30

Values that broke the earlier bounds and hold the maximum of 500 ms, each with the slowest figure recorded for it.
The table is not complete: of the pages that had no entry of their own, only the collective one "Pages over 100 ms", the
last loads over 100 ms and within the maximum stand only in [response-times.csv](response-times.csv) with its entries,
for example that of `/contact` (488.7 ms).

| Page or call                                                                                                  | Slowest recorded                                                                                | Where                                                                                 |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /v1/transaction/detail`                                                                                  | 169.5 ms at the backend, 204.2 ms in the browser, at the seeded volume                          | "Pages of the customer's KYC capabilities at a seeded volume"                         |
| `GET /v1/transaction/unassigned`                                                                              | 85.7 ms at the backend, 112.5 ms in the browser, at the seeded volume                           | the same section                                                                      |
| `GET` and `PUT /v2/kyc` of a customer with a mail                                                             | 273.2 ms at the backend, 286.6 ms in the browser, at the seeded volume                          | the same section, with its cause                                                      |
| `GET /v2/user/ref`, `GET /v2/user`, `GET /v2/kyc/2fa`, `GET /v2/kyc` of a staff member                        | 68.9, 51.4, 51.6 and 96.2 ms at the backend, at the seeded volume                               | the same section                                                                      |
| Pages `/kyc`, `/profile`, `/contact` and `/link` of a customer, `/support/issue` of a staff member            | 191.2, 295.2, 490.1, 392.5 and 102.0 ms, at the seeded volume                                   | the same section                                                                      |
| `GET /v1/fiat`                                                                                                | 119.1 ms at the backend, 1 of 500 requests over 100 ms with every cache refilled in the request | "Buy quote calls"                                                                     |
| `PUT /v1/buy/paymentInfos`                                                                                    | 173.9 ms at the backend                                                                         | "Buy quote calls"                                                                     |
| `POST /v1/wallet/bitcoin/:blockchain/incoming/:txid/speed-up`                                                 | 180.7 ms once, a child of a parent with 24 ancestors, 300,000 rows per table                    | wallet-api's inventory at `e2f8b71`, DFXswiss/wallet-api#258                          |
| `POST /v1/wallet/bitcoin/:blockchain/account`                                                                 | 163.4 ms once in 15 runs, 300,000 rows per table                                                | wallet-api's inventory at `e2f8b71`, DFXswiss/wallet-api#250, DFXswiss/wallet-api#251 |
| `PUT /v1/kyc/admin/step/:id` on a TaxResidence step, `PUT /v2/kyc/data/tax/:id` of the largest passive entity | 191.9 ms at the backend                                                                         | "TaxResidence step and review tab"                                                    |
| `GET /v2/kyc/data/tax/:id`                                                                                    | 51.9 ms at the backend                                                                          | "TaxResidence step and review tab"                                                    |
| Page `/wallet/buy`                                                                                            | 228.2 ms, 2026-12-27                                                                            | its row of [response-times.csv](response-times.csv), "How it was measured"            |
| Pages `/dashboard/financial/history` and `/dashboard/financial/history/expenses`                              | 110.5 ms, 2026-12-28, and 320.0 ms, 2026-12-30, small page stack                                | test runs tr-41b84ebc6523 and tr-fe44a1bd83a9, DFXswiss/app#1108                      |
| Page `/dashboard/financial/overview`                                                                          | 108.4 ms, small page stack, 2026-12-29                                                          | test runs tr-dad97c5c7826 and tr-facce845f10e, DFXswiss/app#2620                      |
| Page `/sell`                                                                                                  | 125.7 ms once, 2026-12-30, small page stack, not traced; its latest load 86.2 ms                | test runs tr-e6ff974b1c52 and tr-a9fec266232c, DFXswiss/app#2676                      |

`/account` broke the earlier bound of a page too (275.6 ms for a staff member at the seeded volume). Its last load,
1,862.1 ms, is over the maximum, so it stays a violation with the pages of [response-times.csv](response-times.csv).

### Dated records of the entries that left the violations

The entries of the table above as the known violations recorded them until 2026-12-30, with their figures, causes and
runs unchanged, from this document under its earlier name, `docs/100-ms-inventory.md`, at `bfb37d76`. They were judged
against the bounds in force until the order of 2026-12-30: 100 ms for every call, page and database statement, and 50 ms
at its server for a request a page waits for. "Over the bound" and "none yet" speak of those bounds and that day. Every
figure of a call or a page load in this table is within the maximum of 500 ms that holds today, so none is a violation.
`/account` and `/profile` stand here with their earlier figures only: their last loads, 1,862.1 and 808.1 ms, are over
the maximum and count among the known violations above.

| What                                                                                                                                                                      | Figures                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Repair                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `GET /v1/transaction/detail`, waited for by `/tx`                                                                                                                         | median 46.1 ms, slowest 72.0 ms at the backend (77.5 ms in the browser)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | over the 50 ms of a request a page waits for; reads every transaction of the account in one unpaged answer                                                                                                                                                                                                                                                                                                                                                                                                        | none yet                                         |
| Page `/account`                                                                                                                                                           | median 63.1 to 66.8 ms, slowest 97.2 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 3 ms under the bound at its slowest visit; waits for its requests one after another                                                                                                                                                                                                                                                                                                                                                                                                                               | none yet                                         |
| `GET` and `PUT /v2/kyc` of a customer with a mail, waited for by `/kyc`, `/contact`, `/profile` and `/link`                                                               | at the seeded volume: median 134.3 ms, slowest 273.2 ms at the backend, 35 of 35 requests over 50 ms (section "Pages of the customer's KYC capabilities at a seeded volume")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | looks up the accounts with the same mail by a scan of `user_data`, which has no index on its mail; about 100 ms per statement                                                                                                                                                                                                                                                                                                                                                                                     | none yet                                         |
| `GET /v1/transaction/detail` and `GET /v1/transaction/unassigned`, waited for by `/account`                                                                               | at the seeded volume: detail median 99.3 to 124.5 ms, slowest 169.5 ms; unassigned median 62.5 to 63.3 ms, slowest 85.7 ms at the backend; 27 of 30 requests over 50 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | not traced                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | none yet                                         |
| `GET /v2/user/ref`, `GET /v2/user`, `GET /v2/kyc/2fa` and the staff account's `GET /v2/kyc`                                                                               | at the seeded volume: slowest 68.9, 51.4, 51.6 and 96.2 ms at the backend; 9 of 40 requests over 50 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | not traced; they ran on one core beside the slower calls                                                                                                                                                                                                                                                                                                                                                                                                                                                          | none yet                                         |
| Pages `/kyc`, `/profile`, `/contact` and `/link` of a customer, `/account` and `/support/issue` of a staff member                                                         | at the seeded volume: medians 147.4, 281.0, 386.6, 389.9, 151.8 and 58.3 ms; slowest 191.2, 295.2, 490.1, 392.5, 275.6 and 102.0 ms (`/contact` and `/link` led to `/account`, `/support/issue` to `/2fa`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | wait for the calls above                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | none yet                                         |
| `GET /v1/fiat`, waited for by `/buy` and `/buy/info`                                                                                                                      | with every cache refilled in the request: p99 63.2 ms, over the 50 ms of a request a page waits for; 1 of 500 requests over 100 ms (119.1 ms at the backend)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | the backend refills its fiat, country and specification caches inside the request                                                                                                                                                                                                                                                                                                                                                                                                                                 | none yet                                         |
| `PUT /v1/buy/paymentInfos` (buy quote)                                                                                                                                    | over the 50 ms of a request a page waits for: p99 60.8 ms with warm caches, 55.7 ms with the bank cache refilled (the count over 50 ms was not recorded); 2 of 300 requests over 100 ms (173.9 and 171.3 ms), 1 of 100 with the bank cache refilled (107.1 ms)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | not found yet: a p99 over 50 ms and three requests over 100 ms in the quote's own work; one of the three waited 81 ms for one COMMIT; none in a read the quote's collection account adds                                                                                                                                                                                                                                                                                                                          | none yet                                         |
| `POST /v1/wallet/bitcoin/:blockchain/incoming/:txid/speed-up` (prepare of the DFX Web Wallet's speed-up for a child that pays for an incoming payment, DFXswiss/app#2030) | 180.7 ms once, over the bound: a child of a parent with 24 ancestors of 15,987 bytes, in heavy run 51421961995 of `wallet-api-heavy.yml` on `8011f76`, GitHub-hosted runner, `test/send/bitcoin-speed-up-volume.db-spec.ts` (300,000 rows per table, DFXswiss/wallet-api#257) in the in-band run of the whole sync suite; split not recorded in figures (wallet-api `docs/100-ms-rule.md` at `e2f8b71`, DFXswiss/wallet-api#258)                                                                                                                                                                                                                                                                                                                                                                              | not established; the test's output named garbage collection events in the request; missing: repeated runs of the volume test on the CI's runners (at least 15) with the split of each slow request, and a trace                                                                                                                                                                                                                                                                                                   | DFXswiss/wallet-api#258                          |
| `POST /v1/wallet/bitcoin/:blockchain/account`, waited for by `/wallet/tx/:txid` and by the speed-up review when it opens (DFXswiss/app#2030)                              | against the 50 ms of a request a page waits for: 137.1 ms once in 70 runs with `bitcoinSpeedUp` off (`1b24cc7`); with it on 110.5 ms once in 15 runs (`952a801`) and 163.4 ms once in 15 runs (`9381643`); 300,000 rows per table, a work VM of 1 core; on the CI's runners 113.7 ms once with 100 rows x 200 confirmed inputs (heavy run 51421961995 of `wallet-api-heavy.yml` on `8011f76`, GitHub-hosted runner, the volume test's first execution there) (wallet-api `docs/100-ms-rule.md` at `e2f8b71`, DFXswiss/wallet-api#250, #251)                                                                                                                                                                                                                                                                   | switch off: every request writes `last_requested_at`, so its COMMIT waits for the WAL flush (123.1 ms in the 137.1 ms request); switch on: not established                                                                                                                                                                                                                                                                                                                                                        | DFXswiss/wallet-api#250, DFXswiss/wallet-api#251 |
| TaxResidence calls of DFXswiss/backend#6927                                                                                                                               | `PUT /v1/kyc/admin/step/:id` on a TaxResidence step and `PUT /v2/kyc/data/tax/:id` of the largest passive entity: 26 of 6,200 requests over 100 ms with control routes in turns, 7 of 3,100 alone, slowest 191.9 ms; at the backend, not through front-api                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | while the API process collects its heap, the collector's helper threads take the one core of the machine (1 core, 2 GiB) from the request; no statement took longer than 39.3 ms                                                                                                                                                                                                                                                                                                                                  | none yet                                         |
| `GET /v2/kyc/data/tax/:id`, waited for by the step `TaxResidence` of `/kyc`                                                                                               | over the 50 ms of a request a page waits for: slowest 51.9 ms of 600 requests in a run of the TaxResidence calls alone (0 over 100 ms); with control routes in turns 0 of 1,200 over 100 ms, slowest 30.8 ms; at the backend, not through front-api                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | not recorded by the backend's inventory (DFXswiss/backend#6927 at cc8fea14); 3 statements                                                                                                                                                                                                                                                                                                                                                                                                                         | none yet                                         |
| Page `/wallet/buy` (DFX Web Wallet, switch walletBuyFlow)                                                                                                                 | 228.2 ms, over the bound: one load with the code of the page already there, until step 1 shows its text "You spend" and no request of the visit is open, measured 2026-12-27 by `scripts/response-times/measure.js` in the full-stack harness on one core (test run tr-4ef23847a450, the row `/wallet/buy` of [response-times.csv](response-times.csv)); the page's first step shows after 13 to 15 ms, and the two `PUT /v1/buy/paymentInfos` ended 146.9 to 414.2 ms after the navigation over seven visits of a probe on the same machine. Before, 2026-12-24 at a head of DFXswiss/app#2174 (a local probe, see "How it was measured"): offer visible after 65.4 to 81.3 ms (median 78.8) at a machine load of about 17, its last answer after 90.4 to 121.0 ms (median 99.7) at a load of about 50 to 70 | the offer waits for two parallel `PUT /v1/buy/paymentInfos` (the quote and its exact price), which share the one core of the stack with the database and the browser; their own time at the backend is in the row `PUT /v1/buy/paymentInfos` above, p99 60.8 ms, over the 50 ms of a request a page waits for; with one request in place of the two a probe still measured 110.8 ms (test run tr-1068aac3217f); at a volume like production's not measured yet (see "Not measured while the heavy runs are held") | none yet                                         |
| Pages `/dashboard/financial/history` and `/dashboard/financial/history/expenses` (staff)                                                                                  | 110.5 and 103.2 ms, over the bound: one load each with the code of the page already there, measured 2026-12-28 by `scripts/response-times/measure.js` on the small page stack (test run tr-41b84ebc6523, DFXswiss/app#1108). Five more loads per page with and without that pull request, in turns on one machine (test run tr-1426fdb00ab1): history 52.9 to 88.3 ms (median 70.5) with it, 68.2 to 85.7 ms (median 71.4) without; expenses 64.5 to 124.1 ms (median 79.7) with it, 59.8 to 108.2 ms (median 77.5) without                                                                                                                                                                                                                                                                                   | not traced; the expenses page is over the bound without that pull request too, and the medians of the two pages differ by 0.9 and 2.2 ms with and without it; missing: a trace of a slow load                                                                                                                                                                                                                                                                                                                     | none yet                                         |
| Page `/dashboard/financial/overview` (staff)                                                                                                                              | 105.4 ms, over the bound: one load with the code of the page already there, measured 2026-12-29 by `scripts/response-times/measure.js` on the small page stack (test run tr-dad97c5c7826, DFXswiss/app#2620). Five more loads with and without that pull request, in turns on one machine (test run tr-facce845f10e): 62.3 to 82.6 ms (median 80.9) with it, 63.6 to 108.4 ms (median 67.7) without                                                                                                                                                                                                                                                                                                                                                                                                           | not traced; the page is over the bound without that pull request too, and its median is 13.2 ms higher with it, which five loads each do not explain; missing: a trace of a slow load                                                                                                                                                                                                                                                                                                                             | task 01a2bf39-326d-7ec0-96de-e824f255a13e        |

### Whole files, the event stream and the long poll of a send

Calls that answer a whole file, the event stream of the wallet and the call for one Lightning send. The repositories
that serve them hold them at the default of 500 ms, and so does this document. DFXswiss/backend: "A route that answers a
whole file (a PDF, a receipt, a CSV export) keeps the default unless its row gives a reason." (its
`docs/response-time-inventory.md`); no row of these calls gives one. The stream is judged by its opening and not by how
long it stays open, the call for a send without its wait of at most 20 s for a change, both by the measure
DFXswiss/wallet-api defines for them ([response-time-rule.md](response-time-rule.md), section 1). The app follows
a send through `SparkDeviceSession` of `@dfx.swiss/wallet`, which since DFXswiss/app#2698 asks with `waitSeconds` (at
most 20) and `knownStatus`, so wallet-api holds the request until the send changes. The time a browser shows for such a
request includes that wait and is no figure of this rule. The
[hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)
requires the open event stream of wallet-api; its response time is bound as the response-time rule of this repository
defines it: 500 ms to the first event.

Every recorded figure is within the maximum. Each is the last single request in the list of the response times
(`docs/response-times.csv` with its entries) of the serving repository, read on 2026-12-30 in DFXswiss/backend at
`cf98b8b2` and DFXswiss/wallet-api at `398caa70`, measured at the serving server on its small test data. It is no proof
at a volume like production's; that figure is not measured, and a full-stack run outside the CI with such a volume
delivers it, a heavy run the owner holds. `GET /v1/custody/account/legacy/pdf`, the legacy account of the custody PDF,
has no figure of its own and stands under "Not measured while the heavy runs are held".

| Call                                                                                       | Last recorded ms | Measured   | Maximum ms | Defined by          |
| ------------------------------------------------------------------------------------------ | ---------------: | ---------- | ---------: | ------------------- |
| `GET /v1/support/:id/ip-log-pdf` (compliance)                                              |             35.9 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/support/:id/transaction-pdf` (compliance)                                         |            114.5 | 2026-12-24 |        500 | DFXswiss/backend    |
| `POST /v1/support/:id/onboarding-pdf` (compliance)                                         |             86.7 | 2026-12-30 |        500 | DFXswiss/backend    |
| `POST /v1/support/:id/limit-request-pdf` (compliance)                                      |             63.0 | 2026-12-30 |        500 | DFXswiss/backend    |
| `POST /v1/userData/download` (the account data ZIP)                                        |            119.6 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v2/kyc/file/:id`                                                                     |             24.2 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/support/issue/:id/message/:messageId/file`                                        |             46.4 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/realunit/support/:id/message/:messageId/file`                                     |             57.6 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/realunit/compliance/customers/:id/files/:uid`                                     |             38.9 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/realunit/compliance/customers/:id/dossier` (ZIP)                                  |             40.8 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/realunit/compliance/customers/export` (CSV)                                       |             27.9 | 2026-12-24 |        500 | DFXswiss/backend    |
| `PUT /v1/transaction/:id/invoice`                                                          |            155.9 | 2026-12-24 |        500 | DFXswiss/backend    |
| `PUT /v1/transaction/:id/receipt`                                                          |             77.7 | 2026-12-30 |        500 | DFXswiss/backend    |
| `PUT /v1/buy/paymentInfos/:id/invoice`                                                     |            118.0 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/transaction/csv`                                                                  |              4.9 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/balance/pdf`                                                                      |            201.3 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/custody/pdf`                                                                      |             53.5 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/custody/account/:id/pdf`                                                          |             65.7 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/paymentLink/stickers`                                                             |            159.0 | 2026-12-24 |        500 | DFXswiss/backend    |
| `GET /v1/wallet/history/:id/receipt`                                                       |             42.3 | 2026-12-24 |        500 | DFXswiss/wallet-api |
| `GET /v1/wallet/bitcoin/:blockchain/transactions/:txid/receipt`                            |             75.7 | 2026-12-27 |        500 | DFXswiss/wallet-api |
| `GET /v1/wallet/history/export/cointracking`                                               |              2.5 | 2026-12-24 |        500 | DFXswiss/wallet-api |
| `GET /v1/wallet/events` (the event stream, switch `walletLiveUpdates`; to its first event) |              2.0 | 2026-12-24 |        500 | DFXswiss/wallet-api |
| `GET /v1/wallet/spark/send/:id` (Spark wallet, the long poll of a send; without its wait)  |              1.6 | 2026-12-30 |        500 | DFXswiss/wallet-api |

`PUT /v1/transaction/detail/csv`, which only prepares the transaction CSV, answers with no file and has the default too.

## Not measured while the heavy runs are held

Pages and calls a pull request added or changed whose figure only a heavy run can deliver, entered while the owner
holds the heavy runs ([response-time-rule.md](response-time-rule.md), section 4). Each entry names the page or call, the
reason it is not measured, the run that will deliver the figure and the pull request that entered it. A missing figure
here does not block the merge. When the owner releases the heavy runs, every entry is measured and leaves this list with
its figures; a value over its maximum goes into the known violations.

Since DFXswiss/app#2601 no test of a test run judges a time (CONTRIBUTING.md, "Heavy tests and response times"): where
an entry names a test run, a spec or a case as the run that delivers its figure, the figure comes from the measurement
of `docs/response-times.csv` once that measurement covers the page or call, never from a test that fails on it.

| Page or call                                                                                                                                                                                                                                                                                                                    | Reason it is not measured                                                                                                                                                                                                                                                                                                                                                                                                                    | Run that will deliver the figure                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Pull request      | Maximum ms |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| `POST /v1/wallet/bitcoin/:blockchain/outgoing/:txid/speed-up` (prepare of the DFX Web Wallet's speed-up for an outgoing payment)                                                                                                                                                                                                | wallet-api publishes no figure (`docs/response-time-rule.md` of wallet-api at `e2f8b71`); its volume test held the route to 100 ms at that commit (`BOUND_MS`, `test/send/bitcoin-speed-up-volume.db-spec.ts`, 300,000 rows per table) without publishing it, and only a heavy run executes it; the call needs a passkey ceremony                                                                                                            | the volume part of the job "Sync tests" of wallet-api's `wallet-api-heavy.yml` (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                                          | DFXswiss/app#2030 |        500 |
| `GET /v1/wallet/config`, waited for by `/wallet/tx/:txid`, and by the payment gate of the speed-up's confirmation while it does not know wallet-api's switch `transactionPasskeyConfirmation` yet                                                                                                                               | at the harness's volume within its maximum: 6.1 to 6.7 ms in the browser through front-api (wallet-api `docs/response-time-rule.md` at `e2f8b71`, measured on `b1b46a3`); at a volume like production's not measured: wallet-api's heavy suites have no volume test of this route yet                                                                                                                                                        | the volume part of the job "Sync tests" of `wallet-api-heavy.yml` once it measures the route (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                            | DFXswiss/app#2030 |        500 |
| `GET /v1/wallet/bitcoin/:blockchain/fees`, waited for by the speed-up review when it opens (Cancel payment of `develop` makes the same call before its confirmation)                                                                                                                                                            | wallet-api publishes no figure (wallet-api `docs/response-time-rule.md` at `e2f8b71`), and wallet-api's heavy suites have no volume test of this route yet; the call needs a passkey session                                                                                                                                                                                                                                                 | the volume part of the job "Sync tests" of `wallet-api-heavy.yml` once it measures the route (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                            | DFXswiss/app#2030 |        500 |
| `GET /v1/wallet/settings`, waited for by the speed-up review when it opens, only while the app's switches `walletFiatValues` and `walletDataCentral` are on (the desk and the business detail of `develop` make the same call)                                                                                                  | wallet-api publishes no figure (wallet-api `docs/response-time-rule.md` at `e2f8b71`), and wallet-api's heavy suites have no volume test of this route yet; the call needs a passkey session                                                                                                                                                                                                                                                 | the volume part of the job "Sync tests" of `wallet-api-heavy.yml` once it measures the route (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                            | DFXswiss/app#2030 |        500 |
| `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/cancel`, the release of a prepared speed-up the review no longer shows (another rate, the review closed or ended, a declined confirmation; a declined Cancel payment of `develop` is released with the same call); the review waits for it only before its next prepare | wallet-api publishes no figure (wallet-api `docs/response-time-rule.md` at `e2f8b71`), and wallet-api's heavy suites have no volume test of this route yet; the call needs a passkey session                                                                                                                                                                                                                                                 | the volume part of the job "Sync tests" of `wallet-api-heavy.yml` once it measures the route (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                            | DFXswiss/app#2030 |        500 |
| `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/confirm/begin`, the passkey confirmation of the speed-up while wallet-api's switch `transactionPasskeyConfirmation` is on (the payment gate of `develop` makes the same call for a send and for Cancel payment)                                                         | wallet-api publishes no figure (wallet-api `docs/response-time-rule.md` at `e2f8b71`), and wallet-api's heavy suites have no volume test of this route yet; the call starts a passkey ceremony                                                                                                                                                                                                                                               | the volume part of the job "Sync tests" of `wallet-api-heavy.yml` once it measures the route (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                            | DFXswiss/app#2030 |        500 |
| `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/check`, the question of `@dfx.swiss/wallet` before the device signs any prepared Bitcoin payment (a send, a sale, Move to my wallet of an imported wallet, Cancel payment, the speed-up), whether wallet-api would still take it; the signature waits for it            | wallet-api publishes no figure; its volume test times the route (`test/send/bitcoin-speed-up-volume.db-spec.ts`) without publishing it, and only a heavy run executes it; the call needs a passkey session and a prepared payment, which the page measurement of this app (`measure.js`) does not have                                                                                                                                       | the volume part of the job "Sync tests" of wallet-api's `wallet-api-heavy.yml` (DFXswiss/wallet-api#257)                                                                                                                                                                                                                                                                                                                                                                                          | DFXswiss/app#2703 |        500 |
| Page `/wallet/tx/:txid`                                                                                                                                                                                                                                                                                                         | no run times this page yet: the full-stack E2E, a heavy run, has no timing step, and the harness's data is below production's volume; the page reads `GET /v1/wallet/config`, then `POST /v1/wallet/bitcoin/:blockchain/account` (the order of `develop`, again after every end of the speed-up review), and the slowest recorded `POST account` was over the bounds of then alone (163.4 ms); a measurement needs a passkey ceremony        | a heavy run with the page measurement of DFXswiss/app#2363                                                                                                                                                                                                                                                                                                                                                                                                                                        | DFXswiss/app#2030 |        500 |
| Page `/wallet`, the signed-in home of the DFX Web Wallet (the history's versions of a payment and its speed-up, the hand-off of a pending Bitcoin row to `/wallet/tx/:txid`, and the reread of `GET /v1/wallet/config` while it is open)                                                                                        | the figure of `/wallet` under "Pages" is of the full-stack harness at its small data volume without a passkey ceremony, so none of the wallet's calls to wallet-api beyond `GET /v1/wallet/config` ran (section "Not measured"); the home of a signed-in DFX Web Wallet was never timed                                                                                                                                                      | a heavy run with the page measurement of DFXswiss/app#2363                                                                                                                                                                                                                                                                                                                                                                                                                                        | DFXswiss/app#2030 |        500 |
| Pages `/dashboard/financial/history`, `/dashboard/financial/overview` and `/dashboard/financial/history/expenses` (staff), whose charts are drawn as they come near the visible area since DFXswiss/app#2207                                                                                                                    | measured on the small page stack only: 73.2, 80.7 and 65.4 ms until the charts in the window are drawn, without animation, one load each (`docs/response-times.csv`, test runs tr-02f23e54051a and, for the overview with its balance bars, tr-41b39d010da5 of test VMs of 2 cores; before the repair 291.7, 169.1 and 97.9 ms); at a volume like production's not measured: that is the full-stack harness, a heavy suite held by the owner | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records these times, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                         | DFXswiss/app#2207 |        500 |
| Page: the step `TaxResidence` of `/kyc`                                                                                                                                                                                                                                                                                         | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| Page: the staff tab "Steuerlicher Wohnsitz" (`/compliance/user/:id/kyc`)                                                                                                                                                                                                                                                        | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                                                                                                                      | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| `PUT /v2/kyc/data/tax/:id`                                                                                                                                                                                                                                                                                                      | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| `PUT /v1/kyc/admin/step/:id` on a TaxResidence step                                                                                                                                                                                                                                                                             | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| `POST /v1/kyc/admin/log` of the tab                                                                                                                                                                                                                                                                                             | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| `GET /v1/support/pending-reviews/items` of the type `TaxResidence`                                                                                                                                                                                                                                                              | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs                                                                                                                                                                                                                                                                                                           | DFXswiss/app#2038 |        500 |
| Page: `/buy` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/buy/paymentInfos`                                                                                                                                                                                                                                   | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/buy` opens the page with the refused quote                                                                                                                                                                                      | DFXswiss/app#2038 |        500 |
| Page: `/buy/info` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/buy/paymentInfos`                                                                                                                                                                                                                              | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/buy/info` opens the page with the refused quote                                                                                                                                                                                 | DFXswiss/app#2038 |        500 |
| Page: `/sell` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/sell/paymentInfos`                                                                                                                                                                                                                                 | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/sell` opens the page with the refused quote                                                                                                                                                                                     | DFXswiss/app#2038 |        500 |
| Page: `/sell/info` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/sell/paymentInfos`                                                                                                                                                                                                                            | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/sell/info` opens the page with the refused quote                                                                                                                                                                                | DFXswiss/app#2038 |        500 |
| Page: `/swap` with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/swap/paymentInfos`                                                                                                                                                                                                                                 | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run (outside CI) on `develop` of the app and an API that serves swaps (feature flag `swap`, process `Swap`), at a volume like production's, that records this time, started by a person once the owner releases the heavy runs; the `/swap` case of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the page with the refused quote and is skipped against the harness's API, which mounts no swap routes: no case has opened it                                                   | DFXswiss/app#2038 |        500 |
| Page: `/safe` with the hint of `TaxResidenceRequired` in its order form (deposit, withdrawal, swap); the form waits for the custody order, `POST /v1/custody/order` or, for an account with an id, `POST /v1/custody/account/:id/order`                                                                                         | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run (outside CI) on `develop` of the app and an API that takes custody orders (feature flags `custody` and `custodyWalletLogin` with their processes; for the swap also `swap`), at a volume like production's, that records this time, started by a person once the owner releases the heavy runs; the Safe cases of `e2e-stack/specs/kyc-tax-residence.spec.ts` open the three forms with the refused order and are skipped against the harness's API: no case has opened them yet | DFXswiss/app#2038 |        500 |
| Page: `/wallet/buy` (the buy form of the DFX Web Wallet, `src/components/home/wallet-trade.tsx`) with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/buy/paymentInfos`                                                                                                                                               | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/wallet/buy` opens the page with the refused quote while the app switch `walletTradePages` is on                                                                                                                                 | DFXswiss/app#2038 |        500 |
| Page: `/wallet/sell` (the sell form of the DFX Web Wallet, `src/components/home/wallet-trade.tsx`) with the hint of `TaxResidenceRequired`; it waits for `PUT /v1/sell/paymentInfos`                                                                                                                                            | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the quote-gate case of `e2e-stack/specs/kyc-tax-residence.spec.ts` for `/wallet/sell` opens the page with the refused quote while the app switch `walletTradePages` is on                                                                                                                                | DFXswiss/app#2038 |        500 |
| Page: the step `TaxResidence` of `/profile` (the same KYC screen as `/kyc`); it waits for `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                            | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; no case of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the step on this route                                                                                                                                                                                                                      | DFXswiss/app#2038 |        500 |
| Page: the step `TaxResidence` of `/contact` (the same KYC screen as `/kyc`); it waits for `GET /v2/kyc/data/tax/:id`                                                                                                                                                                                                            | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; no case of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the step on this route                                                                                                                                                                                                                      | DFXswiss/app#2038 |        500 |
| Page: the Pending Reviews overview of `/compliance` with the row TaxResidence; it waits for the existing `GET /v1/support/pending-reviews`                                                                                                                                                                                      | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the case "staff find a pending self-certification in the Pending Reviews overview and open it from its row" of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens it                                                                                                                                      | DFXswiss/app#2038 |        500 |
| Page: the other review tabs of `/compliance/user/:id/kyc` (the save path, the staff actions and the panel they share with the tab "Steuerlicher Wohnsitz"); they read the account with the screen's existing load                                                                                                               | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite held by the owner                                                                                                                                                                                                                  | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the case "staff see no tab Steuerlicher Wohnsitz for an account without the step, also when the URL names it" of `e2e-stack/specs/kyc-tax-residence.spec.ts` opens the screen with its other tabs, and no case of that spec saves on another tab                                                         | DFXswiss/app#2038 |        500 |
| `PUT /v1/buyCrypto/:id` with `{ buyId }`, the route change of a pending BuyCrypto in the transactions tab of `/compliance/user/:id` and `/support/user/:id`; staff wait for it in the dialog, no page load waits for it                                                                                                         | no run times this call: the full-stack harness drives it without a timing step, and its data is below production's volume                                                                                                                                                                                                                                                                                                                    | the cases of the route change in `e2e-stack/specs/compliance-cases.spec.ts`, once a run at a volume like production's records the time of the call                                                                                                                                                                                                                                                                                                                                                | DFXswiss/app#1730 |        500 |
| `GET` and `PUT /v1/realunit/admin/transfer-cost-limit`, the transfer cost limits of `/realunit/treasury`                                                                                                                                                                                                                        | the harness calls this route only while its API offers it in `canManageRealUnitTransferCostLimits` of `/v2/user`; at the backend alone the calls took 13.4 ms and 24.0 ms (`docs/response-times.csv` of DFXswiss/backend, 2026-12-24)                                                                                                                                                                                                        | the load time of `/realunit/treasury` (`scripts/response-times/measure.js`, whose API has `realUnit` on)                                                                                                                                                                                                                                                                                                                                                                                          | DFXswiss/app#2448 |        500 |
| Calls of `/safe` for the legacy custody account: `GET /v1/custody/account/legacy/balance`, `GET /v1/custody/account/legacy/history`, `GET /v1/custody/account/legacy/order`, `GET /v1/custody/account/legacy/pdf`                                                                                                               | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite                                                                                                                                                                                                                                    | a full-stack run (outside CI) on `develop` of the app and an API that serves these four calls                                                                                                                                                                                                                                                                                                                                                                                                     | DFXswiss/app#1243 |        500 |
| Calls of `/support/dashboard/issue/:id` for a reply suggestion: `GET /v1/support/issue/:id/suggestion`, `PUT /v1/support/issue/:id/suggestion/:messageId/accept`, `PUT /v1/support/issue/:id/suggestion/:messageId/reject`                                                                                                      | the figure is the time at front-api and in the browser of the full-stack harness at a volume like production's ([response-time-rule.md](response-time-rule.md), section 1); that harness is a heavy suite, and the app sends these calls only to an API that signals `canHandleReplySuggestions`                                                                                                                                             | a full-stack run (outside CI) on `develop` of the app and an API that sends the signal                                                                                                                                                                                                                                                                                                                                                                                                            | DFXswiss/app#1291 |        500 |

Two calls of DFXswiss/app#2702, the check and the confirmed save of an assignment on `/compliance/bank-tx/unassigned`,
are not measured either. The page load waits for neither.

- `GET /v1/bankTx/:id/assignmentPreview`, waited for by the admin after "Check assignment" or "Use this suggestion".
- `PUT /v1/bankTx/:id` with the `previewToken` of the confirmed check, waited for by the admin in the confirmation. The
  same call without the token is on `develop` without a figure.

The reason: the app makes them only where the API sends `canPreviewBankTxAssignment` in `GET /v2/user`, and the
full-stack harness, a heavy suite, has no timing step. A full-stack run at a volume like production's against such an API
that records the times will deliver the figures.

The pages of DFXswiss/app#2447 (the glass design of the DFX Web Wallet) stand in a table of their own:

| Page or call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Reason it is not measured                                                                                                                                                                                                                                                                                                    | Run that will deliver the figure                           | Pull request      | Maximum ms |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------- | ---------: |
| Pages `/wallet`, `/wallet/receive`, `/wallet/receive/choice`, `/wallet/receive/address`, `/wallet/send`, `/wallet/send/choice`, `/wallet/send/address`, `/wallet/buy`, `/wallet/sell`, `/wallet/ultra`, `/wallet/referral`, `/wallet/fiat-balance`, `/wallet/hardware`, `/wallet/new`, `/wallet/support`, `/wallet/support/new`, `/wallet/support/ticket`, `/wallet/kyc`, `/wallet/wallets`, `/wallet/words`, `/wallet/other-app`, `/wallet/block-passkey` and `/wallet/tx/:txid` with the glass design (switch `walletGlassDesign`: the shared wallet surfaces, the dock and the choice pages) | the change adds no backend route and changes none; Send everything also asks the existing value route for the balance; the timing cases of the full-stack harness need a stack with production-like row counts, and the stack `node scripts/response-times/measure.js` starts today holds too few rows to supply that figure | a heavy run with the page measurement of DFXswiss/app#2363 | DFXswiss/app#2447 |        500 |
| Pages `/connect`, `/login`, `/login/key-pair`, `/login/mail` and `/login/wallet`, which import the list of the wallet's routes (`passkey-wallet-routes.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                     | the change adds names of wallet pages to that list and changes neither a view nor a request of these pages; the stack holds too few rows as above                                                                                                                                                                            | a heavy run with the page measurement of DFXswiss/app#2363 | DFXswiss/app#2532 |        500 |

The pages `/support/dashboard`, `/support/dashboard/all` and `/support/dashboard/issue/:id` with the star of
DFXswiss/app#2740 (each with the maximum of 500 ms) are not measured at a volume like production's. The reason: the
change adds no request to them, and the stack `node scripts/response-times/measure.js` starts holds too few rows to supply
that figure. A full-stack run at a volume like production's that records these times will deliver the figures.

Not measured either for DFXswiss/app#2704 (the new default of the glass design), each page with the maximum of 500 ms:

- Pages: `/connect`, `/login`, `/login/mail`, `/login/wallet`, `/login/key-pair`, `/wallet/kyc`, `/wallet/support`,
  `/wallet/support/new`, `/wallet/support/ticket`, `/wallet/receive/choice`, `/wallet/send/choice`, `/wallet/wallets`,
  `/wallet/words`, `/wallet/other-app` and `/wallet/block-passkey`.
- Reason: the change adds no backend route and changes none; `node scripts/response-times/measure.js` needs the DFX API
  beside the app, and the environment that built the change could not check that repository out.
- Run that will deliver the figures: a heavy run with the page measurement of DFXswiss/app#2363.

Not measured at a volume like production's for DFXswiss/app#2744 (the origin of the customer in the support tickets),
each page with the maximum of 500 ms:

- Pages: `/support/dashboard/all` and `/support/dashboard/issue/:id`.
- Reason: the stack `node scripts/response-times/measure.js` starts holds too few rows. The times recorded there on
  2026-12-31, 39.0 ms and 61.6 ms, are no proof for production's volume. The change adds no request to either page.
- Run that will deliver the figures: a full-stack run at a volume like production's that records the times of these
  pages.

The page of DFXswiss/app#2607 (the steady payment screen of a Lightning or Spark payment) stands in a table of its own:

| Page or call                                                                                                                                                                                                                                                                                                               | Reason it is not measured                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Run that will deliver the figure                                                                                                                                                                       | Pull request      | Maximum ms |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | ---------: |
| Pages `/wallet/send` and `/wallet/send/address` (whose send panel opens the same Spark flow for a checked Lightning or Spark destination) of a Lightning or Spark payment with the steady payment screen (`passkey-spark-send.tsx`, the merchant confirmation of scan to pay and the views that look up a payment request) | the change adds or changes no request of prepare, confirm or sign, only what the page shows while they run (the leaf swap's value is asked only on the confirm step, not again after the yes); no existing measurement reaches the Spark payment screen: the page visits of DFXswiss/app#2363 end at **To bank**, case 11 of `e2e-stack/specs/spark-lightning.spec.ts` records no response time, and the stack `node scripts/response-times/measure.js` starts today holds too few rows and no Spark session | a heavy run at a volume like production's whose page measurement opens a Spark payment on both routes up to the payment screen; no such measurement exists yet, so this entry stays until one is added | DFXswiss/app#2607 |        500 |

The page of DFXswiss/app#2699 (the details page of an asset) stands in a table of its own:

| Page or call                                                                                                  | Reason it is not measured                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Run that will deliver the figure                                                                                 | Pull request      | Maximum ms |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| Page `/wallet/asset/:asset` with `GET /v1/wallet/assets/:asset/price`, `.../price/history` and `.../position` | measured on the small page stack only: 76.5 ms, one load on one core, and 93.4 to 103.7 ms in four more loads of the same run (`docs/response-times/`, test run tr-557035a9f696, wallet-api at `23880dbc` of DFXswiss/wallet-api#441, which serves the three routes of #422 and #441), and 127.9 ms, one load on one core in test run tr-515ef332ff27 (wallet-api at `e4c89dfb` of the same pull request); at a volume like production's not measured: the page and the three calls | a heavy run with the page measurement of DFXswiss/app#2363 for the page, wallet-api's volume tests for the calls | DFXswiss/app#2699 |        500 |

The call of DFXswiss/app#2707 (the comparison of the Spark wallet with the Spark network) stands in a table of its own:

| Page or call                                                            | Reason it is not measured                                                                                                          | Run that will deliver the figure                                 | Pull request      | Maximum ms |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------- | ---------: |
| `POST /v1/wallet/spark/refresh` of `/wallet`; no page load waits for it | new in DFXswiss/wallet-api#444, measured at wallet-api alone: 4.1 ms; no stack with the route and the spark family on has timed it | a heavy run of `/wallet` with the spark family on and that route | DFXswiss/app#2707 |        500 |

The calls of DFXswiss/app#2693 (EVM assets in the purchase and the sale of the DFX Web Wallet):

- **The first EVM offer on `/wallet/buy` and `/wallet/sell`.** It waits for a chain of requests, one after another:
  `GET /v1/auth/signMessage`, `GET /v2/user`, `POST /v1/auth`, then `PUT /v1/buy/paymentInfos` or
  `PUT /v1/sell/paymentInfos` twice (the offer and its exact price; on `/wallet/buy` the two run at the same time). The
  first three run once per visit of the page. Their order cannot run in parallel: `POST /v1/auth` needs the signature of
  the first answer and, from the second, whether the API adds an address to a named account
  (`capabilities.canAddLoginAddress`). An API without it reads `POST /v1/auth` with a session it no longer accepts as one
  without a session and would open a second account, so there the session is proven with the last request before it.
  With it the wallet adds `accountId` to `POST /v1/auth` (DFXswiss/app#2733) and makes no further request; the API's own
  single measurements of that call are 203.9, 320.7 and 340.3 ms on its test database (DFXswiss/backend#7437), which is no
  figure at production volume. Reason: these offers show only while
  wallet-api's family `evm` is on, and it is off in the stack of `scripts/response-times/measure.js` and in the
  full-stack harness, so no run reaches them; the time of `/wallet/buy` in
  [response-times.csv](response-times.csv) is of the Bitcoin offer alone. Run that delivers the figure: the full-stack
  E2E with a volume like production's, once its wallet-api has the family `evm` on. Entered by DFXswiss/app#2693.

The calls of an OpenCryptoPay payment in the DFX Web Wallet (DFXswiss/app#2698, wallet-api's feature `openCryptoPay`),
all under `/v1/wallet/open-crypto-pay/payments`. Every one is sent after an action of the visitor in the view of a
payment link, on `/wallet/send` or on the page of its transaction:

| Call                        | Waited for by                                          | wallet-api alone, ms | Maximum ms |
| --------------------------- | ------------------------------------------------------ | -------------------: | ---------: |
| `POST` (a new payment)      | the view after a scanned, pasted or typed link         |                  9.9 |        500 |
| `GET /:id`                  | the view while wallet-api works or the payment is sent |                  6.0 |     20,500 |
| `POST /:id/renew`           | the view after **Get a new offer**                     |                 11.2 |        500 |
| `POST /:id/select`          | the view after the choice of a way to pay              |                 44.5 |        500 |
| `POST /:id/prepare`         | the review of a payment on the Bitcoin network         |                 67.7 |        500 |
| `POST /:id/submit`          | the end of that payment, after **Confirm and send**    |                 21.0 |        500 |
| `POST /:id/recover/prepare` | the review after **Take the bitcoin back**             |                 32.6 |        500 |
| `POST /:id/recover/submit`  | the end of that recovery, after **Confirm and send**   |                 29.8 |        500 |

- The times are single measurements of DFXswiss/wallet-api (the files of `docs/response-times/` at `d81c6465`,
  2026-12-31) on its small test data, which is no proof for production's volume. The `GET` is a long poll; its maximum
  and reason stand under [Calls with a higher maximum](#calls-with-a-higher-maximum).
- Reason they are not measured here: the time at front-api at a volume like production's comes only from a full-stack run
  with such a volume, a heavy run the owner holds. In the harness the DFX API offers a payment link no way to pay that
  the wallet serves, so only the first two calls are reached there at all (`e2e-stack/specs/passkey-open-crypto-pay.spec.ts`).
- Run that delivers the figures: a full-stack run at a volume like production's that records the times of single calls,
  once the DFX API and the wallet-api of the harness offer a method; cases 1 to 5 of that spec send all eight. Entered by
  DFXswiss/app#2771.

The page and the calls of the swap through DFX in the DFX Web Wallet (DFXswiss/app#2692), which exist only while
wallet-api's config names its features `dfxSwap` and `assetList` and wallet-api names a pair the wallet can pay from its
Bitcoin. Each has the default maximum of 500 ms. The repository that serves a call defines its maximum:
DFXswiss/wallet-api for `/v1/wallet/*`, DFXswiss/backend for `/v1/swap/*` and `/v1/auth/*`; this repository defines that
of the page. Two of the calls have no row in wallet-api's list (`docs/response-times.csv` at `884b16b8`) and so the
default: `GET /v1/wallet/swap/assets` and `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/check`. wallet-api at
that commit does not serve the second one at all: its Bitcoin routes of a payment are `prepare`,
`prepare/:prepareId/cancel`, `prepare/:prepareId/confirm/begin` and `submit`. All are entered by DFXswiss/app#2906.

The entries are the calls the page waits for or sends for the swap. The wallet's sign-in at the DFX API also sends
`POST /v1/historyGrant` and wallet-api's link of the DFX account (`/v1/wallet/dfx-link`), as every DFX sign-in of the
wallet does while wallet-api has no link of it; the page waits for neither, and they are not listed here.

The reason is the same for every entry. No permitted run reaches the form of the swap, because no stack names a pair the
wallet pays from its Bitcoin:

- The stack `node scripts/response-times/measure.js` starts runs wallet-api with its DEV profile
  (`e2e-stack/scripts/page-stack.sh`, `WALLET_LOC_PROFILE=dev`), which has `dfxSwap` and `assetList` on
  (`src/config/environments/dev.ts` of wallet-api at `884b16b8`). It runs no sync service of wallet-api, and
  `GET /v1/wallet/swap/assets` answers from what that service stored of DFX's asset list (`src/swap/swap-asset.store.ts`
  there). The fixture of the wallet pages (`e2e-stack/specs/fixtures/page-visit-wallet.ts`) writes no such row and
  treats `/wallet/swap` as a page that leads to the wallet home.
- In the full-stack harness wallet-api names a source paid over Lightning and a Bitcoin target, so the wallet has no pair
  there either (`e2e-stack/specs/passkey-swap.spec.ts`).

The only recorded times of `/wallet/swap`, 61.2 ms of 2026-12-31 and 44.6 ms of 2027-01-02, stand in the entry files
`docs/response-times/20261231T205924Z-6ce6ea1f.csv` and `docs/response-times/20270102T150525Z-8ba3e461.csv`;
[response-times.csv](response-times.csv) has no row of the page. Both are page visits of that measurement; neither
ordered or paid a swap, and on a stack without a pair the visit leads to the wallet home. Which state of wallet-api each
of the two ran against is not recorded with them. A figure at a volume like production's needs a heavy run, and the
owner holds those.

The run that delivers the figures is the same too: a full-stack run outside the CI on `develop` at a volume like
production's that records the time of the page and of single calls, once the owner releases the heavy runs and the
harness names a pair paid from Bitcoin (a Bitcoin source with a target the wallet receives). No case opens the form
today: the one case of `e2e-stack/specs/passkey-swap.spec.ts` goes to `/wallet/swap` and expects the wallet home, and it
fails on purpose as soon as the harness names such a pair, so that the form, the order and the payment get a case then.

- **Page `/wallet/swap` with the swap on (the form with its pairs and the Bitcoin balance).** It shows once the pairs are
  known and the DFX session is the wallet's own. Then it reads `POST /v1/wallet/bitcoin/:blockchain/account`, for the
  balance and for a swap payment on its way that the tab does not know, and again with every live event of the wallet.
- **`GET /v1/wallet/swap/assets`, with the registry read `GET /v1/wallet/assets` beside it (the pairs).** The open wallet
  sends both on every wallet page, the home included, while the config names the two features and the wallet shows
  Mainnet and no hosted test chain (`swapFeature` of `passkey-desk.tsx`), and again whenever it reloads its portfolio.
  The entry of the swap on the home and the page `/wallet/swap` wait for them. `GET /v1/wallet/config`, a call of every
  wallet page, stands before them: until its answer the wallet does not know the two features, so on a direct visit the
  pairs are asked for only after it, one round trip later.
- **`GET /v1/auth/signMessage` and `POST /v1/auth` (the wallet's sign-in at the DFX API for the page).** The page waits
  for them when it arrives without the wallet's own DFX session, as the other wallet pages on that session do. A swap
  into the Lightning balance signs in twice more before its first order, one after the other: the wallet's own address
  without a session, then its Spark address into the account of that token. The second needs the token of the first.
- **`PUT /v1/swap/paymentInfos` with the exact price (the order).** The page sends it 500 ms after the typed amount
  settles and again for a new offer; the offer and the review wait for it. Every request creates an order at DFX.
- **The calls of the payment after the confirmation of the review**, one after the other:
  `POST /v1/wallet/bitcoin/:blockchain/account` (the swap payments on their way, read before every payment),
  `GET /v1/wallet/bitcoin/:blockchain/fees`, `POST /v1/wallet/bitcoin/:blockchain/account` once more (the wallet's own
  addresses and the change address of the payment, `passkeySend`), `POST /v1/wallet/bitcoin/:blockchain/prepare`,
  `POST …/prepare/:prepareId/confirm/begin` while wallet-api's switch `transactionPasskeyConfirmation` is on,
  `POST …/prepare/:prepareId/check` and `POST /v1/wallet/bitcoin/:blockchain/submit`. The check is the question of
  `@dfx.swiss/wallet` (2.0.0-beta.48, `confirmPrepared`) after the confirmation and the page's own check of the order,
  right before the signature. wallet-api at `884b16b8` has no route for it: the question gets a 404, which the package
  takes as no answer, so it stops no payment, and the submit checks the same. A payment that is not signed is released
  with `POST …/prepare/:prepareId/cancel`. Only the confirmation of the person sends them, so no page visit does. They
  are the calls of a send and a sale of the wallet; `prepare` and `submit` carry the order of the swap in addition.
- **The calls that follow a payment (the result page, and a kept payment that waits for Try again).**
  `POST /v1/wallet/bitcoin/:blockchain/account` with every live event of the wallet, for the state of the payment;
  `POST /v1/wallet/bitcoin/:blockchain/submit` with the kept signed transaction after Try again, and without one for the
  stored outcome of a payment the account answer does not list.

The pages and calls of DFXswiss/app#2180 are measured as [response-time-rule.md](response-time-rule.md), section 2, says
(the full-stack harness, the desktop profile, from the navigation to the frame in which the content selector is visible,
at the production volume the run is given).

| Page or call                                                                                    | Waited for by                                                                                                                                         | Why not measured                                                                                                                                                            | Run that delivers the figure                                                                                                  | Entered by        | Maximum ms |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| Page `/wallet/support` (content: the tickets), over the wallet's own DFX session                | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support/new` (content: the form with its note), over the wallet's own DFX session | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support/ticket` (content: the messages), over the wallet's own DFX session        | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support`, first support page of a fresh page load (its code not loaded)           | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support/new`, first support page of a fresh page load (its code not loaded)       | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support`, arriving with the wallet's sign-in                                      | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support/new`, arriving with the wallet's sign-in                                  | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| Page `/wallet/support/ticket`, arriving with the wallet's sign-in                               | -                                                                                                                                                     | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `GET /v1/support/issue`                                                                         | `/wallet/support`, `/wallet/support/new`                                                                                                              | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `GET /v2/user`                                                                                  | `/wallet/support/new`                                                                                                                                 | only the full-stack harness at production volume delivers it, a heavy run the owner holds; at production's rows of `user_data` and `user`, not of the other tables it reads | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `GET /v1/support/issue/:uid`                                                                    | `/wallet/support/ticket`                                                                                                                              | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `GET /v1/support/issue/:uid?fromMessageId=…` (the chat's sync)                                  | - (every 5 s while the chat is open)                                                                                                                  | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `PUT /v2/user/mail` (the first address)                                                         | - (Confirm)                                                                                                                                           | only the full-stack harness at production volume delivers it, a heavy run the owner holds; at production's rows of `user_data` and `user`, not of the other tables it reads | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `POST /v1/support/issue` (a new ticket)                                                         | - (Send)                                                                                                                                              | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `POST /v1/support/issue/:uid/message` (a message of the chat)                                   | - (Send)                                                                                                                                              | only the full-stack harness at production volume delivers it, a heavy run the owner holds                                                                                   | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |
| `GET /v1/auth/signMessage`, `POST /v1/auth` (the wallet's sign-in)                              | a support page that arrives without the wallet's own DFX session (the first after the wallet opened, or after that session ended), before its content | only the full-stack harness at production volume delivers it, a heavy run the owner holds; at production's rows of `user_data` and `user`, not of the other tables it reads | the measurement of `docs/response-times.csv` at the volume of production, once it covers this page, visit or call (see below) | DFXswiss/app#2180 |        500 |

The chat's sync every 5 s is a known defect against the
[hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based),
however fast each call answers: a message has to reach the open chat as an event.

The message files of support (`GET /v1/support/issue/:uid/message/:messageId/file`), which the chat loads on a click,
hold the default like every other call; their recorded figure stands under "Whole files, the event stream and the long
poll of a send". A support page signs in only when the DFX session is not the wallet's own; over that session it reads
its data only. The rule binds "a signed-in visitor who opens a page inside the app"
([response-time-rule.md](response-time-rule.md), section 2): the visitor is signed in to the wallet, and the wallet's
sign-in to the DFX API is the page's own work, so each kind of visit is held to the maximum of its page and each call it
waits for, the sign-in's two included, to that of its endpoint. A third kind of visit is the first support page of a
fresh page load over the wallet's own DFX session (a reload, then `/wallet/referral`), while the code of the support
pages is not loaded yet. The chat has no such visit: its chosen ticket lives in the memory of the page, which a reload
empties.

These figures were to come from the spec `e2e-stack/specs/wallet-support-timing.spec.ts`, a test of the full-stack
runs that failed on a time. DFXswiss/app#2601 removed it: no test of a test run judges a time, the response time rule is
judged only by the measurement of `docs/response-times.csv` and its list (CONTRIBUTING.md, "Heavy tests and response
times"). That measurement has the rows `/wallet/support`, `/wallet/support/new` and `/wallet/support/ticket` (one
in-app visit each over the wallet's own DFX session, on its small stack). It does not yet plant the volume of
production, measure the visit of a fresh page load or the visit with the wallet's sign-in, or time single calls; until
it does, those entries stay here, and DFXswiss/app#2601 names them as gaps.

- **Page `/wallet/buy` (DFX Web Wallet, switch walletBuyFlow).** Reason: its figure at a volume like production's can
  only come from a full-stack E2E run with such a volume, and those runs are held; the figures there are from the
  harness with its small volume and only a lower bound (the table of pages and "How it was
  measured"). Run that delivers the figure: the full-stack E2E with a volume like production's, once the owner
  releases the heavy runs. Entered by DFXswiss/app#2174.
- **`PUT /v1/buy/paymentInfos/:id/confirm` (the confirmation of the DFX Web Wallet's bank purchase on `/wallet/buy`,
  switch walletBuyFlow).** Reason: only an action of the visitor sends it ("I have transferred", and "Check again"
  after an unknown result), so the page visits of "How it was measured" did not send it, and its figure at a volume
  like production's can only come from a full-stack E2E run with such a volume, and those runs are held. Run that
  delivers the figure: the full-stack E2E with a volume like production's, through the wallet's confirmation of a
  purchase, once the owner releases the heavy runs. Entered by DFXswiss/app#2174.
- **Page `/invoice?recipient=<route>&pay=1` (the invoice page for the payer, switch invoicePayerMode), with the call it
  waits for, `GET /v1/paymentLink/recipient`.** Reason: the row `/invoice` of `docs/response-times.csv` times the page of
  the merchant on the small page stack (28.0 ms); a figure of the payer's page at a volume like production's can only
  come from a full-stack E2E run with such a volume, and those runs are held. Run that delivers the figure: the
  full-stack E2E with a volume like production's, through the payer cases of `e2e-stack/specs/payment-links.spec.ts`,
  once the owner releases the heavy runs. Entered by DFXswiss/app#2737.
- **`GET /v1/paymentLink/payment` from `/invoice` (the check of the typed invoice, which opens it).** Reason: only the
  typed invoice sends it, so the page visit above does not, and its figure at a volume like production's can only come
  from a full-stack E2E run with such a volume, and those runs are held. Its maximum stands in "Calls with a higher
  maximum". Run that delivers the figure: as for the page above. Entered by DFXswiss/app#2737.
- **`POST /v1/auth/addressStatus`, with the `GET /v1/auth/signMessage` before it (whether DFX knows the login address of
  a new passkey wallet; asked over the DFX session of an account with `capabilities.canAddLoginAddress`, and again after
  an add that failed).** Maximum 500 ms. Reason: only an action of the visitor sends it (Buy, Sell and the other DFX
  sign-ins of the wallet, the passkey on `/login/passkey`), so no page measurement reaches it, and its figure at
  front-api at a volume like production's can only come from a heavy run. The DFX API alone took 19.0 and 26.7 ms, one
  request each, on its test database (`docs/response-times/` of DFXswiss/backend, 2026-12-30 and 2026-12-31), which is
  no proof for production's volume. Run that delivers the figure: a full-stack run at a volume like production's that
  records the times of single calls; the question of the account in `e2e-stack/specs/wallet-entry-points.spec.ts` sends
  the request. Entered by DFXswiss/app#2701.
- **`POST /v1/auth` with `accountId` (the choice "Add to this account" of the same question).** Maximum 500 ms. Reason:
  as above; only the click sends it. The DFX API alone took 203.9, 320.7 and 340.3 ms, single requests on its test
  database (`docs/response-time-inventory.md` of DFXswiss/backend, DFXswiss/backend#7437, test run tr-ea859a713553,
  2026-12-31), within the maximum and no proof for production's volume. Run that delivers the figure: as above; the case
  "/login/passkey adds a new wallet to the signed-in mail account where the DFX API allows it" of the same spec sends the
  request. Entered by DFXswiss/app#2701.

| Page or call                                                                                                 | Waited for by | Why not measured                                                                          | Run that delivers the figure                                                                                                                  | Entered by        | Maximum ms |
| ------------------------------------------------------------------------------------------------------------ | ------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| Page `/wallet/kyc` (the app's KYC flow in the wallet, switch `walletKyc`), over the wallet's own DFX session | -             | only the full-stack harness at production volume delivers it, a heavy run the owner holds | `node scripts/response-times/measure.js` for the row `/wallet/kyc` of `docs/response-times.csv`, at the volume of production the run is given | DFXswiss/app#2451 |        500 |

The calls of the CoinTracking key list on `/tx` (DFXswiss/app#2434), which the app makes only while the DFX API reports
its switch `historyApiKeyList` on through the capability `canManageHistoryApiKeys` of `GET /v2/user`. The DFX API
measured them at its own small volume (DFXswiss/backend#7225: 10.2, 5.2 and 13.8 ms); their figure at the front-api
and in the browser at a volume like production's is missing.

| Page or call                                                                                    | Waited for by                                                                        | Why not measured                                                                          | Run that delivers the figure                                                                                                                                                                                                                                            | Entered by        | Maximum ms |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| `GET /v1/user/apiKeys/CT` (the list of every history API key of the account)                    | the CoinTracking view of `/tx`, its list (the rest of the view does not wait for it) | only the full-stack harness at production volume delivers it, a heavy run the owner holds | a full-stack run outside the CI on `develop` of the app and of the API at a volume like production's that records this time, started by a person once the owner releases the heavy runs; the Cointracking cases of `e2e-stack/specs/transactions.spec.ts` open the list | DFXswiss/app#2469 |        500 |
| `DELETE /v1/user/apiKeys/CT/account` (the delete of the account key)                            | - (Delete in the confirmation)                                                       | only the full-stack harness at production volume delivers it, a heavy run the owner holds | as above; the case "Cointracking lists the account key and an old wallet key and deletes exactly the chosen one" of `e2e-stack/specs/transactions.spec.ts` sends it                                                                                                     | DFXswiss/app#2469 |        500 |
| `DELETE /v1/user/apiKeys/CT/addresses/:address` (the delete of the old key of a wallet address) | - (Delete in the confirmation)                                                       | only the full-stack harness at production volume delivers it, a heavy run the owner holds | as above; both Cointracking cases of `e2e-stack/specs/transactions.spec.ts` send it                                                                                                                                                                                     | DFXswiss/app#2469 |        500 |

The WalletPartner statistics of `/partner-dashboard` (DFXswiss/app#2477), which open only on the DFX API's signal
`canViewPaymentSummary` of the company sign-in. Without the signal, before the sign-in or after it, the page reads no
data: its row of `docs/response-times.csv` holds that view, measured on the small page stack (28.6 ms, test run
tr-55b92d02160b). No stack sends the signal yet (the process `PartnerPaymentSummary` stays off there, and the API's
part is DFXswiss/backend#7237), so the view with data and its call were never loaded.

| Page or call                                                                     | Waited for by                          | Why not measured                                                                                                                                 | Run that delivers the figure                                                                                                                                                                                   | Entered by        | Maximum ms |
| -------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| Page `/partner-dashboard` with the statistics after a company sign-in            | -                                      | no stack sends the signal `canViewPaymentSummary`, and only the full-stack harness at production volume delivers it, a heavy run the owner holds | a full-stack run outside the CI on `develop` of the app and of an API that sends the signal, at a volume like production's, that records this time, started by a person once the owner releases the heavy runs | DFXswiss/app#2477 |        500 |
| `GET /v2/kyc/client/payments/summary` (the statistics of the company's payments) | the statistics of `/partner-dashboard` | as above                                                                                                                                         | as above; `e2e-stack/specs/partner-dashboard.spec.ts` then needs a case with the signal                                                                                                                        | DFXswiss/app#2477 |        500 |

The page `/hardware-key/approve` (DFXswiss/app#2729) offers the approval only on the DFX API's signal `keySelfApproval`
of `GET /v1/auth/hardwareKey/status`. The DFX API sends it now, so the small page stack measures the page with its list:
99.6 ms on 2027-01-02, within the maximum of 500 ms (`docs/response-times/20270102T191754Z-f8d4d76c.csv`, test run
tr-5111bac75cd3). The page asks for the status first and for the list only after the signal, because it calls no route
the API does not offer; it reads the list and the account's own keys side by side. The figure holds this whole path. The
row before it (38.0 ms) ended at the title of the page, so it was no figure for the list.

The calls of the page have no row of their own, because the list of the response times holds pages only. The case
"response times of the calls of /hardware-key/approve" of `e2e-stack/specs/response-times.spec.ts` times them
(`e2e-stack/README.md`, "Measuring the load time of a page"). Test run tr-ab36c0341eea of 2027-01-02 at `3ed19e34`, in a
stack of its own, through front-api unless the line says otherwise, every value in ms in the order of the requests. Each
call has the maximum of 500 ms, and a registration has to show on the open page in under one second:

- **`GET /v1/auth/hardwareKey/selfApproval`: over the maximum, highest 797.7.** 797.7 25.2 15.5 17.2 21.2 15.3 15.6 15.9
  82.3 15.9 18.2 58.4 17.4 14.7 15.5 12.9 14.2 19.0 14.8 14.9. The first request is the one over it.
- **`GET /v1/auth/hardwareKey/selfApproval/wait`, the event stream, to its first event: no event within 10 s.** The case
  stops at the first stream that stays silent. At the DFX API itself the highest of 20 is 46.5: 28.3 21.8 28.8 23.6 23.4
  28.9 26.2 25.0 24.0 24.0 21.3 25.0 22.9 29.3 24.7 40.8 33.4 46.5 39.0 23.1. front-api (DFXswiss/api at `1cfb1e93`)
  collects an answer of the DFX API and passes it on only at its end (`proxy` in
  `src/forward/backend-forward.service.ts`), and this stream ends after 10 minutes at the latest.
- **A registration on the open page: missed, not there within 10 s.** One registration was tried, because the case stops
  waiting after the first miss; the stream of the page had no answer either. It needs the stream through front-api.
- **`POST /v1/auth/hardwareKey/selfApproval/challenge`: over the maximum, highest 507.3.** 48.6 507.3 22.7 28.1 27.1 21.3
  28.4 25.1 27.7 24.4.
- **`POST /v1/auth/hardwareKey/selfApproval/verify`: over the maximum, highest 745.4.** 477.1 526.6 131.0 414.7 84.8 71.2
  66.7 745.4 100.9 450.6.
- **`POST /v1/auth/hardwareKey/webAuthn/registration` (sent by the dashboard): within the maximum, highest 417.0.** 178.0
  120.0 77.0 76.0 78.0 65.0 69.0 71.0 417.0 98.0.

The cause of the single values over the maximum is not known. The stack ran on one core, which the DFX API, front-api, the
database, the browser and the test shared, and it runs with the approval of a key by an admin switched off
(`LOC_HARDWARE_KEY_ADMIN_APPROVAL=off`), while production has it on.

Not measured yet, with the maximum of 500 ms, entered by DFXswiss/app#2729:

- **`POST /v1/auth/hardwareKey/selfApproval/webAuthn/challenge` and `/webAuthn/verify`.** Reason: the small page stack has
  no address the API takes an assertion of these pages from, and only the confirmation in the browser sends them. Run
  that delivers the figures: a full-stack run outside the CI that records these times; the describe "approval of a YubiKey
  registered on the dashboard" in `e2e-stack/specs/hardware-key.spec.ts` approves a key on this path.

The volume of these measurements (`adminWithDashboardKeys` in `e2e-stack/specs/fixtures/page-visit-data.ts`) is an upper
bound derived from the process, not a count of production. A key waits only from its registration on the dashboard until
it is approved or revoked, and one person holds a main YubiKey and a spare, so one to three waiting keys are usual, also
after a repeated try; the measurements use 10. The API sets no limit and reads every key the account ever had, so 10
earlier ones (approved or revoked) are there as well. 200 approved keys of the helper, all of one other account that the
seed makes for it, fill the table beside them.

The quote a sale of the DFX Web Wallet asks for again at the confirmation (DFXswiss/app#2703): the click that pays waits
for it, because only the DFX API says whether the confirmed offer still holds. `scripts/response-times/measure.js` times
page visits and never sends it. Both calls have the default maximum of 500 ms.

- **`PUT /v1/sell/paymentInfos` with the exact price, at the confirmation on `/wallet/sell`, `/sell` and
  `/sell/info`.** Reason: only the customer's click with an open DFX Web Wallet sends it, and its figure at a volume
  like production's can only come from a full-stack E2E run with such a volume, and those runs are held. Run that
  delivers the figure: a full-stack run outside the CI on `develop` of the app and of the API at a volume like
  production's, through a confirmed sale that records this time, once the owner releases the heavy runs. Entered by
  DFXswiss/app#2703.
- **`PUT /v1/fiatBalance/sell`, at the confirmation of a sale into the EUR or CHF balance ("Pay from wallet").**
  Reason and run: as above, through a confirmed sale into the balance. Entered by DFXswiss/app#2703.

The Lightning payment of the DFX Web Wallet after a scan (DFXswiss/app#2731):

- **The Lightning send view of `/wallet/send` after a scan (its preparing screen) and the call that prepares the
  payment, `POST /v1/wallet/spark/send`.** Maximum: 500 ms each. The view sends the call by itself for a code with a
  fixed amount, after `POST /v1/wallet/destination` has answered and the answer matches the scanned code. The owner
  exempts this one wait (the destination check, then the preparation) from the rule of [REVIEW.md](../REVIEW.md) that a
  page that waits for one request before it starts the next is a defect (Daniel-DFX, 2026-12-29,
  [comment on DFXswiss/app#2609](https://github.com/DFXswiss/app/pull/2609#issuecomment-8194330117)); the decision covers
  no other wait and raises no maximum. Receiver and amount show with the first answer; the fee, the total and
  **Offer valid until** wait for the preparation, and for an amount entered in fiat its sats and **Price of 1 BTC** as
  well. Reason: the view needs a signed-in passkey wallet, a scanned code and wallet-api's Spark service, which the stack
  of `scripts/response-times/measure.js` does not have; at a volume like production's only the full-stack harness
  delivers the figure, a heavy run the owner holds. Run that delivers the figure: a full-stack run outside the CI on
  `develop` at a volume like production's that records these times, once the owner releases the heavy runs; case 11 of
  `e2e-stack/specs/spark-lightning.spec.ts` opens the preparing screen and sends the call. Entered by
  DFXswiss/app#2731.
- **The call that closes such a payment unsigned, `POST /v1/wallet/spark/send/:id/refusal`.** Maximum: 500 ms. The
  wallet package also sends it when the view of the payment is left before the confirmation. No view waits for it.
  Reason: as for the entry above, only the full-stack harness has the signed-in wallet and wallet-api's Spark service.
  Run that delivers the figure: the same full-stack run outside the CI, once the owner releases the heavy runs; cases 7,
  11, 13, 15 and 16 of `e2e-stack/specs/spark-lightning.spec.ts` send the call. Entered by DFXswiss/app#2731.

The calls of `/wallet/ultra` with a 2-of-3 wallet of own keys (DFXswiss/app#2686). The figures at wallet-api are one
request each of its `docs/response-times.csv` of 2026-12-24; its `submit` is in the known violations above, and
`combine` with that many inputs is not measured there. The figures end to end at front-api are missing. The page asks
for the account view only after the config has reported `ultra` (`docs/multisig-wallets.md`), which costs a round trip.

| Page or call                                                                                                               | Waited for by                                                                             | Why not measured                                                                                                                                                                            | Run that delivers the figure                                                                                                                                                                      | Entered by        | Maximum ms |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------: |
| Page `/wallet/ultra` with the wallets of own keys of an open wallet                                                        | -                                                                                         | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds; `docs/response-times.csv` holds the page of the small page stack, whose wallet has none | `node scripts/response-times/measure.js` for the row `/wallet/ultra` on a stack whose wallet has such wallets                                                                                     | DFXswiss/app#2686 |        500 |
| `GET /v1/wallet/config`, then `POST /v1/wallet/ultra/:blockchain/account` (5.2 ms at wallet-api)                           | the page `/wallet/ultra`, one after the other where the tab holds no config yet           | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds                                                                                          | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |
| `POST /v1/wallet/ultra/:blockchain/descriptor/challenge`                                                                   | the proof of a wallet of own keys, before a key signs                                     | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds; no figure at wallet-api yet, its route is not on `develop` there                        | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |
| `POST /v1/wallet/ultra/:blockchain/descriptor` (9.6 ms at wallet-api, without a proof)                                     | the end of a setup and of a take-over; the end of the proof                               | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds                                                                                          | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |
| `POST /v1/wallet/ultra/:blockchain/prepare` (19.3 ms at wallet-api), after a new `POST …/account`                          | "Check the payment" of a send                                                             | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds                                                                                          | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |
| `POST /v1/wallet/bitcoin/:blockchain/prepare/:prepareId/confirm/begin` and `…/cancel` of a payment of a wallet of own keys | the confirmation, also the second one; the release of a payment that ended, and "Discard" | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds                                                                                          | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |
| `POST /v1/wallet/ultra/:blockchain/combine` (10.3 ms at wallet-api)                                                        | each of the two signatures                                                                | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds                                                                                          | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |
| `POST /v1/wallet/ultra/:blockchain/descriptor/delete`                                                                      | "Remove from this account"                                                                | only the full-stack harness at a volume like production's delivers it, a heavy run the owner holds; no figure at wallet-api yet, its route is not on `develop` there                        | the full-stack cases of the 2-of-3 wallets send it, which follow (`docs/own-key-wallets.md`, step 7); its time from a full-stack run outside the CI at a volume like production's that records it | DFXswiss/app#2686 |        500 |

## Calls with a higher maximum

Calls the app makes that wait by design for something outside the request, each with its maximum and the reason
([response-time-rule.md](response-time-rule.md), section 3). They are judged like every other call, against their own
maximum; none is exempt. The repository of the last column defines the maximum in its list of the response times,
`docs/response-times.csv` (`max_ms`, `max_reason`), or, for a call of DFXswiss/backend no measurement can reach, in the
line of the call in `scripts/response-times/requests.jsonl` there (the same two fields). The row here copies value and
reason from there: a difference is a defect of the row here.

Four calls below have no row in the CSV file of DFXswiss/backend; their maximum and reason stand in its
`scripts/response-times/requests.jsonl`: `GET /v1/lnurlp/wait/:id`, `GET /v1/paymentLink/payment/wait`,
`POST /v1/buy/personalIban` and `GET /v1/auth/hardwareKey/selfApproval/wait`. Those of the other nine stand in
`docs/response-times.csv` of the repository named.

Compared on 2026-12-31 with `develop` of DFXswiss/backend at `be6feebf` and of DFXswiss/wallet-api at `0fe8f695`: every
value and reason is the same. The call of an OpenCryptoPay payment was compared on 2027-01-01 with wallet-api at
`d81c6465`, the stream of the keys to approve on 2027-01-02 with DFXswiss/backend at `d82776f5`. The maximum of that
stream is for the whole open connection; its first event is held against 500 ms.

| Call                                                                       | Maximum ms | Reason                                                                                                                                                                                                                                                          | Defined by          |
| -------------------------------------------------------------------------- | ---------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `PUT /v1/sell/paymentInfos/:id/confirm` (`confirmSell`)                    |     62,250 | waits at most 1.75 s until the node shows the transaction it sends (VISIBILITY_ATTEMPTS in realunit-prize-wallet-sponsor.lock.ts) and at most 60 s for its receipt (waitForTransactionReceipt in eip7702-delegation.service.ts) plus the default for the answer | DFXswiss/backend    |
| `PUT /v1/swap/paymentInfos/:id/confirm` (`confirmSwap`)                    |     62,250 | waits at most 1.75 s until the node shows the transaction it sends (VISIBILITY_ATTEMPTS in realunit-prize-wallet-sponsor.lock.ts) and at most 60 s for its receipt (waitForTransactionReceipt in eip7702-delegation.service.ts) plus the default for the answer | DFXswiss/backend    |
| `GET /v1/lnurlp/tx/:id` (payment link)                                     |     28,500 | waits of at most 28 s between the lookups of the transaction on its blockchain (EVM_TX_ID_LOOKUPS twice and EVM_TX_ID_MINING_LOOKUPS in payment-quote.service.ts) plus the default for the answer                                                               | DFXswiss/backend    |
| `GET /v1/lnurlp/wait/:id` (payment link)                                   |    110,500 | held wait of at most 110 s for the payment (PAYMENT_WAIT_MAX_SECONDS in payment-link-payment.service.ts) plus the default for the answer                                                                                                                        | DFXswiss/backend    |
| `GET /v1/paymentLink/payment/wait` (point of sale)                         |    110,500 | held wait of at most 110 s for the payment (PAYMENT_WAIT_MAX_SECONDS in payment-link-payment.service.ts) plus the default for the answer                                                                                                                        | DFXswiss/backend    |
| `GET /v1/lnurlp/:id` (payment link)                                        |     11,500 | held wait of 10 s for a pending payment and at most 1 s to the last poll (createPayRequest in payment-link.service.ts) plus the default for the answer                                                                                                          | DFXswiss/backend    |
| `GET /v1/paymentLink/payment` (payment link of an invoice)                 |     11,500 | held wait of 10 s for a pending payment and at most 1 s to the last poll (createPayRequest in payment-link.service.ts) plus the default for the answer                                                                                                          | DFXswiss/backend    |
| `GET /v1/plp` (the short form of the same call, from a link that holds it) |     11,500 | held wait of 10 s for a pending payment and at most 1 s to the last poll (createPayRequest in payment-link.service.ts) plus the default for the answer                                                                                                          | DFXswiss/backend    |
| `POST /v1/buy/personalIban` (`/buy/personal-iban`)                         |     31,500 | waits at most 30 s for the answer of the worker and at most 1 s to the last poll (ANSWER_TIMEOUT_MS in worker-command.service.ts) plus the default for the answer                                                                                               | DFXswiss/backend    |
| `GET /v1/auth/hardwareKey/selfApproval/wait` (`/hardware-key/approve`)     |    600,500 | open connection of at most 600 s that carries the list of the hardware keys to approve (APPROVAL_WAIT_MAX_MS in hardware-key.controller.ts) plus the default for the answer                                                                                     | DFXswiss/backend    |
| `GET /v1/wallet/lnurl/lookups/:id` (Spark wallet)                          |     20,500 | long poll: waits on purpose up to waitSeconds (at most 20 s) for the result of the lookup; 500 ms for its own work                                                                                                                                              | DFXswiss/wallet-api |
| `GET /v1/wallet/open-crypto-pay/payments/:id` (OpenCryptoPay)              |     20,500 | long poll: waits on purpose up to waitSeconds (at most 20 s) for the sync service; 500 ms for its own work                                                                                                                                                      | DFXswiss/wallet-api |
| `GET /v1/wallet/spark/sign-requests` (Spark wallet)                        |     25,500 | long poll: waits on purpose up to waitSeconds (at most 25 s) for a sign request; 500 ms for its own work                                                                                                                                                        | DFXswiss/wallet-api |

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

The DFX Web Wallet's buy page `/wallet/buy` (switch `walletBuyFlow`, DFXswiss/app#2174) was measured on its own,
2026-12-24, at the head 4ccd888b of that pull request against the `develop` heads of the DFX API (5a34821c),
DFXswiss/wallet-api (e2f8b711) and DFXswiss/front-api (ef53aa65), in the full-stack harness, by a local probe that is
not committed. Desktop Chrome, a new PRF wallet that signed in to DFX on its first visit of the buy page; then six
in-app navigations through the router's history from the desk to `/wallet/buy`, the first one a warm-up. In run 2 each
visit lasts until the frame in which step 1 shows its offer ("You get about" with the amount, and the rate): the
rule's own end point, not the narrower one of the page figures above. In run 1 a visit lasted until no request of the
visit was open and no spinner was shown for 150 ms; its figure is the end of the last answer the visit waited for, and
the offer itself was not timed. Two runs, at a machine load of about 50 to 70 (run 1) and
about 17 (run 2); the table of pages holds run 2. In run 1 the last answer came after 90.4 to 121.0 ms (median 99.7).
The waited-for requests are the browser's Resource Timing durations (front-api included), and all of them start within
10 ms of the navigation. The harness holds far less data than production, so these figures are a lower bound; the figure
at a volume like production's is listed in "Not measured while the heavy runs are held".

On 2026-12-27 the page was measured again as a row of [response-times.csv](response-times.csv), by
`scripts/response-times/measure.js` in the full-stack harness on one core (test run tr-4ef23847a450, DFXswiss/app#2495):
one load with the code of the page already there, until step 1 shows its text "You spend" and no request of the visit is
open, 228.2 ms. It is within the maximum of the page; the table of pages keeps run 2 of 2026-12-24.

## Not measured

- Production's own server times of the signed-in calls: they are in the backend's latency view, which this measurement
  could not read.
- A volume like production's in the run of 2026-12-17: the harness database held only the rows of the measuring
  accounts. Six pages were measured at a synthetic volume in the section "Pages of the customer's KYC capabilities at
  a seeded volume".
- The calls only a visitor's action sends (an order and its confirmation, KYC steps, saves, uploads, downloads): the
  visits only opened pages, so the tables hold the reads of the pages and of the shell, and the open calls are listed
  from the code, not measured.
- The DFX Web Wallet's calls to wallet-api (`/v1/wallet/*` beyond `GET /v1/wallet/config`): they need a passkey
  ceremony the measurement did not run. The wallet's buy page `/wallet/buy` is measured since (see "How it was
  measured"); it waits for calls of the DFX API, not of wallet-api: two parallel `PUT /v1/buy/paymentInfos` (the quote
  and its exact price; run 2 50.2 to 58.6 ms), `PUT /v1/buy/quote` (the estimate; 21.9 to 27.9 ms) and
  `GET /v1/buy/personalIban` (9.0 to 14.6 ms), all as browser durations (browser Resource Timing, front-api
  included).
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
- `/compliance/bank-tx/unassigned` with the answer of DFXswiss/backend#7140 (DFXswiss/app#2345): the page and its
  `GET /v1/bankTx/unassigned` were measured above (at or below 19.0 ms) on the earlier answer only. The new answer
  drops the sender-IBAN suggestion and its route lists and reads instead the binding, the staff marker and the mail
  date of each credit's transaction in the same query (its bound account by id only), next to the one lookup of the
  route codes; that shape is read from the code, not measured. Its resend, `PUT /v1/bankTx/:id/unassignedMail`, accepts and returns (202): it does indexed reads, except the owner rule's name-match fallback
  (`BankDataService.getNameMatchedUserBankDataOwner`, `iban = :iban AND approved IS NULL`), which cannot use the only
  `bank_data.iban` index and may scan `bank_data` (existing code, declared in DFXswiss/backend#7140, tracked in
  DFXswiss/intern#789), and two inserts (the support log entry of the request and the order of the job that sends the
  mail), and calls no other system inside the request; it was not measured either. The measurement in the harness against backend#7140 was not run for
  #2345: the work machine at hand (1 core, 2 GiB, no free disk for the images) cannot start the stack, and a run needs
  the method of "How it was measured" on a larger machine.
- Pages whose state the measuring accounts did not reach: `/support/tickets` and `/account/mail` led to `/2fa`,
  `/account-merge` to `/kyc`, `/recommendation` to `/account`; pages with an id in the path were not opened.
  `/support/issue` is measured in the section "Support ticket form".

## Pages

| Page                              | Role  | Landed on  | Median ms | p95 ms | Max ms | Maximum ms |
| --------------------------------- | ----- | ---------- | --------: | -----: | -----: | ---------: |
| `/account`                        | Admin | same       |      66.8 |   81.5 |   97.2 |        500 |
| `/account`                        | User  | same       |      63.1 |   64.8 |   95.6 |        500 |
| `/dashboard/financial/history`    | Admin | same       |      81.1 |   85.6 |   92.0 |        500 |
| `/wallet/buy`                     | User  | same       |      78.8 |   81.3 |   81.3 |        500 |
| `/tx`                             | Admin | same       |      63.5 |   63.9 |   71.3 |        500 |
| `/recommendation`                 | Admin | `/account` |      64.6 |   67.1 |   68.3 |        500 |
| `/recommendation`                 | User  | `/account` |      63.1 |   65.7 |   66.8 |        500 |
| `/tx`                             | User  | same       |      48.6 |   49.0 |   65.6 |        500 |
| `/support/tickets`                | Admin | `/2fa`     |      49.1 |   58.1 |   65.1 |        500 |
| `/sell`                           | User  | same       |      25.2 |   30.3 |   65.0 |        500 |
| `/link`                           | User  | same       |      48.5 |   61.6 |   65.0 |        500 |
| `/sell`                           | Admin | same       |      30.3 |   31.8 |   65.0 |        500 |
| `/routes`                         | Admin | same       |      29.9 |   31.8 |   61.3 |        500 |
| `/contact`                        | Admin | same       |      47.8 |   48.0 |   60.4 |        500 |
| `/contact`                        | User  | same       |      48.4 |   48.7 |   49.6 |        500 |
| `/profile`                        | Admin | same       |      47.7 |   48.5 |   49.1 |        500 |
| `/profile`                        | User  | same       |      48.1 |   48.5 |   48.9 |        500 |
| `/account/mail`                   | Admin | `/2fa`     |      45.4 |   48.4 |   48.9 |        500 |
| `/compliance/pending-chargebacks` | Admin | same       |      31.7 |   32.0 |   48.8 |        500 |
| `/support/issue`                  | Admin | `/2fa`     |      48.4 |   48.6 |   48.8 |        500 |
| `/link`                           | Admin | same       |      47.2 |   47.9 |   48.5 |        500 |
| `/kyc`                            | Admin | same       |      31.9 |   32.4 |   48.3 |        500 |
| `/account-merge`                  | Admin | `/kyc`     |      32.4 |   43.4 |   48.2 |        500 |
| `/support/tickets`                | User  | `/2fa`     |      32.5 |   32.7 |   47.5 |        500 |
| `/compliance`                     | Admin | same       |      31.1 |   31.5 |   47.4 |        500 |
| `/account/mail`                   | User  | `/2fa`     |      30.3 |   31.9 |   41.2 |        500 |
| `/dashboard/financial/overview`   | Admin | same       |      18.9 |   19.8 |   33.0 |        500 |
| `/admin/hardware-keys`            | Admin | same       |      26.1 |   31.9 |   32.5 |        500 |
| `/kyc`                            | User  | same       |      31.9 |   32.1 |   32.4 |        500 |
| `/realunit`                       | Admin | same       |      29.3 |   30.5 |   32.3 |        500 |
| `/support/issue`                  | User  | `/2fa`     |      30.4 |   31.8 |   32.2 |        500 |
| `/account-merge`                  | User  | `/kyc`     |      30.2 |   30.6 |   32.0 |        500 |
| `/compliance/call-queues`         | Admin | same       |      15.0 |   15.1 |   31.9 |        500 |
| `/routes`                         | User  | same       |      15.4 |   26.4 |   31.8 |        500 |
| `/compliance/kyc-stats`           | Admin | same       |      29.7 |   30.7 |   30.7 |        500 |
| `/safe`                           | Admin | same       |      14.4 |   28.3 |   30.6 |        500 |
| `/2fa`                            | Admin | same       |      27.9 |   28.5 |   28.6 |        500 |
| `/safe`                           | User  | same       |      14.2 |   14.5 |   27.4 |        500 |
| `/compliance/mros`                | Admin | same       |      14.9 |   15.3 |   26.7 |        500 |
| `/buy/info`                       | Admin | same       |      14.6 |   14.7 |   26.5 |        500 |
| `/compliance/custody-orders`      | Admin | same       |      14.6 |   15.2 |   25.9 |        500 |
| `/compliance/recalls`             | Admin | same       |      14.8 |   15.4 |   25.3 |        500 |
| `/compliance/kyc-files`           | Admin | same       |      14.7 |   15.2 |   24.7 |        500 |
| `/support/dashboard`              | Admin | same       |      13.6 |   13.7 |   24.5 |        500 |

`/wallet/buy` is measured to the rule's own end point, the offer visible (run 2 of its own measurement, "How it was
measured"); with five visits its p95 equals its maximum. Its figure at a volume like production's is listed in "Not
measured while the heavy runs are held".

Every other page measured stayed at or below 19.0 ms: `/`, `/2fa` (User), `/buy`, `/buy/info` (User),
`/buy/personal-iban`, `/compliance/bank-tx/unassigned`, `/compliance/pending-merges`, `/compliance/transactions`,
`/connect`, `/dashboard/financial/expenses`, `/dashboard/financial/liquidity`, `/dashboard/financial/live`,
`/hardware-key`, `/invoice`, `/kyc/log`, `/login`, `/login/mail`, `/login/wallet`, `/notes`, `/payment-link`, `/pl`,
`/sell/info`, `/sepa`, `/settings`, `/sitemap`, `/stickers`, `/support`, `/support/dashboard/all`, `/support/debug`,
`/swap`, `/templates` and `/wallet`, for both roles where both opened them.

`/login/key-pair` (the key pair login) and `/login/passkey` (the passkey sign-in) are newer than that run; their last
load times are their rows in [response-times.csv](response-times.csv). The form of `/login/key-pair` waits for `GET /v1/auth/invite/config` (table of the cold load of
`/support/issue` below). A public key then sends `POST /v1/auth/keyPair/challenge` and the login button
`POST /v1/auth/keyPair`; DFXswiss/backend#7243 adds both, and their times, to the DFX API's own
`docs/response-times.csv`.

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
are those the app loaded at its start. The page holds its maximum in these visits.

### Cold load of `/support/issue`

A full load of the address in a new tab is no in-app visit; its bounds are those of the build
([response-time-rule.md](response-time-rule.md), section 2), so these figures are reported beside the page's, not as a
violation of the page's maximum. Measured in the same run and the same way, with the full load in place of the in-app
navigation:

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
column `country.taxTinIndividual`, which backend `develop` does not have). The 50 ms of a request a page waited for
applied at its server then: at the backend every call stayed within them (at most 31.5 ms); front-api's own time was not
recorded in this run, and the five requests over 50 ms are browser times, from the start of the request to its last
byte on a machine that also ran the browser, an upper bound of the server's time. The pages of the table "Pages" were opened only in the app, so no other page has a cold-load
figure to compare. Not measured: a staff account (role Admin, which needs a proven hardware key), a volume like
production's and production hardware.

## API calls

The backend's own time (access line) and the browser's time through front-api of every call the visits made, slowest
first. Every call not listed stayed at or below 5.8 ms at the backend and 12.1 ms in the browser.

| Call                                   | Requests | Backend median ms | Backend max ms | Browser median ms | Browser max ms | Maximum ms |
| -------------------------------------- | -------: | ----------------: | -------------: | ----------------: | -------------: | ---------: |
| `GET /v1/transaction/detail`           |       32 |              46.1 |           72.0 |              51.1 |           77.5 |        500 |
| `GET /v2/kyc`                          |       76 |              17.5 |           43.9 |              20.1 |           49.7 |        500 |
| `GET /v1/paymentLink/config`           |       10 |              10.7 |           36.0 |              15.4 |           41.7 |        500 |
| `POST /v1/auth`                        |        2 |              17.8 |           31.8 |                 - |              - |        500 |
| `GET /v1/transaction/unassigned`       |       32 |              16.2 |           30.8 |              25.4 |           43.9 |        500 |
| `GET /v1/support/pending-chargebacks`  |        5 |              21.6 |           28.8 |              24.1 |           33.0 |        500 |
| `GET /v2/user/ref`                     |       22 |              13.9 |           24.5 |              17.0 |           28.3 |        500 |
| `GET /v1/fiat`                         |        5 |               5.8 |           24.3 |              33.7 |           33.7 |        500 |
| `GET /v1/support/pending-transactions` |        6 |              10.0 |           21.8 |              14.2 |           27.1 |        500 |
| `PUT /v2/kyc`                          |       34 |              14.3 |           19.4 |                 - |              - |        500 |
| `GET /v1/support/call-queues`          |       11 |               7.4 |           17.4 |              14.6 |           27.3 |        500 |
| `GET /v2/kyc/2fa`                      |       30 |              11.7 |           17.3 |              14.1 |           21.5 |        500 |
| `GET /v2/user/profile`                 |       22 |               9.3 |           17.0 |              13.6 |           23.0 |        500 |
| `GET /v1/sell/address-check`           |       10 |              10.6 |           14.4 |              13.2 |           18.4 |        500 |
| `GET /v1/support/pending-reviews`      |        6 |              10.5 |           12.3 |              13.7 |           29.1 |        500 |
| `GET /v1/route`                        |       10 |               5.3 |           11.7 |               8.2 |           16.0 |        500 |
| `GET /v1/support/issue/clerk`          |        1 |              11.4 |           11.4 |              17.0 |           17.0 |        500 |
| `POST /v2/kyc/2fa`                     |       40 |               8.9 |           11.0 |                 - |              - |        500 |
| `GET /v1/support/kycFileStats`         |        5 |               9.4 |           10.7 |              12.5 |           15.7 |        500 |
| `GET /v1/realunit/admin/transactions`  |        5 |               3.6 |           10.1 |               9.2 |           16.6 |        500 |
| `GET /v1/realunit/admin/quotes`        |        5 |               5.9 |            8.7 |              12.8 |           16.0 |        500 |
| `GET /v1/bankAccount`                  |        2 |               6.6 |            6.6 |              13.0 |           13.0 |        500 |
| `GET /v1/hardwareKey`                  |       10 |               4.9 |            6.5 |               9.1 |           22.1 |        500 |
| `GET /v1/mros`                         |        5 |               5.8 |            6.1 |               8.3 |           10.9 |        500 |
| `GET /v1/balance/pdf/blockchains`      |       22 |               0.4 |            0.9 |              11.2 |           20.3 |        500 |
| `GET /v2/user`                         |        4 |               3.9 |            6.0 |              13.1 |           17.9 |        500 |
| `GET /v1/asset`                        |        7 |               1.6 |            2.4 |               6.8 |           15.3 |        500 |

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
so whether DFXswiss/app#2197 makes any of them slower than `develop` is not known. The pages and calls over the
bounds of then are within their maximum and listed under "Within the maximum since 2026-12-30"; nothing was built for
speed.

## Support template calls

The three calls of the support template picker, the token picker and the issue composer (DFXswiss/app#2206).
`POST /v1/support/template/resolve` broke the rule of then (100 ms) until its repair DFXswiss/backend#7131 was merged;
the first table is the measurement through front-api before that repair, the second the repair's own measurement before
and after it.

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
rule of then. Not measured: the production count of transactions per account (no read of production was available) and
the case with a chosen transaction at 1,000 transactions, whose copied rows share one creation time.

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

The `GET /v1/fiat` request over 100 ms used 146 ms of process CPU against 14 ms at the median refill, with every read
stretched alike. Of the three quotes over 100 ms one waited 81 ms for one `COMMIT`; the cause of the other two and of
the p99 over 50 ms is not found yet; none of them in a read the quote's collection account adds (an in-memory
account-holder check before the `getBank` read the quote already made). None of them is over the maximum of its
endpoint.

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

None of these was measured from the app at a volume like production's, neither the fourteen pages nor a call through
front-api. DFXswiss/backend#6927 is merged, and the load times of the touched pages at the small data volume of the
full-stack harness (`e2e-stack/`) are in [response-times.csv](response-times.csv); a run at a volume like production's
is a heavy test run outside the CI. So this pull request shows no figure of its own that these pages and calls hold their
maximum at that volume.
[response-time-rule.md](response-time-rule.md), section 4: a violation is documented, not rebuilt right away, also for a
call or page that the pull request itself adds or changes; a value over its maximum goes into the known violations of
this file with its cause and does not block the merge, and its repair starts only when it is ordered. The same section
asks a pull request that adds a page or a call to measure it at a volume like production's and to record the figures:
the measurement from the app is still open for the pages and calls of this table, and the figures recorded here are the
backend's own.

Each page and call of this table is entered in "Not measured while the heavy runs are held" with its reason and the run
that will deliver its figure.

What is known comes from the backend's own inventory (`docs/response-time-inventory.md` of DFXswiss/backend#6927 at its
head cc8fea14, "The same calls in the compiled application"), measured at the backend with the compiled API and
PostgreSQL 16 on one machine of 1 core and 2 GiB, at 275,387 accounts, not through front-api:

- `PUT /v1/kyc/admin/step/:id` on a TaxResidence step and `PUT /v2/kyc/data/tax/:id` of the largest
  passive entity (10 states, 20 controlling persons) took longer than 100 ms in 26 of 6,200 requests of two runs with
  control routes in turns and in 7 of 3,100 requests of a run of these calls alone; the slowest took 191.9 ms. That
  broke the bound of then and is within the maximum of both calls.
- `GET /v2/kyc/data/tax/:id` there: 0 of 1,200 requests over 100 ms in turns (slowest 30.8 ms) and 0 of 600 alone
  (slowest 51.9 ms, over the 50 ms that held then for a request a page waits for, and within its maximum).

Not measured anywhere: `POST /v1/kyc/admin/log` and `GET /v1/support/pending-reviews/items` for this step, the browser's
time of the fourteen pages, production hardware and production's own latency view. The two calls and the fourteen
pages wait for the runs named in "Not measured while the heavy runs are held".

<a id="passkey-wallet-speed-up-calls"></a>

## DFX Web Wallet speed-up calls

The calls of the speed-up of the DFX Web Wallet (DFXswiss/app#2030, wallet-api's switch `bitcoinSpeedUp`, off in STG
and PRD) and the page that sends them, `/wallet/tx/:txid` (`passkey-tx-detail.tsx`). The measured values of the incoming
prepare and of `POST account`, over the bounds of then, are within
their maximum (section "Within the maximum since 2026-12-30"); every page and call
whose figure only a held heavy run can deliver stands in "Not measured while the heavy runs are held" (the outgoing
prepare, `GET config` at a volume like production's, `GET fees`, `GET settings`, `POST prepare/:prepareId/cancel`,
`POST prepare/:prepareId/confirm/begin`, `POST prepare/:prepareId/check` and the page). wallet-api owns the calls; no
figure was measured by this app, and none is
invented: each entry names the figure wallet-api published and its source, or says that none is published. Read on
2026-12-24 from wallet-api `develop` (e2f8b71, `docs/response-time-rule.md`, section "Inventory") and its issues #250,
#251, #257 and #258; the repairs belong to wallet-api. `POST submit` is no known violation any more: since
DFXswiss/wallet-api#401 it answers without waiting for the broadcaster (202 for a payment it queued), and wallet-api's
list (read on 2026-12-30 at `875a3a6`) gives 69.9 to 84.5 ms in 10 runs for a payment with 200 inputs, the most a
payment has, and 8.2 to 17.0 ms with one input (300,000 rows per table, a test VM of 1 core, wallet-api's switch
`transactionPasskeyConfirmation` off, so without the check of a confirmation). wallet-api's inventory has a line for the incoming prepare route
(180.7 ms on the CI's runners, #258) and none for the outgoing one, nor for `GET fees`, `GET settings`, the release
`POST prepare/:prepareId/cancel` or `POST prepare/:prepareId/confirm/begin`.

While the owner holds the heavy runs, those figures are missing and their entries do not block the merge; they are
measured once the heavy runs are released ([response-time-rule.md](response-time-rule.md), section 4). What the
wallet-api issues still ask for is wallet-api's to decide, and `bitcoinSpeedUp` stays off in STG and PRD.

- The two prepare routes, outgoing for an outgoing payment, incoming for a child that pays for an incoming payment:
  once per click on the page's Speed up (the review opens; none when its opening account answer no longer offers the
  speed-up), once per Apply, and on the review's confirmation the SDK's own prepare plus one more only when its details
  differ from the shown ones or the device refuses it (`speed-up-mismatch`, or `prepare-changed` of `@dfx.swiss/wallet`
  2.0.0-beta.10), to show them for a new confirmation. The review never asks again after a refusal that asks to wait.
- `POST prepare/:prepareId/cancel`: the release of a prepared speed-up the review no longer shows, before the next
  prepare, when the review closes or ends, after a declined confirmation, and after a refusal of the device before the
  signature (`prepare-changed`, `sign-check-refused` of 2.0.0-beta.10; the app's own check, `openSessionCheck`, reads
  only the device and makes no call). A confirmed speed-up that can no longer be sent is prepared again once.
- `POST prepare/:prepareId/confirm/begin`: the confirmation, before the passkey ceremony, while wallet-api's switch
  `transactionPasskeyConfirmation` is on.
- `POST prepare/:prepareId/check` (since DFXswiss/app#2703): the package's question before the device signs, whether
  wallet-api would still take the payment; every prepared Bitcoin payment of the wallet asks it, not only a speed-up.
- `POST submit`: the confirmation, after the signature, and Try again (also as the outcome of a kept payment, the same
  route with the `prepareId` alone).
- `POST account`: the page at every visit and after every end of the review, and the review when it opens.
- `GET fees`: the review when it opens.
- `GET settings`: the review when it opens, only while the app's switches `walletFiatValues` and `walletDataCentral`
  are on.
- `GET config`: the page at every visit, after every end of the review and at every live event, and the payment gate
  while it does not know wallet-api's switch `transactionPasskeyConfirmation` yet.

The state module (`passkey-speed-up-state.ts`) makes no call of its own: it reads the switch from the page's config.

Not measured: every figure of these calls end to end at front-api, the page with the rule's own end point, a volume like
production's and production's own figures. The DFX Web Wallet's calls need a passkey ceremony, which no measurement of
this inventory ran (section "Not measured").
