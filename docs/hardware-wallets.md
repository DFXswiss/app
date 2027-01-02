# Hardware wallets in the wallet

Ledger, Trezor and BitBox02 accounts sit beside the DFX Web Wallet under `/wallet/hardware`. One BitBox02 is a **device
account**: it receives and sends. An account of a Ledger or a Trezor, and an account key pasted in the wallet list, is
watch-only: it shows its balance, its history and its receive address. IDs without a file (SWI, PLT, POP, RCV, API, PKG)
are items of `docs/own-key-wallets.md`, which specifies the rules the multisig wallets share with this page.
The 2-of-3 multisig wallets of the user's own keys are in `docs/multisig-wallets.md`.

## When the page offers what

The feature switch `hardwareWallets` turns the page on (its value per environment is in `src/config/features/`). While
it is off the route answers 404 like an unknown path, the wallet settings show no entry, and no device SDK and no
wallet-api call is loaded. While it is on, wallet-api decides the rest:

| wallet-api answers                                               | The page                                                                                                    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| no config yet                                                    | shows its loading state and offers nothing                                                                  |
| `walletManagement` not `true` in `features`, or no config at all | "Hardware wallets are not available for this wallet right now."; no device, no request to the wallet routes |
| `walletManagement`                                               | the device selection, the accounts, adding, the overview, receive and remove                                |
| the wallet carries `receive`                                     | the receive address that follows the payments (RCV-1 to RCV-4); without the field the address of index 0    |
| `hardwareWallets`, and the wallet carries `device`               | the proof with the BitBox02; without either no proof and no send                                            |
| the same, `device.bound` true and `wpkh` in its script types     | the send (`spendableScriptTypes`, API-4)                                                                    |

A missing field is no error, and the page sends no request to a route of the function it belongs to. Every function
follows the newest answer: what a later list or config no longer says is offered no more, also in a view that is open.
The page reads the list and the open account when it is opened, with every live update of the open session (an event of
wallet-api, `ready` after a reconnect, focus) and after an action of its own, and the list also on opening Receive; no
timer of its own asks wallet-api again (RCV-4). A read of these that fails is repeated by itself after 1, 2, 4, 8, 16
and then every 30 seconds until one succeeds (`passkey-read-again.ts`), because no other event announces again what it
missed; the data shown before stays meanwhile. The next read, a lost connection, the end of the session and leaving the
page end the repeats, and an answer is never repeated. What the load every 60 seconds of `passkey-live.ts` finds changed in the
list or the open account, the page logs as a defect of the event path. "Loading…" shows while a read runs that the user waits for: the first
one, the one of an opened Receive and the one after an action, not one that a live update starts. A list that fails shows
"Your hardware wallet accounts could not be loaded. Try again later." in the list, the overview and Receive. The page
offers no manual reload: wallet-api has no call that orders a fresh comparison of a Bitcoin account with the node, and a
control that only reads the stored state again is not allowed (point 4 of the hard rule on events, CONTRIBUTING.md);
APP-1 names what is open. Without internet the page shows "Your own-key wallets are not available offline." and no
balance, history or address; only a payment whose submit has started keeps its view (HW-4).

## A BitBox02 as a device account

The IDs are those `docs/own-key-wallets.md` refers to.

- **HW-1 Add.** Connecting the BitBox02 reads its account key and registers it as an `xpub` wallet; the page opens the
  account and asks for the proof of possession (POP-1 to POP-6): the BitBox02 shows the message and the user confirms
  it. An account whose proof failed or was given up stays watch-only. An unbound account that carries `device` offers
  "Confirm with your BitBox02" while the connected BitBox02 holds its key. An account that was used before is taken over
  with its coins: once its first scan has ended, the overview shows them and Receive shows the address after the highest
  used index. A connected device belongs to the page from the moment it opened: leaving the page, a lock, a sign-out,
  another session, a lost connection, or a page wallet-api offers no more closes it and gives up the connect that runs.
  Whatever step of the registration was waiting then goes no further: no request to the device, no proof and no binding.
  The same holds for a proof, and for the check of an address, whose account the newest list names no more, for example
  because another session removed it; its device is closed then, also when nothing is asked of it.
