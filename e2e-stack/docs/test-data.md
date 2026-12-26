# E2E test data factories

Shared factories for Playwright specs against the `dfx-e2e-stack` Compose project.
Import from `./fixtures` (the barrel at `e2e-stack/specs/fixtures/index.ts` re-exports
factories, auth, db, and the other helpers) or from a specific module such as
`e2e-stack/specs/fixtures/factories`.

**Environment (inside the test container)**

| Service  | URL / connection                                                        |
| -------- | ----------------------------------------------------------------------- |
| API      | `http://api:3000` (`E2E_API_URL`), routes under `/v1` (KYC under `/v2`) |
| Frontend | `http://frontend.e2e.test`                                              |
| Postgres | `sql-dfx-api-loc:5432`, db `dfx`, user `sa`                             |

A local forwarder on `127.0.0.1:3000` (started by the tests image entrypoint) also relays to front-api (`E2E_LOOPBACK_UPSTREAM`), which sends `/v1/wallet/*` to wallet-api and every other path it does not answer itself to the real API. That is why `http://localhost:3000` works from inside the container even though no API process runs there — code paths that hit `localhost` directly (e.g. server-built KYC-step URLs under `Environment.LOC`) need it.

The same entrypoint generates and exports a fresh `TEST_IBAN` and a distinct
`TEST_COUNTERPARTY_IBAN` for every tests container. Both are valid synthetic Swiss IBANs with the
non-bank clearing number `00000`; the fixture module rejects missing, malformed or equal values
before a test can write them, and the entrypoint does not log them. A case that approves its bank data takes its own
fresh IBAN (`syntheticSwissIban()` in `specs/fixtures/test-data.ts`), because an approved IBAN belongs to one account only.

The `/wallet` unlock-form cases and the payment simulation cases open `http://localhost:3001` and relay that port to the frontend (a local page host is the only one in this stack that shows the simulations). The relying party is `localhost`. The stack hostname `frontend.e2e.test` is not that host, so the form stays hidden there. Other specs stay on `http://frontend.e2e.test`. The hosted-relying-party cases (`passkey-wallet-hosted.spec.ts`) open `https://stg-app.dfx.swiss` and `https://dev-app.dfx.swiss`, which the browser of the tests container resolves to `tls-edge`, and relay `http://localhost:3002` and `:3003` to the STG and DEV builds. `passkey-portfolio.spec.ts`, `passkey-reload.spec.ts`, `passkey-wallets.spec.ts`, `passkey-wallets-scan.spec.ts`, `passkey-wallets-recognition.spec.ts`, `passkey-password-once.spec.ts`, `passkey-password-manager.spec.ts`, `passkey-imports-password.spec.ts`, `passkey-custom-fee.spec.ts`, `passkey-custom-fee-entry.spec.ts`, `passkey-fiat-values.spec.ts`, `passkey-fiat-values-bound.spec.ts`, `passkey-cancel.spec.ts`, `passkey-tx-links.spec.ts`, `passkey-password-wallet.spec.ts`, `passkey-password-functions.spec.ts`, `passkey-reload-pages.spec.ts`, `passkey-load-reload-pages.spec.ts`, `passkey-business-history.spec.ts`, `passkey-business-history-cases.spec.ts`, `passkey-offline-kept.spec.ts`, `passkey-offline-password.spec.ts`, `passkey-btc-amount.spec.ts`, `passkey-fiat-values-cases.spec.ts`, `passkey-custom-fee-cases.spec.ts`, `passkey-cancel-cases.spec.ts`, the PRF wallet case of `offline-start.spec.ts` and the password wallet cases of `passkey-last-passkey.spec.ts` and `passkey-exit.spec.ts` open the isolated loc build of DEV's profile on `http://localhost:3005` (BitcoinRegtest, against `wallet-api-locdev`). `passkey-unconfirmed-forward.spec.ts` and the five `passkey-speed-up*.spec.ts` open the isolated loc build of DEV's profile on `http://localhost:3005` (BitcoinRegtest, against `wallet-api-locdev`), the off position of `passkey-speed-up-switch.spec.ts` the one of STG's profile on `http://localhost:3006`.

