# Full-stack E2E harness

## What this is and what it's for

This harness runs the full product in one pass: the frontend, the real DFX API with a real Postgres database, front-api as the public entry in front of the backends, and wallet-api. A change is checked against the real interplay of those parts, not only against unit-test mocks, in a run outside the CI. The goal is confidence that screens, API contracts, and persistence still work together after a change.

## What is real and what is mocked

**Real**

- Postgres — freshly created, ephemeral, and schema-built via TypeORM's `synchronize` from
  the entities (not via the real migration chain — see below). The data directory is the named
  volume `e2e-db`, removed by `down -v`, because an anonymous volume is replaced when the
  container is recreated.
- The API
- The frontend
- front-api ([DFXswiss/front-api](https://github.com/DFXswiss/front-api)), the one HTTP entry of the browser:
  it answers its own routes (version, the public GET cache, and `/v1/country` and `/v1/language` from the API's
  database, listed in `FRONT_API_DB_ROUTES` and read with the login `front_api_e2e`, which has `SELECT` on those
  two tables only and is created by `scripts/up.sh`). front-api's country read selects the four TIN columns the
  API's schema has since DFXswiss/backend#6927; with an API from before it, `/v1/country` answers `503` here. The
  kyc case `/kyc without session loads countries and languages from front-api database routes` checks both routes.
  front-api forwards `/v1/wallet/*` to wallet-api and every other request to the API
- wallet-api, the DFX Web Wallet's backend, with its own Postgres (the real migration chain runs there) and
  its sync service (see [wallet-api](#wallet-api) below)
- A Bitcoin regtest chain (Bitcoin Core and electrs) as the chain the wallet-api sync service reads and
  sends to; regtest is the network the DFX Web Wallet uses on the `localhost` relying party
- The firmware of the BitBox02 devices, as the maker's simulators run it (see [BitBox02 simulators](#bitbox02-simulators))

**Mocked**

- All external providers: banks, KYC/AML (for example SumSub, Dilisense, Scorechain), exchanges, blockchain nodes, pricing, storage, and similar outbound integrations
- The price source of the wallet-api sync service (CoinGecko behind DFXswiss/pricing-proxy): `images/price-mock`

Mocking happens on two levels at once:

1. The API runs with `ENVIRONMENT=loc` and mocks outbound calls itself.
2. The stack sits on a Docker network with `internal: true`, which has no route to the internet at all.

A test therefore cannot structurally reach any real payment provider or other external service, even if application code tried to.
Scorechain is mocked this way: see `SCORECHAIN_LOC_MOCK` in `env/api.env`.
Payment links run because the API's `loc` configuration turns its `paymentLinks` and `lightning` switches on
(DFXswiss/backend#6735, on backend develop). Alchemy, which
watches the per-quote EVM payment addresses, is a stand-in of the API's `loc` mode that counts every
address as watched, and the EVM chain nodes answer from the API's in-process JSON-RPC stand-in, so an
EVM quote gets its own address and its minimum fee here. A pay-in to that address is not simulated: the
payment-link cases end at the reported transaction, which the API cannot find on its chain and records
unproven (it answers Sent for it and checks it again later).

A provider that is only switched off here — for example through
`DISABLED_PROCESSES=*` — is not mocked, and the functions that depend on it are
not covered. Such a provider gets a mock in the API's `loc` mode that simulates
every response form known from production. See "Complete test coverage is
mandatory" in CONTRIBUTING.md.

### Schema: synchronize, not migrations

Postgres schema is created via TypeORM's `synchronize: true` (`SQL_SYNCHRONIZE=true` in
`env/api.env`), directly from the API's entity definitions. The real migration chain does
**not** run here (`SQL_MIGRATE=false`) — a fresh database fails partway through it, because
one migration (`1784807670011-AddRealUnitWalletApp.js`) requires a seed row that the loc
seed step has not created yet at migration time. See `env/api.env` for the full account of
why `SQL_MIGRATE=true` was tried and reverted.

This means the harness does **not** exercise the migration chain and gives no assurance that
migrations apply cleanly to an existing database. Migrations are verified by the API
repository's own test suites, which run against a real Postgres instance there.

## Quickstart

One-shot run (bring the stack up, run the tests, tear everything down):

```bash
npm run e2e:stack
```

`scripts/run.sh` takes the machine's lock, runs `scripts/up.sh` (which also starts `frontend-widget` and waits for it),
`scripts/reset.sh` (it empties the `e2e-test-results` and `e2e-playwright-report` volumes, so the route gate reads this
run's navigations alone), then `scripts/tests.sh` (the tests and, after whole spec files, the route gate) and
`scripts/down.sh`. The runs of `docs/test-results.csv` started together with `node scripts/test-runs/start.js` share one
stack instead: it takes the same lock, runs `up.sh` once; before each run it checks every container of the stack with
`scripts/healthy.sh` (one that is not running or is unhealthy brings the stack down and up again) and runs `reset.sh`,
then `tests.sh`; and it runs `down.sh` once at the end. The time of a run is that of its `tests.sh` alone; every up,
check, reset and down is the row `e2e/stack setup` (CONTRIBUTING.md, "Heavy tests and response times").

Manual exploration (leave the stack up, poke around, then tear down):

```bash
npm run e2e:stack:up
# … use the app …
npm run e2e:stack:down
```

After `e2e:stack:up`, the following host ports are available for debugging (override with env vars if needed):

| Service  | Env var             | Default host URL      |
| -------- | ------------------- | --------------------- |
| API      | `E2E_PORT_API`      | http://localhost:3000 |
| Frontend | `E2E_PORT_FRONTEND` | http://localhost:3001 |

Open `http://localhost:3001` (default `E2E_PORT_FRONTEND`) in a host browser to load the
frontend. The frontend's API base URL is baked into its JS bundle at build time
(`REACT_APP_API_URL`, default `http://localhost:3000`) — the **same** address works for a
host browser and for the browser running inside the `tests` container: on the host it hits
the published proxy port that forwards to front-api; inside `tests` it hits the `socat`
loopback forwarder described below that relays to the same front-api. front-api sends
`/v1/wallet/*` to wallet-api and every other path it does not answer itself to the API. One
address, two networks, no branching needed.

That base URL is fixed at `http://localhost:3000` and cannot be changed from the outside:
`compose.yml` passes no `args` to the frontend build, so the image always gets the Dockerfile
default, and `up.sh` rebuilds the frontend image on every run, so an image you built by hand
with a different `--build-arg` is overwritten before the stack starts.

Overriding `E2E_PORT_API` therefore does not move the API for anyone but the host. The tests are
unaffected — they run inside the container network and reach front-api through the `socat`
forwarder on `127.0.0.1:3000` described under "Writing tests", never through a published host
port. A host browser is affected: the bundle it loads still calls `http://localhost:3000`, which
no longer forwards to front-api once you move the published port elsewhere. Leave `E2E_PORT_API`
at its default when you want to explore the app from a host browser; override it only to dodge a
port conflict when you are not doing so.

The browser inside the `tests` container opens the frontend at `http://frontend.e2e.test` (a
`sandbox` alias, because `@IsUrl()` rejects a host without a top-level domain), which does not
resolve on the host, so manual exploration stays on `http://localhost:3001`.

## Prerequisites

- Docker with Compose v2, able to run linux/amd64 containers. On a Linux host of another architecture `up.sh` registers
  the emulation itself, which needs a privileged container; it holds until the next boot
- Node 20
- For each of the three backends, either a checkout or a pre-built image:
  - the API repository as the sibling directory `../api` (`E2E_API_REPO`), or `E2E_API_IMAGE`
  - DFXswiss/wallet-api as `../wallet-api` (`E2E_WALLET_API_REPO`), or `E2E_WALLET_API_IMAGE` and
    `E2E_ELECTRS_IMAGE`
  - DFXswiss/front-api as `../front-api` (`E2E_FRONT_API_REPO`), or `E2E_FRONT_API_IMAGE`

  The harness uses whatever commit each checkout holds; there is no pinned revision. Check out the same
  branch (`develop`, `staging` or `main`) in all of them to run what CI runs.

Relevant environment variables:

| Variable                | Role                                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `E2E_API_IMAGE`         | If set, use this pre-built API image instead of building one                                                               |
| `E2E_API_REPO`          | Path to a checked-out API repo; default `../api` (ignored when `E2E_API_IMAGE` is set)                                     |
| `E2E_WALLET_API_IMAGE`  | If set, use this pre-built wallet-api image instead of building one; it must be the `e2e` target (see below)               |
| `E2E_WALLET_API_REPO`   | Path to a checked-out DFXswiss/wallet-api; default `../wallet-api`                                                         |
| `E2E_ELECTRS_IMAGE`     | If set, use this pre-built electrs image instead of building it from the wallet-api checkout (`docker/electrs`)            |
| `E2E_FRONT_API_IMAGE`   | If set, use this pre-built front-api image instead of building one                                                         |
| `E2E_FRONT_API_REPO`    | Path to a checked-out DFXswiss/front-api; default `../front-api`                                                           |
| `E2E_SWITCH_SET`        | `test` (default) or `prd`: the feature switches every app image is built with (CONTRIBUTING.md, "The switch set of a run") |
| `E2E_TESTS_IMAGE`       | If set, use this pre-built tests image (Playwright and the specs of this checkout) instead of building one                 |
| `E2E_LOOPBACK_UPSTREAM` | Where the tests container forwards the browser's `localhost:3000` (default `http://front-api:3000`)                        |
| `E2E_PORT_API`          | Host port of front-api (default `3000`): the API, and wallet-api for `/v1/wallet/*` — debugging only                       |
| `E2E_PORT_FRONTEND`     | Host port for the frontend (default `3001`) — debugging only                                                               |
| `E2E_WIDGET_URL`        | Internal URL of the widget host (default `http://frontend-widget`)                                                         |

## api-webauthn

The WebAuthn fallback of the staff YubiKey login (`specs/hardware-key.spec.ts`) needs an API whose WebAuthn origin is
the page the cases open, `http://localhost:3001`. The API takes that origin from the first entry of `SERVICES_URL`,
which also builds every link it writes, so the `api` service keeps `http://frontend.e2e.test` there and takes WebAuthn
from the staff dashboard only. `api-webauthn` is
a second process of the same image on the same database (`CRON_ROLE=api`, `SQL_SYNCHRONIZE=false`) with
`http://localhost:3001` first. It trusts the root of a FIDO attestation test chain that `scripts/up.sh` generates per
run (`scripts/fido-test-chain.mjs`, never committed) as `LOC_TEST_WEBAUTHN_ROOT_PEM`; the tests get the attestation
certificate and key of that chain. Only the WebAuthn cases send their page's API requests there
(`specs/fixtures/hardware-key-webauthn.ts`); every other spec talks to `api` through front-api.

## api-switch-off

The `api` service runs the API's `loc` file with the API switch `hardwareKeyLogin` as that file sets it; its value per
environment is in the API's `src/config/environments/`. `api-switch-off` is a third process of the same image on the same database (`CRON_ROLE=api`,
`SQL_SYNCHRONIZE=false`) with `LOC_HARDWARE_KEY_LOGIN=off`, which turns that switch off for this process only (the API
honours the variable in `loc` only and refuses any value other than `off`). It trusts the PIV test chain root like
`api`. The switch-off cases of `specs/hardware-key.spec.ts` log in there and send their page's API requests there
(`specs/fixtures/hardware-key-switch-off.ts`).

## api-approval

The API switch `hardwareKeyAdminApproval` (a hardware key counts only after an admin of another account approved it)
is off in every API process of this harness but one: `env/api.env` sets `LOC_HARDWARE_KEY_ADMIN_APPROVAL=off`, which
the API honours in `loc` only and with the value `off` only, so the hardware-key cases register keys and sign in with
them at once, as an environment with the switch off does. `api-approval` is one more process of the same image on the
same database (`CRON_ROLE=api`, `SQL_SYNCHRONIZE=false`) that clears that override and so runs the switch as the API's
`loc` file sets it. It has the WebAuthn origin and both test chain roots of `api-webauthn`, so the helper and the
WebAuthn path register there. The approval cases of `specs/hardware-key.spec.ts` send their page's API requests there
(`specs/fixtures/hardware-key-approval.ts`). An Active key the harness plants is approved by default (`approvedAt` set,
no admin of the run gave it; `specs/fixtures/hardware-key-proof.ts`), so it counts in both positions of the switch; a
case that needs a planted Active key without approval plants it so (`approved` false); keys planted Pending, Revoked or
Rejected carry none.

## api-dev-login

The DEV build's DFX Web Wallet signs its DFX login with `LoginAutoSigner` of `@dfx.swiss/wallet`, which signs only the
login text of the build's environment, `[dev]_...`, and refuses the `[loc]_...` text of the `api` service before
`POST /v1/auth` (DFXswiss/app#2091). `api-dev-login` is a fifth process of the same image on the same database
(`CRON_ROLE=api`, `SQL_SYNCHRONIZE=false`), with the `loc` environment and the hooks of `api`, and with
`LOC_LOGIN_MESSAGE_ENVIRONMENT=dev`, which makes it hand out and verify the `dev` login text (the API honours the
variable in `loc` only, accepts only `dev` and `stg`, and ignores it in `dev`, `stg` and `prd`; DFXswiss/backend#6964).
`front-api-dev` forwards to it, so the DEV build and `wallet-sync-dev` reach this process; the STG build keeps the
`loc` text of `api` through `front-api-stg`. An API image without that setting hands out the `loc` text here too.
Its container log is readable locally (`docker compose logs api-dev-login`) and never published: like the other
processes of the API image it is not in `public-log-services.txt`.

## The payment chain: api-payments on db-payments

`specs/buy-payment-chain.spec.ts` runs one complete buy and `specs/sell-payment-chain.spec.ts` one complete sell in
which the API's own jobs move the transaction from the external payment to the payout. They are two files so that
`--shard` gives each to a shard of its own; their shared helpers and time limits (20.5 minutes for the buy, 24.5 for
the sell, each the sum of the waits of its steps, among them up to 150 seconds until the stand-in's routes admit the
Admin session: the API's staff KYC clearance arrives asynchronously, within a minute's job and a 30-second reload; and
up to 3 minutes until `BlockchainFeeUpdate` refreshes a stored network fee whose grid tick fell into the restart of
`api-payments`) are in `specs/fixtures/payment-chain.ts`. Every other API process of this harness shares the database `db`,
runs with every job off (`DISABLED_PROCESSES=*,…` without a job) and the other specs insert transaction states there
with SQL: a job running on `db` would pick those rows up, and the rows of a running job would meet the SQL of the other
specs. So the payment cases have an API of their own:

- `db-payments`: a Postgres of its own (volume `e2e-db-payments`, alias `sql-dfx-api-loc-payments`, which the API's
  loc seed requires of its host), fresh at every `scripts/up.sh`. No other spec writes there; only
  `specs/fixtures/payments.ts` reads it.
- `bitcoind-payments`: a regtest node of its own (Bitcoin Core, the image of `bitcoind`; volume `e2e-bitcoind-payments`),
  fresh at every `scripts/up.sh`, used only by `api-payments` and the two payment specs. The API prices the network fee
  with the node's fee estimate (`estimatesmartfee 1`) and only without one with its regtest fallback of 1 sat/vB;
  Bitcoin Core gives an estimate once it has seen enough payments confirm, which the wallet specs can cause on the
  shared `bitcoind`. On this node `scripts/up.sh` funds the wallets with coinbase outputs only, so the estimator sees
  just the few payments of the payment cases and has no estimate; `scripts/up.sh` and the cases check that
  (`expectNoNodeFeeEstimate` in `specs/fixtures/payment-chain.ts`: before the quote, after the buy's payout, after the
  sell's deposit block and at the end of each case), and a node with an estimate fails there with the rate the API would send with. It runs with
  `-txindex=1`: the API's pay-in job reads a deposit's sender addresses with `getrawtransaction <txid> 2`
  (`compose.yml` says why; `scripts/up.sh` waits until the index is synced).
- `api-payments`: the same image and loc environment (`env/api.env`) with the overrides of `env/api-payments.env`: its
  own database, `CRON_ROLE=all` as the only process there, and a `DISABLED_PROCESSES` that turns on only the processes
  of one BitcoinRegtest buy and one BitcoinRegtest sell (the file lists the reason of each). It pays out and receives
  on `bitcoind-payments` with two wallets of its own, `dfx-payments-in` (deposit addresses, sell pay-ins) and
  `dfx-payments-out` (liquidity and buy payouts, a mined 50 BTC coinbase), which `scripts/up.sh` creates; the sell spec
  pays its deposit from `e2e-payments-funding` on the same node.
- `front-api-payments`: front-api in front of `api-payments`. The payment cases send their page's API requests there
  (`usePaymentsApi`, the same `page.route` rewrite of `localhost:3000` as the switch-off cases use); the page itself is
  the normal `frontend`.

`scripts/up.sh` starts `bitcoind-payments` right after `bitcoind` (both fresh, see above, with `db-payments`), and
`db-payments` and `api-payments` with the stack, so the first boot of `api-payments` (schema and
seed) runs in parallel with the api service's. Once both are healthy and the further API processes are starting, it
writes the starting rows (the stand-in bank's CHF account, bank 9002, linked to its own bank asset 412, the seed's
Frick/CHF asset, with a liquidity balance of 100000 CHF on it; a constant price on every price rule, without check or sell sources, so no lookup asks a
price provider: BTC at 100000 USDT, CHF and Frick/CHF at 0.8 CHF, EUR at 0.85 EUR and USD at 1 USD per USDT, every other
rule at its seed price, checked by the script; the
`transaction_specification` minimums of a CHF and a BitcoinRegtest BTC deposit; country CH open for the payout bank; the
stored network fee of BitcoinRegtest BTC, a fresh `blockchain_fee` row of asset 424 at 0.168 CHF, the fee at the
fallback rate of 1.5 sat/vB of a node without estimate, which the quote reads while the jobs compute the same fee live,
and which `BlockchainFeeUpdate` keeps fresh; each case checks before its quote that the node has no estimate and that
the row holds that fee and stays valid for the whole case, waiting up to 3 minutes for the job's next run when it is
too old for that) and restarts `api-payments` while the further API processes boot. Then the read-only login of front-api, then
`front-api-payments`. The `tests` container
waits for both to be healthy (`compose.tests.yml`) and gets `E2E_PAYMENTS_API_URL`, `E2E_PAYMENTS_FRONT_API_URL`,
`E2E_PAYMENTS_PG_HOST` and `E2E_PAYMENTS_BITCOIND_RPC_URL`.

The existing specs are not affected: none of them names `api-payments`, `front-api-payments`, `db-payments` or
`bitcoind-payments`, the api service and `db` are unchanged (same `DISABLED_PROCESSES`, same seed), and the shared
`bitcoind` is as before: the payment cases neither pay nor mine there. The logs of `api-payments` and `db-payments`
are never published (not in `public-log-services.txt`); `front-api-payments` is listed like `front-api`, and
`bitcoind-payments` (upstream Bitcoin Core, play money) like `bitcoind`.

The bank is the loc stand-in of the bank's API inside `api-payments` (DFXswiss/backend#7162): `env/api-payments.env`
points the API's bank client at the bank's test address, which the loc environment answers in-process, so no request
leaves the stack; its signing key is a throwaway RSA key `scripts/up.sh` generates per run (`E2E_PAYMENTS_FRICK_PRIVATE_KEY`
in the generated env file, never committed). The buy's external payment is the customer's credit booked at the stand-in
(`POST /v1/bank/frick/loc/bookedTransactions`, an Admin session of a test account on `db-payments`); the API's BankTx job
imports it. The sell's payout is the payment order the API's fiat-output jobs send and approve; the stand-in executes it
itself, and the case only reads it (`GET /v1/bank/frick/loc/paymentOrders`) until it is `BOOKED`, then waits for the
API to import the debit and complete the sale.

The stand-in (DFXswiss/backend#7162) and its three loc switches (DFXswiss/backend#7168) are merged into the backend's
`develop`, so an API image built from backend `develop` carries both (locally:
build `E2E_API_IMAGE` from backend `develop`). With an API image without the stand-in or the switches, both cases fail at
the bank step.

## wallet-api

The DFX Web Wallet talks to [DFXswiss/wallet-api](https://github.com/DFXswiss/wallet-api) below
`<api>/v1/wallet/` (`src/components/home/wallet/wallet-client.ts`). The harness runs it the way it runs in
the deployed environments, with every outside party replaced inside the `sandbox` network:

| Service       | What it is                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `front-api`   | DFXswiss/front-api: `/v1/wallet` and below to `wallet-api` (through `wallet-link`), the rest to `api`        |
| `wallet-link` | passes front-api's wallet requests to `wallet-api`; its control port switches that link off (outage test)    |
| `wallet-api`  | wallet-api with `ENVIRONMENT=loc`, relying party `localhost` on `http://localhost:3001`                      |
| `wallet-sync` | its sync service (same image, command `sync`), the only process that reaches electrs and the price source    |
| `wallet-db`   | Postgres of wallet-api with the roles `wallet_api` and `wallet_sync` and one login each (`images/wallet-db`) |
| `bitcoind`    | Bitcoin Core on regtest, the image and digest of wallet-api's `docker-compose.yml`                           |
| `electrs`     | romanz/electrs v0.12.1 from wallet-api's `docker/electrs`, the sync service's only chain source              |
| `price-mock`  | the price source, CoinGecko's `simple/price` and `market_chart` with fixed prices (`images/price-mock`)      |

wallet-api's entrypoint runs its real migration chain as the schema owner and then serves as the
`wallet_api` login, as on PRD. The sync service is healthy only when its `/health` says `ok`, so the tests
start once electrs has indexed the chain.

**Which wallet-api.** `scripts/up.sh` builds wallet-api and electrs from the checkout in
`E2E_WALLET_API_REPO` (default `../wallet-api`), or uses `E2E_WALLET_API_IMAGE` and `E2E_ELECTRS_IMAGE`. A
pre-built `E2E_WALLET_API_IMAGE` must be built with `docker build --target e2e` from a wallet-api with
DFXswiss/wallet-api#227 or later, as `scripts/up.sh` builds it: `wallet-sync-dev` starts it with the test-only
command `sync-hermetic`, which a released image does not have (it passes the command to its API start, and
`wallet-sync-dev` fails to become healthy). The first electrs build compiles Rust for several minutes; Docker's layer cache keeps it afterwards.

**What is switched off, and why that is not a gap of the harness.** wallet-api's `loc` environment, like
STG and PRD, offers Bitcoin only (DEV switches Spark and the Lightning address on, see **Spark in DEV** below): Spark,
Lightning and EVM answer 403 `WalletFamilyDisabled`, and
the LNURL and ENS lookups answer 403 `LookupDisabled` because wallet-api does not resolve them yet (step
7b of its sync migration plan). There is no LNURL server to mock until wallet-api's sync service contacts
one. The sync service's fee estimates come from regtest, which has none, so wallet-api answers its fallback
rates there.

### The hosted relying parties

`@dfx.swiss/wallet` uses the page host as relying party on `stg-app.dfx.swiss` and `dev-app.dfx.swiss`, and
`localhost` for a STG or DEV build served from `localhost` (README, "Developing against STG"); wallet-api with the
relying parties of STG and DEV accepts that second relying party through `PASSKEY_LOCAL_ORIGIN`. The harness runs
both inside the `sandbox` network.

**No hosted Regtest** (owner decision of 2026-12-20): the STG and DEV builds run Bitcoin mainnet, as deployed
(`@dfx.swiss/wallet` of DFXswiss/packages#393), and wallet-api answers BitcoinRegtest only with `ENVIRONMENT=loc`
(DFXswiss/wallet-api#232). Every wallet-api and sync process of the harness therefore runs `ENVIRONMENT=loc`; the STG
and DEV ones take that environment's relying parties and switches through wallet-api's loc-only test profile
(`WALLET_LOC_PROFILE=stg|dev`) and keep loc's chain list with BitcoinRegtest. No chain of the sandbox serves mainnet,
so:

- the hosted builds keep their non-onchain cases and show the network honestly: `specs/passkey-wallet-hosted.spec.ts`
  (a mainnet receive address, no Regtest anywhere, and Send, which opens without a mainnet chain and its fee
  estimates), `specs/passkey-spark-identity-proof.spec.ts` (the PRF cases, a mainnet Bitcoin address) and
  `specs/passkey-waystone-registration.spec.ts`;
- the cases that ran on the DEV build only for wallet-api's switches in DEV, most of them funding or paying on the
  regtest chain, run with the same assertions on the **isolated loc build** of DEV's profile (`frontend-locdev`, the
  app built for the local API `http://localhost:3015`, so BitcoinRegtest, on `http://localhost:3005`, against
  `wallet-api-locdev` on DEV's database and sync service): `specs/passkey-portfolio.spec.ts` (its Spark case; its
  cases of the total need an account without a Spark holding and run on the loc pair), `specs/passkey-reload.spec.ts`, `specs/passkey-open.spec.ts`, `specs/passkey-open-bfcache.spec.ts`,
  `specs/passkey-wallets.spec.ts`, `specs/passkey-wallets-scan.spec.ts`, `specs/passkey-wallets-recognition.spec.ts`,
  `specs/passkey-password-once.spec.ts`, `specs/passkey-password-manager.spec.ts`,
  `specs/passkey-imports-password.spec.ts`, `specs/passkey-custom-fee.spec.ts`, `specs/passkey-custom-fee-entry.spec.ts`,
  `specs/passkey-fiat-values.spec.ts`, `specs/passkey-fiat-values-bound.spec.ts`, `specs/passkey-cancel.spec.ts`,
  `specs/passkey-cancel-fee-limit.spec.ts`, `specs/passkey-tx-links.spec.ts`, `specs/passkey-password-wallet.spec.ts`,
  `specs/passkey-password-functions.spec.ts` (except its receive case, which runs on the loc pair),
  `specs/passkey-reload-pages.spec.ts`,
  `specs/passkey-load-reload-pages.spec.ts`, `specs/passkey-business-history.spec.ts`,
  `specs/passkey-business-history-cases.spec.ts`, `specs/passkey-offline-kept.spec.ts`,
  `specs/passkey-offline-password.spec.ts`, the link case of `specs/passkey-fiat-balances.spec.ts`,
  `specs/offline-start.spec.ts`, `specs/passkey-email.spec.ts`, `specs/passkey-transaction-confirmation.spec.ts`,
  `specs/passkey-btc-amount.spec.ts`, `specs/passkey-fiat-values-cases.spec.ts`, `specs/passkey-custom-fee-cases.spec.ts`
  and `specs/passkey-cancel-cases.spec.ts` (their send flow is `specs/fixtures/passkey-send-flow.ts`), the password
  case of `specs/passkey-spark-identity-proof.spec.ts`, the password wallet cases of
  `specs/passkey-last-passkey.spec.ts` and `specs/passkey-exit.spec.ts`, and the password wallet case of
  `specs/wallet-entry-points.spec.ts` (the password wallet's helpers are in `specs/fixtures/password-wallet.ts`),
  `specs/passkey-asset-details.spec.ts`, the Bitcoin case of `specs/passkey-open-crypto-pay.spec.ts`,
  `specs/passkey-unconfirmed-forward.spec.ts`, the speed-up specs `specs/passkey-speed-up.spec.ts`, `-races`,
  `-incoming` and `-history` and the on position of `specs/passkey-speed-up-switch.spec.ts`;
- the three onchain cases that need STG's switches (`transactionPasskeyConfirmation` off, in
  `specs/passkey-transaction-confirmation.spec.ts`, `bitcoinSpeedUp` off, in
  `specs/passkey-speed-up-switch.spec.ts`, and `openCryptoPay` off, in `specs/passkey-open-crypto-pay.spec.ts`) run on the isolated loc build of STG's profile (`frontend-locstg`
  on `http://localhost:3006`, API `http://localhost:3016`, `wallet-api-locstg` on STG's database).

| Service                                  | What it is                                                                                                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wallet-api-stg`, `wallet-api-dev`       | wallet-api with `ENVIRONMENT=loc` and the test profile `stg` / `dev`: relying party `stg-app.dfx.swiss` / `dev-app.dfx.swiss` and `localhost` on `http://localhost:3002` / `:3003` |
| `wallet-sync-stg`, `wallet-sync-dev`     | their sync services, on the same regtest chain and price mock as `wallet-sync`                                                                                                     |
| `wallet-db-stg`, `wallet-db-dev`         | their databases (`images/wallet-db`)                                                                                                                                               |
| `front-api-stg`, `front-api-dev`         | front-api for `stg.api.dfx.swiss` / `dev.api.dfx.swiss` (same image as `front-api`)                                                                                                |
| `wallet-link-dev`                        | passes front-api-dev's wallet requests to `wallet-api-dev`; its control port switches that link off                                                                                |
| `frontend-stg`, `frontend-dev`           | the app with the hosted API URL and public URL of `scripts/build.sh stg` / `dev`; feature switches: the switch set of the run (`E2E_SWITCH_SET`)                                   |
| `wallet-api-locdev`, `wallet-api-locstg` | wallet-api with `ENVIRONMENT=loc` and the profile `dev` / `stg` on DEV's / STG's database, `localhost` on `http://localhost:3005` / `:3006`                                        |
| `wallet-link-locdev`                     | passes front-api-locdev's wallet requests to `wallet-api-locdev`; its control port switches that link off                                                                          |
| `front-api-locdev`, `front-api-locstg`   | front-api of the isolated loc builds: the harness's `api` (the `loc` login text) and their wallet-api                                                                              |
| `frontend-locdev`, `frontend-locstg`     | the app built for the local API `http://localhost:3015` / `:3016` (BitcoinRegtest), served on `http://localhost:3005` / `:3006`; the switch set of the run                         |
| `tls-edge`                               | HTTPS for the four hosted names with a certificate authority made at its first start, per run (`images/tls-edge`)                                                                  |

**The e-mail login** (`specs/passkey-email.spec.ts` and the e-mail cases of `specs/passkey-open.spec.ts`) runs on the
DEV pair. wallet-api reports its feature `emailPasswordLogin` as its effective state and serves the e-mail routes only
while its two keys are set as well; without them it answers them with 503 `EmailLoginNotConfigured`. `compose.yml`
gives `wallet-api-dev` and `wallet-api-dev-unlinked`, which share its database, the same two throwaway values
(`WALLET_EMAIL_LOOKUP_SECRET`, `WALLET_EMAIL_VERIFIER_SECRET`, at least 32 characters each and different from each
other and from `WALLET_SESSION_SECRET`, as wallet-api requires). The e-mail login needs nothing else: no mail is sent
and no code is confirmed.

**Spark in DEV.** wallet-api switches Spark and the Lightning address on in DEV (DFXswiss/wallet-api
`src/config/environments/dev.ts`), so `wallet-sync-dev` starts the Spark part of its sync service. Every deployed DFX
server, DEV and STG as well as PRD, runs Spark on mainnet with the Breez SDK wherever its environment switches Spark on;
the simulator is not a backend of any deployed environment. Only this isolated harness, which has no route out and no key, runs wallet-api's in-process
Spark simulator, which exists for isolated automated tests only: `scripts/up.sh` builds
the wallet-api image with `--target e2e`, and `wallet-sync-dev` starts
it with the test-only command `sync-hermetic` instead of the deployed `sync`. `compose.yml` gives it a ledger directory
below the container's `/tmp` (`SPARK_STORAGE`) and no Breez key; no service of the harness sets `SPARK_BACKEND` or
`SPARK_BREEZ_API_KEY`. The Lightning address domain is `dev.dfx.swiss`, the one the DEV build accepts as the device's
own (`LIGHTNING_ADDRESS_DOMAINS.dev` of `@dfx.swiss/wallet`), so the build under test shows the registered address. In
that container it resolves, through its host entry, to the private address in `SPARK_LNURL_SERVER_ADDRESS`; the simulator keeps the addresses in its
ledger and asks no LNURL server, so nothing of Spark leaves the container. A wallet-api without the `e2e` target and
`sync-hermetic` (DFXswiss/wallet-api#227) does not build or start in this harness.
`scripts/checks/e2e-stack-front-api-feature-env.test.mjs` checks this configuration.

**The merged business history and the DFX link** (`specs/passkey-business-history.spec.ts`,
`specs/passkey-business-history-cases.spec.ts`, helpers in `specs/fixtures/business-history.ts`) run on the DEV pair.
Every case follows the switches it depends on (`followBusinessHistory`): the app switch `walletBusinessHistory` and the
wallet-api features it needs, as wallet-api reports them; it runs the function while they are on and proves it
unreachable otherwise, and never skips. The cases that pass through other switches follow those too: the buy page of the
DFX login (`walletTradePages`, `followTradePages`), the reload (`walletReload` and wallet-api's `sessionReloadSecret`,
`reloadOpenWallet`), the password account (`passwordWallet` of the app and of wallet-api, `passwordWalletOn`) and
the unit of the send amount (`walletBtcAmount`). The switches are set where the services keep them, not in the
harness: the app switches in `src/config/features/test.json` (the set of the harness builds); the wallet-api features
`dfxHistory`, `businessReceipts`, `chainReceipts`, `opaqueHistoryIds`, `sessionReloadSecret` and `passwordWallet` in
DFXswiss/wallet-api `src/config/environments/<env>.ts`, read by the cases from `GET /v1/wallet/config`; and the DFX
API's switch `walletHistoryGrant` of the history-grant
routes (`POST /v1/historyGrant`, `DELETE /v1/historyGrant/:id`, `GET /v1/historyGrant/transactions`) in DFXswiss/backend
`src/config/environments/<env>.ts`, of the environment the `api` service and `api-dev-login` run. The DFX login of
the DEV build goes to `api-dev-login`, the API process with the `dev` login text its wallet signs (above). The cases that make the link need
`walletHistoryGrant` on and do not follow it: the harness can neither read its position nor run an API process with it
off, so such a case fails at `POST /v1/historyGrant` against an API with the switch off (DFXswiss/app#2107).
`scripts/up.sh` makes an X25519 test key pair per run (in
`.env.generated`, never committed): `wallet-api-dev` seals the DFX history credentials to its public key
(`WALLET_DFX_CREDENTIAL_PUBLIC_KEY`), and `wallet-sync-dev` opens them with its private key (`SYNC_DFX_CREDENTIAL_KEY`)
and reads the linked DFX account from the harness's DFX API (`api-dev-login`) through `front-api-dev` (`SYNC_DFX_API_URL`). One more
service belongs to it:

| Service                   | What it is                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wallet-api-dev-unlinked` | a second wallet-api process in DEV on `wallet-db-dev` without the link key: it answers the link with 503 `DfxLinkNotConfigured`; `wallet-link-dev` passes requests to it only while a case asks |

`wallet-link` and `wallet-link-dev` take, besides the outage switch, `PUT /wallet-api {"upstream": "alternate"}` on their
control port, which passes the requests to `WALLET_LINK_ALTERNATE` until `{"upstream": "primary"}`
(`whileWalletApiDevUnlinked` of `specs/fixtures/wallet-api.ts`). `wallet-link-dev` also takes `{"upstream": "waystone"}`,
which passes them to `WALLET_LINK_WAYSTONE` (`whileWalletApiDevWaystone`):

| Service                   | What it is                                                                                                                                                                                                                                                     |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wallet-api-dev-waystone` | a third wallet-api process in DEV on `wallet-db-dev`, with `WAYSTONE_REGTEST_MODE=shared`: the live Waystone routes answer in the shared mode, so a wallet registers its stable Waystone address and gets its welcome grant row; no node, queue or reserve key |

`specs/passkey-waystone-registration.spec.ts` runs on it, for a PRF, a password and an e-mail and password account, each
through Settings → Expert mode → Testnet (`switchExpertModeOn`, `enterTestnet` of `specs/fixtures/expert-mode.ts`) and
the shared asset row, deposit view and common history. The harness has no Waystone node and no sync service in the shared
mode: nothing is mined, submitted or paid, and the grant stays `pending`. Before the visitor acts, the case writes the
starting condition of a network that is up, the one row of `waystone_node_state` (`withWaystoneNetworkUp`), and puts the
earlier row back afterwards; wallet-api admits a registration only while that row is younger than 60 s, so the fixture
writes it again every 15 s while the case runs, as the sync service does in production. It makes wallet-api's database refuse the registration for a
while with a constraint (`whileWaystoneAddressRefused`), as the diagnostic case does. Everything else, the stable address
and the grant row included, is written by wallet-api.

The tests container trusts that authority (`images/playwright/entrypoint.sh`), and the hosted spec maps only
the four names onto `tls-edge` (`--host-resolver-rules`, `specs/fixtures/hosted-wallet.ts`): WebAuthn runs
only on a page whose certificate the browser trusts. `ensureLocalBuildPage('stg' | 'dev')` serves a build on
`http://localhost:3002` or `:3003`. That is the production build, not the development server of
`npm run start:stg` or `start:dev` (port 3001, `loc.json`); the relying party depends only on the page host, and
3001 is the `loc` app's port in this stack. The `page` fixture answers
every host outside the stack with an empty 200 (`isolateFromExternalHosts`); `allowHostedNames(page)` lets
the four hosted names through, since they resolve to `tls-edge`. `up.sh` builds both app images
from the checkout every time; there is no prebuilt image of them.

<a id="writing-passkey-wallet-tests"></a>

### Writing DFX Web Wallet tests

- `fixtures/passkey-wallet.ts`: `installPrfAuthenticator(page)` adds the virtual authenticator (a
  platform authenticator with resident keys, user verification and PRF; with `{ prf: false }` a passkey without PRF,
  which opens a password account, as `specs/passkey-imports-password.spec.ts` does) and returns the device, whose
  passkeys a test can read, add, or clear. `openWallet`, `registerWallet`, `loginWallet`,
  `openReceiveAddress` and `openSendAmount` drive the screens. Do not combine it with `installVirtualPasskey`
  of `passkey-virtual-authenticator.ts`, which adds a fixed PRF result for the specs that never reach
  wallet-api.
- `fixtures/regtest.ts`: `payTo(address, sats)` pays from the funding wallet `e2e-funding` (up.sh mines its
  first 101 blocks), `mineBlocks(n)` confirms, `receiverAddress()` and `receivedSats(address)` give an
  address outside the wallet and what arrived there.
- `fixtures/wallet-api.ts`: queries wallet-api's database (`walletDb`, `walletAccountOfCredential`,
  `registeredAddresses`, `outgoingTransactions`), waits for the sync service (`waitForChainTip`,
  `waitForConfirmedCoin`, `waitForAccountSynced`, `waitForSyncJobSuccess`, `waitForSyncJobError`), and switches the outside world:
  `whileWalletApiUnreachable(run)` makes front-api's connection to wallet-api fail for the duration of
  `run` (the browser gets front-api's 503 `wallet-api unavailable`), and
  `whilePriceSource('error' | 'malformed' | 'rate-limited', run)` changes the price source's answer
  (`setPriceMockMode` sets it without a callback; `whilePriceSeries({ 1: 'error' }, run)` changes only that of the
  price series of some lengths in days). Switch back in a `finally`; the helpers that take a
  callback do it themselves.
- `fixtures/bip84.ts`: `regtestReceiveAddress(mnemonic, index, passphrase?)` computes a regtest receive
  address from recovery words (and an optional BIP-39 passphrase) without the app or `@dfx.swiss/wallet`,
  so a test can check exported words against the wallet it opened. `randomMnemonic()` makes new words for
  an imported wallet (`specs/passkey-imports.spec.ts`).

The desk loads the wallet when it opens, when the visitor chooses Settings › Reload data and through its
live updates (switch `walletLiveUpdates`, on in `test.json`): on every wallet-api event, on each `ready` of
the stream, every 60 s while the stream is down, when the window gets the focus and when the tab becomes
visible again. Under the
[hard rule on events](../CONTRIBUTING.md#hard-rule-every-event-reaches-the-user-in-under-one-second-event-based)
the load every 60 s is only a safety net: the stream is opened again by itself, and a change of the balance, the
chain rows or a payment that the load finds first is logged as a defect of the event path. A state that no event
announces is a defect. `reloadUntilShown(page, locator)` does what a visitor
would do until a state shows up, also one that no event announces. wallet-api
answers an address it has not synced since the account first asked about it as `syncing`, and `prepare`
refuses it with 409 `AccountSyncPending`; a test that is not about that state waits with
`waitForAccountSynced` before it sends. Neither that nor `waitForChainTip` says that a payment to the wallet is
stored: the sync service writes the tip and the coins apart. The sell page reads the balance only once, when it
opens, so a case that sells pays the wallet with `payForSale` (`fixtures/wallet-sell.ts`), which waits for the coin.

A test starts from the screen. It may pay the wallet from the funding wallet and mine blocks as its
starting state; it does not write wallet-api's tables. Four exceptions: the case with a failing price source
(`passkey-wallet.spec.ts`) deletes points of the EUR price series so that the sync service asks for the series again,
and then puts them back; the case without a stored price (`passkey-fiat-values-cases.spec.ts`) deletes every row of
`price_quote` of wallet-api of DEV's profile while the price source fails (`whilePriceSource('error', …)`), puts nothing back
itself, and waits until the sync service's job `price-quotes` has stored the prices again once the source answers
(the value route answers 200 again); the case of a failure without a sentence of its own (`passkey-wallet.spec.ts`)
adds a constraint to `passkey_diagnostic` for a moment and drops it again, so wallet-api's write fails with 500 (see
the reality declaration "wallet-api in the harness" in `docs/test-architecture.md`); and the Waystone registration case
(`passkey-waystone-registration.spec.ts`) writes the row of a Waystone network that is up as its starting condition,
puts the earlier row back, and adds a constraint to `waystone_live_address` for a while (see "Waystone registration in
the harness" there).

### The wallet networks wallet-api offers

`specs/passkey-wallet-networks.spec.ts` (loc build, wallet-api's `loc` profile: one network on Mainnet) and
`specs/passkey-wallet-networks-dev.spec.ts` (DEV build: the networks of each mode) read `networks` of
GET /v1/wallet/config from the answer the app loads and check the desk, Receive, Send and links against it. They need
a wallet-api that serves `networks` (DFXswiss/wallet-api#233).

The cases "Isolated wallet-api network profile" of the first spec (zero networks, Waystone as the only network, and
Bitcoin with Lightning alone or with Spark alone, on the Spark simulator of `wallet-sync-dev`) run only by hand, never in a run of `scripts/test-runs/runs.json`, from a full-stack checkout with a wallet-api checkout at the revision
to test:

```
E2E_WALLET_API_REPO=../wallet-api bash e2e-stack/scripts/test-wallet-network-profiles.sh
```

The script starts the stack, builds one disposable wallet-api image per profile from that revision with only the
`walletNetworks` booleans of its `loc.ts` rewritten, runs it as `wallet-api-dev-waystone`, runs the matching case
with `E2E_WALLET_NETWORK_PROFILE`, and removes the stack and the images at the end. See the reality declaration
"Isolated wallet-api network profiles" in `docs/test-architecture.md` for what a green run does not prove.

### Lightning and Spark on the Spark simulator

`specs/spark-lightning.spec.ts` runs Lightning and Spark of the DFX Web Wallet on the DEV pair, whose sync service runs
wallet-api's Spark simulator ("Spark in DEV" above): the DEV build on `http://localhost:3003`, two wallets
(and a third for the wrong key of the passkey confirmation), the camera of Chromium playing a QR code rendered as an image, and play money from the simulator's faucet (an invoice the visitor
describes `faucet`). The glass design has no invoice form: there a wallet in the look without glass gets that money and
pays the others at their Spark address (`receiveFromFaucet` of `specs/fixtures/spark.ts`); while wallet-api offers Lightning but not Spark, the test asks for the
faucet's invoice with the session of the glass wallet itself. The harness adds no service for it. A Lightning address or LNURL-pay of a third-party server is a
route of the browser (`specs/fixtures/third-party.ts`), as the harness answers every external host. The spec is part of
the default project, so every run of the suite runs it; alone:
`npm run e2e:stack -- specs/spark-lightning.spec.ts`. Each case reads wallet-api's switches in DEV; cases 1, 3 to 6 and
8 to 10 are skipped with the reason while one they need is off (`destinationCheck` for every payment started from a scan), cases
2, 7 and 11 to 17 prove the off position of the spark family, of its networks, of `destinationCheck` and, for a Lightning
address or an LNURL-pay, of the LNURL lookup instead (12 only for a wallet package without `cancelSend`; it is skipped, as the app
pins one that has it; what each case proves in which position is in the reality declaration);
case 7 (a Lightning address and an LNURL-pay) runs in both positions of the lookup, case 8 (a DFX payment link) in both
positions of `openCryptoPay`, case 18 (**Reload data**) in both positions of `sparkRefresh`. Cases 19
and 20 (**Show more**) skip for the spark family and the network Lightning only; they open the look without glass and abort the load of the merged
history, and case 20 follows `passwordWallet` and `emailPasswordLogin`. What the spec leaves out is in the reality
declaration of `docs/test-architecture.md`.

`specs/passkey-swap.spec.ts` checks the swap through DFX on the same pair, in the position wallet-api's features
`dfxSwap` and `assetList` have: no entry, no page and no order in both, because the wallet pays a swap only from Bitcoin
and the harness names no pair paid from Bitcoin. Alone: `npm run e2e:stack -- specs/passkey-swap.spec.ts`. While the
swap is on, the case may wait up to five and a half minutes for wallet-api's first read of the asset list.

### OpenCryptoPay in the DFX Web Wallet

`specs/passkey-open-crypto-pay.spec.ts` scans a real pending payment link of the harness's DFX API. Its first two cases
run on the DEV pair with the helpers above, the three Bitcoin cases on `frontend-locdev`, the case with the feature off
on `frontend-locstg`. wallet-api reads a link at the DFX API its `LNURL_LOCAL_ORIGINS` names (`wallet-api-dev` and
`wallet-api-locdev`: `front-api-dev`). The DEV build scans a link of `https://dev.api.dfx.swiss`, which its device reads
alone; `tls-edge` (port 8081) passes `front-api-dev` on under that name, because the harness's DFX API writes
`http://localhost:3000` into the callback and wallet-api takes a callback only on the origin of the link. The loc builds
scan a link of `http://localhost:3000`. The paying cases are skipped with their reason until the services offer a
method: the DFX API offers a payment link neither Lightning nor Bitcoin in its `loc` environment, and wallet-api serves
the Bitcoin method on mainnet only. The head of the spec names the files. Alone:
`npm run e2e:stack -- specs/passkey-open-crypto-pay.spec.ts`.

### The Waystone acceptance on DEV (opt-in only)

`specs/waystone-dev.acceptance.ts` accepts the Waystone network of the DFX Web Wallet with two real wallets on the
official public test network of waystone.info.

It runs against the deployed app on `https://dev-app.dfx.swiss`, with wallet-api of DEV in the shared mode
(DFXswiss/wallet-api#224, #231) and the triple Waystone wallet of `@dfx.swiss/wallet` (DFXswiss/packages#392:
secp256k1 + P-521 + SHRINCS stateless, key version 0xa7, the only identity since the hard cut of 2026-12-20). The harness
cannot run it: its DEV relying party talks to the harness's own regtest chain, which is no Waystone node and has no
operator reserve for the welcome grant.

Because it reaches a public service, it belongs to no default run and to no CI job:

- It is no spec of the harness: its name ends in `.acceptance.ts`, not `.spec.ts`, so neither the `chromium` project
  nor the route-coverage listing of every harness spec takes it. `playwright.config.ts` adds the one project that
  matches it, `waystone-dev`, only for a run of `scripts/waystone-dev-acceptance.mjs`.
- Start it by hand, from a machine with internet access and the stack's dependencies installed (`npm ci` in
  `e2e-stack`), once the app with the change is deployed to DEV, from the repository root:

  ```
  npm run e2e:waystone-dev
  ```

  The script takes no arguments. It makes a fresh directory of its own below the system's temporary directory with a
  random run token, and starts Playwright once with an environment it sets itself. Every caller-supplied
  `E2E_WAYSTONE_*` variable and every `PLAYWRIGHT_*` variable is dropped, except `PLAYWRIGHT_BROWSERS_PATH`, which only
  says where the installed browsers are. It removes that directory, and only it, when Playwright ends, fails, does not
  start or is interrupted. Playwright runs in its own process group: an interrupt of the terminal reaches only the
  script, which passes each SIGINT, SIGTERM and SIGHUP it receives on to that whole group (npx, Playwright and its
  workers), waits for it to end and then cleans up; a Playwright that ends by a signal counts as failed (exit code 1). Only a
  SIGKILL of the script can leave its directory (mode 0700) behind. The config accepts the opt-in only for such a
  directory (`specs/fixtures/waystone-dev-run.ts`: directly below the temporary directory, no link, its marker holding
  the run's token) and writes Playwright's output into its subdirectory, so no caller-supplied path is ever cleared.

- `specs/waystone-dev-run.unit.spec.ts` tests the script and that guard without a stack, a browser or the network: the
  script runs with a stand-in for `npx` and a temporary directory of the test. It runs with the light checks in the
  project `coverage-gate`.

What the run does:

1. It creates two fresh DFX Web Wallets, each in its own browser context with its own virtual authenticator.
   Each turns on Settings → Expert mode and chooses Testnet (switch `walletExpertMode`, DFXswiss/app#2315), where
   Waystone is a network; wallet-api stores the choice, and every reload below checks that the wallet opens on Testnet
   again. Waystone is a row of the one asset list; Receive and Send are the desk's own buttons; Receive is followed by
   the Network choice of Testnet, Send opens Waystone at once without a choice; its grant, transfers and payments are rows of the one common history with links to waystone.info.
2. It waits for each wallet's welcome grant of 10,000 sats on the chain, then reloads both (waiting for the desk or the
   login, whichever comes) and checks that the address, the balance and the single grant are unchanged.
3. It checks Receive with the QR code and Copy through the Network choice of `/wallet/receive` (Waystone's deposit view).
4. It sends 4000 sats from A to B and 4000 sats from B to A on `/wallet/send`, which opens Waystone without a network choice (the same
   review and result as every network), each confirmed with the wallet's passkey. It reads each fee from the device's review and derives the
   change and the confirmed balances from it, and checks the payments, the received transfers and the explorer links.
5. It checks the refusal of an address of another network and of an amount above the balance.
6. It cancels a review and checks that the wallet says the coins stay reserved for up to 10 minutes and that a retry at
   once finds them held.
7. B pays A one sat more than its larger coin, so the payment spends both its coins (two inputs).
8. It reloads both wallets again and checks that each address still holds exactly one grant.

The chain's own record: each grant and each payment is read back from the public explorer's API
(`https://waystone.info/api/tx/<txid>`, read only) and checked by `specs/fixtures/waystone-triple-witness.ts`. Every
input of the three payments (A to B, B to A, and the two inputs of step 7) must carry exactly the triple witness: a
5973-byte signature ending in SIGHASH_ALL, the 150-byte leaf script `4c93a7 … ac` and the control block `c3`, with the
address committing to that script. The fee on the chain must equal the reviewed fee, the change must return to the
sender, and each address must hold exactly one grant of 10,000 sats from the operator. `specs/waystone-triple-witness.unit.spec.ts`
tests that check without a stack or the network (every component of a wrong size, another key version, the earlier
single-key leaf, another control block or sighash, an annex, up to eight inputs) with the light checks in `coverage-gate`.

Each wallet's page is brought to the front before it is checked, because the wallet reads its account only while its
page is visible.

What it leaves: the result and the five public transaction IDs of the two welcome grants and the three payments, each
only once it is confirmed, in the test's annotations and printed once, for an independent check on the explorer. The
project records no trace, video, screenshot or page snapshot of a failure, uses real certificates only and writes no
HTML report. Its output directory lies in the run's own directory, which the script removes. No session, key, recovery word or token is read into
the test or logged, and both browser contexts are closed at the end.

The target is the constant DEV origin; no variable can point it at STG or PRD. The run checks the host after the first
load and on every page it checks, and the shared mode right after each registration, before any payment.

The app pins the released `@dfx.swiss/wallet` with `WaystoneTripleWallet` (DFXswiss/packages#392). Its rollout order
is the triple node first, then wallet-api, then the app; until the app with it is deployed to DEV, the acceptance is
unexecuted. Only a green run counts as the acceptance; a skipped
or absent run proves nothing.

## Frontend widget service

The harness also builds a separate `frontend-widget` image: an isolated build of the widget/web-component entry point (`src/index-widget.tsx`, custom element `<dfx-services>`), which the normal frontend image does not exercise. It is reachable only on the internal Docker `sandbox` network at `http://frontend-widget` (default; overridable via `E2E_WIDGET_URL`). Like `frontend`, it publishes no host port.

`frontend-widget` is declared only in `compose.tests.yml`, as a dependency of the `tests` service — it is not part of `compose.yml`. That means `npm run e2e:stack:up` (which brings up only `compose.yml`) does **not** start it; only a full `npm run e2e:stack` / `docker compose ... run --rm tests` invocation does. If you are following "Manual exploration" above and expect to find `frontend-widget` running, you will not — bring up the `tests` service (or extend your manual `compose up` with `-f compose.tests.yml frontend-widget`) if you need it standalone.

The widget uses a closed shadow root (`shadow: 'closed'`), so as shipped, tests only see the outside view — custom element registration, element presence/size, and absence of uncaught exceptions. To reach the inside, a test calls `forceOpenShadowRoots(page)` (from `specs/fixtures/shadow-root.ts`) before navigating to the widget host; it attaches every shadow root open in the test browser only and leaves the product code unchanged. `specs/widget.spec.ts` uses it for the embedded mail login by code. That test stops at the code step, because the API neither stores nor logs the code it mails.

## BitBox02 simulators

`images/bitbox02` holds one firmware simulator the maker publishes: the device's firmware with a TCP socket in place of
USB. `compose.yml` pins the two versions by address and SHA-256; the images are built by `up.sh`, because the network of
the running stack has no route to the download.

| Service        | Firmware | Seed                                | Stands for                                       |
| -------------- | -------- | ----------------------------------- | ------------------------------------------------ |
| `bitbox02-a`   | 9.29.0   | the simulator's published test seed | a device of the wallet                           |
| `bitbox02-b`   | 9.29.0   | a new random one at every start     | a second device of the wallet                    |
| `bitbox02-c`   | 9.29.0   | a new random one at every start     | a third device of the wallet                     |
| `bitbox02-d`   | 9.29.0   | a new random one at every start     | a foreign device                                 |
| `bitbox02-old` | 9.27.1   | the simulator's published test seed | a device below the lowest firmware of the wallet |

- `up.sh` starts them and runs `bitbox02-seed` (`images/bitbox02-seed`, the maker's Go library), which sets each one up
  and prints its firmware and fingerprint. The seed lives in the memory of the simulator: after a restart of a container
  run `up.sh` again, which seeds only what has no seed.
- A test connects a page with `installBitBox02Hid(page)` (`specs/fixtures/bitbox02-hid.ts`), before the page opens. It
  answers the relay: `plugIn(simulator('a'))` and `unplug()` are the cable, `hold()`, `requestHeld()` and `release()`
  the user who has not confirmed yet. One instance is connected at a time.
- A simulator confirms every prompt by itself. `new Display('a')` (`specs/fixtures/bitbox02-simulators.ts`) reads the
  screens it showed.
- `BitBox02Page` (`specs/fixtures/bitbox02-page.ts`) runs a library of the maker alone, without the app's code:
  `@bitboxswiss/bitbox-api`, which the app's signer uses and `esbuild` bundles in the test process, or with
  `BitBox02Page.open(page, 'bitbox-api')` its predecessor, which the BitBox02 sign-in of the app still uses.
  `package.json` pins both in the versions of the app, so change them together.
- `@bitboxswiss/bitbox-api` 0.4.0 pins `bitcoinjs-lib` 7.0.1 exactly. npm lists the advisory GHSA-8vv3-6qpc-gpw6 for it,
  rated critical and fixed in 7.0.2: the check of the merkle root of a whole block can accept a forged list of
  transactions. It stays as published here, without an `overrides` entry, because the proofs have to run the maker's
  library exactly as the maker publishes it. The library does not import that part (`Block`), and this installation
  reaches no build of the product: the app's own `package.json` overrides the version (`docs/hardware-wallets.md`).

`specs/bitbox02-simulator.spec.ts` holds the proofs of `docs/own-key-wallets.md`, section 8.2, on
`@bitboxswiss/bitbox-api`, and proof 1 is in `specs/hardware-wallet.spec.ts`, whose second BitBox02 case connects `bitbox02-old` and whose third leaves the page while a request waits at `bitbox02-a` and connects it again. All proofs have passed but proof 6, a refusal on
the device, which the published simulator cannot make (`test.fixme`). The last case of the file shows the limit of
`bitbox-api` 0.13.0, on which proof 11 failed. Section 8.2 has the results.

What these cases replace and do not prove is in `docs/test-architecture.md`, "The BitBox02 full-stack cases run the
maker's firmware simulators".

## frontend-pages: the app as production serves it, with a deploy

The `frontend` service is nginx: it serves the files of the build and answers every other path with `index.html`. It
does not apply `public/_headers`, `public/_routes.json` or `functions/[[path]].js`, so a missing script is answered
with the app shell and status 200 there, where production answers 404, and no response carries the cache rules of
production. The installable app (`pwaAppShell`, CONTRIBUTING.md "Installable app") depends on exactly these rules, so
its update cases run on `frontend-pages` instead (`images/frontend-pages`):

- It serves the app with `wrangler pages dev`, the local Cloudflare Pages runtime of the wrangler the deploy workflows
  use, with this repository's `functions/` next to each build, so `_headers`, `_redirects`, `_routes.json` and the
  function answer as in production.
- It holds four builds of this checkout, made one after the other by `images/frontend-pages/build-all.sh` with the
  settings and the switch set of the `frontend` image: `a`, the commit under test; `b`, the next deploy (one change
  in the buy chunk, `next-deploy.mjs`, and its own build ID, which the menu shows); `b-broken`, `b` without
  `/icons/icon-512.png`, a file of the shell; and `off`, `a` with the switch `pwaAppShell` off (`switch-off.mjs`).
  `check-builds.mjs` fails the image build when `a` and `b` do not differ in the main script, the worker and the buy
  chunk as a deploy of that change does. The four builds take the switch set of the run: the update cases need the
  switch on in `a` and `b`, and `off` switches it off itself, whatever the set says.
- Port 80 serves the live build; the control port 8099 switches it (`PUT /build/<name>`), which is a deploy for every
  browser of the stack, and lists the files of a build (`GET /files/<name>`). `specs/fixtures/pages-host.ts` wraps
  both and opens the service at `http://localhost:3004` (a socat forwarder in the tests container), a secure context
  where browsers allow a service worker.

`specs/pwa-update.spec.ts` (the update path) and `specs/pwa-main-app.spec.ts` (the main app under the worker) run
there. Each case deploys the build it starts from itself and uses a browser profile of its own. `scripts/up.sh` builds
the image on every run from the checkout, like the STG and DEV builds; its four app builds add their build time to
the start of the stack.

## Writing tests

Specs live under `e2e-stack/specs/`.

Fixtures cover common setup needs such as signature login, email login, and database queries. For the authoritative, up-to-date list of fixtures (names, signatures, import paths), see `e2e-stack/specs/fixtures/` — that directory is the source of truth and may grow as the harness matures.

The harness does not use the `@dfx.swiss/react` SDK that `CONTRIBUTING.md` otherwise requires for API access: the SDK is a React hooks package built around the component lifecycle and cannot run outside a mounted component tree, while this code runs as plain Node.js in the Playwright test process. It builds requests with raw `fetch` instead. That reasoning covers the whole harness, and the harness uses it accordingly: raw `fetch` is called from 20 places across 13 files in the test process — `fixtures/api-client.ts`, `fixtures/auth.ts`, `fixtures/mail.ts`, `fixtures/regtest.ts` (bitcoind's JSON-RPC), `fixtures/wallet-api.ts` (wallet-api, its sync service's health and the control ports of wallet-link and the price mock), `global.setup.ts`, `compliance.spec.ts`, `cross-cutting.spec.ts`, `kyc.spec.ts`, `kyc-continue-race.spec.ts`, `screen-sync.spec.ts`, `sell-swap.spec.ts` and `smoke.spec.ts`. `fixtures/api-client.ts` is the preferred entry point for authenticated calls, not the only permitted one; the exception to the SDK rule is scoped to `e2e-stack/` and does not extend to application code under `src/`.

The tests container starts a `socat`-based TCP forwarder on `127.0.0.1:3000` (override listen port with `E2E_LOOPBACK_PORT`, upstream with `E2E_LOOPBACK_UPSTREAM`, default `http://front-api:3000`; `E2E_API_URL` is the upstream only when `E2E_LOOPBACK_UPSTREAM` is unset) that relays to front-api, which sends `/v1/wallet/*` to wallet-api and every other path it does not answer itself to the real API service. Under `Environment.LOC` the API builds some URLs (notably KYC-step endpoints) as `http://localhost:3000/...` because it assumes frontend and API share a host; without the forwarder, the browser inside the Playwright container would hit itself and fail with `net::ERR_CONNECTION_REFUSED`.

The tests image hides the CPU feature SME from its browser (`images/playwright/hide-sme.c`, loaded with `LD_PRELOAD`). The Chromium of the pinned Playwright image crashes at the first camera frame on a machine with SME but without SVE, as a Linux VM on an Apple M4 or M5 can be, and every case that scans a code fails there. Chromium 155 has the fix (<https://issues.chromium.org/558654023>); the library goes once the image has that version. The container prints at its start whether the machine has SME and SVE; on x86-64 the flag `sme` of `/proc/cpuinfo` is AMD's memory encryption and does not count. `scripts/checks/e2e-stack-hide-sme.test.mjs` tests the library and that line.

The `/wallet` unlock-form cases and the payment simulation cases start a second forwarder on `127.0.0.1:3001` to the frontend. That page has to be the relying party `localhost`. The shared address `http://frontend.e2e.test` is a different host, and the ceremony form stays hidden there. The other specs keep using `http://frontend.e2e.test`.

### Encrypted columns

The API encrypts some columns at rest, for example `notification.data`, `support_log.message`,
`kyc_step.comment` and `support_message.fileUrl`; the authoritative list is
`src/shared/pii/pii-encrypted-columns.ts` in the backend repository. Check that list for every column
you match, because it grows. SQL returns `enc:v1:…` for the listed columns. Tests read such a
column only through `decryptPii` (`fixtures/pii.ts`) and never compare it in SQL — a `LIKE` or `=`
on it in a `WHERE` clause matches nothing (#1696): select the rows by unencrypted columns and compare the decrypted value in the test, waiting with
`waitForMatchingRow` (`fixtures/db.ts`) where needed. Values without the prefix are plaintext, so
fixtures may still insert plaintext. The key comes from `E2E_PII_ENCRYPTION_KEYS`, set in
`compose.tests.yml`, and must match `PII_ENCRYPTION_KEYS` in `env/api.env`.

### Sell on, swap off

The harness enables the sell request gate (`!Sell` in `DISABLED_PROCESSES` of the api service in
`compose.yml`, which overrides the value in `env/api.env`), so a sell case fails
on any refusal it does not assert itself, including HTTP 503 `TRANSACTIONS_PAUSED`. The wallet-AML
refusals, the `/sell/info` KYC and amount errors and the runtime pause each assert their own answer.

Swap stays off whatever `env/api.env` says: the API's `loc` environment sets the feature flag
`swap: false`, which forces the swap process off and leaves the swap routes unmounted, so a swap quote
or payment-info request (`POST /v1/swap`, `PUT /v1/swap/paymentInfos`) answers HTTP 404
(`Cannot PUT /v1/swap/paymentInfos`); with the flag on and the process off it would answer HTTP 503
`TRANSACTIONS_PAUSED`. `fixtures/paused.ts` holds the swap helpers: `createSwap` throws
`SwapUnavailableError` on either answer, `orSwapUnavailable` turns it into a value a test can branch
on, and `expectUnavailableQuoteOnScreen` checks that the swap screen shows the API's message and no
payment information (it also serves the sell case that pauses sell at runtime). A swap quote or
payment-info case asserts the answer it got and ends there; its other assertions run only once the API
serves swaps. The swap cases that only render the swap form or its asset lists do not depend on it.

### Payment links on

The API's `loc` configuration switches `paymentLinks` and `lightning` on, as production does (DFXswiss/backend#6735;
Lightning stays off in its `sellBlockchains`, so `GET /v1/route` lists a payment link's Lightning route only under
its payment links, not as a sell route), and `compose.yml` opens the payment-link payment gate (`!PaymentLinkPayment` in the
`DISABLED_PROCESSES` of the api service), so a payment-link case fails on HTTP 404 (routes unmounted) or 503 `TRANSACTIONS_PAUSED`
instead of passing on it. The `Lightning` process is on as well, and `PaymentAddressPool` fills the pool of per-quote EVM
payment addresses. The API offers a method only when the payment can be settled (DFXswiss/backend#7310): a link on a
sell route needs the payout step of a sale, the process `BuyFiatOutput`, and offers only the chains of
`sellBlockchains`, so its quote has no Lightning method in `loc`. Without `!BuyFiatOutput` it has no quote at all and
`/pl` shows no payment details. No payment is settled: the jobs that confirm and forward payments stay off, and so do
those of `BuyFiat`, the only ones that run the steps of `BuyFiatOutput`. The public
screens `/invoice` and `/stickers` find a route, and `/pl` with invoice parameters gets its payment
(`GET /v1/paymentLink/payment`), only while its owner is open to anonymous invoices (`openToAnonymousInvoices` in
`specs/fixtures/factories.ts`, a staff setting no customer endpoint writes).

### Tax self-certification: permitted, off at runtime

The request side of the tax self-certification (the KYC step `TaxResidence` in the ladder, its data routes under
`/v2/kyc/data/tax` and the quote gate `TaxResidenceRequired`) runs only while the API's switch `kycTaxResidence` is on
(the backend's `loc` configuration) and its process `KycTaxResidence` is on. `compose.yml` permits the process
(`!KycTaxResidence` in `DISABLED_PROCESSES` of the api service), and `scripts/up.sh` switches it off again at runtime:
before the API restart it lists `KycTaxResidence` in the setting `disabledProcess`, the API's own list of switched-off
processes, which it reads every 30 seconds. So no spec meets the step in the KYC ladder
(`kyc-continue-race.spec.ts`, for one, expects `FinancialData` after the ident), with or without an API that has the
step. `kyc-tax-residence.spec.ts` takes the name out of the setting before its cases, waits until the API serves the
data route of an open step, and writes the setting back afterwards. A spec that writes the setting for a case of its
own (`sell-swap.spec.ts`, `support-debug.spec.ts`, `realunit.spec.ts`) adds its process to the list and keeps the
names it found. The hourly job of the self-certification (`KycTaxResidenceInvitation`), its review job (`Kyc`) and its
mails (`KycMail`) stay off.

Four cases of `kyc-tax-residence.spec.ts` need more than this stack supplies and are skipped with the reason the API
gave; a skipped case checks nothing. The hint on `/swap` needs the feature flag `swap` and `!Swap`. The three order
forms of the Safe need the feature flag `custody` (the custody routes), the feature flag `custodyWalletLogin` and
`!CustodyWalletLogin` (the token of the custody user the Safe sends its orders with), and the swap of the Safe `swap`
and `!Swap` as well. The two cases of `account.spec.ts` with orders of the Safe need the two custody flags and
`!CustodyWalletLogin` too and follow the API the same way (`specs/fixtures/custody.ts`); the case that checks `/safe`
without the custody routes runs only while they are not mounted. The flags are the backend's
(`src/config/feature-flags.ts`, `src/config/environments/`); a flag that is off keeps its processes off whatever
`DISABLED_PROCESSES` says. This stack changes none of them, and `sell-swap.spec.ts` asserts the unmounted swap routes.

### Switches

- The API reads its feature flags and service switches from its own `loc` environment configuration,
  not from `env/api.env`; a route switched off there answers HTTP 404 in the stack. Only a pull
  request of the backend switches it on, in the backend's `loc` configuration. No app pull request
  and no spec waits for that one: a spec is green against the backend's current `develop` and
  covers the position it finds there (see
  [No app pull request waits for the backend](../CONTRIBUTING.md#no-app-pull-request-waits-for-the-backend)).
  Do not add a
  variable for it to `env/api.env`: the API ignores it, and the test then runs against the switched-off
  route (#1685, #1686). A route whose backend guard also checks a process additionally needs
  `!<Process>` in `DISABLED_PROCESSES` here. The status code does not tell the two apart: the
  risk-status route answers 404 while `UserDataRiskStatus` is off (#1684), the `Buy` and `Sell`
  gates answer 503 `TRANSACTIONS_PAUSED` (#1686), so check the route's guard in the backend.
- `DISABLED_PROCESSES` is set for the api service in `compose.yml`; that value overrides the one in
  `env/api.env` as a whole, so it carries the full list, with `PaymentLinkPayment`, `Lightning`,
  `PaymentAddressPool` and `BuyFiatOutput` for the payment links, `RealUnitCustomerExport` for the RealUnit customer export,
  `FiatBalance` for the fiat balance routes under `/v1/fiatBalance` (`fiat-balance.spec.ts`) and `KycTaxResidence`
  for the request side of the tax self-certification, which `scripts/up.sh` switches off again at runtime (section
  above; the comment there names each with its reason). When you change it,
  update in the same pull request every place that names the enabled processes: its comment there, the same list in
  `env/api.env`, this README,
  `e2e-stack/docs/test-data.md`, and the root `docs/test-architecture.md` (search for
  `DISABLED_PROCESSES` and the process names). A stale list there claims a coverage the run does
  not have (#1684). `api-payments` has a list of its own in `env/api-payments.env` (the processes of one BitcoinRegtest
  buy and one sell, see "The payment chain"); when you change it, update the same pull request's reality-declaration
  entry "The payment chain runs on an API of its own" in `docs/test-architecture.md`, which names every one of them.
- A test reaches the outcome it asserts under the switches the stack actually runs with. A test that
  ends at a paused or switched-off answer does not test what its title says: move it to a path that
  is on, or switch the route on first (#1689). Use only input the API accepts; where the API serves
  the allowed values, take them from that endpoint instead of a hard-coded value (#1686).

## Measuring the load time of a page

`specs/response-times.spec.ts` measures only for `node scripts/response-times/measure.js` (run it from the repository
root); in every other run its cases are skipped. `specs/fixtures/page-visits.json` holds one entry per page; a page
without one cannot be measured, and the command names it:

- `as`: who opens the page: a new `customer`, a `guest` (signed out), a new open passkey `wallet` or a staff role;
- `text`: the exact text of an element of the page, such as its title, that does not show on the page before; the time
  ends once it shows, no answer is open and nothing on the page says that it still loads;
- `data`: the function of `specs/fixtures/page-visit-data.ts` that makes the synthetic starting state and gives the
  values of the placeholders, for a page that needs one;
- `path`: the address to open, where it is more than the pattern of the page with those values;
- `before`: an address the customer comes from, for a page that shows what another one left;
- `found`: the key in the session storage under which the page finds what the page before it left (`found` of the data);
- `first`: the `path` and `text` of the visit before the measured one, for a page whose work can be done only once (the
  other visits open the page twice, so its code is loaded);
- `lands`: the path at the end, for a page that always leads on to another one;
- `loads`: the same for a page that leads on by loading the app again; the time counts until that page shows `text`;
- `refused`: the status of the one request the API always refuses there, or the error of the one that always fails. Any
  other refused or failed answer ends the measurement;
- `keeps`: how a status message begins that the loaded page keeps showing.

`measure.js` does not use the Docker stack but `scripts/page-stack.sh`: Postgres, the DFX API, front-api, wallet-api, the
app and Chromium alone, small enough for a test VM of one core and 2 GiB. It builds them once per start, or takes the build
`PAGE_STACK_BUILD` names (`page-stack.sh prepare <directory>`), which stays for the next start. Then each page
gets a stack of its own with a new database and a network without a way out, and nothing of it stays, so two runs do not
meet (only the browser stays, in Playwright's cache). The DFX API runs with the products its local configuration leaves
off (`page-stack-api-build.js`), and `page-stack-indexer.js` stands in for the RealUnit indexer and the test chain,
`page-stack-bank.js` for the bank that issues personal IBANs: its IBANs have a bank code no bank has, and no real one is
ever asked. The time a stand-in saves against the real service is not in the measured time. The Docker stack is one per
machine: a second `scripts/run.sh` or `scripts/test-runs/start.js` waits for the lock `/tmp/dfx-e2e-stack.lock`. `page-stack.sh`
needs Linux, root, Node.js 24, PostgreSQL 16, the packages of this repository and a checkout of the DFX API, of front-api
and of wallet-api, beside this repository or named by `E2E_API_REPO`, `E2E_FRONT_API_REPO` and `E2E_WALLET_API_REPO`:

```bash
npm ci --ignore-scripts
node scripts/response-times/measure.js /buy
```

`/realunit/insights`, `/settings` and `/wallet/ultra` need a test VM of 4 GiB: with 2 GiB the kernel ends a process of the
stack for lack of memory, and the page is not measured, or it is far too slow. Measure any other page whose run ends with
`Killed` there as well. Put `taskset -c 0` before the command there, so the page still gets one core like every other.

The last lines of the output are the records of the run. When the run was made elsewhere (a test VM is deleted
afterwards), write them to a file and enter them with `node scripts/response-times/update.js <file>`. wallet-api
runs without its sync service, a chain and a price source: `specs/fixtures/page-visit-wallet.ts` writes the rows that
service would, all synthetic.

## Where a test runs: ci, dev, stg, prd

Why, when a test may run on dev, stg or prd, and what is planned: [docs/test-environments.md](../docs/test-environments.md).
This section is the technical reference.

Every spec file exists once. `test-environments.json` says for each `*.spec.ts` of `specs/` where it runs, one line
with four places, each `true` or `false`:

```
"new-case.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false },
```

- `ci` is this test stack with its synthetic data (`playwright.config.ts`, the full-stack runs): it runs
  exactly the files with `"ci": true`.
- `dev`, `stg` and `prd` are the running systems (`playwright.environments.config.ts`). A run there takes exactly the
  files with `true` for it, the app and API addresses `scripts/build.sh` builds that environment with, and the
  feature switches of its own file (`src/config/features/dev.json`, `stg.json`, `prd.json`).

A new spec file needs its line, in the order of the file names (`"ci": true`, the others `false`): the light check
(`specs/test-environments.unit.spec.ts`) fails without it and names the line to add. A run (either config) takes a
file without its line as `ci` only, never dev, stg or prd, and prints a notice on stderr naming it and the line; a
line without its file, a missing or unknown key, a value other than `true` or `false`, a duplicate or malformed line
and lines out of order stop every run. Switching a file on for an environment is one reviewed line.

Shared and ci-only files (the rule and why: [docs/test-environments.md](../docs/test-environments.md#shared-and-ci-only-spec-files)):
the shared files are `specs/shared/*.spec.ts` (`SHARED_DIR`). Loading either config refuses a file outside
`specs/shared/` that is `true` for dev, stg or prd (`checkTestEnvironments`), and runs the check below on every file of
`specs/shared/`, also while all its values are `false` (`environmentCheckedSpecs`). A shared file imports its fixtures
as `../fixtures/...`; route coverage names it `shared/<file>` in `specs/registry/`.

Topics (the rule: [docs/test-environments.md](../docs/test-environments.md#topics-of-the-shared-tests)): the catalogue
is `live-topics.json`, and every test of `specs/shared/` carries the annotations `topic-group` (`<Area> / <Group>`) and
`topic-label` as plain texts in its declaration. `checkLiveTopics` in `specs/fixtures/live-topics.ts` reads them from
the code (no run) and refuses a test declared in a loop or a function, or with a computed title or details; its unit
tests are `specs/live-topics.unit.spec.ts` (light checks). The environment reporter writes `topic` into each test line
of the log (`null` outside `specs/shared/`; a topic the check does not know fails the run), and
`specs/shared-run-mode.spec.ts` asserts it for every shared file.

Loading the config refuses a file of `specs/shared/` or one that is `true` for dev, stg or prd
(`checkEnvironmentSpecs` in `specs/fixtures/test-environments.ts`) when:

- it, or anything it imports, imports a local module outside a fixed list of modules that only read
  (`ALLOWED_LOCAL_MODULES`: `fixtures/environment.ts` and the files it is built from, `feature-switches.ts`,
  `routes.ts`, `url-path.ts`, `network-quiet.ts` (the shared files' wait for a quiet page), `evm-signer.ts` (an
  Ethereum key in the test process, only `crypto`, proven against ethers by `specs/evm-signer.unit.spec.ts`),
  `guard-final-url.ts` (the name of the header with which the guard marks an answer after any redirect),
  `run-wallet.ts` (the pure rules of the run's wallet: budget, marker decision, texts of a refused call),
  `failure-evidence.ts` (what a failed test keeps about its page: it listens, reads the address and the headings and
  takes a picture, reads the route list and the translation files of the repository, follows the page's requests and
  scripts through a DevTools session the guard hands it, and sends nothing),
  `run-wallet-desk.ts` (which desk the glass design owes the run's new wallet, and the ways from it), `master-data.ts`
  (the checks of the languages, countries, currencies and assets, which `specs/master-data-proof.spec.ts` proves to
  fail on a 503, an empty list and a request for the assets without its query), `test-customer.ts` (the sign-in of the
  dedicated test customer, once per run and never a second time, which `specs/test-environments.unit.spec.ts` proves,
  and the checks of its pages, which `specs/test-customer-proof.spec.ts` proves likewise), `preflight.ts` (the check of
  the CORS preflight, one `OPTIONS` request per test with the guarded request fixture, which
  `specs/preflight.unit.spec.ts` proves to fail on a wrong answer); so no
  database helpers, test-data factories, seeding, `regtest.ts` or `api-client.ts`, and no module the list does not know
  yet), or takes
  from `routes.ts` anything but its read-only helpers (`recordVisitedRoute` writes);
- the spec imports a package outside `@playwright/test` (`expect` and types only), `assert`, `crypto`, `os`, `path`,
  `url` and `util`, so no `fs`, `module`, `vm`, `child_process`, `worker_threads`, `inspector`, `typescript` or network
  module (the listed modules may also use `fs` and `typescript` to read files; `test-customer.ts` also writes the marker
  of the run's one sign-in into `environment-results/sign-ins/` and removes those older than a day there), or takes
  `sendClaimedWrite` or the whole module from `fixtures/environment.ts`;
- the spec calls `route`/`unroute`, opens a new context, page or browser, or sets `serviceWorkers` or `storageState`;
- the spec uses code the check cannot follow: `eval`, `Function`, `globalThis`/`global`, `Reflect`,
  `process.getBuiltinModule` or `process.binding`, a member whose key is not a fixed name (`x[name]`,
  `x['constr' + 'uctor']`, also taken out of an object), `constructor`, `prototype` or `__proto__`, `require` as a
  value, `Error.prepareStackTrace` and the other stack hooks;
- the spec uses a name starting with `_` in any form (`x._innerFetch`, `x['_channel']`, `const { _connection } = x`,
  `'_channel' in x`, a fixture named `_contextFactory`; only `__dirname` and `__filename` pass), or the reflection that
  lists or describes members (`Object.getOwnPropertyNames`/`Symbols`/`Descriptor(s)`, `Object.defineProperty`/`ies`);
- its first import is not `fixtures/environment` (`./fixtures/environment`, or `../fixtures/environment` in
  `specs/shared/`).

The check reads the code; it does not prove a spec harmless. The guard below stops at run time what the check misses,
and the rest is the review: switching a spec on is one reviewed line, and the spec, its line and the lists go through
a pull request with the owners `.github/CODEOWNERS` names. Its unit tests are `specs/test-environments.unit.spec.ts`
(light checks) and `specs/environment-run.spec.ts` (browser).

To add a test to an environment:

1. Write it as a shared test in a file of `specs/shared/`, without login, database or test data (the exceptions are
   on dev the passkey wallet, the key pair login and the company sign-in, on dev and prd the test customer, see
   [docs/test-environments.md](../docs/test-environments.md#when-a-test-may-run-on-dev-stg-or-prd)). Take `test`,
   `expect`, `runEnvironment()` (the addresses), `featureSwitch()` and, for a wallet function that needs a wallet-api
   feature, `walletApiFeature(request, name)` (`GET /v1/wallet/config` of the run's wallet-api; the test stack's runs
   `loc`, whose features differ from dev's) from `../fixtures/environment`, and give it its topic annotations.
2. Name every request it sends in that environment's list of `allowed-requests.json` (method, host, path, and what it
   reads). The list of stg takes reads only (`GET`, `HEAD`, and `OPTIONS`, which only the CORS preflights of
   `shared/preflight.spec.ts` use), that of prd besides them exactly one write, the sign-in of
   [the test customer](../docs/test-environments.md#the-dedicated-test-customer) (`ALLOWED_WRITES`); loading the config
   refuses every other one there. The list of dev may also name the writes of four tests: the passkey wallet, the key
   pair login, the company sign-in and the sign-in of dev's test customer
   (`WRITING_ENVIRONMENTS`; [the passkey wallet](../docs/test-environments.md#the-passkey-wallet-on-dev),
   [the key pair login](../docs/test-environments.md#the-key-pair-login-on-dev) and
   [the company sign-in](../docs/test-environments.md#the-company-sign-in-on-dev) on dev), each as an entry whose reason
   says so; the last two share one entry. A test of the DFX Web Wallet asks for the fixture `runWallet` (the run's one
   wallet, below); another test that needs a passkey asks for the fixture `virtualPasskey`.
3. Set the environment to `true` in its line of `test-environments.json`. For prd, also check what the test does with
   the switches of `src/config/features/prd.json`, and name the
   file in [docs/test-environments.md](../docs/test-environments.md#tests-on-prd) under the switch it follows.

prd runs the shared files that only read, without a session or as the test customer; which ones, why the others stay off and what makes a test
count as live coverage of an endpoint: [docs/test-environments.md](../docs/test-environments.md#what-counts-as-live-coverage-of-an-endpoint).

`price-quote.spec.ts` may not be switched on for dev, stg or prd without an owner decision: `PUT /v1/buy/quote` is
public, but it can start a background price refresh on the API that stores the price and, rarely, sends a monitoring
mail, and no list may name it: stg takes reads only, prd besides them only the sign-in of the test customer, and dev names only the writes of the passkey wallet, the key pair login and the sign-ins of the company wallet and the test customer (see [docs/test-environments.md](../docs/test-environments.md#protection)). Its run-mode path is proven against the local stand-in only.

`specs/shared-run-mode.spec.ts` (ci only, needs the stack) runs every file of `specs/shared/` a second time in the run
mode, except those it skips with a reason, as a child run with a test-only configuration, never against dev, stg or prd: the stack's app behind a loopback
address that passes on reads only (`startAppStandIn`), the stack's front-api at `http://localhost:3000`, and the dev
list of `allowed-requests.json` carried onto both (`standInListOf`). Reads of other hosts on that list (the pictures on
`dfx.swiss`) are answered by the guard with an empty 200 and never sent (`answeredByGuard`, test-only configurations
only, reads only), as `fixtures/external-hosts.ts` answers them in `ci`. A pass shows that the file runs under the
guard and sends nothing the dev list lacks; whether dev itself passes shows only a run there.

Run it, from `e2e-stack/`, with the environment named (there is no default; a missing or unknown name stops the run):

```
E2E_RUN_ENVIRONMENT=stg npx playwright test -c playwright.environments.config.ts
```

- No setup project, so no seeding and no database. Each test starts in a new browser context: no cookies, cache or
  storage, service workers blocked. The exception is a test of the run's wallet (fixture `runWallet`): it gets the one
  context of that wallet, which the earlier tests of the run used, and the end of the test does not wait for the
  requests of its page ([The run's wallet](#the-runs-wallet-runwallet)).
- Every request of the browser, of `request`, `page.request` and of Node's `fetch` that is not on the list is blocked
  before it leaves, and the run fails naming it. On stg and prd a write is blocked also when the list names it, except
  the sign-in of the test customer as the one request `fixtures/test-customer.ts` claims. Every WebSocket is blocked. A request of the request fixtures with
  `maxRetries` is refused the same way: Playwright would send it again after a reset connection, and the log would
  show one request for two.
- A spec gets `playwright`, `browser`, `context`, `page` and `request` behind a shield (`SURFACE` in
  `specs/fixtures/environment.ts`): it reaches only the members listed there, and an object of a class listed there
  that a listed member returns (a page, frame, locator, response, `page.request`, ...) is shielded the same way; an
  object of another class, such as the element and JS handles of `waitForSelector` or `waitForFunction`, is handed out
  as it is. Every other member throws and is logged as blocked: Playwright's internals
  (`_innerFetch`, `_channel`, ...) and the public members that are not listed, among them routing, HAR, CDP,
  `exposeBinding`, `storageState`, `browserType` and launching or connecting a browser. The shield shows a spec no own
  keys and no prototype. Only Playwright's own code (the Node guard's snapshot of its files) gets the real object. A
  new context or request context made through a listed member gets the guard too.
- The browser announces a request before the guard's route takes it. Before a test's context closes, its end waits
  up to 2 s until every announced request reached the route or ended (`untilRouted` in `specs/fixtures/run-wallet.ts`),
  so a test that ends just as its page starts loading (the key pair test ends on `/connect` while the wallet tiles
  load their pictures) has those requests checked, sent and logged instead of counted `unchecked`; one still waiting
  after 2 s stays counted. A test whose page announced nothing waits not at all; one that waited writes a line
  `route-wait:` to stderr with the count and the time. The shared context of the run's wallet, whose page keeps
  polling between tests, waits the same way once before it closes (at the end of the worker, or when the wallet is
  lost), after its page's JavaScript is paused in DevTools' debugger (no timer, event handler or promise callback of the
  app runs, so it starts no request) and 250 ms passed for the last requests to be announced.
- Once Playwright begins to close a context it runs none of its route handlers any more and holds every request the
  browser announces from then on: none is sent and none ends. A request announced after that wait, as Playwright
  closes the context, that never ended is logged `held` (`RouteWatch.closing` in `specs/fixtures/run-wallet.ts`): no
  failure and no violation, because the browser never sent it. A request that ended is still counted `unchecked`, and
  so is one announced before the wait ended that still waits. A trial with a local server showed it: three pictures
  announced 0 to 17 ms after `context.close()` began never reached the route, never ended and never reached the
  server, while the same pictures announced just before it began reached the server. On dev the wallet logos
  (`images/wallets/*`) of `/connect` and `/login/wallet` were counted `unchecked` this way in four runs between
  2026-12-28 and 2026-12-29.
- A request the guard takes but cannot answer is aborted in the browser, `failed` (the browser reports
  `net::ERR_FAILED`) or, at a limit of the guard, `timedout` (`net::ERR_TIMED_OUT`): the guard's own client in Node sends every allowed request,
  so the browser's network stack never opens a connection for it and cannot say why. The guard's line of that request
  says it (`unansweredRecord`): the error with Node's code, system call and causes (`aborted (code ECONNRESET)`, a
  body it could not decode with its encoding and size), when the guard took the request (`start`, read before the
  handler's first await), how long it ran (`total_ms`, timing `total-only`), whether a connection was open and the
  request sent, and the status and bytes of an answer that had begun. Chromium's own network log is not written: on
  dev it showed for such a script only that the request waited at the interception and was failed there.
- The guard's own client, and the reporter's reads of the app's and the API's version, connect as a browser does:
  - Without a global IPv6 address on the host, a name's IPv6 addresses are left out (`guardLookup`,
    `reachableAddresses`), as a browser leaves them out where its IPv6 probe fails.
  - Each address but the last gets 2 s (`CONNECT_ATTEMPT_MS`, Node's `autoSelectFamilyAttemptTimeout`), long enough
    for the SYN the kernel sends again after 1 s; the last address has no such limit and waits for the kernel's resent
    SYNs (Linux 6.8: at 1, 2, 3, 4, 5 and 7 s) until the request's own limit (30 s, 20 s for the reporter's reads).
  - On dev, one of Cloudflare's two IPv4 addresses loses its SYNs now and then for seconds while the other answers at
    once (why is not proven). With Node's default of 250 ms and an IPv6 address last, page scripts, fonts and API
    calls failed with `AggregateError (code ETIMEDOUT)` after about 510 ms with no connection open; with 8 s per
    address each such connect took 8 s. Now it takes 2 s. A request still fails at its limit when the last address
    does not answer by then, whether the earlier ones did not answer at all or later than their 2 s.
  - The guard's client keeps its connections to a host open and reuses them, at most 6 per host as Chromium over
    HTTP/1.1 (`CONNECTIONS_PER_HOST`); one unused for 4 s is closed (`IDLE_CONNECTION_MS`). With a new connection per
    request a dev run opened about 1530 connections, up to 34 at once, of which 9 to 33 lost their SYNs for seconds.
    Only reads (GET, HEAD, OPTIONS) that ask for no event stream go out on a kept connection (`keepsConnection`); a
    write and an event stream open one of their own. A read whose kept connection the server had closed before any
    byte of an answer is sent once more on a new connection, as a browser does, and its line says so; a request on a
    new connection, one with part of an answer (a 503 cut in its headers), a timeout and every other error are never
    sent again (`keptConnectionClosed`, `answerBegun`). A kept connection
    opens nothing, so the `connect_ms` of its line is null, and its `total_ms` includes the time the request waited
    for a free one. The reporter's two version reads open one connection each.
- The browser's allowed requests go out through the guard's own client. It refuses every redirect of a request that
  carries a credential (`CREDENTIAL_HEADERS` in `specs/fixtures/test-environments.ts`: `authorization`,
  `proxy-authorization`, `cookie`, `x-kyc-code` and `x-api-key`): the browser's request is aborted, nothing further is
  sent, and the run fails with the method, the address and the name of the header, never its value. It follows each
  redirect of any other request itself: it checks every hop against the list before it sends it, stops the request at
  the first hop that is not on the list (that hop is never sent; the log names the original request, the hop number and
  the refused address) and fulfils the browser with the final answer only, so no intermediate answer or its cookies reach the browser. After at least one redirect,
  also a round trip back to the address asked, that answer carries the final address in the header
  `x-e2e-guard-final-url` (`specs/fixtures/guard-final-url.ts`); a direct answer never does, a copy the server sent is
  removed. Each hop is one log line with the guard's times; at most 10 redirects. The request fixtures and Node's `fetch`
  follow no redirect at all.
- The Node side is closed below that (`specs/fixtures/node-guard.cjs`): the config installs it in the runner before
  any spec file is loaded, and `NODE_OPTIONS=--require` loads it first in every worker. It refuses a TCP or TLS
  connection, a UDP socket, a child process, a worker thread and `process.binding`/`_linkedBinding`/`dlopen` unless
  the guard's own client or Playwright's code opens it. Playwright's code is the files below the `lib` directories of
  `playwright-core` and `playwright` as they were when the guard was installed, by real path with inode, size and
  modification time: a caller in a file added or changed there later is refused, and such a file is not loaded. So a
  `fetch` or `WebSocket` a spec saved before the guard loaded, `http` reached through `process.getBuiltinModule`, and a
  request at module level fail where they are made; in a worker, the test's log names each one (`source: "node"`)
  and the run fails.
- The log is JSON lines on stdout, also for a passed run: one line for the run (id, environment, start, end,
  duration, result, app and API version), one per test (with its `topic`: area, group, label, order), per test step, per request (method, address, status, size,
  start, connection, waiting for the first byte, download and total time; `null` where nobody measured it; `slow`
  above the default maximum response time, `DEFAULT_MAX_MS` in `scripts/test-runs/entries.js`; a server's answer time
  measured separately only in a line of timing `guard`, while a failed or timed-out line of timing `total-only` counts
  the guard's whole handling of the request) and per console error or warning. Tokens, cookies, authorization headers
  and sensitive query values are removed first. An incomplete log fails the run. A failed test keeps its screenshot in
  `environment-results/<environment>/`; no trace is recorded (with its recording on, a page on dev stopped answering
  after a navigation). A blocked error report of the app (`POST /v1/log/clientError`) names in its line what the app
  reported (type, message, route and build, redacted; never the account or the stack).
- A failed test also keeps where its page went (`specs/fixtures/failure-evidence.ts`; a passed test keeps nothing and
  pays for lists in memory and for one DevTools session per page, see below). Per page of the test, at most 4: every navigation of the main frame with its time,
  as Playwright reports it (`framenavigated`, also inside one document) and as the page itself reports it (an init
  script around `history.pushState` and `history.replaceState` and a `popstate` listener, each with `location.href`
  right after it, the router's position `history.state.idx`, the length of the history and, for a call, up to 6 frames
  of the stack that made it); the address Playwright holds at the end (`frame_url`) beside the one the page reads
  itself (`in_page_url`), so a difference between the two shows; the visible headings (`h1` to `h3` and role heading)
  that are fixed texts of the app, at most 10, and the number of the other ones (`headings_unknown`); and a
  screenshot of each page (`failure-evidence-page-<n>.png`). It is written twice:
  as `failure-evidence.json` in the test's folder under `environment-results/<environment>/` (at most 256 KiB; a
  longer list loses its middle, counted in `navigations_dropped`) and as lines of the log (`navigation`, one per
  navigation, and `failure-evidence`, one per page), because the folder is emptied when the next run starts and the
  log is what stays. Because it stays, the evidence holds no text that can be data: a text of the page is written only
  when the repository knows it as a fixed text, and everything else leaves a fixed marker or a count.
  - An address: the origin only when it is the app's or the API's of the run, else `[other origin]`; of the path each
    segment that is a fixed segment of a route of `src/App.tsx` (`/tx/[removed]/assign`), every other segment (an id,
    a secret, a name) `[removed]`; of the query the name of a parameter the app knows (`APP_PARAMS`, after
    `urlParamsToRemove` of `src/contexts/app-handling.context.tsx`) and the value only of `lang` (a language the app has: English or one with a translation file) and of
    `route` (a path of fixed route segments), so `feature=[removed]` and `session=[removed]`; a name the app does not
    know and a parameter without `=` leave `[removed]`; never a user name, a password or a fragment. An address of
    another scheme keeps a known scheme only (`data:[removed]`).
  - A heading: only a text of the app's translation files without a placeholder (`src/translations/languages`: the
    English texts, which are the keys, and their translations; compared without regard to case and spacing, and
    written as the file has it). A heading that is a name, an amount, a file name or a text with a placeholder
    (`{{name}}`) is counted in `headings_unknown` and never written, not even in part.
  - A stack frame: the script's address only when the app's own origin of the run delivered exactly this address to the page in this run as a script file of the build: an answer with an ok status and a JavaScript content type for `/static/js/main.<hash>.js`, `/static/js/runtime-main.<hash>.js` or `/static/js/<n>.<hash>.chunk.js` (the hash eight hex digits), without a query. Every other address is `[other script]`: a file nobody delivered, one answered with a page in place of a missing file, a chunk with a name of its own, and any address beyond the 300 a page keeps. Its line and column are numbers; the name of the function is never written for a history call, since nothing can compare it with anything known. A live run blocks service workers and routes every request through the guard, which switches the browser's cache off, so every script of the app reaches its page with an answer the recorder sees.
  - A page that no longer answers (`silent`, only when reading the page got no answer within its 3 s): first whether
    its main thread answers when asked directly (`main_thread`: the constant `1`, evaluated through the DevTools
    session within 2 s; of the answer nothing else is kept), and the navigation whose document has not come
    (`document_waiting`: its address by the rule above and for how long; it can be a document of a frame inside the
    page, which does not keep the page from answering). While a page waits for its next document
    the browser passes no DevTools command on to it, although its script runs on
    (`tools/page-freeze/pending-navigation.mjs` measures it), so `no answer` alone does not say that a script is
    stuck: a `document_waiting` with next to no processor time and no stack is a page that waits; stacks with
    processor time near the sample are a script that does not return. Then the stack of
    the page's script, read three times by stopping it in DevTools' debugger and letting it go on (`stacks`, each frame
    as `<script address>:<line>:<column>` by the rule above, `[other script]` also for a script that names its own
    address with a `sourceURL` comment; never the name of the function, which a script can compute or set at run time,
    nor a scope, a variable or a value), and the processor time of each renderer process of the browser over one second, the busiest first
    (`renderer_cpu_ms`). A stack means the page's script is running and names where; no stack (`null`) with processor
    time means the browser itself computes; no stack and no processor time means the page waits. The guard enables the
    debugger with every page for this, because a page whose script no longer returns takes neither a new DevTools
    session nor the enabling of its debugger; a stop the guard did not ask for (a `debugger` statement) is resumed at
    once.
  - A request without an end (`requests_without_end`, at most 20 per page, with `requests_without_end_count` when
    there are more) and the last 20 requests that failed (`requests_failed`): the method out of a fixed list, the
    address by the rule above, and of each event the browser reported about the request (`requestWillBeSent`,
    `redirect`, `requestServedFromCache`, `responseReceivedExtraInfo`, `responseReceived`, `loadingFailed`) its name,
    the time, the status and, for a failure, the browser's own name of the error (`net::ERR_ABORTED`, else
    `other error`). An event the list lacks did not happen: a request with an answer of the guard and without
    `responseReceived` never reached its page. Never a header, a body, a cookie or what started the request.
  - An answer of the guard the browser refused (`fulfils_refused` of the file and a `fulfil-refused` line of the log,
    each with the time and one of `invalid header`, `unknown request`, `other`): Playwright drops such a refusal, so
    the guard's answer counts as given although the request never ends. The guard reads it where Playwright sends its
    DevTools commands, which is the same process: the session class of the browser at hand, which the package does
    not export. Where another Playwright has no such part, the evidence says `fulfils_unwatched` instead, and
    `specs/environment-run.spec.ts` fails.
  - The name of the test (`test`): the path of its spec file and each title that stands in that file as it is written; a title made at run time leaves `[title]`. Its `status`: one of the runner's five.
  - An error (`state_error`, `screenshot_error`): one of the fixed reasons `the page is closed`,
    `no answer within <n> ms`, `the page or the browser went away` and `failed`, never the text of the error. The name of an error a
    history call threw (`threw`): one of a fixed list (`SecurityError`, `DataCloneError`, …), else `other error`.
  - Never the document's title, a request or response body, a header, a cookie or the page's storage.
  - So every field is a number, a time, a value of a fixed list, a text compared with what the repository or the run knows, or a marker; none is kept because of its form alone. The note stderr gets when the evidence cannot be written is a fixed text with a known code of a file system error (`ENOSPC`), never the text of the error or the name of the test.

  The tests image carries the route list and the translation files for this (`/work/app-source`,
  `images/playwright/Dockerfile`); where one of them cannot be read, nothing of its kind is written. The screenshot is
  a picture of the page and shows what the page shows, data included (**Screenshots** below); it is a file of the
  run's output folder and never a line of the log. The list holds 300 navigations per page (the
  first 50 and the newest), reading a page that no longer answers ends after 3 s and its picture after 5 s, each with
  its reason in `state_error` or `screenshot_error`, and the evidence itself never fails a test. A page of a context a
  spec opens itself with `browser.newContext` outside the fixtures `context` and `runWallet` is not in it. Proven by
  `specs/failure-evidence.unit.spec.ts` (the rules, without a browser) and `specs/environment-run.spec.ts` (a failing
  and a passing stand-in test in a real browser, and a failing one whose page runs a function that never returns).

- When no file is `true` for the environment, the run says so and ends with exit code 3, no test run and no pass.

### The run's wallet (`runWallet`)

A shared test of the DFX Web Wallet takes the fixture `runWallet` of `specs/fixtures/environment.ts`, not `page` and
`virtualPasskey`. It gives `{ page, app }`: `page` is the run's one wallet page, behind the same shield as `page`, at the
wallet's desk (path `/wallet`, button `Settings` visible) when the test body starts; `app` is
`runEnvironment().passkeyAppUrl`, the address the wallet was opened at.

```ts
import { expect, test } from '../fixtures/environment';

test('the desk shows the settings', { annotation: [/* topic-group, topic-label */] }, async ({ runWallet }) => {
  const { page } = runWallet;
  await page.getByRole('button', { name: 'Settings' }).click();
  // ... move inside the wallet by clicks only; end anywhere inside the app ...
});
```

- **One wallet per run.** The first test of a worker that asks creates it: a fresh passkey wallet with PRF on a
  virtual passkey device, through the screens (`/wallet?lang=en`, "Do you already have a DFX Web Wallet?", "Create a
  new wallet", "Wallet name", "Create wallet", the desk). Its creation has a time limit of its own (100 s), so the test
  keeps its own for its body; its steps stop at 80 s, so a creation that hangs ends on the failed path below (marker
  `failed`, the last wallet-api call of the creation and its status), not in Playwright's timeout of the fixture.
  Every later test of the worker gets the same page, without a new sign-in: a PRF wallet
  lives only in the browser context that created it (a virtual passkey's PRF output does not move to another context),
  and each opening of a wallet page (`page.goto`) asks for the passkey again.
- **Back at the desk.** Before each later test the fixture brings the page back to the desk without an opening: it
  presses Escape (a dialog), lets the app's router go to `/wallet` (as a link of the app does) and, if the desk still
  does not show, reloads the page (`page.reload()` keeps the open wallet). When the desk does not come back (the test
  before left the app, for example with `page.goto` to another address, or closed the page), the wallet is lost: the
  worker's remaining wallet tests are skipped with that reason. A wallet test therefore never calls `page.goto` to a
  wallet page and never leaves the app.
- **The desk in the glass design.** A test that needs the desk's actions, total or history asks `newWalletDesk` of
  `specs/fixtures/run-wallet-desk.ts` which desk the new wallet has, and never waits for the welcome view on its own. The app shows that view only for a wallet it knows to be empty, which needs a wallet-api that syncs the
  wallet's Bitcoin chain. The helper reads that from wallet-api's tip height: a height demands the welcome view, 503
  `ChainNotSynced` demands the normal desk (`actions`), any other answer fails the test; in `ci` the stack syncs its
  regtest, so the welcome view is always demanded. Its waits end after 30 s, below the 60 s of a test, and a welcome view
  that does not come names wallet-api's last answers.
- **Logs.** The wallet's context is guarded like every other (`guardContext`). The open wallet keeps requests running
  of its own (its polls, and on dev the live-update stream `GET /v1/wallet/events`), so no test's end waits for a
  request of this page: each writes its line, console line or refusal into the log of the test that runs when it
  ends; what ends between two tests goes to the next test's log, prefixed `between two tests` for a refusal, and after
  the last test to the end of the worker (`refusedAfterTests`). At the end of the worker the context is closed first,
  and the requests still open then are waited for. A request is logged once; a refusal still fails a test or the run.
  A request the page announced but the route has not taken yet is no `unchecked` request: for this context only a
  request that ended without passing the route counts at a test's end, and what is left counts when the context
  closes (`RouteWatch` in `specs/fixtures/run-wallet.ts`), except what the page announced only as Playwright closed
  it, which is `held`. Each test's log also has a `run-wallet` line saying what
  became of the wallet in it: `created`, `taken over`, `skipped`, `failed` or `lost`, with the reason.
- **Event streams** (every context of a run, not only the wallet's). A route answers the browser with a whole body
  only, so the guard cannot pass on an answer that stays open. An answer of type `text/event-stream` is passed on with
  what arrived in its first 2 s (`EVENT_STREAM_WINDOW_MS`), the connection to the server is closed, and the line is
  `finished` with the reason `event stream, ended by the guard after …`; the browser's EventSource connects again by
  itself, each connection one line. Without this the stream ran into the guard's 30 s limit (`timed_out`) and held the
  end of every test that waited for it.
- **Screenshots** (security, low). A failed test keeps its screenshot (`screenshot: 'only-on-failure'`), also of the
  wallet page, and the picture of each page in its failure evidence (`failure-evidence-page-<n>.png`) shows the same. If `wallet-security.spec.ts` fails while the 12 recovery words show, they are in that screenshot. They
  belong to the run's throwaway wallet on dev, which holds nothing and is used by no one after the run; the screenshots
  stay on the checker VM (14 days) and are not published. The spec hides the words right after its assertion. The
  same holds for the word check ("Check my words"): its screenshot may show the words and their choices, while the run
  log (`environment-results/<environment>/`, test, step and error lines) carries none. Its test names no word in an
  assertion, message, annotation or locator, and clicks each choice by its place in the page (`evaluateAll`), so no
  failed action writes a choice with its text into Playwright's log of the step, which `redactText` would not hide.
- **Registration budget** (dev, and every run of `playwright.environments.config.ts`). wallet-api allows 10
  `POST /v1/wallet/register/finish` per client address and hour (its `registration-limiter.ts`, sliding window), and
  the live check runs every five minutes. A run therefore creates its wallet only when it started in an even 5-minute
  slot of the epoch (`walletSlotOpen` in `specs/fixtures/run-wallet.ts`): at most 6 registrations in a clock hour, and
  at most 7 in any sliding 60 minutes (a run starts some seconds into its slot, so a window can begin with a late start
  and end just after the start of the sixth even slot after it), below wallet-api's 10. The start
  is `E2E_RUN_STARTED_AT` (epoch ms), which the config sets once in the runner when it is not set, so every worker,
  also one started again, reads the same value. In a run of an odd slot each wallet test is skipped with the reason
  (budget, start, when the next run checks it). In `ci` there is no budget.
- **At most one registration per run.** Before the first wallet-api call the fixture writes `run-wallet.json` into
  the run's output directory (`environment-results/<environment>/`, emptied by the runner at every start), with the
  run's start, the creating test and the state (`creating`, `open`, `failed`; a later skip of `creating` says the run
  "started creating" its wallet, not that it created one). Playwright starts a new worker after a
  failed test, which loses the page; when a test fails while the wallet is open, the marker names it (`lostIn`). A
  later worker of the same run finds the marker and creates no second wallet: its wallet tests are skipped with the
  reason (the loss and the failed test, or the failed creation). Only a missing file (`ENOENT`) counts as no marker: a
  file that cannot be read, a malformed marker, a marker without a run start or a run start that is no time count as
  "cannot tell", and the wallet tests are skipped with that reason, never with a second registration. In `ci` the
  marker does not apply: each worker creates its own wallet.
- **Fail fast.** While the wallet is created, an answer other than 2xx to `register/begin`, `register/finish` or
  `authenticate/begin` (also a 5xx of front-api, for example 503 `backend-api unavailable`), or such a call without an
  answer, fails the creating test at once, naming method, path, status, wallet-api's code from the JSON body and
  `Retry-After` when present, for example:

  ```
  The run's wallet could not be created: POST /v1/wallet/register/finish answered 429 RegistrationRateLimited
  (Retry-After: 1800); wallet-api's registration limit (10 per address and hour) is reached.
  ```

`specs/environment-run.spec.ts` proves the rules on their own and, in child runs of
`specs/environment-checks/run-wallet.check.ts` against a stand-in wallet, the one registration and one opening per run,
the way back to the desk, the logs of the shared page, an event stream open beyond the guard's limit that holds no
test, the fail fast and the budget. `specs/shared-run-mode.spec.ts` skips the shared files with a test that takes a
passkey (`runWallet` or `virtualPasskey`): the wallet package runs a passkey ceremony only on the relying party of its
environment, which for a page on 127.0.0.1 is `localhost`, so it answers `wrong-origin` on the stand-in's loopback
address before any ceremony; they run in `ci` itself and on dev.

## Relation to the existing suite under `e2e/`

The suite under `e2e/` is visual-regression testing (screenshot baselines). Its gate specs run outside the CI (the runs `visual/...` of `scripts/test-runs/runs.json`), in one pinned Playwright image, and answer the API themselves; see "Visual regression tests (Playwright)" in CONTRIBUTING.md.

This harness checks function, not appearance. Both suites exist side by side and serve different purposes.

## Never in the CI

No workflow runs this harness, neither on an event nor by hand: the CI only judges the result rows of its runs
(CONTRIBUTING.md, "CI start rule" and "Tests on demand"). The runs `e2e/...` of `scripts/test-runs/runs.json` hold the
spec files. The nightly measuring run of agent.dfx.swiss renews their rows, and
`node scripts/test-runs/start.js "e2e/<name>"` runs one and enters its row. Without a row, for a spec file while you
work on it:

```
npm run e2e:stack -- specs/buy-payment-chain.spec.ts specs/sell-payment-chain.spec.ts
```

After whole spec files `scripts/tests.sh` runs the route gate of these files against the navigations it recorded
(`E2E_ROUTES_OF`), so all runs of the list together check every claimed route.

## Relationship with the other repositories

The harness and the specs live here. The three backends come in as checkouts or images
(`E2E_API_REPO` / `E2E_API_IMAGE`, `E2E_WALLET_API_REPO` / `E2E_WALLET_API_IMAGE`, `E2E_FRONT_API_REPO` /
`E2E_FRONT_API_IMAGE`). The other three repositories hold no copy of it, and no repository has a workflow for it.

## Troubleshooting

**Spec changes not picked up**

`up.sh` rebuilds the `tests` image on every stack start. Compose never rebuilds an existing
image on its own, and the image `COPY`s specs at build time with no bind mounts — so without
that step a reused Compose project (including one that starts the stack with `up.sh`
and runs tests from a separate shell) silently keeps the old specs. `npm run e2e:stack` /
`e2e:stack:up` go through `up.sh`, so they are covered. If you start tests by hand with
`docker compose ... run --rm tests` and skip `up.sh`, rebuild explicitly first:

```bash
docker compose -p <project> -f e2e-stack/compose.yml -f e2e-stack/compose.tests.yml build tests
```

Otherwise the **old** spec content runs silently.

**frontend-widget image not rebuilt**

`frontend-widget` is declared only in `compose.tests.yml`, as a dependency of `tests` — Compose
builds a _missing_ image automatically but never rebuilds an _existing_ one on its own. `up.sh`
therefore rebuilds it explicitly, right after the `frontend` image, once per stack lifetime. If
you bring the stack up some other way and then change `src/index-widget.tsx` or any file it
imports, the widget-affecting code changes but the image does not: `widget.spec.ts` keeps
testing the old bundle and stays green for a reason that has nothing to do with the current
code. Rebuild explicitly if you suspect this:

```bash
docker compose -p <project> -f e2e-stack/compose.yml -f e2e-stack/compose.tests.yml build frontend-widget
```

**Logs**

```bash
docker compose -p dfx-e2e-stack logs api
docker compose -p dfx-e2e-stack logs frontend
docker compose -p dfx-e2e-stack logs
```

**Traces, screenshots, videos, HTML report**

Playwright writes artifacts inside the `tests` container to `/work/test-results` and `/work/playwright-report`. Those paths are backed by named Docker volumes (`e2e-test-results`, `e2e-playwright-report` in `compose.tests.yml`). Bind mounts are not used and are not supported in the environments this harness must run in.

`scripts/tests.sh` (called by `run.sh`) starts tests with `compose run --rm tests`, so the container is already gone when you want to copy artifacts. Read the named volumes instead (they outlive the `--rm` container). Do this **before** teardown: `down.sh` / the EXIT trap in `run.sh` run `docker compose down -v` and remove the volumes. The next run on the same stack empties them as well (`scripts/reset.sh`).

Volume names include the Compose project prefix (`<project>_<name>`; default project `dfx-e2e-stack`). Confirm with `docker volume ls | grep e2e-` if unsure.

```bash
project=dfx-e2e-stack   # or $E2E_PROJECT, if overridden
docker run --rm -v "${project}_e2e-test-results:/vol" -v "$(pwd)/test-results:/dest" alpine cp -a /vol/. /dest/
docker run --rm -v "${project}_e2e-playwright-report:/vol" -v "$(pwd)/playwright-report:/dest" alpine cp -a /vol/. /dest/
```

**Stack does not become healthy**

1. Confirm Docker is running and Compose v2 is available (`docker compose version`).
2. Confirm the API source is reachable: either `E2E_API_REPO` points at a valid checkout, or `E2E_API_IMAGE` is set.
3. Inspect service health and recent logs (commands above). Look for failed migrations, a port conflict on `E2E_PORT_API` / `E2E_PORT_FRONTEND`, or an image build error.
4. Tear down and retry from a clean state: `npm run e2e:stack:down`, then `npm run e2e:stack:up` (or `npm run e2e:stack`).

## Cleanup

```bash
npm run e2e:stack:down
```

This runs `docker compose down -v --remove-orphans` for the `dfx-e2e-stack` project and is safe to run even if nothing is up.