- **HW-2 Overview.** The page lists the accounts from the wallet list alone. Opening an account loads its account view
  (`POST /v1/wallet/bitcoin/:blockchain/account` with the wallet's id as `importId`) and shows its balance, its history
  and its outgoing payments as that view answers them; a reload of an open account asks the list and that view side by
  side. A payment with the status `prepared` was never sent, whichever session prepared it, and is not shown.
  Nor is `unresolvedPayment`, which may be a payment of another wallet of the account; an own one is among `outgoing`.
  An account whose view answers 409 `TooManyAddresses` shows no balance and the sentence of the address cap. There
  is no Cancel and no Speed up on a payment of these accounts.
- **HW-3 Receive.** RCV-1 to RCV-7: `@dfx.swiss/wallet` derives the address again and the page shows it only when it is
  the one wallet-api names. While the first scan of an account runs, the view says "This account has no address yet. Try
  again in a moment." and reads again on every event of wallet-api, on focus and when it is opened, never by itself
  (RCV-4 names what wallet-api still lacks there). "Check on BitBox02" shows it on the device, and the page compares the
  device's answer with the address it asked for. The answer for an address that was replaced meanwhile is dropped.
  While the device checks an address, and after it showed another one for it, the view hands that address to nobody:
  no code is drawn and Copy and Share are off. Only a check that matches gives it back; a check that failed or was
  given up and a view that was left do not.
- **HW-4 Send.** The form, the destination check, the fee choice and "Check the payment" are those of the DFX Web
  Wallet's own send. wallet-api prepares the payment from the coins of that account and chooses its change address. The
  send (`deviceSend` of `wallet-client.ts`, PKG-8) checks the prepared payment, runs the confirmation with the passkey or
  the password, hands the payment to the BitBox02, which shows the recipient, the amount and the fee, and submits it.
  - A lock, a sign-out or a lost connection ends the send at once, also while the BitBox02 holds the request; what the
    device answers later is dropped. The payment is released, or left to the next prepare of the account where wallet-api
    cannot be reached. The page then says that nothing was sent, until a wallet is open and online again. A payment whose
    submit had started keeps wallet-api's answer, and the page does not say that.
  - From the start of its submit until its outcome was seen, a payment keeps the send view, also without internet,
    while wallet-api offers the page no more, as the wallet's own Send keeps its page, and when the list names the
    account no more, because a user who loses the outcome may pay twice: the view then shows that the payment was sent,
    that it was refused, or "The payment may have been sent." with "Try again", which submits the same signed payment. Only the view is kept, not the device: it is closed as HW-1 says, and neither the answer nor "Try
    again" needs it.
  - A payment that is not known to be on the network is the only one its account can send. The device writes the signed
    payment down before its submit (`passkey-hardware-kept.ts`; CONTRIBUTING.md, "The device never stores wallet data",
    item 4); one that cannot be written is not submitted. Back from "The payment may have been sent." leads to the
    overview, never to the form, and Send opens on that payment again, also after a lock, in another session, in another
    tab and after a reload or a closed tab. "Try again" submits the same signed transaction, without the device. While
    the device cannot read the record, Send shows no form. The record needs IndexedDB: without it Send shows "This
    browser cannot keep a payment safely. Open your wallet in another browser to send." and prepares
    nothing. Another browser does not know the record; there wallet-api holds the coins of a payment it received.
  - Several tabs can hold the same payment. The record names the send views whose submit of it may have arrived, each by a
    random name, and a view enters itself before it submits. "Try again" of a payment that may have been sent needs the
    record: once it is gone, nothing is submitted and wallet-api is asked for the outcome, which also ends a payment it
    never received; while the device cannot read it, nothing is submitted and the payment stays as it was. A refusal that
    proves only that this view sent nothing (one that holds for now, or an end before the submit) takes this view out of
    the record. The payment is shown as refused, and the form comes back, only when this view removed the record as the
    last one in it, or never wrote it. While another view is in it, this view reads "The payment may have been sent." as
    well and offers no new payment.
  - A record that is gone, does not name this view or cannot be changed says nothing of the payment: another tab may
    have removed it because a block holds the payment. wallet-api is asked for the outcome then, and also after a final
    refusal that does not say that it never takes the payment, as every further submit would only meet it again. The
    payment was sent, or was never sent and is over; while wallet-api does not say, the view reads "The payment may have
    been sent." and follows the account.
  - A payment that stays open and whose record is gone is written back only for its outcome, before wallet-api is asked:
    Send opens on it and no other payment can be sent, and "Try again" asks for the outcome and submits nothing. While
    the device cannot write it, this tab remembers it and Send shows no form.
  - The record goes only with the end of the payment: the account shows it, or what replaced it, in a block; wallet-api
    answers a submit or the question for the outcome that it is in a block, or that it never takes the payment; no view that may have sent it is left; or
    the account is removed. That
    wallet-api took the payment or that the network has it is no end. The form comes back as soon as the network has the
    payment, and the record stays beside the next payment: when the network drops and refuses the first one later, Send
    opens on it again.
  - Every change of the record reads and writes in one transaction of the store, so what one tab removes late never takes
    the payment another tab wrote, of two payments submitted in two tabs at once one is refused, and a refusal in one tab
    and "Try again" in another come one after the other.
  - After the submit the view follows the payment in the account's outgoing payments and history: "Waiting for
    confirmation" becomes "Confirmed" once it is in a block, and a payment without an answer counts as sent once the
    account lists it. A row of another prepared payment with the same transaction counts only for what the chain shows
    (sent, in a block, replaced); that one was refused says nothing of this payment.
  - A payment the network refused, or that wallet-api gave up after a day, is not over: its transaction may have reached
    the network in an attempt whose answer was lost, and wallet-api lists it as sent again when a block shows it. The view
    reads "Payment sent, outcome open", as the wallet's own Send does, asks the user not to pay again, offers no "Try
    again" and follows it on; Done leads to the overview, and Send opens on that payment again. A submit that wallet-api
    answers with such a refusal reads "The payment may have been sent." until the account lists the payment. Where the payment never confirms, because its coins were spent otherwise,
    Send of this account stays closed in this browser: wallet-api does not say that a refused payment can confirm no
    more. Removing the account and connecting it again ends that.
  - When the newest list or config no longer lets the account send (the table above), the overview takes the place of the
    send view and says why: the sentence of `ProofRequired` for a key that is not confirmed, else "This account cannot
    send with your BitBox02 right now." That sentence goes when Send is offered again. The read before a payment counts
    like every other. A payment that is confirmed
    and not submitted yet ends, also while the BitBox02 shows it, with "This account can no longer send with your
    BitBox02. Nothing was sent."; one whose submit has started keeps the view as above, and leads to the overview. Where
    the list names the account no more, the device selection takes the place of the overview.
  - Back while the BitBox02 signs ends the send as well and disconnects the device. The next payment, or leaving the
    view, also ends one that still waits for its device.
  - When the confirmation has expired before the submit, or wallet-api refuses it, the send asks for it once more. A
    second confirmation that is declined or fails releases nothing: the page shows its sentence with "Confirm again" and
    "Cancel", and Cancel releases the payment. A payment that wallet-api has ended by then cannot be confirmed any more:
    the page prepares it again, once, and shows it for a new confirmation. A lock or a lost connection in that state drops the signed payment and
    leaves the prepared one to the next prepare of the account. So does a list or config that no longer lets the account
    send, also while the page is online: the page releases nothing then, and the coins of the payment stay reserved until
    the next prepare of the account.
  - The fee estimates, the price of a bitcoin and the display currency of the account have no event at wallet-api. The
    send reads them when it opens, again with every event of the open session (`ready` after a reconnect included) and on
    focus, as the wallet's own Send does, and the fees and the currency again before every prepare; the review shows
    wallet-api's values of the prepared payment itself. "Confirm and send" reads the fees once more, right before the
    device signs: an estimate of the chosen option that moved is shown first, and the user confirms the amounts of the
    review again or chooses the new estimate. The amounts confirmed last are the ones that are signed. Nothing asks at an
    interval. Every successful answer counts unless a later one is in already, so
    events that never rest hold none of them back, and a failed read keeps the value before. An amount typed in a
    currency keeps that currency and the price it was typed at. The chosen fee option shows the newest estimate until a
    payment is prepared, also while the BitBox02 connects, because wallet-api takes its own estimate when the request
    arrives. From the review to the outcome it shows the rate the payment itself pays, and the payment keeps its fee,
    which the review and the BitBox02 show. When the estimate of that option changes after the prepare, the review says
    so; choosing the option again prepares a new payment and leads to its review.
  - A reload before the submit loses the send; the next prepare of the account releases that payment.
- **HW-5 The device of the account.** A connected BitBox02 whose account key is not the account's reads "This BitBox02
  does not belong to this account."; it signs nothing and shows no address. Checking an address, or sending, without a
  connected BitBox02 connects it by that click.
- **HW-6 Remove.** The account is removed with the wallet list's delete. wallet-api refuses it while a payment of the
  account is prepared or queued. The coins stay where they are; adding the BitBox02 again finds them.

A BitBox02 with a firmware below 9.29.0 is refused (PLT-2). A request the page gave up may still stand on the display of
the device: where the next connection stays unanswered for five seconds, or fails, the page says to end the earlier
request on the device or to unplug it.

## What the device does and what wallet-api does

- The device keeps its keys. The app reads only the public account key (account xpub with its master fingerprint and
  path) and asks the device to show an address, to sign the message of the proof or to sign a payment. No seed and no
  private key reaches the app.
- wallet-api stores the account as an xpub wallet (`POST /v1/wallet/wallets/xpub`, origin included), derives and watches
  its addresses, names the receive address, prepares the payment and submits it. The app shows what it answers.
- An account key the wallet account holds already as the same `xpub` wallet is answered with that wallet (200), so a
  device connects again. 409 `DescriptorRegisteredInAccount` stands for a key held in another form (the DFX Web Wallet, an
  imported seed, an `xpub` wallet with another descriptor); the page shows "This account is already in your wallet."
  and closes the device.
- Two things are kept on the browser's device: the pairing with the BitBox02, and the submitted payments until a block
  holds them or it is certain that none was sent (HW-4; CONTRIBUTING.md, "The device never stores wallet data", item 4).

## Modules

| Module                                                    | What it does                                                                                                                            |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `src/hardware/platform-support.ts`                        | Which device this browser can reach, over which transport, and why not                                                                  |
| `src/hardware/device-transport.ts`                        | Picks the signer of a device and transport, lets it open the device, maps its errors, closes it                                         |
| `src/hardware/hardware-signer.ts`                         | The signer type of `@dfx.swiss/wallet/hardware`, the check that only a public account key leaves, and whether a device holds an account |
| `src/components/home/wallet/passkey-hardware-page.tsx`    | The page: device selection, the guide of the chosen device, accounts, the proof, the address check, the removal                         |
| `src/components/home/wallet/passkey-hardware-devices.ts`  | The connected devices of the open session: opening, holding one per account, giving a request up, closing                               |
| `src/components/home/wallet/passkey-hardware-api.ts`      | What the page reads from an `xpub` wallet: its receive address or the line for a missing one, and the texts                             |
| `src/components/home/wallet/passkey-hardware-account.tsx` | The overview of an account                                                                                                              |
| `src/components/home/wallet/passkey-hardware-receive.tsx` | The Receive view                                                                                                                        |
| `src/components/home/wallet/passkey-hardware-send.tsx`    | The send view, on the send form of the DFX Web Wallet                                                                                   |
| `src/components/home/wallet/passkey-hardware-payment.ts`  | The steps of a payment of a device account and what the page shows when one fails                                                       |
| `src/components/home/wallet/passkey-hardware-kept.ts`     | The signed payments the device keeps until their end is known                                                                           |
| `src/components/home/wallet/passkey-read-again.ts`        | The repeat of a failed read until one succeeds                                                                                          |
| `src/components/home/wallet/passkey-wallet-choice.tsx`    | One row of the wallet selection, shared with the login screen's wallet choices                                                          |

The page starts with the device selection, in the design of the wallet selection of the login screen (the rows of
`passkey-wallet-choice.tsx` with the logos of `public/images/wallets/`). A chosen device opens its guide: the steps of
that device in the words of the connect screens (`connect-ledger.tsx`, `connect-trezor.tsx`, `connect-bitbox.tsx`), the
BitBox02 pairing steps while the device shows its code, the connect button and the errors. The guide shows no product
photo: the photos of the connect screens are on `dfx.swiss`, and the wallet client rule lets a wallet file load images
only from the app itself.

With `walletGlassDesign` on, every view of the page stands in the frame of the wallet's own settings pages, and Send in
the one of the desk's Send: it opens on the form that takes amount and recipient together. The connect button then names
only the way ("USB"), with "Connect Ledger with USB" as its accessible name, and Back from the device selection opens
the wallet with its settings, from which the page was opened.

The device transport module is not wallet code. The wallet client rule allows the wallet files exactly its named
exports, and `src/__tests__/passkey-wallet-api-only.test.ts` checks that the module loads only the hardware signers of
`@dfx.swiss/wallet` (`@dfx.swiss/wallet/hardware` and its subpaths `ledger`, `ledger-ble`, `trezor`, `bitbox02`) and
its own files and uses no network global. The signers load their device SDK themselves (`@ledgerhq/hw-transport-*` with
`ledger-bitcoin`, `@trezor/connect-web`, `@bitboxswiss/bitbox-api`), each only when its device is chosen.

`BitBox02Signer` runs on `@bitboxswiss/bitbox-api` 0.4.0 since `@dfx.swiss/wallet` `2.0.0-beta.25`. It closes the device
also while a request waits there, which `bitbox-api` 0.13.0 could not (`docs/own-key-wallets.md`, proof 11 of section
8.2), and refuses a firmware below 9.29.0; the page then asks to update it. The BitBox02 sign-in of the main app
(`src/hooks/wallets/bitbox.hook.ts`) stays on `bitbox-api` 0.13.0, which npm marks as deprecated in favour of
`@bitboxswiss/bitbox-api`. Both keep the pairing in the same `localStorage` entry (`bitbox02Config`), so a paired device stays paired.
The page gives a device up when it is left: a page load frees the device at once.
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
  popup), which talks to the device, and makes its own backend calls for the device flow. The wallet files may not load
  it, and wallet data still comes only from wallet-api.
