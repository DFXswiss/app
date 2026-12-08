# Hardware wallets in the wallet

Ledger, Trezor and BitBox02 accounts sit beside the passkey wallet under `/wallet/hardware`. The feature switch
`hardwareWallets` (`src/config/features/`) turns it on: on in `dev` and `loc`, off in `stg` and `prd`. While it is off
the route answers 404 like an unknown path, the wallet settings show no entry, and no device SDK and no wallet-api call
is loaded.

## What the device does and what wallet-api does

- The device keeps its keys. The app reads only the public account key (account xpub with its master fingerprint and
  path) and asks the device to show an address or to sign a payment. No seed and no private key reaches the app.
- wallet-api stores the account as an xpub wallet (`POST wallet/wallets/xpub` of wallet-api#93, origin included),
  derives and watches its addresses and answers the account list (`GET wallet/wallets`). The app shows what it answers.
- Receive shows the address wallet-api derived and lets the customer compare it with the address the device shows
  (`displayAddress`). A different address is reported as "Do not use this address".
- Sending, and the payouts and deposits of buy, sell and swap from the device account, run through the prepared
  payment of wallet-api with BIP-32 derivations (wallet-api#95) and the signer-based `BitcoinSend` of
  `@dfx.swiss/wallet/hardware` (DFXswiss/packages#312): wallet-api prepares, the device signs, wallet-api submits.

## Modules

| Module                                                 | What it does                                                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `src/hardware/platform-support.ts`                     | Which device this browser can reach, over which transport, and why not                          |
| `src/hardware/device-transport.ts`                     | Opens and closes the device connection (WebHID, WebUSB, Web Bluetooth, BitBox02 pairing)        |
| `src/hardware/hardware-signer.ts`                      | Thin adapter to the signers of `@dfx.swiss/wallet/hardware` (API shape of packages#312)         |
| `src/components/home/wallet/passkey-hardware-api.ts`   | The wallet management calls of wallet-api (API shape of packages#310), from `useWalletApi` only |
| `src/components/home/wallet/passkey-hardware-page.tsx` | The page: devices, accounts, receive with the check on the device                               |

The device transport module is not wallet code. The wallet client rule allows the wallet files exactly its named
exports, and `src/__tests__/passkey-wallet-api-only.test.ts` checks that the module loads only the device SDKs
(`@ledgerhq/hw-transport*`, `@trezor/connect-web`, `bitbox-api`) and its own files and uses no network global.

## Device and platform

| Platform                                                | Ledger                              | Trezor                | BitBox02                     |
| ------------------------------------------------------- | ----------------------------------- | --------------------- | ---------------------------- |
| Chrome, Edge, Brave, Opera on desktop                   | USB (WebHID)                        | USB (WebUSB, Connect) | USB (WebHID, pairing)        |
| Chrome on Android                                       | Bluetooth only (Nano X, Stax, Flex) | USB (WebUSB, Connect) | not possible from a web page |
| Firefox (every platform)                                | not possible                        | not possible          | not possible                 |
| Safari on macOS                                         | not possible                        | not possible          | not possible                 |
| iPhone and iPad (every browser, also the installed PWA) | not possible                        | not possible          | not possible                 |

Reasons: a web page reaches a device only through WebHID, WebUSB or Web Bluetooth. Firefox and Safari implement none
of them; on iOS every browser is WebKit and has none either, also as an installed app. Chrome on Android has WebUSB and
Web Bluetooth but no WebHID: a Ledger connects there only over Bluetooth (a Nano S and Nano S Plus have none), and a
BitBox02 only through the BitBoxApp. Trezor Connect needs WebUSB (Trezor Bridge, its other way, is retired).

Where a device cannot connect, the page shows the reason instead of a button (`UNSUPPORTED_TEXT`).

## Findings and recommendation

- **Trezor Connect calls a service.** `@trezor/connect-web` runs its code in a popup of `connect.trezor.io`, which then
  talks to the device. When it signs a payment with segwit v0 inputs, it also fetches the previous transactions from
  Trezor's own backend unless they are handed in (`refTxs`). Both conflict with the wallet client rule (wallet data
  only from wallet-api). This is an owner decision: accept the popup as part of the device transport, and require
  wallet-api to hand the previous transactions of a prepared payment to the signer so that Trezor fetches nothing.
  Until the decision, Trezor is built like the others but named here as open.
- **No device on iOS.** iPhone and iPad cannot reach any of these devices from a browser or a PWA. The recommendation
  for later is **air-gapped signing by QR** (BC-UR / PSBT QR, as Keystone, Passport, Jade and SeedSigner do): the
  wallet shows the unsigned payment as an animated QR code, the device scans it and shows the signed payment as a QR
  code, which the camera of the phone reads. It needs no USB, no Bluetooth and no third-party service, and wallet-api
  already prepares the PSBT.

## Dependencies

- DFXswiss/packages#312 (merged): `@dfx.swiss/wallet/hardware`, published in the beta `1.0.0-beta.9`. Its signers
  (`LedgerSigner`, `TrezorSigner`, `BitBox02Signer`) open the device themselves (`connect`, `showAddress`,
  `signPsbt(psbt, context)`, `disconnect`), so moving the pin also moves `src/hardware/hardware-signer.ts` and the
  device transport to that shape. The app pins `0.2.0-beta.1`; which version it pins is an owner decision. Until then
  `hardwareSigner` answers "needs the next release" and the device is closed again.
- DFXswiss/packages#310 (merged): `getWallets` and `createXpubWallet` of `useWalletApi`, published in
  `@dfx.swiss/react` `1.12.0-beta.5` (with `@dfx.swiss/core` `1.0.0-beta`). The app pins `1.11.0`; until the pin moves
  the page says that hardware wallets are not available in this version and calls nothing.
- wallet-api#93: xpub wallets. It stores them watch-only (`readOnlyReason: WatchOnly`); spending needs wallet-api#95.
- wallet-api#95: prepared payments with BIP-32 derivations for an xpub wallet, which a device can sign.
- The full-stack harness runs wallet-api (app#1788). `e2e-stack/specs/hardware-wallet.spec.ts` runs the page of an
  open wallet there today; its cases for adding a device account and paying from it are pending (`test.fixme`) until
  wallet-api#93 and wallet-api#95 are in the wallet-api commit of `e2e-stack/wallet-api.ref`, the packages above are
  released in the versions the app pins, and the harness has a device emulator for the signer.

## Required API work

- wallet-api names the receive address of an xpub wallet (its first unused index) instead of the app showing index 0.
- `POST wallet/wallets/xpub` answers the existing wallet for an account key the account already holds, so the app does
  not have to look it up first.
- wallet-api marks a device account as spendable by its device (not `WatchOnly`) and prepares its payments with the
  BIP-32 derivations and, for Trezor, the previous transactions.
