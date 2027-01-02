# Hardware wallets in the wallet

Ledger, Trezor and BitBox02 accounts sit beside the DFX Web Wallet under `/wallet/hardware`. The feature switch
`hardwareWallets` turns it on (its value per environment is in `src/config/features/`). While it is off
the route answers 404 like an unknown path, the wallet settings show no entry, and no device SDK and no wallet-api call
is loaded. The 2-of-3 multisig wallets of the user's own keys are in `docs/multisig-wallets.md`.

## What the device does and what wallet-api does

- The device keeps its keys. The app reads only the public account key (account xpub with its master fingerprint and
  path) and asks the device to show an address or to sign a payment. No seed and no private key reaches the app.
- wallet-api stores the account as an xpub wallet (`POST wallet/wallets/xpub` of wallet-api#93, origin included),
  derives and watches its addresses and answers the account list (`GET wallet/wallets`). The app shows what it answers.
- Receive shows the address wallet-api derived and lets the customer compare it with the address the device shows
  (`showAddress`, which also compares it with the address the account derives). A different address is reported as
  "Do not use this address".
- Planned, not part of this page yet: sending from the device account, through the prepared payment of wallet-api with
  BIP-32 derivations (wallet-api#95) and the signer-based `BitcoinSend` of `@dfx.swiss/wallet` with a signer of
  `@dfx.swiss/wallet/hardware` (wallet-api prepares, the device signs, wallet-api submits), and later buy and sell from
  it within the wallet's DFX API exception. The page today adds an account and checks its receive address; it signs
  nothing. `docs/own-key-wallets.md` specifies sending and the receive address after the first one.

## Modules

| Module                                                 | What it does                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `src/hardware/platform-support.ts`                     | Which device this browser can reach, over which transport, and why not                              |
| `src/hardware/device-transport.ts`                     | Picks the signer of a device and transport, lets it open the device, maps its errors, closes it     |
| `src/hardware/hardware-signer.ts`                      | The signer type of `@dfx.swiss/wallet/hardware` and the check that only a public account key leaves |
| `src/components/home/wallet/passkey-hardware-api.ts`   | The wallet management calls of wallet-api (`getWallets`, `createXpubWallet`), from `useWalletApi`   |
| `src/components/home/wallet/passkey-hardware-page.tsx` | The page: device selection, the guide of the chosen device, accounts, receive with the device check |
| `src/components/home/wallet/passkey-wallet-choice.tsx` | One row of the wallet selection, shared with the login screen's wallet choices                      |

The page starts with the device selection, in the design of the wallet selection of the login screen (the rows of
`passkey-wallet-choice.tsx` with the logos of `public/images/wallets/`). A chosen device opens its guide: the steps of
that device in the words of the connect screens (`connect-ledger.tsx`, `connect-trezor.tsx`, `connect-bitbox.tsx`), the
BitBox02 pairing steps while the device shows its code, the connect button, the errors and, after the connect, the
account of the device with the check of its address. Back returns from the guide to the selection; a new session starts
at the selection again. The guide shows no product photo: the photos of the connect screens are on `dfx.swiss`, and the
wallet client rule lets a wallet file load images only from the app itself.

The device transport module is not wallet code. The wallet client rule allows the wallet files exactly its named
exports, and `src/__tests__/passkey-wallet-api-only.test.ts` checks that the module loads only the hardware signers of
`@dfx.swiss/wallet` (`@dfx.swiss/wallet/hardware` and its subpaths `ledger`, `ledger-ble`, `trezor`, `bitbox02`) and
its own files and uses no network global. The signers load their device SDK themselves (`@ledgerhq/hw-transport-*` with
`ledger-bitcoin`, `@trezor/connect-web`, `@bitboxswiss/bitbox-api`), each only when its device is chosen.

`BitBox02Signer` runs on `@bitboxswiss/bitbox-api` 0.4.0 since `@dfx.swiss/wallet` `2.0.0-beta.25`. It closes the device
also while a request waits there, which `bitbox-api` 0.13.0 could not (`docs/own-key-wallets.md`, proof 11 of section
8.2), and refuses a firmware below 9.29.0; the page then asks to update it. The BitBox02 sign-in of the main app stays on
`bitbox-api`. Both keep the pairing in the same `localStorage` entry (`bitbox02Config`), so a paired device stays paired.
The page disconnects a device it has connected; a connect that still runs when the page is left inside the app keeps the
device until its waiting request is answered, and the page closes it then. A page load frees it at once.
`package.json` overrides the `bitcoinjs-lib` 7.0.1 below `@bitboxswiss/bitbox-api` with the version of the app
(GHSA-8vv3-6qpc-gpw6).

## Device and platform

| Platform                                                | Ledger                             | Trezor                | BitBox02                     |
| ------------------------------------------------------- | ---------------------------------- | --------------------- | ---------------------------- |
| Chrome, Edge, Brave, Opera on desktop                   | USB (WebHID)                       | USB (WebUSB, Connect) | USB (WebHID, pairing)        |
| Chrome on Android                                       | not offered (Bluetooth, see below) | USB (WebUSB, Connect) | not possible from a web page |
| Firefox (every platform)                                | not possible                       | not possible          | not possible                 |
| Safari on macOS                                         | not possible                       | not possible          | not possible                 |
| iPhone and iPad (every browser, also the installed PWA) | not possible                       | not possible          | not possible                 |

Reasons: a web page reaches a device only through WebHID, WebUSB or Web Bluetooth. Firefox and Safari implement none
of them; on iOS every browser is WebKit and has none either, also as an installed app. Chrome on Android has WebUSB and
Web Bluetooth but no WebHID: a Ledger connects there only over Bluetooth (a Nano S and Nano S Plus have none), and a
BitBox02 only through the BitBoxApp. Trezor Connect 10 runs every call in Trezor Suite: the desktop app when it runs,
otherwise Suite Web in a popup, which reaches the device over WebUSB; the page offers a Trezor only where WebUSB
exists. When the browser refuses the local network access to Suite desktop, the signer starts again with Suite Web.

The app's Permissions-Policy switches Web Bluetooth off for every page (`bluetooth=()` in `public/_headers`), and
Chrome on Android still has `navigator.bluetooth` then, so a Bluetooth connect would always fail. The page offers
Bluetooth only where the page's own policy allows it (`document.permissionsPolicy`, or Chrome's
`document.featurePolicy`), so a Ledger on Android shows the Android reason today. Offering it needs `bluetooth=(self)`
for the wallet pages in `public/_headers`, a change of the app's security headers that is not made yet.

Where a device cannot connect, the selection marks it as not available in this browser, and its guide shows the reason
instead of the steps and the button (`UNSUPPORTED_TEXT`).

## Findings and recommendation

- **Trezor Connect is a named exception of the wallet client rule** (CONTRIBUTING.md, "Wallet client rule"), only in
  `src/hardware/`. `@trezor/connect-web` 10 runs every call in Trezor Suite (the desktop app, or Suite Web in a
  popup), which talks to the device, and makes its own backend calls for the device flow. The wallet files may not load it, and wallet data still comes
  only from wallet-api. The Trezor signer hands Connect every previous transaction of a payment (`refTxs`) from the
  prepared PSBT, so Connect fetches no wallet data to sign; wallet-api#95 puts them into the prepared payment.
- **No device on iOS.** iPhone and iPad cannot reach any of these devices from a browser or a PWA. The recommendation
  for later is **air-gapped signing by QR** (BC-UR / PSBT QR, as Keystone, Passport, Jade and SeedSigner do): the
  wallet shows the unsigned payment as an animated QR code, the device scans it and shows the signed payment as a QR
  code, which the camera of the phone reads. It needs no USB, no Bluetooth and no third-party service, and wallet-api
  already prepares the PSBT.

## Dependencies

- DFXswiss/packages#312 (merged): `@dfx.swiss/wallet/hardware`, released in `1.0.0-beta.9`; the app pins
  `2.0.0-beta.48`, which also has the device unlock of the password wallet (DFXswiss/packages#315). Its
  signers (`LedgerSigner`, `LedgerBleSigner`, `TrezorSigner`, `BitBox02Signer`) open the device themselves (`connect`,
  `showAddress`, `signPsbt(psbt, context)`, `disconnect`).
- DFXswiss/packages#310 (merged): `getWallets` and `createXpubWallet` of `useWalletApi`, released in `@dfx.swiss/react`
  `1.12.0-beta.5`. DFXswiss/packages#322 (merged): `getWallets` sends the filter by `kind` and `blockchain`, released in
  `@dfx.swiss/react` `1.12.0-beta.10` with `@dfx.swiss/core` `1.0.0-beta.8`; the app pins later versions that keep
  them (`@dfx.swiss/react` `2.0.0-beta.65`, `@dfx.swiss/core` `2.0.0-beta.65`); the page asks for the
  `xpub` wallets of the open network and shows them as wallet-api answers. wallet-api answers them while its switch
  `walletManagement` is on; while it is off it refuses them with 403 `WalletFeatureDisabled` and the page says that the
  accounts could not be loaded.
- wallet-api#93 (merged): xpub wallets. It stores them watch-only (`readOnlyReason: WatchOnly`); spending needs the
  prepare of a device account (`docs/own-key-wallets.md`, API-4 and API-6).
- wallet-api#117 (merged): `POST wallet/wallets/xpub` answers the existing `xpub` wallet (200, with its `id`) for an
  account key the account holds as one with the same descriptor, so a device registered before connects again and its
  address check works. 409 `DescriptorRegisteredInAccount` stays for the key held in another form (the DFX Web Wallet,
  an imported seed, an `xpub` wallet with another descriptor); the page shows it as "This account is already in your
  wallet." and closes the device. The app looks nothing up itself.
- wallet-api#95 (merged): prepared payments with BIP-32 derivations (`bip32Derivation: true`), which a device can
  sign, for the addresses of a descriptor registered with `POST descriptor`. The coins of an `xpub` wallet, which is
  what this page registers, answer 422 `DerivationUnknown`.
- The full-stack harness runs wallet-api (app#1788). `e2e-stack/specs/hardware-wallet.spec.ts` runs the page of an
  open wallet there and, while the harness's wallet-api has `walletManagement` off, sees the load error. Its Trezor cases connect through a stand-in of Trezor Suite
  (`e2e-stack/specs/fixtures/trezor-suite.ts`): the page sends wallet-api the account key of the Trezor
  (`POST wallet/wallets/xpub`) and shows its refusal, and without Suite desktop it shows the refused Suite Web
  handshake. Its case for a registered device account is pending (`test.fixme`) until it runs on a stack of the
  harness whose wallet-api has `walletManagement` on, and its case for paying from it until then and until wallet-api
  prepares the coins of an `xpub` wallet (`docs/own-key-wallets.md`, API-6); a Ledger also needs a device emulator
  in the harness. Its BitBox02 case connects a firmware simulator of the maker and checks the account key the page sends
  (`docs/test-architecture.md`, "The BitBox02 full-stack cases run the maker's firmware simulators"); another connects one
  with a firmware below 9.29.0 and checks that the page asks for the update and sends no account key; a third leaves by
  a page load while a request waits at the device, connects the same device again and checks the account key sent then.
- `@bitboxswiss/bitbox-api` 0.4.0, which the signer of the BitBox02 uses, pins `bitcoinjs-lib` 7.0.1, which has the
  advisory GHSA-8vv3-6qpc-gpw6. npm ignores the `overrides` of a dependency, so the app's own `package.json` lifts it to
  the version the app uses itself.

## Required API work

- wallet-api names the receive address of an xpub wallet (the first index after the highest used one,
  `docs/own-key-wallets.md`, RCV-1 and API-2) instead of the app showing index 0.
- wallet-api marks a device account as spendable by its device (not `WatchOnly`) and prepares its payments with the
  BIP-32 derivations and, for Trezor, the previous transactions.