- **No device on iOS.** iPhone and iPad cannot reach any of these devices from a browser or a PWA. The recommendation
  for later is **air-gapped signing by QR** (BC-UR / PSBT QR, as Keystone, Passport, Jade and SeedSigner do): the
  wallet shows the unsigned payment as an animated QR code, the device scans it and shows the signed payment as a QR
  code, which the camera of the phone reads. It needs no USB, no Bluetooth and no third-party service, and wallet-api
  already prepares the PSBT.

## Dependencies

- `@dfx.swiss/wallet` `2.0.0-beta.48`, `@dfx.swiss/react` `2.0.0-beta.63` and `@dfx.swiss/core` `2.0.0-beta.63`, which
  keep the calls of DFXswiss/packages#439 (first in wallet `2.0.0-beta.25`): the signers of
  `@dfx.swiss/wallet/hardware` (`connect`, `showAddress`, `signPsbt`, `disconnect`, and `signKeyProof` of the BitBox02),
  the send of a device account in `BitcoinSend`, the receive address (`walletReceiveAddress`, `hardwareCanShowAddress`)
  and the calls of `useWalletApi`.
- `@bitboxswiss/bitbox-api` 0.4.0 pins `bitcoinjs-lib` 7.0.1, which has the advisory GHSA-8vv3-6qpc-gpw6. npm ignores the
  `overrides` of a dependency, so the app's own `package.json` lifts it to the version the app uses itself.
