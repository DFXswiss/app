# Test environments: ci, dev, stg, prd

The full-stack tests under `e2e-stack/` can run in four places. This document says why, which tests may run where and
what is planned. The technical reference is `e2e-stack/README.md`, section "Where a test runs: ci, dev, stg, prd".

**Exists:** `e2e-stack/test-environments.json`, the list of allowed requests `e2e-stack/allowed-requests.json`, the
run mode `e2e-stack/playwright.environments.config.ts` with its request guard and log, and the three tests below.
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

`ci` is the test stack in Docker, run by the Full-stack E2E workflow; `dev`, `stg` and `prd` are the running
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

One "no" keeps it off. Registration, KYC, buys and sells stay in the test stack. The three exceptions are the passkey
wallet, the key pair login and the company sign-in on dev, below.

## The passkey wallet on dev

Owner decision of 2026-12-27: the live check on dev walks the sale of the DFX Web Wallet with a fresh passkey wallet,
so no person has to test it by hand. `shared/wallet-sell.spec.ts` does it.

- It breaks criteria 1 to 3 on purpose, on dev only: every run creates a new wallet at wallet-api and, with the
  wallet's sign-in, a new DFX account. It adds no bank account, asks for no offer and sends nothing; no mail, no KYC
  and no payment follows.
- The list of dev in `e2e-stack/allowed-requests.json` may therefore name writes (`WRITING_ENVIRONMENTS` in
  `e2e-stack/specs/fixtures/test-environments.ts`). Each write is an entry of its own whose reason starts with the
  test and says `a write (owner decision of 2026-12-27, dev only)`. The lists of stg and prd take reads only, as
  before, and loading the lists refuses a write there.
- A write names its exact path, never all of `/v1/wallet/*`: the dev list holds for every spec switched on for dev, so
  it allows only what this test sends. Everything else of wallet-api that writes - submitting, preparing or speeding
  up a transaction, the settings - stays blocked before it leaves. `specs/test-environments.unit.spec.ts` pins the
  whole set of writes; a new one is a decision of the owner and a change of that test.
- The test enters the sale as a customer does (Send, then "To bank") and needs the switches `walletTradePages` and
  `walletSellFlow`. Where one is off it is skipped before it creates a wallet, so a run never reports a sale it did
  not check as passed.
- The passkey comes from the fixture `virtualPasskey` of `e2e-stack/specs/fixtures/environment.ts`: a Chromium
  virtual passkey device that answers every passkey prompt by itself. The spec gets no DevTools session.
- It stays `false` for stg and prd: a run would store a wallet and an account there. On prd that is customer-like data
  on the production system, which criteria 2 and 3 forbid.
- It runs in `ci` as well. A passkey belongs to its relying party, so the test opens the wallet at
  `runEnvironment().passkeyAppUrl`: the app itself on dev, and in the test stack `http://localhost:3001`, the only
  address whose passkeys the stack's wallet-api takes (`specs/global.setup.ts` forwards it to the stack's app). The
  sale with a balance and a bank account stays in the ci-only passkey specs.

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
the catalogue: the areas (App, Buy, Sell, Swap, Payments, Account, API, WalletPartner) and their groups, in the order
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
and those lists take reads only (on dev also the writes of the passkey wallet, the key pair login and the company sign-in, above). Everything else - from the browser, the test or Node - is blocked before it leaves
and fails the run, naming it. Before anything is sent, each switched-on spec file is checked: no database, test data
or seeding, and only code the check can follow. Each test starts with a fresh browser and uses the environment's own
feature switches.

The guard protects against mistakes in an honest spec, not against a spec written to evade it; the rest is the
review, with the owners `.github/CODEOWNERS` names. How the guard works and what it checks: `e2e-stack/README.md`,
"Where a test runs: ci, dev, stg, prd".

## Log

Every run is logged as JSON lines: the run (environment, start, end, result, app and API version), each test (with its
topic, above) and step, each console error or warning, and each request on its own line with method, address, status,
size and its times (connection, first byte, download, total). A request above 100 ms is marked; a time nobody measured is `null`.
Tokens, cookies, authorization headers and sensitive query values are removed first. An incomplete log fails the run,
and so does a version that cannot be read; a test waits for its requests still running before its log is written. A
failed test keeps its screenshot; no trace is recorded (with its recording on, a page on dev stopped answering after a
navigation). A blocked error report of the app (POST /v1/log/clientError) stays blocked, and its line names what the
app reported: type, message, route and build, redacted, never the account or the stack. A run with nothing switched on says so and ends with exit code 3, no
pass.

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
and the lists of stg and prd take reads only (the list of dev names only the writes of the passkey wallet, the key
pair login and the company sign-in, above).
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
