# Review

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. The checks below reject the pull
request. The other guidelines in that file stay in force.

## Wallet client rule

The passkey wallet talks to wallet-api only, as defined under
[Wallet client rule](CONTRIBUTING.md#wallet-client-rule). Any deviation is a defect. Reject a pull request in which
wallet code calls another service directly (Esplora, mempool.space, CoinGecko, an RPC node, a third-party SDK with
its own connections, another DFX API client or hook, or its own `fetch`, `WebSocket`, or socket), or whose `WalletApi`
leaves `<api>/v1/wallet/`. `src/__tests__/passkey-wallet-api-only.test.ts` must stay green. The only exception is the
DFX login for buy and sell (`passkey-dfx-account.ts`) and the existing buy and sell flows; reject wallet data
(balances, history, prices, fees, the blocklist) taken from the DFX API. There is no exception for Spark: reject Spark
code in the wallet that talks to other services itself, and reject switching Spark on before it runs through
wallet-api and its sync service.

## Where the logic lives

Wallet logic belongs in DFXswiss/wallet-api, as defined under
[Where the logic lives](CONTRIBUTING.md#where-the-logic-lives). Reject a pull request that prepares Bitcoin or EVM
balances, prices, fees, input selection, destination checks, history, or an unsigned payment in this repository, or
that submits that payment from here. Reject a pull request that moves the seed or the private key off the device.
Buy, sell, swap, KYC, and banking stay on the DFX API. This rule does not move that work. Spark stays off by
configuration until it is rule-conforming; see the wallet client rule above.