Master data (fiats, assets, countries, languages, banks, fees, one wallet) is seeded at API boot.
`ENVIRONMENT=loc` mocks outbound HTTP and disables mail sending (notification rows are still written);
The api service in `compose.yml` sets
`DISABLED_PROCESSES=*,!Scorechain,!UserDataRiskStatus,!Buy,!Sell,!SupportDebug,!PaymentLinkPayment,!Lightning,!PaymentAddressPool,!RealUnitCustomerExport,!FiatBalance,!KycTaxResidence,!PartnerPaymentSummary`
(it overrides the same value in `env/api.env`). The API's `loc` configuration switches payment links and Lightning on
(DFXswiss/backend#6735), as in production. `Scorechain`, `UserDataRiskStatus`, `Buy`, `Sell`,
`SupportDebug`, `PaymentLinkPayment`, `RealUnitCustomerExport` (the customer export of the RealUnit compliance page)
and `PartnerPaymentSummary` (the partner summary `GET /v2/kyc/client/payments/summary` of `/partner-dashboard`) are
request-path gates, not jobs. `Lightning` opens the Lightning request
gates and the Lightning client; its jobs also need `PayInRegistration`, which stays off. `PaymentAddressPool` runs
one job: every minute it fills the pool of per-quote EVM payment addresses. `FiatBalance` is the request gate of the
fiat balance routes under `/v1/fiatBalance` (it needs the DFX API's feature `fiatBalance`) and also runs their minute
jobs, which find nothing to credit or pay out, because no spec funds a balance. `KycTaxResidence` is the request side
of the tax self-certification (the KYC step `TaxResidence` in the ladder, its data routes and the quote gate; it needs
the DFX API's switch `kycTaxResidence`) and runs no job. The list only permits it: `scripts/up.sh` lists it in the
setting `disabledProcess`, the API's runtime list of switched-off processes, so it is off for every spec, and
`kyc-tax-residence.spec.ts` takes it out of that setting for its own cases and writes the setting back afterwards. No
other job of the processing chain runs. Swap stays off through the API's `loc` feature flag `swap: false`, which leaves the swap routes unmounted.

**Staff KYC clearance (elevated roles)**

Elevated API endpoints (Admin / Compliance / Support / RealUnit / Debug) also require staff KYC
clearance: a non-empty `user_data.verifiedName` plus the account's `user_data.id` in the
in-memory `staffKycClearance` set. `loginAs` sets `verifiedName` on every call.
`global.setup.ts` seeds the `staffKycClearance` setting for the eight roles User, Admin, SuperAdmin,
Compliance, Support, Marketing, RealUnit and Debug once per test run (a VipPartner does not need it on the
routes of the onboarding-fee dashboard; an Admin or SuperAdmin does) and polls until the API's ~30s `resyncStaffKycClearance` picks it up — so elevated
roles reach gated endpoints/screens instead of being redirected to `/staff-kyc-required`.

**ChargebackBase fee seed**

`global.setup.ts` also idempotently inserts one unrestricted `fee` row with
`type = 'ChargebackBase'` (label `E2E-ChargebackBase`). The API's own master-data seed only
inserts `Base` rows, so without this workaround `GET /transaction/:id/refund` always 500s
with "Chargeback base fee is missing".

**Fresh price_rule timestamps**

`global.setup.ts` also backfills `price_rule.priceTimestamp` (a few hours in the future,
once per process) and `price_rule.referenceId` (from the API's own seed CSV) for every row
that has a `currentPrice`. The API's own seed script never writes those two columns even
though its CSV has them, so every seeded price is born "stale" and the pricing service falls
through to a live external fetch (e.g. Kraken) that this sandboxed network cannot reach —
without this workaround `PUT /v1/buy/paymentInfos` hangs or fails.

**Naming (Postgres / TypeORM)**

- Tables: snake_case entity names (`user_data`, `buy_crypto`, `payment_link`).
- Columns: camelCase as on the entity — quote multi-word names (`"kycLevel"`, `"userDataId"`).
- Table `"user"` must always be quoted (reserved word).

**Wallet indices**

- `ROLE_WALLET_INDEX` in `test-data.ts` reserves indices `0–10` for `loginAs` / default `testWallet`.
- Factories use indices `100 + counter` so they never collide with role wallets.
- The factory counter no longer starts at `0` in every process: once per process it is raised
  to a value derived from the DB (highest already-used `FACTORY_WALLET_INDEX_BASE`-relative
  offset), so two separate `docker compose run` invocations against the same database never
  collide on wallet addresses. As defense in depth, `createUser` also reuses an account's
  existing mail instead of calling `PUT /v2/user/mail` again when mail is already set
  (a second set would 403 with `TFA_REQUIRED`).
- That is defense in depth, not a promise: the harness assumes a database that is thrown away
  with the stack, which is what `down.sh` and CI both do. Keeping a database across many runs
  has been observed to leave accounts behind that later runs reuse, and a test that expects to
  see its own freshly set mail address on screen can then find an empty field. If you keep a
  stack alive across runs, take an unexpected account-data failure as a hint to recreate it.

**Uniqueness**

- Mails: `e2e+<tag>-<counter>@dfx.swiss` (monotonic counter, optional tag).
- Never `Math.random()` or bare timestamps alone.

---

## Factories

### `createUser(options?)`

|                          |                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**                 | API sign-up via `signatureLogin` → `POST /v1/auth`; mail via `PUT /v2/user/mail` (first mail only); language via `PUT /v2/user`; country / `kycLevel` / `role` via SQL                                                                                                                                                                                                                                                          |
| **Returns**              | `{ userId, userDataId, address, jwt, wallet, mail? }`                                                                                                                                                                                                                                                                                                                                                                           |
| **Options**              | `tag`, `mail`, `language` (symbol), `country` (symbol), `kycLevel` (0–50 / −10 / −20), `role`, `completePersonalData`, `walletIndex`, `depositLimit`                                                                                                                                                                                                                                                                            |
| **Preconditions**        | API + DB up; seed wallet exists                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Why SQL for KYC/role** | `SignUpDto` has no mail/country/kycLevel. Mail is set after sign-up with `PUT /v2/user/mail` (first mail applies without verification). If the account already has mail (e.g. wallet index reused across runs), that existing mail is reused instead of calling the API again — a second set would require 2FA (`TFA_REQUIRED`). Arbitrary `kycLevel` and `role` are not public-API assignable without the full KYC/admin flow. |

`completePersonalData: true` (or `kycLevel >= 30`) fills personal columns so `UserData.isDataComplete` is true — **required for `POST /sell`**.

**`depositLimit` (kycLevel 50 only)**: the API's `UserData.tradingLimit` getter only reads
`user_data.depositLimit` once `kycLevel` reaches `50` (`KycLevel.LEVEL_50`, "dfx approval") — every
lower level uses a flat default limit instead. A `null` `depositLimit` (the column's default) at
level 50 resolves to an available trading limit of `0`, so every trade fails `LIMIT_EXCEEDED`
before any other check runs — a real level-50 approval always comes with a support-granted
`depositLimit`, which this SQL-only shortcut otherwise skips. `createUser` therefore sets
`depositLimit` to `1_000_000_000` CHF (matching the API's own
`Config.tradingLimits.yearlyDefault` "effectively unrestricted" ceiling) whenever `kycLevel` is
set to `50` and no explicit `depositLimit` is passed. Pass `depositLimit: 0` explicitly to test
the "level 50 but no limit granted" case instead.

### `createBankAccount(jwt, options?)`

|                     |                                                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**            | API `POST /v1/bankAccount`                                                                                                                                                                                                                                          |
| **Returns**         | `{ bankAccountId, iban }` (ids are `bank_data` rows)                                                                                                                                                                                                                |
| **Options**         | `iban` (default `TEST_IBAN`, generated at container start), `label`                                                                                                                                                                                                 |
| **Preconditions**   | Authenticated JWT; IBAN must pass `IsDfxIban`                                                                                                                                                                                                                       |
| **IBAN validation** | `IsDfxIban` is **async**: format (`ibantools`) + blacklist from DB + BIC lookup via `BankAccountService` (may call external IBAN service). CH/LI domestic IBANs do not fail solely on missing BIC. Under `loc`, mocked HTTP can still break bank-detail enrichment. |

### `createBuy(jwt, options?)`

|                                     |                                                                                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**                            | Default **API `POST /v1/buy`** `{ asset }`. Optional `withPaymentInfo: true` → **`PUT /v1/buy/paymentInfos`** (frontend path).                                                                              |
| **Returns**                         | `{ buyId, routeId?, assetId?, requestId?, remittanceInfo? }` (`requestId` / `remittanceInfo` only when `withPaymentInfo` is true)                                                                           |
| **Options**                         | `assetId`, `withPaymentInfo`, `currencyId`, `amount`, `iban`                                                                                                                                                |
| **Preconditions**                   | JWT; seeded buyable asset                                                                                                                                                                                   |
| **Why not paymentInfos by default** | Payment-info creation runs pricing through services that call outbound HTTP. With `HttpService` mocked in `loc`, that path often fails. `POST /buy` still creates a real buy route for list/detail screens. |

### `createSell(jwt, options?)`

|                   |                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**          | API `POST /v1/sell`; creates bank account internally if needed                                                                                    |
| **Returns**       | `{ sellId, iban, bankAccountId? }`                                                                                                                |
| **Options**       | `iban`, `currencyId`, `blockchain` (default `Ethereum`), `bankAccountId`                                                                          |
| **Preconditions** | **Unused** deposit for the blockchain (`deposit` row with no `deposit_route`); user `isDataComplete` (factory calls `ensurePersonalDataComplete`) |
| **Error**         | Clear message if no free deposit (mentions `EVM_DEPOSIT_SEED`)                                                                                    |

### `createSwap(jwt, options?)`

|                   |                                                                |
| ----------------- | -------------------------------------------------------------- |
| **Path**          | API `POST /v1/swap`; raises `kycLevel` to 30 via SQL if needed |
| **Returns**       | `{ swapId, assetId }`                                          |
| **Options**       | `assetId`, `blockchain`                                        |
| **Preconditions** | Unused deposit; KYC ≥ 30 or ACTIVE (factory forces level 30)   |

### `createTransaction(options?)`

|             |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**    | **SQL** for process rows (creates user/routes via other factories as needed). `waiting_for_payment_buy` is **API**: `PUT /buy/paymentInfos` + confirm.                                                                                                                                                                                                                                                                                                                                            |
| **Returns** | `{ transactionId?, uid, buyCryptoId?, buyFiatId?, bankTxId?, cryptoInputId?, buyId?, sellId?, swapId?, userId?, userDataId?, remittanceInfo? }` (`transactionId` absent for `waiting_for_payment_buy`; `remittanceInfo` only for that state)                                                                                                                                                                                                                                                      |
| **Options** | `state`: `completed_buy` (default) \| `pending_buy` \| `waiting_for_payment_buy` \| `completed_sell` \| `pending_sell` \| `completed_swap` \| `bank_tx_only`; `userId` / `userDataId` / `jwt`; `buyId` / `sellId`; `inputAsset`; `sellOutputFiat` (sets the fiat on an automatically created sell route and the completed sell output; omitted keeps the CHF route default and sparse output); `swapInputAsset` (default `ETH`); `swapInputBlockchain` (default `Ethereum`); amounts / AML fields |
| **Why SQL** | In production, `buy_crypto` / `buy_fiat` are created by crons reacting to bank txs / crypto deposits. Here `DISABLED_PROCESSES` lists those jobs, so they do not run. There is no customer API to force a completed process row. `waiting_for_payment_buy` is reachable through the public confirm path, so it does not use SQL.                                                                                                                                                                  |

**Tables involved (completed buy)**

1. `transaction` — NOT NULL: `sourceType`, `uid`
2. `bank_tx` — NOT NULL: `accountServiceRef`
3. `buy_crypto` — NOT NULL: `transactionId` (JoinColumn); defaults for `version`, `status`, `isComplete`, `amlPostProcessed`

**Tables involved (completed sell)**

1. `transaction`
2. `crypto_input` — NOT NULL: `inTxId`, `amount`; embedded `addressAddress` / `addressBlockchain` / destination pair
3. `buy_fiat` — NOT NULL: `transactionId`, `cryptoInputId`, `sellId` (sell relation required)

**Tables involved (completed swap)**

1. `deposit_route` — `Crypto` route, always SQL-seeded by the factory
2. `transaction` — NOT NULL: `sourceType`, `uid`; `sourceType` `CryptoInput`, `type` `BuyCrypto`
3. `crypto_input` — linked to the transaction
4. `buy_crypto` — NOT NULL: `transactionId`; completed and linked by `cryptoInputId` and `cryptoRouteId` to the route

### `createBankTx(options?)`

|             |                                                                              |
| ----------- | ---------------------------------------------------------------------------- |
| **Path**    | SQL (`bank_tx` + optional `transaction`)                                     |
| **Returns** | `{ bankTxId, transactionId?, accountServiceRef }`                            |
| **Why SQL** | Bank bookings arrive from bank integrations / import jobs (disabled in loc). |

### `createSupportIssue(jwt, options?)`

|                   |                                                                                                                                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**          | API `POST /v1/support/issue`                                                                                                                                                                                                                 |
| **Returns**       | `{ supportIssueId, uid, messageId? }`                                                                                                                                                                                                        |
| **Options**       | `type` (default `GenericIssue`), `reason` (default `Other`), `name`, `message`, `tag`, `file` (base64 data URL attached to the customer message the call creates), `fileName` (required with `file`; suffix of the stored support file name) |
| **Preconditions** | User must have **mail** (factory sets it if missing)                                                                                                                                                                                         |

### `createPaymentLink(jwt, options?)`

|             |                                                                                                                                                                                                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**    | **SQL** (deposit + `deposit_route` type Sell on Lightning + `payment_link` + `payment_link_payment`)                                                                                                                                                                                                            |
| **Returns** | `{ paymentLinkId, uniqueId, paymentId?, routeId? }`                                                                                                                                                                                                                                                             |
| **Why SQL** | API `POST /paymentLink` only allows **Lightning** routes and requires free Lightning deposits + `paymentLinksAllowed`. Global EVM deposit seed does not include Lightning, so the API path is usually unavailable. Factory enables `paymentLinksAllowed` and inserts a synthetic Lightning deposit when needed. |

A `deposit_route` the factory creates also gets its `route` label row, as a route the API creates has it: the pay
request of a payment link reads that label (`link.route.route.label`) and fails with HTTP 500 without it.

### `createKycStep(userDataId, options?)`

|             |                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| **Path**    | SQL into `kyc_step`                                                                                            |
| **Returns** | `{ kycStepId, userDataId }`                                                                                    |
| **Options** | `name` (default `ContactData`), `status` (default `InProgress`), `type`, `sequenceNumber`, `result`, `comment` |
| **Why SQL** | Steps are created by the KYC engine as the user progresses; no public “insert step in status X” API.           |

### `createLimitRequest(options?)`

|             |                                                                                        |
| ----------- | -------------------------------------------------------------------------------------- |
| **Path**    | Prefer API support issue `type: LimitRequest` with nested `limitRequest`; SQL fallback |
| **Returns** | `{ limitRequestId, supportIssueId?, supportIssueUid? }`                                |

### `createMrosCase(options?)`

|             |                                              |
| ----------- | -------------------------------------------- |
| **Path**    | SQL into `mros`                              |
| **Returns** | `{ mrosId, userDataId }`                     |
| **Why SQL** | Compliance-internal; no customer create API. |

### `createCallQueueEntry(options?)`

|               |                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Path**      | SQL on `user_data."phoneCallStatus"` and `"phoneCallStatusDate"` (+ optional pending `buy_crypto` via `createTransaction`); against an API without the date column (before DFXswiss/backend#5614) the status alone                                                                                                                                                                                                                       |
| **Returns**   | `{ userDataId, phoneCallStatus?, transactionId?, buyCryptoId? }`                                                                                                                                                                                                                                                                                                                                                                         |
| **Important** | **There is no `call_queue` table.** Support dashboard queues are derived (`support.service.ts`) and list transactions: the reason queues the pending txs with AML reasons such as `ManualCheckPhone`, `ManualCheckIpPhone`, etc.; the Callback queue (key `UnavailableSuspicious`) the phone txs created on or before the `phoneCallStatusDate` of an `Unavailable` account, and the failed phone txs of a `UserRevokeDecision` account. |

### `cleanupCreatedData()`

Deletes every row tracked during this process (`{ table, id }`) in reverse creation order, descending into rows that reference them by foreign key first — including rows the application itself wrote and no test registered. Returns `{ deleted, errors }` on success and stays silent; if any delete fails, the failed references are re-registered for the next call and it throws an `AggregateError`, so the spec file that caused the leftover goes red rather than an unrelated one later against the shared database.

A table that cannot be addressed by an exact single-column `id` primary key is not bulk-deleted when another table references it, or when the candidate rows are actually referenced through a self-referencing foreign key (declaring an unused self-FK in the schema is not enough). Cleanup leaves all matching rows in that table untouched and fails loudly with `table "<table>" is referenced by other tables but has no primary key of exactly the single column "id": cleanup can only SELECT/recurse by id, so this table's own descendants cannot be discovered and no rows were deleted for it` or `table "<table>" is referenced by itself via a self-referencing foreign key but has no primary key of exactly the single column "id": cleanup cannot safely bulk delete its rows because self-referencing descendants could be orphaned instead of removed`.

The self-reference check is deliberately conservative for a key spanning several columns: the catalogue carries no constraint identity to group pairs by, so each column pair is probed on its own. That can refuse a delete which the full key would have allowed, never allow one it would have refused.

### Helpers

- `requireId` validates every create-response id and every id passed to `track()` / `trackRow()`.
  It throws unless the value is a positive integer, so a successful API response with a missing
  or invalid id cannot register a nonexistent cleanup row or let a test assert against data that
  was never written.
- `requireUnusedDeposit(blockchain)` — throws if no free deposit.
- `ensurePersonalDataComplete(userDataId)` — SQL fill for `isDataComplete`.
- `updateById(table, id, sets)` — SQL update for a starting row when no public API can create that state.
- `e2eMail(tag?)`, `TEST_IBAN`, `TEST_COUNTERPARTY_IBAN`, `resetFactoryCounter()`.

---

## States that are **not** achievable (or hard)

| Goal                                                             | Why not                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real bank/crypto **arrival** → auto process                      | Crons disabled (`DISABLED_PROCESSES=*`)                                                                                                                                                                                                                                 |
| Live **price-based** payment infos                               | Outbound HTTP is mocked. `global.setup.ts` backfills `price_rule` timestamps so `PUT /buy/paymentInfos` can complete from seed prices; without that backfill the path hangs or fails. Customer `WaitingForPayment` bank buys use this path (`waiting_for_payment_buy`). |
| Full **Sumsub / IdNow** KYC completion                           | External ident providers mocked; use `createKycStep` + SQL `kycLevel`                                                                                                                                                                                                   |
| Mail **verification codes** after first mail                     | Mail sending disabled; first `PUT /v2/user/mail` applies immediately when mail was null                                                                                                                                                                                 |
| Real **Lightning** payment-link API path                         | No Lightning deposits from EVM seed; factory uses SQL synthetic Lightning deposit                                                                                                                                                                                       |
| EVM payment-link **pay-in**                                      | The API assigns the quote its own address and prices it, but no chain node or Alchemy webhook reports a transfer to it; a reported transaction is recorded unproven, never proven                                                                                       |
| Direct **call_queue** row                                        | Derived view only — set phone status / AML reason                                                                                                                                                                                                                       |
| Mail-login + **TOTP** second factor                              | Staff/mail login with TOTP is not automated here. Elevated (KYC-gated) access via `loginAs` for Admin/Compliance/Support/RealUnit **is** reliable after global.setup seeds staff KYC clearance — only the mail+TOTP path remains unautomated.                           |
| Payout / batch **Complete** with on-chain `txId` from real chain | No blockchain nodes; factory sets placeholder `txId` / amounts for UI only                                                                                                                                                                                              |
| **Checkout / card** txs                                          | External Checkout provider mocked; not covered by these factories                                                                                                                                                                                                       |
| Customer-created RealUnit **buy quote** via `/buy`               | RealUnit admin quote screens still SQL-insert a `transaction_request` for a REALU token quote. That is not the customer bank-buy path: a `WaitingForPayment` CHF/EUR buy is created through `PUT /buy/paymentInfos` plus confirm (`waiting_for_payment_buy`).           |
| Completed RealUnit **REALU purchase**                            | The settlement of a REALU buy runs at RealUnit, outside this stack: the customer export case SQL-inserts a `Completed` `transaction_request` with `completedAt` and sets `user_data.serviceProviders` to `RealUnit`                                                     |

### Transaction states attempted

| State                                    | Supported? | Notes                                                                               |
| ---------------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `completed_buy`                          | Yes (SQL)  | `buy_crypto` Complete + bank_tx + transaction                                       |
| `pending_buy`                            | Yes (SQL)  | Created / Pending AML                                                               |
| `waiting_for_payment_buy`                | Yes (API)  | `PUT /buy/paymentInfos` + confirm; TransactionRequest WaitingForPayment             |
| `completed_sell`                         | Yes (SQL)  | Needs sell route + crypto_input + buy_fiat                                          |
| `pending_sell`                           | Yes (SQL)  | Same graph, incomplete flags                                                        |
| `completed_swap`                         | Yes (SQL)  | Always SQL-seeded Crypto route; swap unmounted; crypto_input + completed buy_crypto |
| `bank_tx_only`                           | Yes (SQL)  | Unmatched bank booking for compliance screens                                       |
| Batched / PayingOut / liquidity pipeline | No         | Would need batch entities + LM pipeline crons                                       |
| Chargeback completed                     | No         | Needs fiat_output + multi-step support flow                                         |
| CheckoutTx-sourced buy                   | No         | External card provider                                                              |

---

## Worked example

```ts
import { createUser, createBuy, createTransaction, cleanupCreatedData } from './fixtures/factories';
import { queryOne } from './fixtures/db';

const user = await createUser({ tag: 'tx-list', kycLevel: 30, completePersonalData: true });
const buy = await createBuy(user.jwt);
const tx = await createTransaction({
  state: 'completed_buy',
  userId: user.userId,
  userDataId: user.userDataId,
  jwt: user.jwt,
  buyId: buy.buyId,
});

// Navigate to /tx/:uid or assert DB
const row = await queryOne(`SELECT uid FROM transaction WHERE id = $1`, [tx.transactionId]);

await cleanupCreatedData();
```

See also `e2e-stack/specs/factories.spec.ts` for end-to-end factory coverage without a browser.

---

## API client

`apiGet` / `apiPost` / `apiPut` / `apiDelete` in `fixtures/api-client.ts`:

- Base: `E2E_API_URL` (default `http://api:3000`)
- `version`: `'v1' | 'v2'` (default `v1`); path must **not** include the version prefix
- Non-2xx throws: `METHOD /v1/path failed: HTTP status — body`
