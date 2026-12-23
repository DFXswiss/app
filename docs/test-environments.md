# Test environments: ci, dev, stg, prd

The full-stack tests under `e2e-stack/` can run in four places. This document says why, which tests may run where,
how they are protected, and what is planned. The technical reference is `e2e-stack/README.md`, section "Where a test
runs: ci, dev, stg, prd".

**Exists with this change:** the file `e2e-stack/test-environments.json`, the list of allowed requests
`e2e-stack/allowed-requests.json`, the run mode `e2e-stack/playwright.environments.config.ts` with its request guard
and its log, and the three tests below. Every value for `dev`, `stg` and `prd` is `false`, so nothing runs against a
running system yet.

**Planned, not built:** the regular and automatic runs against dev and prd; stg is run by hand only (see "Planned" at
the end).

## Purpose

- The **test stack** (`ci`) shows whether the code is right: the real services with synthetic data, on every change.
- A **run against a running system** (`dev`, `stg`, `prd`) shows whether that system works right now, as a visitor
  sees it: the deployed app, the deployed API, the real network in between.

## Principle

Every test exists exactly once. `e2e-stack/test-environments.json` has one line per spec file and says for each of
the four places whether it runs there. Every value is explicit, `true` or `false`, like the feature switches:

```
"app-start.spec.ts": { "ci": true, "dev": false, "stg": false, "prd": false },
```

- `ci`: the test stack in Docker with synthetic data, run by the Full-stack E2E workflow.
- `dev`: the running development system.
- `stg`: the running staging system.
- `prd`: the running production system.

A spec file without its line, a line without its file, or a missing value stops the test run and names the line to
add or fix.

## Start values

Every spec file starts with `ci` true and `dev`, `stg` and `prd` false. Switching a test on for dev, stg or prd is one
reviewed line in `test-environments.json`, ordered by the owner.

## When a test may run on dev, stg or prd

A test may be switched on only when every answer is yes:

1. It only reads.
2. It needs no customer data and no database.
3. It triggers nothing: no mail, no payment, no compliance check, no stored change on the server.
4. It is fast and stable.

One "no" keeps it off. Registration, KYC, buys and sells stay in the test stack.

## Protection

- **Allowed requests.** `e2e-stack/allowed-requests.json` lists per environment every request a test may send
  (method, host, path, and what it reads). The lists of dev, stg and prd take reads only (`GET`, `HEAD`). Every other
  request of the browser or of the test itself is blocked before it leaves, and the run fails naming it.
- **Only the listed members.** A spec gets the browser, the page, the context and the request client behind a shield:
  it reaches only the members listed in `e2e-stack/specs/fixtures/environment.ts`, and what they return is shielded
  the same way. Playwright's internal members (those starting with `_`, which would send without the check) and the
  public members that are not listed (routing, recording, debugging protocol, a second browser and others) throw, are
  logged as blocked and fail the run. A spec file that names a member starting with `_` is refused before anything is
  sent.
- **Redirects.** The guard sends every allowed request of the browser itself and follows each redirect itself: it
  checks every hop against the list before it sends it, and stops the whole request at the first hop that is not on
  the list, which is never sent. The browser gets only the final answer, never an intermediate one (so no cookie of an
  intermediate hop either). Every hop is logged with its own times. At most 10 redirects are followed.
- **The Node side.** The run holds the Node side as well, in the runner and in every test process, before any spec
  file is loaded: a network connection, a UDP socket, a child process, a worker thread or a native binding is refused
  where it is opened, and the run fails naming it, unless the guard's own client or Playwright's own code opens it.
  Playwright's code counts only as the files below its `lib` directories as they were when the guard started (by real
  path, inode, size and modification time); a file added or changed there later is neither trusted nor loaded. This
  also stops a `fetch` or `WebSocket` a spec saved before the guard loaded.
- **A checked spec file.** Before anything is sent, every switched-on spec file and what it imports is checked: it
  loads `fixtures/environment` first; it imports only a few packages that neither write files nor load code nor reach
  the network (no `fs`, `module`, `vm`, `child_process`, `worker_threads`, `inspector` or `typescript`); and it uses no
  code the check cannot follow (`eval`, `Function`, the global object, a member whose key is not a fixed name, a
  constructor or prototype, a name starting with `_`, the reflection that lists or describes members, `require` as a
  value, the stack hooks).
