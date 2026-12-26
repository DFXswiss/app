---
name: synpress-e2e
description: Run or debug the MetaMask end-to-end tests under e2e/synpress (a real MetaMask extension driven by Playwright). Use for the one-time pinned Chrome and MetaMask setup, the headed and serial run constraints, the wallet seeds, and the choice of the right spec and config.
---

# MetaMask end-to-end tests

The specs under `e2e/synpress/` drive a real MetaMask extension through Playwright. They run by hand
only, never in CI. The Synpress packages are gone: `e2e/synpress/metamask-driver.ts` replaces them, and
only the directory and script names still carry the old name.

## One-time setup

```
npm run synpress:setup
```

This installs Chrome 126.0.6478.0 into `chrome/` and unpacks MetaMask 11.9.1 into
`.cache-synpress/metamask-chrome-11.9.1`. Both versions are pinned on purpose: MetaMask 11.9.1 is a
Manifest V2 extension, and Chrome 126 is the last Chrome the driver supports for it.

Copy `.env.sample` to `.env` and set `TEST_SEED`. Never use a seed that holds real funds, and never
commit `.env`.

## Choose what to run

| Goal                                                                                       | Command                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prove the driver itself (local anvil chain, no app)                                        | `npm run test:e2e:metamask-driver`                                                                                                                    |
| Check that Chrome and MetaMask start and import `TEST_SEED`, without the app (macOS arm64) | `npx playwright test --config=playwright.metamask-debug.config.ts`                                                                                    |
| Real MetaMask login against the dev API                                                    | `REACT_APP_API_URL=https://dev.api.dfx.swiss npx playwright test --config=playwright.synpress.config.ts e2e/synpress/login-redirect-metamask.spec.ts` |
| One other spec of the suite                                                                | `npx playwright test --config=playwright.synpress.config.ts e2e/synpress/<spec>`                                                                      |
| Every spec of the suite                                                                    | `npm run test:e2e:metamask`                                                                                                                           |

Prefer one spec. The whole suite includes the Sepolia sell specs, which can send real testnet
transactions from the `TEST_SEED` wallets and need them funded.

## Constraints

- **Headed:** the extension does not load in a headless Chrome. On Linux, run under `xvfb-run`.
- **Serial:** the configs use one worker, because the tests share wallet state and ports.
- **API:** `playwright.synpress.config.ts` starts the app with `npm start` on `http://localhost:3001`
  and reuses a server that already runs there. The app talks to `REACT_APP_API_URL`; never point it at
  the production API.
- **Platform:** some specs work on macOS arm64 only. `reference.md` in this folder lists them, with the
  seeds, the prerequisites of each spec and the fixtures.