- wallet-api: `features` of `GET /v1/wallet/config` and the fields `receive`, `receiveMissing`, `used` and `device` of a
  wallet (API-2, API-4 and API-13). A wallet-api without them gets the page the table above names.

## Tests

`e2e-stack/specs/hardware-account.spec.ts`, `hardware-account-send.spec.ts` and `hardware-wallet.spec.ts` drive the page
against the real wallet-api; their scenarios are in `docs/passkey-wallet-scenarios.md`, section HW, and what they replace
and do not prove is in `docs/test-architecture.md`. Besides the BitBox02 that registers its account,
`hardware-wallet.spec.ts` connects one with a firmware below 9.29.0 and checks that the page asks for the update and
sends no account key, and leaves by a page load while a request waits at the device, connects the same device again and
checks the one account key sent then. Not proven yet:

- **A refusal on the BitBox02** ("You declined on the BitBox02. Nothing was signed or stored."): the published simulator
  confirms every prompt (`docs/own-key-wallets.md`, section 8.2, proof 6). The page shows the sentence, and unit tests
  prove it with a stand-in of the device; the function counts as done only with PW-HW-020 and the refusal of PW-HW-002.
- **An address wallet-api cannot read** (PW-HW-031) and **a Ledger** (PW-HW-032): the harness has neither.
