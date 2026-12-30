# Wallet login regression suite (#2225)

The browser wallet login of `walletLoginResilience` and `walletLoginMetrics` (#2188, #2218) was tested by hand with
real Rabby and MetaMask in #2225. Four findings of that test were not caught by any automated test. This suite repeats
them, and the behaviour around them, on every run, as a regression signal: it shows whether the app still behaves as
#2225 found, and keeps a finding from coming back unnoticed. It does not prove a fix; that is the real test of the fixed
function in the full-stack harness.

It is a regression suite with doubles, not the real test of the login. The real test of a website function is the
full-stack harness (`e2e-stack/`, CONTRIBUTING.md "Real tests"); the limits of this suite are in the reality
declaration of `docs/test-architecture.md`.

## Layers

| Layer                     | Where                                                               | Runs                                                                    | State on develop                                |
| ------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| Discovery controls (Jest) | `src/util/wallet-login/__tests__/injected-wallets-identity.test.ts` | PR CI, `Build and test` (light checks; in its scope or the whole suite) | pass                                            |
| Browser controls          | `e2e/wallet-login/*.spec.ts` without `@strict`, project `controls`  | by hand: `scripts/wallet-login-regression/run.sh controls`              | pass, the fixed findings of #2225 included      |
| Browser strict cases      | `e2e/wallet-login/*.spec.ts` with `@strict`, project `strict`       | by hand: `scripts/wallet-login-regression/run.sh strict`                | none: every finding of #2225 below is fixed     |
| Real extensions (opt-in)  | `e2e/wallet-login/real-extensions.spec.ts`, project `extensions`    | by hand: `scripts/wallet-login-regression/run.sh extensions`            | pass, the cases `#2225-F1a` and `#2225-F1b` too |

The browser layers are no part of PR CI, of the visual runs or of the full-stack runs: like every heavy test run they
run outside the CI and start as the [A38 method](https://github.com/DFXswiss/agent/blob/develop/docs/a38.md#start-and-budget-of-the-checks) says. They are not in the Playwright project `local` either
(`playwright.config.ts`), because the strict cases fail on purpose until the product is fixed.

## What runs, and what is a double

- **Real:** the app (its dev server with the tests' switch set `src/config/features/test.json`, where
  `walletLoginResilience` and `walletLoginMetrics` are on), its router, its session handling, the remount and
  navigation after the sign-in, and Chromium.
- **Double of the DFX API** (`ApiDouble`, `e2e/wallet-login/fixtures.ts`): answers every `/v1/` and `/v2/` request in
  the test process, also after a reload and after the app navigated. It issues a single-use challenge per
  `GET /v1/auth/signMessage` and accepts `POST /v1/auth` only with the fake signature over the newest one. It records
  every request and every metrics record. The app's API address is the closed port `127.0.0.1:9`, and every other host
  is blocked by the browser proxy, so a run sends nothing to a real service.
- **Double of the browser wallets** (`WalletDouble`): every wallet request goes to the test process, so a request can
  stay open across a reload, as it does in an extension. The signature is a hash of the signed text, never made with a
  key. The in-page shapes follow what the real extensions inject (measured with Rabby 0.94.20 and MetaMask 13.61.0, and
  checked by the opt-in layer): Rabby announces its own provider and puts another object with the same flags on
  `window.ethereum`; MetaMask announces `window.ethereum` itself. Like MetaMask, the double refuses a second account
  request with `-32002` while the first is open, and queues a second signature request next to the first.

## Findings of #2225 and their fix

The five cases below were strict cases: each failed on develop with its own diagnostic until the finding was fixed
(pull request #2264, behind `walletLoginResilience`). They are controls now, keep their `#2225-F…` id in the title and
guard the fix. The project `strict` is kept for the next finding and holds no case today.

| Case                                                | Finding of #2225                                                                              | Fix                                                                                                                                                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#2225-F1a` Rabby alone shows no picker             | Test 1: "Rabby Wallet" and "Rabby" for one wallet                                             | `discoverInjectedWallets` drops a legacy provider whose vendor flags name the family of an announced wallet; `isMetaMask` alone and unknown wallets are never merged                                                                    |
| `#2225-F1b` Rabby and MetaMask: each listed once    | Test 3: a third entry "Rabby"                                                                 | the same                                                                                                                                                                                                                                |
| `#2225-F2` no second signature request after reload | Test 6B: after a reload the wallet holds two signature requests                               | the screen notes in sessionStorage which wallet holds an open signature request of this page load; after a reload it names that request (`Signature request still open`) and sends a new one only after Continue                        |
| `#2225-F3` one login, one record (four timings)     | Login metrics: a successful login is `cancelled` at `session` plus a `success` at `chainRead` | `home.screen.tsx` keeps the browser wallet screen mounted while the user loads, so its attempt ends as `success` at `session` and the login does not start over                                                                         |
| `#2225-F4` blocked API is not "offline" (two steps) | API blocked: "You are offline" while the browser is online                                    | a DFX request that reached no server while the browser is online is `unreachable`: "DFX cannot be reached right now. Please try again in a moment."; its metrics record is an `api` failure without code, the outcome front-api accepts |

Cause of F3, measured before the fix: after the sign-in `wallet.context.tsx` reloads the user, `home.screen.tsx` showed
its spinner while the user loaded (`isUserLoading && !loginSuccessful`) and unmounted the login screen, whose clean-up
counted the running attempt as cancelled; the screen mounted again, found the session and counted a short second
attempt as the success. F2 cannot be fixed inside the wallet (a signature request of a page that was reloaded is not
visible to the new page, and a wallet queues a second one next to it); the reloaded page therefore asks first.

The F2 fix decides per wallet: Continue forgets only the notes of the wallet it names and goes on with exactly that
wallet, so another wallet's open request is still named after a change of wallet. A note matches its wallet also when
the reload finds it the other way (by its EIP-6963 rdns before, the legacy way after, or the reverse) within the same
known wallet family; two rdns and wallets of no known family stay apart. Continue removes such a note only where the
wallet list itself merges the two forms: a legacy provider that only sets `isMetaMask` keeps its note after Continue for
the announced MetaMask, and the reverse. The same notice, with its own text, names a
request of this page load that the screen stopped waiting for (Cancel, Change wallet, a closed screen). Try again after
a signature timeout counts as the visitor's word that the request was confirmed or rejected, as that timeout text asks.

## Controls

Each control passes on develop. A failing control is a regression of the login or a fault of the harness, never a
known finding:

- discovery: MetaMask alone signs in without a picker; a wallet listed in `window.ethereum.providers` and announced is
  listed once; two announced wallets with the same flags stay two; an announced wallet next to a legacy-only one are
  two; no wallet is asked before the choice, and only the chosen one afterwards;
- signature after reload: the answer to the request of the earlier page load signs nothing in, and a new login names
  the earlier request and signs in once after Continue; Back on that notice sends nothing, and the notice comes again;
  with requests of the earlier page load open in two wallets, Continue for one sends nothing to the other, and after a
  change of wallet the other one's request is still named;
- signature this page stopped waiting for: after Cancel during the signature, choosing the wallet again names the open
  request and sends nothing until Continue, then signs in once;
- signature not authorized (`4100`, MetaMask 13.61 on a network it has just added for the site, which it grants
  without the site's account): the screen explains it instead of the wallet's raw text, sends nothing again on its
  own, and «Connect MetaMask again» confirms the account with `wallet_requestPermissions` and signs in once; a rejected
  confirmation goes back without a signature;
- account request still open (`-32002`): the second connect shows the pending-request hint, the wallet holds one
  request, Try again signs in;
- metrics: a rejected signature is one `rejected` record at `signing`; Cancel during the signature is one `cancelled`
  record and its late answer signs nothing in; a blocked metrics request does not stop the login; every record holds
  only the allowlisted fields and no address, signature, token or user agent, and is sent without authorization;
- API blocked: after a block before or after the signature, Try again signs in once the API answers; a browser that is
  really offline is told so and signs in once online again.

## Commands

On a fresh Ubuntu 24.04 work VM of agent.dfx.swiss (arm64). `run.sh` declares its size in its first lines
(`# agent-resources: cpus=8 memory=16GiB`), so a work VM command that runs the script directly gets a VM of 8 cores and
16 GiB:

```sh
# as the command of workvm_exec, with the checkout under /workspace
bash repos/dfxswiss/app/scripts/wallet-login-regression/run.sh
```

The size matters: the app's dev server alone reaches about 5.5 GiB of resident memory while it compiles, next to
Chromium, which is more than a VM of 8 GiB holds; on 8 cores and 16 GiB the guest keeps at least 10 GiB available
through a whole run. Run the script directly as above, so its `agent-resources` line sizes the VM; a command that
does not run the script (for example one that only names `npx playwright test`) gets no declaration from it.

```sh
npm ci
scripts/wallet-login-regression/run.sh check      # prerequisites only
scripts/wallet-login-regression/run.sh            # controls and strict in one run of the app
scripts/wallet-login-regression/run.sh controls   # must pass
scripts/wallet-login-regression/run.sh strict     # open findings (none today: exits 1, no case found)
```

The opt-in check with the real extensions:

```sh
eval "$(scripts/wallet-login-regression/fetch-extensions.sh)"   # pinned builds, SHA-256 verified
scripts/wallet-login-regression/run.sh extensions
```

`fetch-extensions.sh` prints nothing on stdout but two `export` lines whose values are shell-quoted (`printf %q`), so the
`eval` sets exactly those two variables whatever the target directory's path holds. Without `eval`, export the two
directories by hand.

What the extension cases do around the extensions, as measured with the pinned builds: they wait until each
extension's background runs, and open the login page again until the extensions injected into it (a fresh Rabby
injects only into pages opened after its first-run tab). Every host but this machine fails to resolve
(`--host-resolver-rules`), also for the extensions' own requests. With Rabby and MetaMask together the page receives
uncaught rejections (`[object Object]`); the error overlay of the dev server would lay itself over the page and take
every click, so these cases hide that overlay (an element of `npm start` only) and keep each page error as an
annotation of the case.

An operator may point `WALLET_LOGIN_RABBY_EXTENSION` and `WALLET_LOGIN_METAMASK_EXTENSION` at other unpacked builds
instead; the spec checks that each directory is the named extension and records its version in the report. Every case
starts a fresh temporary profile and deletes it afterwards. No wallet is created or imported and no request is
approved; never point the suite at a personal browser profile.

`run.sh` never downloads a browser. It uses `WALLET_LOGIN_CHROMIUM`, else Playwright's own Chromium of this
Playwright version, else the newest Chromium in `$PLAYWRIGHT_BROWSERS_PATH` or `~/.cache/ms-playwright` (on the work
VM the preinstalled Chrome for Testing), else `chromium` or `google-chrome` on `PATH`. The extensions load in the new
headless mode; `WALLET_LOGIN_HEADED=1` runs headed, under `xvfb-run` when there is no display.

Exit codes of `run.sh`:

- `0`: every selected case passed, the run had no error, and Playwright ended with `0`.
- `2`: the known findings and nothing else. Every failed case is tagged `@strict #2225-F…`, failed (not timed out,
  interrupted or skipped) and carries the diagnostic `#2225-F…:` of the id its own title names on the first line of its
  error (the line of the failed assertion's own message; Playwright appends the code frame below it); the run had no other
  error; and Playwright ended with `1`, its code for failed cases.
- `1`: everything else, also when it looks like a finding: a failed control or extension fact; a skipped, timed out,
  interrupted or flaky case; a strict case that failed with another message (for example `ERR_CONNECTION_REFUSED` after
  the app's server went away) or with another finding's diagnostic; a global error of the run (a web server that did
  not start); a missing, empty or unreadable report or one without cases; any other exit of Playwright.
- `3`: a prerequisite is missing (the message names it: Node.js, `npm ci`, the browser, a port in use, `xvfb-run`, the
  extension directories). `64`: wrong usage. `fetch-extensions.sh` exits `4` on a checksum mismatch.

`scripts/wallet-login-regression/summary.mjs` decides the verdict from the report. Its tests feed it fake reports, one
for each of these cases, and run in a second without a browser:

```sh
node --test --experimental-test-coverage --test-coverage-lines=100 --test-coverage-branches=100 \
  --test-coverage-functions=100 --test-coverage-include='scripts/wallet-login-regression/summary.mjs' \
  scripts/wallet-login-regression/summary.test.mjs
```

PR CI does not run them yet: its Node tests are listed one by one in `.github/workflows/pr.yml`, and a change of a
workflow needs a person's review (CONTRIBUTING.md, "The gate"); adding this line there is a decision for a person.

## Artefacts

`e2e/wallet-login/test-results/` (or `WALLET_LOGIN_RESULTS`), ignored by git: `report.json` (Playwright's JSON
report, which the summary reads), and for each failed case its screenshot and its error context (the page's
accessibility snapshot). `WALLET_LOGIN_TRACE=1` adds a Playwright trace of each failed case; it is off by default
because writing it did not finish on the arm64 work VM and held the run. A trace holds the requests of the doubles
only: the fake signatures and the unsigned test token of the API double, no secret.
The summary prints titles and the first line of each failure, never a request body.

## In a review

A pull request that fixes one of the findings needs its own real test of the fixed function in the full-stack harness
(CONTRIBUTING.md, "Real tests"); this suite replaces the DFX API and is no proof of the fix. Next to that real test, the
pull request runs `run.sh` on its head as a regression signal and names the result: the strict case of the finding no
longer fails, and every control still passes. A pull request that changes the browser wallet login, the discovery,
the metrics or the home screen's loading states runs `run.sh controls` and, where the real extensions matter,
`run.sh extensions`. Once a strict case passes on develop it stays as a regression case; once all pass, the projects
`controls` and `strict` may be merged into one.