- **Where this ends.** The guard and the check close the ways named above; they do not prove a spec harmless. The
  rest of the protection is the review: a spec is switched on for dev, stg or prd only by one reviewed line in
  `test-environments.json`, and the spec, its line and the lists go through a reviewed pull request with the owners
  `.github/CODEOWNERS` names.
- **No seeding.** A run on dev, stg or prd has no setup step, no database access and no test data. Loading the run
  refuses a switched-on spec file that imports, directly or through what it imports, any local module outside a fixed
  list of modules that only read (the guard, the feature switches, the route and path helpers). Database helpers,
  test-data factories, chain funding, writing API calls and every module the list does not know yet are refused; a
  module joins the list only in a reviewed change.
- **A fresh browser.** Every test starts without cookies, cache or storage, with service workers blocked.
- **The environment's own feature switches.** A run uses `src/config/features/dev.json`, `stg.json` or `prd.json`,
  and the app and API addresses that environment's app is built with.

## Log

Every run is logged completely, as JSON lines: one line for the run (environment, start, end, result, app and API
version), one per test and test step, one per console error or warning, and one per request with its method,
address, status, size and its times: connection, waiting for the first byte, download and total. Each request stands
on its own line; nothing is aggregated. A request above 100 ms is marked. A time nobody measured is `null`, never a
guess. Tokens, cookies, authorization headers and sensitive query values are removed before anything is written. A
run whose log is incomplete fails. A failed test keeps its screenshot and trace.

A run with nothing switched on says so and ends with its own exit code (3): no test ran, so it is no pass.

## The first three tests

| Test                        | What it proves                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app-start.spec.ts`         | The app starts for a visitor without a session: `/` leads to the login page with its wallet and mail choices, or to the home screen, as the environment's feature switch says. |
| `front-api-version.spec.ts` | The API answers its version page in the browser, with the commit it was built from and its start time.                                                                         |
| `price-quote.spec.ts`       | A public price quote for 100 CHF in BTC is valid and plausible: a price within a wide fixed band, and fees that fit the rate. No outside price source is used.                 |

What they do not prove: a successful login, a complete payment, KYC, and behaviour that differs in Safari (the runs
use Chromium).

The price quote cannot be switched on for dev, stg or prd as things stand: the quote request can start a background
price refresh on the API that stores the price and, rarely, sends a monitoring mail. That fails criterion 3, so it
needs an owner decision first. Until then the quote is in no list of dev, stg or prd, and the test runs in `ci` only.

## How to switch a test on

1. Check the four criteria above. One "no" ends here.
2. Write the test in its own spec file, without login, database or test data. Take `test`, `expect`,
   `runEnvironment()` and `featureSwitch()` from `e2e-stack/specs/fixtures/environment.ts`.
3. Name every request it sends in the environment's list of `e2e-stack/allowed-requests.json`.
4. Set the environment to `true` in the file's line of `e2e-stack/test-environments.json`, in a change of its own,
   ordered by the owner.
5. Run it from `e2e-stack/` with the environment named (there is no default):
   `E2E_RUN_ENVIRONMENT=stg npx playwright test -c playwright.environments.config.ts`

## Planned, not built

- A regular run every few minutes for dev and prd only. Both are checked from a separate machine, not from the
  servers they check: each by its own checker in its own virtual machine, always through the public addresses, like
  a visitor. So an outage of a checked server is noticed by the check itself.
- stg gets no regular run. `e2e-stack/test-environments.json` keeps its four places `ci`, `dev`, `stg` and `prd`; the
  values for `stg` stay `false`, and a run on stg is possible by hand only.
- A report of each run to the existing uptime monitoring, which raises the alarm when a report is missing.
- The logs stored in the existing log system, at first without alarms.
- A run after each production deployment.

Before any of this, it must be checked whether Cloudflare lets the test browser through to the running systems.
