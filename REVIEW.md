# Review

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. The checks below reject the pull
request. The other guidelines in that file stay in force.

## Wallet client rule

The passkey wallet talks to wallet-api only, as defined under
[Wallet client rule](CONTRIBUTING.md#wallet-client-rule). Any deviation is a defect. Reject a pull request in which
wallet code calls another service directly (Esplora, mempool.space, CoinGecko, an RPC node, a third-party SDK with
its own connections, another DFX API client or hook, or its own `fetch`, `WebSocket`, or socket), or whose `WalletApi`
leaves `<api>/v1/wallet/`. Reject wallet code that takes data through an app context or hook that wraps the DFX API;
`src/__tests__/passkey-wallet-api-only.test.ts` must stay green, and its list of allowed imports only grows with a
reason that the module reads no wallet data from the DFX API. The only exception is the DFX login
(`passkey-dfx-account.ts`) and the existing buy and sell flows; swap, KYC, and banking are not part of it, and wallet
data (balances, history, prices, fees, the blocklist) taken from the DFX API is rejected. There is no exception for
Spark: Spark is merged and switched off by configuration; reject Spark code in the wallet that talks to other services
itself, and reject switching Spark on before it runs through wallet-api and its sync service. LNURL and
Lightning-address lookups go through wallet-api and its sync service only.

## Where the logic lives

Wallet logic belongs in DFXswiss/wallet-api, as defined under
[Where the logic lives](CONTRIBUTING.md#where-the-logic-lives). Reject a pull request that prepares Bitcoin or EVM
balances, prices, fees, input selection, destination checks, history, or an unsigned payment in this repository, or
that submits that payment from here. Reject a pull request that moves the seed or the private key off the device.
The app's own buy, sell, swap, KYC, and banking screens stay on the DFX API; this rule does not move that work, and it
does not widen the wallet's exception above. Spark stays off by configuration until it is rule-conforming; see the
wallet client rule above.
