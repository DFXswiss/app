# MetaMask end-to-end tests: reference

The files named here are the source of truth. When one of them changes, update this page in the same
pull request.

## Browser and extension

- `chromePath()` in `e2e/synpress/metamask-driver.ts` finds the installed Chrome 126 on macOS (arm64 and
  x64) and Linux x64. On another platform set `METAMASK_CHROME_PATH`.
- These files do not use `chromePath()` and hold the macOS arm64 path themselves:
  `sell-complete.spec.ts`, `sepolia-full-metamask.spec.ts`, `sepolia-real-tx.spec.ts`,
  `sepolia-sell-e2e.spec.ts`, `metamask-setup-test.spec.ts` and `setup-wallet.ts`.

## Configs

| Config                                 | Specs                         | App server                          |
| -------------------------------------- | ----------------------------- | ----------------------------------- |
| `playwright.synpress.config.ts`        | the `testMatch` list below    | `npm start`, or the one that runs   |
| `playwright.metamask-driver.config.ts` | `metamask-driver.spec.ts`     | none; needs `anvil` or `ANVIL_PATH` |
| `playwright.metamask-debug.config.ts`  | `metamask-setup-test.spec.ts` | none                                |

`playwright.synpress.config.ts` runs only the files in its `testMatch`:

| Spec                              | Needs                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `eip5792-custom.spec.ts`          | `TEST_SEED`                                                                                                                 |
| `login-redirect-metamask.spec.ts` | `TEST_SEED`, `REACT_APP_API_URL=https://dev.api.dfx.swiss`                                                                  |
| `sepolia-usdt-sell.spec.ts`       | `TEST_SEED`, funded on Sepolia                                                                                              |
| `sepolia-full-metamask.spec.ts`   | `TEST_SEED`, `TEST_EMAIL`                                                                                                   |
| `sepolia-sell-e2e.spec.ts`        | `TEST_SEED`, funded with Sepolia ETH and USDT                                                                               |
| `sell-complete.spec.ts`           | `TEST_SEED` and `TEST_SEED_2`, both funded with Sepolia ETH and USDT                                                        |
| `sepolia-real-tx.spec.ts`         | the prepared profile of `npx ts-node e2e/synpress/setup-wallet.ts`, its `TEST_SEED` wallet funded with Sepolia ETH and USDT |

`eip5792-basic.spec.ts` and `eip5792-real-metamask.spec.ts` are in no `testMatch`. MetaMask 11.9.1 has no
EIP-5792 support, so they do not reach the gasless path.

## Fixtures and wallets

- `e2e/synpress/custom-fixtures.ts` starts a fresh profile per test and imports `TEST_SEED`. It also
  holds the Sepolia network and the USDT contract.
- `e2e/synpress/fixtures.ts` uses `test/wallet-setup/basic.setup.ts` with the public Hardhat seed. Only
  `eip5792-real-metamask.spec.ts` uses it.
- The MetaMask password of every test wallet is `Tester@1234`. It protects only the local test profile.
- `setup-wallet.ts` keeps its profile in `.cache-synpress/user-data-ready`. Delete that directory to run
  the setup again.
