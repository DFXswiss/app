# Own-key wallets in the DFX Web Wallet: BitBox02 and 2-of-3 multisig

Concept and specification of three ways to hold Bitcoin with own keys in the DFX Web Wallet (`/wallet`): one BitBox02,
a 2-of-3 multisig of two BitBox02 and the wallet's own key, and a 2-of-3 multisig of three BitBox02.

**Exists:** what section 2 lists; it is described in `docs/hardware-wallets.md` and in `docs/ultra-multisig.md` and
`README.md` of DFXswiss/wallet-api. **To build:** everything sections 4 to 7 specify. A part that is built moves into
the documents of the current state and leaves this one.

## 1. Scope

| Configuration | Keys                                                                       | A payment is signed by                                 |
| ------------- | -------------------------------------------------------------------------- | ------------------------------------------------------ |
| A             | one BitBox02, a single-key account (BIP-84)                                | that BitBox02                                          |
| B             | two BitBox02 and the key of the DFX Web Wallet's own seed, 2-of-3 (BIP-48) | any two: one BitBox02 and the wallet, or both BitBox02 |
| C             | three BitBox02, 2-of-3 (BIP-48)                                            | any two of the three BitBox02                          |

In all three DFX holds no key, wallet-api holds public keys only, and a payment needs no signature of DFX.

Functions of every configuration: add it or take over an existing one, see balance and history, receive on an address
that changes by itself once it is used, check an address on the BitBox02, send, and remove it from the account.

Not part of this specification:

- choosing the coins of a payment, and notes or labels of transactions and addresses;
- a payment signed over more than one session, and a partly signed payment kept as a file or QR code;
- other scripts (Taproot, P2SH-wrapped segwit), other thresholds and key counts than 2-of-3;
- multisig with a Ledger or a Trezor, and sending from a single-key account of a Ledger or a Trezor: their signing
  has no device emulator in the full-stack harness, so it has no real test (section 6.1);
- buying into and selling from these wallets through DFX;
- the two configurations of `/wallet/ultra` with the DFX co-signer, which stay as they are.

Terms: a **device account** is the single-key account of a BitBox02 (A). A **key set** is the three keys of a multisig
wallet (B, C), the **wallet key** the one of them that comes from the DFX Web Wallet's own seed (B), and the **wallet
sheet** the descriptor that holds the three public keys. A **registration** is a device account or a key set stored in
wallet-api; it is **bound** once one of its keys has proven it (4.4).

## 2. Current state

**App**

- `/wallet/hardware` (`src/components/home/wallet/passkey-hardware-page.tsx`, switch `hardwareWallets`) offers Ledger,
  Trezor and BitBox02, connects the chosen device through `src/hardware/device-transport.ts`, registers its BIP-84
  account key as an `xpub` wallet of wallet-api and lists the account's `xpub` wallets. It shows the receive address
  of index 0 and compares it with the address the device shows. It signs nothing.
- `/wallet/ultra` (`src/components/home/wallet/passkey-ultra.tsx`, switch `ultra`) explains the 2-of-3 multisig with
  the DFX co-signer, offers its two configurations and a summary. It reads no key and registers nothing.

**wallet-api** (the names in quotes are sections of its `README.md`)

- `xpub` wallets (feature `walletManagement`, README "Wallets") are watch-only: wallet-api derives their addresses,
  keeps 20 unused ones after the last used one on each chain and answers them with `chain` and `index`. It names no
  receive address.
- `POST prepare` with `bip32Derivation: true` (feature `hardwareWallets`, README "Hardware wallets") builds a payment a
  device can sign, but only from addresses of a descriptor registered with `POST descriptor`. The coins of an `xpub`
  wallet answer 422 `DerivationUnknown`.
- The routes `descriptor`, `account`, `prepare`, `combine` and `submit` below `/v1/wallet/ultra/:blockchain/` (feature
  `ultra`, `docs/ultra-multisig.md`) serve `wsh(sortedmulti(2,K1,K2,K3))` with three BIP-48 keys, up to five per
  account and blockchain. The account view lists the addresses without their index and names no receive address. A
  prepared payment takes the first unused change address without reserving it, lives ten minutes, and is freed before
  that only by `prepare/:prepareId/cancel`; the account view does not list it. A key set is bound to the first account
  that registers it, without a proof by a key, and no route removes a registration.
- The event stream (feature `liveUpdates`, README "Live events") sends `chain` to the account of a registered
  descriptor and to the accounts whose wallet holds an address when a transaction of that address is seen.

**DFX packages**

- `@dfx.swiss/core` has the five Ultra calls and the wallet list calls.
- `BitBox02Signer` of `@dfx.swiss/wallet/hardware` connects with `bitbox02ConnectAuto` of `bitbox-api`, reads the
  BIP-84 account key, and shows and signs P2WPKH only. `BitcoinSend` signs through a signer for a public-only account.
- `@dfx.swiss/wallet` derives no BIP-48 key and signs no multisig input.

**Tests**

- `e2e-stack/specs/hardware-wallet.spec.ts` drives `/wallet/hardware` with a Trezor through a stand-in of Trezor
  Suite. The harness has no BitBox02 and no Ledger, and no full-stack case signs a multisig payment.

## 3. Concept

### 3.1 Principles

1. **A key never leaves its holder.** A BitBox02 keeps its keys. The wallet key of configuration B is derived from the
   seed in the memory of the open tab and is gone when the wallet locks. wallet-api holds public keys and never signs.
2. **No key of DFX.** Any two own keys spend. A payment needs no signature, account state or identification of DFX.
3. **A standard wallet.** The wallet is the output descriptor of section 4.3 and nothing else. Every coordinator that
   reads it spends with the same keys without DFX, and a wallet of that form made elsewhere (for example in Sparrow)
   is taken over with its addresses and its coins; nothing is moved.
4. **wallet-api computes, the device checks.** Addresses, the receive index, balances, history, the coins of a
   payment, the unsigned payment, the signature checks and the submission belong to wallet-api (CONTRIBUTING.md, "Where
   the logic lives"). The app shows them and sends the user's intent. `@dfx.swiss/wallet` checks every answer that
   leads to an address on the screen or to a signature against the public keys and the user's entry.
5. **The display of the BitBox02 is the anchor.** Each BitBox02 registers the multisig account once and shows its
   keys. It shows an address on request, and before it signs it shows the recipient, the amount and the fee and
   recognises the change of the registered account.
6. **Nothing is stored on the device that runs the browser** (CONTRIBUTING.md, "The device never stores wallet data").
   The key set is in wallet-api; a signature that is not submitted yet is in the memory of the tab only.
7. **Every account kind gets the same** (CONTRIBUTING.md, "Password wallets are equal to PRF wallets"): an account of
   a passkey with PRF, of a passkey with a password and of an e-mail address with a password.

### 3.2 Parts

```text
BitBox02 --WebHID-- app: /wallet/hardware (A), /wallet/ultra (B, C)
                      |   @dfx.swiss/wallet: derives and checks, signs with the wallet key, drives the BitBox02
                      v
                    wallet-api: /v1/wallet/wallets, /v1/wallet/bitcoin, /v1/wallet/ultra   (its database only)
                      |
                      v
                    sync service -- chain
```

The wallet client rule holds unchanged: the wallet files talk to wallet-api only, and `src/hardware/` stays device
transport that reads no wallet data.

### 3.3 Security

| Case                                                  | A                                                   | B                                                             | C                   |
| ----------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------- | ------------------- |
| wallet-api answers a wrong address or a wrong payment | refused by the checks of 4.5 and 5.2                | the same                                                      | the same            |
| The app that is served is compromised                 | cannot sign; the device shows what it signs         | holds the wallet key, one of three; still needs a BitBox02    | cannot sign         |
| One key is lost                                       | the device backup restores it, else no access       | the other two spend; the wallet key returns from the 12 words | the other two spend |
| One key is stolen                                     | the thief spends once they have the device password | cannot spend alone                                            | cannot spend alone  |
| DFX is gone                                           | the device spends in any wallet software            | the wallet sheet and two keys spend in any coordinator        | the same            |

- A compromised app can show a wrong receive address. Only the check on the BitBox02 (RCV-5) finds that, and only when
  the user makes it. The Receive view says so.
- wallet-api stores the public keys of a registered wallet. It therefore knows every address, the balance and the
  history of that wallet, as it does for the DFX Web Wallet's own wallet. It cannot spend.

## 4. Specification

### 4.1 Switches and entry points

| Function                                      | Page               | App switch          | wallet-api feature                    |
| --------------------------------------------- | ------------------ | ------------------- | ------------------------------------- |
| Configuration A                               | `/wallet/hardware` | `hardwareWallets`   | `walletManagement`, `hardwareWallets` |
| Configurations B and C                        | `/wallet/ultra`    | `ultra`             | `ultra`                               |
| The receive address follows a payment at once | both               | `walletLiveUpdates` | `liveUpdates`                         |
| Passkey or password confirmation of a payment | both               | none                | `transactionPasskeyConfirmation`      |

- **SWI-1** No switch is added, in no repository.
- **SWI-2** The app offers a function only while its app switch is on and wallet-api reports its features as `true` in
  `features` of `GET /v1/wallet/config`, read with `isWalletFeatureEnabled`. A switch that is absent, not loaded or
  `false` is off.
- **SWI-3** Off stays what it is today: the route answers 404, the settings show no entry, no device SDK is loaded and
  no request is sent; the routes of wallet-api answer 403 `WalletFeatureDisabled`; a wallet registered while the
  feature was on stays synced and counted in the portfolio and the history.
- **SWI-4** The value of a switch in an environment is in `src/config/features/` of this repository and in
  `src/config/environments/` of wallet-api, and nowhere else.
- **SWI-5** `/wallet/ultra` keeps its two configurations with the DFX co-signer unchanged and adds B and C as
  configurations of own keys. Their views are steps of the page; no route is added.

### 4.2 Platforms and devices

- **PLT-1** A BitBox02 is offered where `src/hardware/platform-support.ts` offers it today: WebHID in Chromium-based
  desktop browsers. Elsewhere the page says why not. `bitbox02ConnectAuto` falls back to the BitBoxBridge where WebHID
  is missing; the bridge serves only the origins on its own list, so nothing here relies on it.
- **PLT-2** The lowest supported firmware is the lowest version whose simulator passes the device suite of section
  6.3. A device below it reads "Update the firmware of your BitBox02 in the BitBoxApp." and nothing is registered or
  signed. The firmware signs a message with a key below `m/48'` from version 9.27.1 on, which the proof of 4.4 needs.
- **PLT-3** A Ledger and a Trezor keep what `/wallet/hardware` does for them today. Their account shows the receive
  address of RCV-1 to RCV-4, which needs no device, and keeps today's check on the device.

### 4.3 Keys, descriptor and wallet sheet

| Key                                 | Path                                           |
| ----------------------------------- | ---------------------------------------------- |
| BitBox02 account of configuration A | `m/84'/coin'/account'`                         |
| BitBox02 key of configurations B, C | `m/48'/coin'/account'/2'`                      |
| Wallet key of configuration B       | `m/48'/coin'/0'/2'` of the DFX Web Wallet seed |

`coin` is 0 on `Bitcoin` and 1 on the test networks, as wallet-api's Ultra routes require.

- **KEY-1** The setup of a new wallet reads account 0 of each BitBox02. A take-over uses the paths its descriptor
  names.
- **KEY-2** The wallet key is derived by `@dfx.swiss/wallet` with BIP-32 from the BIP-39 seed of the open wallet, the
  same for every account kind. It comes from the seed and not from the passkey's PRF output, so an account without PRF
  has it as well and the 12 recovery words restore it in any coordinator. DFX holds no key of the wallet, so a key in
  the seed gives DFX no second one.
- **KEY-3** The path of KEY-2 is a new frozen derivation. The pull request that adds it enters it, with its
  known-answer vectors, in the frozen list of this repository (CONTRIBUTING.md, "Frozen derivations and formats"), of
  DFXswiss/wallet-api and of DFXswiss/packages.
- **KEY-4** The wallet is the descriptor
  `wsh(sortedmulti(2,[f1/48h/ch/a1h/2h]K1/<0;1>/*,[f2/48h/ch/a2h/2h]K2/<0;1>/*,[f3/48h/ch/a3h/2h]K3/<0;1>/*))#checksum`:
  native segwit P2WSH, keys sorted per address (BIP-67), chain 0 receive and chain 1 change. Its identity is its set
  of three keys, whatever their order.
- **KEY-5** A take-over accepts that descriptor as text, pasted, typed or scanned: with `<0;1>/*`, or with `/0/*` or
  `/1/*` (stored as `<0;1>/*`); with `h` or `'`; with or without its checksum, which is checked when present; white
  space is ignored. Anything else is refused with "Only a 2-of-3 native segwit multisig can be added:
  wsh(sortedmulti(2, …))."
- **KEY-6** Two keys of one set with the same master fingerprint are refused: "Two keys of this wallet belong to the
  same device."
- **KEY-7** The wallet sheet is the descriptor of KEY-4 with its checksum. The last step of a setup and the view of the
  wallet show it, copy it and save it as a text file. A setup ends only after the user confirms that the sheet is
  kept: without the public keys of the other two, two keys cannot rebuild the wallet.

### 4.4 Proof of possession

- **POP-1** A registration that can spend, a device account of A or a key set of B and C, is bound to a wallet account
  only with a signature by one of its keys over a challenge of wallet-api. Without it the registration is watch-only.
- **POP-2** The challenge is single-use, bound to the wallet account, the blockchain and the registration, and valid
  for five minutes. Its message is printable ASCII of at most 120 characters and names the DFX Web Wallet, the
  checksum of the descriptor and a random value, so the BitBox02 can show it.
- **POP-3** The signature is a Bitcoin signed message (the compact 65-byte form) of the P2WPKH key at
  `<account path>/0/0` of one key of the registration. wallet-api derives that public key from the registered account
  key and verifies the signature.
- **POP-4** In A the BitBox02 signs. In B the wallet key signs, without a device. In C the BitBox02 that is connected
  signs: at a setup the third one, at a take-over the one the user connects.
- **POP-5** A registration belongs to one wallet account at a time. A registration of the same key set or account key
  with a valid proof by another account moves it there, together with the ownership wallet-api keeps for its
  addresses; the prepared payments of the earlier account for it are released. That account no longer lists a key set
  and keeps a device account as watch-only. A registration without a valid proof never binds and never blocks one
  with a proof.

### 4.5 The receive address

- **RCV-1** The receive address of a wallet is the address of chain 0 at the first index after the highest index that
  has a transaction, 0 for a wallet without one. A transaction counts once the sync service has seen it, in the
  mempool or in a block.
- **RCV-2** wallet-api names it: `receiveIndex` and `receiveAddress` in the view of an Ultra wallet and of an `xpub`
  wallet (5.1). The index has no upper bound.
- **RCV-3** `@dfx.swiss/wallet` derives the address at `receiveIndex` from the registered public keys. The page shows
  an address only when it equals `receiveAddress`; otherwise it shows no address and "This wallet could not be loaded.
  Please try again."
- **RCV-4** The Receive view follows the live version of `passkey-live.ts` like every screen of the open wallet: it
  loads the wallet again on every event of wallet-api, every 60 seconds while the stream is down, and when the window
  gets the focus. A new `receiveIndex` replaces the address, its QR code and what Copy and Share hand on, and a line
  says "The previous address was used. This is your new address." Without live updates the view loads when it is
  opened and on "Reload data".
- **RCV-5** "Check on BitBox02" shows the same address on the device: for A the address of the account, for B and C
  the address of the registered multisig account. The page compares what the device returns with the address it
  shows; a difference reads "The device shows another address. Do not use this address."
- **RCV-6** Until RCV-5 was done for a wallet in this session, the Receive view says that only the check on the
  BitBox02 proves the address.
- **RCV-7** No view offers a second unused address: an address stays until it is used.

### 4.6 Configuration A: one BitBox02

- **HW-1 Add.** Connect the BitBox02 (pairing as today), read its account key, register it as an `xpub` wallet, then
  bind it with the proof of 4.4: the BitBox02 shows the message and the user confirms it. A wallet whose proof failed
  or was cancelled stays watch-only and offers "Confirm with your BitBox02" again.
- **HW-2 Overview.** Each device account shows its balance (confirmed and unconfirmed) and its history, as wallet-api
  answers them for the wallet.
- **HW-3 Receive.** Section 4.5.
- **HW-4 Send.** The form, the destination check, the fee choice and "Check the payment" are those of the DFX Web
  Wallet's own send. wallet-api prepares the payment from the coins of that device account with the derivations of its
  addresses. A `BitcoinSend` of `wallet-client.ts` with the device as its signer checks the prepared payment, runs the
  confirmation with the passkey or the password, hands it to the BitBox02, which shows the recipient, the amount and
  the fee, and submits the signed payment.
- **HW-5 Send needs the device of the account.** A connected BitBox02 whose account key is not the wallet's reads
  "This BitBox02 does not belong to this account." and signs nothing.
- **HW-6 Remove.** The wallet is removed with the wallet list's delete; wallet-api refuses it while a payment of the
  wallet is prepared or queued.

### 4.7 Configurations B and C: set up and take over

- **MS-1 Choose.** `/wallet/ultra` offers "Two BitBox02 and this wallet" (B), "Three BitBox02" (C) and "Add an
  existing multisig wallet".
- **MS-2 New wallet.** The user connects the BitBox02 one after the other; the page reads the master fingerprint and
  the key of KEY-1 of each and lists them. B takes two and adds the wallet key, C takes three. A BitBox02 that is
  already in the list reads "This BitBox02 is already part of the wallet. Connect another one."
- **MS-3 Register on the device.** A BitBox02 registers the multisig account when it is connected for a wallet that it
  does not hold yet: it shows the threshold and the three keys, and the user confirms. The page shows the same three
  keys to compare. The name it registers is `DFX Multisig <checksum>`, the checksum of the wallet sheet. In a setup
  this happens on the last BitBox02 while it is still connected; every other BitBox02 registers at its first use.
- **MS-4 Bind.** The page registers the descriptor at wallet-api with the proof of POP-4.
- **MS-5 Keep the sheet.** KEY-7 ends the setup.
- **MS-6 Take over.** The view shows the wallet key with its origin and Copy, so another coordinator can build a wallet
  that holds it. The user enters the descriptor (KEY-5). The page lists its three keys and marks the wallet key where
  it is one of them. With the wallet key in the set it binds at once; otherwise the user connects one BitBox02
  of the set, which registers the account when it does not hold it yet (MS-3) and signs the proof. A BitBox02 whose key
  is not in the set reads "This BitBox02 is not part of this wallet."
- **MS-7 A key of another maker** in a taken-over set is accepted: the wallet works with every two keys that are a
  BitBox02 or the wallet key.
- **MS-8 Limits.** wallet-api keeps its limit of five key sets per account and blockchain and answers its codes.

### 4.8 Configurations B and C: overview, receive, send, remove

- **MS-9 Overview.** Each wallet shows its balance, its history and its outgoing payments as wallet-api's account view
  answers them, and a queued payment of the account as the desk shows it.
- **MS-10 Receive.** Section 4.5. Any BitBox02 of the set makes the check of RCV-5.
- **MS-11 Prepare.** The form, the destination check and the fee choice are those of the DFX Web Wallet's own send.
  wallet-api prepares the payment (5.1). `@dfx.swiss/wallet` checks it before any key signs (5.2, PKG-4).
- **MS-12 Confirm.** "Check the payment" shows the recipient, the amount, the fee and its rate, the change, the time
  until which the payment can be signed, and "0 of 2 signatures". The confirmation with the passkey or the password
  runs once, before the first key signs.
- **MS-13 Sign.** In B the wallet key signs first, without a prompt of its own; then one BitBox02 signs. "Sign with two
  BitBox02 instead" leaves the wallet key out. In C two BitBox02 sign one after the other. The page finds the key of a
  connected BitBox02 by its fingerprint and its key; the BitBox02 shows the recipient, the amount and the fee. After
  each signature the page sends that one signed payment to `combine` and shows the count wallet-api answers.
- **MS-14 Two different keys.** A BitBox02 that has signed reads "This BitBox02 has already signed. Connect another
  one." and is not asked again.
- **MS-15 Submit.** With two signatures on every input the page submits with the confirmation of MS-12 and shows the
  result as the desk does.
- **MS-16 Lifetime.** A prepared multisig payment can be signed for 60 minutes. After that, and after a reload, which
  drops the signatures held in the tab, the page starts a new payment. A prepared payment that wallet-api still lists
  for the wallet is shown with "Discard", which cancels it; the page prepares no second one beside it.
- **MS-17 Remove.** "Remove from this account" deletes the registration at wallet-api, which refuses it while a
  payment of the wallet is prepared or queued. The coins stay where they are; adding the wallet again finds them.

### 4.9 Errors

Every refusal of wallet-api is read by its code and shown as the wallet shows refusals today
(`passkey-error-text.ts`). The device errors are those of `DEVICE_ERROR_TEXT` in `src/hardware/device-transport.ts`.
New sentences:

| Condition                                               | Sentence                                                                   |
| ------------------------------------------------------- | -------------------------------------------------------------------------- |
| Firmware below PLT-2                                    | Update the firmware of your BitBox02 in the BitBoxApp.                     |
| The BitBox02 is not a key of the wallet                 | This BitBox02 is not part of this wallet.                                  |
| The BitBox02 is another account than the device account | This BitBox02 does not belong to this account.                             |
| The same BitBox02 again in a setup                      | This BitBox02 is already part of the wallet. Connect another one.          |
| The same BitBox02 again while signing                   | This BitBox02 has already signed. Connect another one.                     |
| Two keys of one device                                  | Two keys of this wallet belong to the same device.                         |
| Not a supported descriptor                              | Only a 2-of-3 native segwit multisig can be added: wsh(sortedmulti(2, …)). |
| The prepared payment does not match the entry (PKG-4)   | This payment does not match what you entered. Nothing was signed.          |
| The prepared payment expired                            | The time to sign this payment is over. Nothing was sent.                   |
| The address differs (RCV-3, RCV-5)                      | The texts of RCV-3 and RCV-5.                                              |

## 5. What each part provides

### 5.1 wallet-api

Every route answers from the database of wallet-api only and within 100 ms (section 6.6). Every addition is additive:
an app that does not know a field or a route works as before.

- **API-1 Receive address of an Ultra wallet.** Each wallet of `POST /v1/wallet/ultra/:blockchain/account` carries
  `receiveIndex` and `receiveAddress` (RCV-1), absent until the wallet is scanned, and each row of `addresses` carries
  `chain` and `index`.
- **API-2 Receive address of an `xpub` wallet.** The `Wallet` of the wallet list carries `receive`,
  `{ index, address }`, by the same rule, absent while its addresses sync.
- **API-3 Proof for an Ultra key set.** `POST /v1/wallet/ultra/:blockchain/descriptor/challenge` `{ descriptor }`
  answers `{ challengeId, message, expiresAt }` (POP-2). `POST …/descriptor` takes
  `proof: { challengeId, fingerprint, signature }` and binds the key set when the signature verifies (POP-3). Without
  `proof` it stores the key set unbound: the account view lists it with `bound: false`, and `prepare` answers 409
  `ProofRequired`. A wrong or expired proof answers 400 `ProofInvalid`. A key set stored before this route existed is
  unbound.
- **API-4 Proof for a device account.** `POST /v1/wallet/wallets/:id/device/challenge` and
  `POST /v1/wallet/wallets/:id/device` `{ challengeId, signature }` do the same for an `xpub` wallet of script type
  `wpkh` whose account key has its origin. The `Wallet` then answers `readOnlyReason` null and
  `spendableScriptTypes` `["wpkh"]`.
- **API-5 Take-over.** POP-5, in one database transaction.
- **API-6 Payment of a device account.** `POST prepare` with `importId` of a bound `xpub` wallet and
  `bip32Derivation: true` spends the coins of that wallet only and carries the derivation of every input and of the
  change from the wallet's account key and the stored `chain` and `index`.
- **API-7 Change address.** The change of a payment of an Ultra wallet and of a device account is the first address of
  chain 1 without a transaction that no prepared payment that can still be submitted and no payment that is queued or
  broadcast uses.
- **API-8 Lifetime and listing.** A prepared payment of an Ultra wallet can be submitted for 60 minutes. The view of an
  Ultra wallet lists its prepared payments that can still be submitted as `prepared`,
  `[{ preparedId, expiresAt, destination, amount, fee }]`.
- **API-9 Inputs.** A prepared payment of an Ultra wallet has at most as many inputs as `combine` and `submit` verify
  within 100 ms; the figure comes from the measurement of 6.6 and stands beside `MAX_INPUTS`. More answers
  `TooManyInputs`.
- **API-10 Remove.** `POST /v1/wallet/ultra/:blockchain/descriptor/:id/delete` answers 204 and deletes the
  registration with its derived addresses; 409 `WalletPaymentPending` while a payment of it is prepared or queued; 404
  `DescriptorNotRegistered` for another account's id.
- **API-11 Stored.** wallet-api stores the binding of a registration (the account and that a proof bound it) and the
  open challenges. It stores no name and no signature of a payment that is not submitted.

### 5.2 DFX packages

- **PKG-1 Multisig module** in `@dfx.swiss/wallet`: reads the descriptor forms of KEY-5 for every network, answers
  the form of KEY-4 with its checksum, derives the address and the witness script of a chain and index, and finds the
  position of a key in the set.
- **PKG-2 Wallet key.** The derivation of KEY-2, its account key with origin for the descriptor, the signature of a
  multisig input (`SIGHASH_ALL`) and the signed message of POP-3. The private key stays in the key ring and is wiped
  with it.
- **PKG-3 BitBox02 signers** in `@dfx.swiss/wallet/hardware`: the signer of the single-key account also signs the
  message of POP-3. A multisig signer reads fingerprint and key, asks whether the account is registered and registers
  it (MS-3), shows an address of the registered account, signs a payment with the multisig script configuration, and
  signs the message of POP-3 with its key below `m/48'`.
- **PKG-4 Check before a signature.** No key signs before all of this holds for the prepared payment: the outputs are
  exactly the recipient with the amount the user entered and at most one change output; the change script is the
  wallet's own at the chain 1 index its derivation names; every input carries the previous transaction, whose output
  is the spent amount and the wallet's own script at the input's chain and index; the fee is the sum of the inputs
  less the outputs, equals the fee wallet-api named and stays within the bounds of the DFX Web Wallet's own send; every
  input signs `SIGHASH_ALL`; the transaction id is the prepared one.
- **PKG-5 Send of a multisig wallet.** One class beside `BitcoinSend` runs prepare, PKG-4, the gate of the transaction
  confirmation, the signers in turn, `combine` after each one, and `submit`. It takes only verified signatures from a
  signer's answer, releases the prepared payment when a step fails before the first signature, and carries
  `beforeSign` as `BitcoinSend` does.
- **PKG-6 Client types** in `@dfx.swiss/core` for API-1 to API-10.
- **PKG-7 The app adds nothing to these flows** (CONTRIBUTING.md, "Contracts with wallet-api and the DFX packages").

### 5.3 App

- **APP-1** `/wallet/hardware`: HW-1 to HW-6 on the existing page.
- **APP-2** `/wallet/ultra`: MS-1 to MS-17 as steps of the existing page, beside the two co-signer configurations.
- **APP-3** `src/hardware/`: the multisig signer of PKG-3 through `openDeviceTransport`, with the errors of 4.9. The
  module still loads only the hardware signers of `@dfx.swiss/wallet` and uses no network global;
  `src/__tests__/passkey-wallet-api-only.test.ts` names the new imports.
- **APP-4** Every send signs through `wallet-client.ts` and carries the transaction gate and `openSessionCheck`, for a
  passkey session and for an e-mail session (CONTRIBUTING.md, "A feature switch exists only once").
- **APP-5** No new place on the device: no key set, address, signature or prepared payment in a store, the URL or the
  history state.
- **APP-6** Every text is a translation key in every language of the app. The pages follow the navigation, overlay
  and colour rules of CONTRIBUTING.md and lead nowhere into the main app.
- **APP-7** Every changed screen and state has its baseline and its entry in `scripts/handbook/metadata.json`, each for
  a PRF session and a password session where they differ.

## 6. Tests

### 6.1 Rules

- Every function leaves its pull request with complete tests: 100 % of statements, branches, functions and lines of
  every file it touches, in this repository, in DFXswiss/packages (its coverage gate, without a new exemption) and in
  DFXswiss/wallet-api (the gate of `jest.sync.config.js`).
- A website function is covered only by a real test through the full-stack harness: the real app, front-api,
  wallet-api with its database and sync service, and the regtest chain. What is replaced lies outside the function: the
  USB connection and the device, by the firmware simulator of the maker.
- Every test of a switch runs both positions; every flow runs with a PRF session and a password session, the send also
  with an e-mail session.
- No test asserts a time bound (section 6.6).

### 6.2 Unit tests

| Repository          | What is proven                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DFXswiss/packages   | PKG-1 against known-answer vectors of descriptors, checksums and addresses for every network, the same vectors wallet-api's parser passes; PKG-2 against known-answer vectors of the derivation and of signatures; PKG-3 against a stand-in of `bitbox-api` for every call and every error; every refusal of PKG-4; every step and failure of PKG-5 |
| DFXswiss/wallet-api | API-1 to API-11 against a real database: the receive index for unused, used, mempool and out-of-order addresses; the proof with a valid, wrong, expired and reused challenge; the take-over; the change rule with live prepared and queued payments; the lifetime; removal; both positions of every feature                                         |
| DFXswiss/app        | every state of the views of 4.6 to 4.8, the feature read of SWI-2 with the switch on, off, absent and not loaded, every sentence of 4.9, RCV-3 with a differing address, RCV-4 with an event and without the stream                                                                                                                                 |

The address vectors are made with Bitcoin Core (`deriveaddresses`) and say so.

### 6.3 Full-stack tests with the BitBox02 simulator

- **Simulator.** The harness runs the firmware simulator the maker publishes with each firmware release
  (`bitbox02-multi-<version>-simulator…-linux-amd64`), pinned by URL and SHA-256 as the test list of `bitbox-api-rs`
  pins it. It is the device's firmware with a TCP socket in place of USB; it confirms every prompt and writes each
  screen it would show (title and text, address and amount, fee) to its output.
- **Three devices.** Three instances with three different seeds, one of them the simulator's published test seed,
  stand for three BitBox02, a fourth for a foreign device, and one instance of a firmware version below PLT-2 for the
  firmware refusal.
- **Connection.** The harness adds a relay that passes the 64-byte reports between a WebSocket and the socket of one
  instance, and a fixture that gives the page a `navigator.hid` whose single device talks to that relay. Everything
  above it is the product: `bitbox-api`, the signers, `src/hardware/`, the pages. The test plugs a device in and out
  by telling the relay which instance is connected, as a person does with one cable.
- **Runner.** The full-stack workflow runs on arm64; the simulator is an amd64 program and runs in its own container
  under emulation.
- **What a case asserts.** The address on the page, the address the device printed and the address Bitcoin Core derives
  from the descriptor (`deriveaddresses` of the harness's node) are equal. The recipient, the amount and the fee the
  device printed are those of the page. The node accepts and mines the submitted payment, and the recipient wallet of
  the node holds the amount.
- **Declared** in `docs/test-architecture.md` with what a green run does not prove (6.7).

### 6.4 Scenarios

The pull request that builds a scenario adds it to `docs/passkey-wallet-scenarios.md` under these IDs, with its case.

| ID         | Configuration | Scenario                                                                 | Expected                                                                                   |
| ---------- | ------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| PW-HW-001  | A             | add a BitBox02 and confirm the proof                                     | the account is listed and can send                                                         |
| PW-HW-002  | A             | the proof is not given                                                   | the account is watch-only and offers the confirmation again                                |
| PW-HW-003  | A             | receive on a new account                                                 | index 0; page, device and node agree                                                       |
| PW-HW-004  | A             | pay the shown address while Receive is open                              | the next address replaces it without a reload, with the line of RCV-4                      |
| PW-HW-005  | A             | pay the shown address while the page is closed, then open Receive        | the next address                                                                           |
| PW-HW-006  | A             | send an amount, and send all                                             | the device prints recipient, amount and fee; the node mines it; the change is the wallet's |
| PW-HW-007  | A             | send with another BitBox02 connected                                     | the sentence of HW-5; nothing signed                                                       |
| PW-HW-008  | A             | unplug the device while it signs                                         | the device error; nothing sent; the payment is released                                    |
| PW-HW-009  | A             | remove the account, and remove it while a payment is queued              | removed; refused                                                                           |
| PW-HW-010  | A             | add the same BitBox02 in a second wallet account with its proof          | the binding moves; in the first wallet account the account is watch-only again             |
| PW-HW-011  | A             | a BitBox02 with a firmware below PLT-2                                   | the firmware sentence; nothing registered                                                  |
| PW-HW-012  | A             | pay the shown address of a Trezor account (Trezor Suite stand-in)        | the next address replaces it                                                               |
| PW-MS-001  | C             | set up with three BitBox02                                               | bound; the sheet is shown and confirmed; the third device printed the three keys           |
| PW-MS-002  | B             | set up with two BitBox02 and the wallet                                  | bound by the wallet key without a device prompt for the proof                              |
| PW-MS-003  | B, C          | connect the same BitBox02 twice in a setup                               | the sentence of MS-2                                                                       |
| PW-MS-004  | C             | take over a wallet that the node watched and that was paid before        | the same addresses, balance and history as the node; nothing moved                         |
| PW-MS-005  | B             | take over a descriptor that holds the wallet key                         | bound at once                                                                              |
| PW-MS-006  | B, C          | take over with every form of KEY-5 and with every refusal                | accepted, or the sentence of KEY-5                                                         |
| PW-MS-007  | C             | take over with a BitBox02 that is not in the set                         | the sentence of MS-6; not bound                                                            |
| PW-MS-008  | B, C          | receive on a new wallet and check on each BitBox02                       | index 0; page, each device and node agree; the first use registers the account             |
| PW-MS-009  | B, C          | pay the shown address while Receive is open, three times in a row        | each payment brings the next address without a reload                                      |
| PW-MS-010  | B, C          | pay an address beyond the receive index from the node                    | the receive address is the one after the highest used index                                |
| PW-MS-011  | C             | send with each of the three pairs of BitBox02                            | each device prints recipient, amount and fee; the node mines it                            |
| PW-MS-012  | B             | send with the wallet and a BitBox02, and with both BitBox02              | one device prompt, and two; the node mines both                                            |
| PW-MS-013  | B, C          | sign twice with the same BitBox02                                        | the sentence of MS-14; one signature counted                                               |
| PW-MS-014  | B, C          | sign with a BitBox02 that is not in the set                              | the sentence of MS-6; nothing signed                                                       |
| PW-MS-015  | B, C          | reload after the first signature                                         | the prepared payment is offered with Discard; a new payment signs and is mined             |
| PW-MS-016  | B, C          | let a prepared payment expire                                            | the expiry sentence; the coins are free again                                              |
| PW-MS-017  | B, C          | two payments one after the other                                         | the second uses another change address than the first                                      |
| PW-MS-018  | B, C          | send while a payment of the account is queued                            | the notice of the queued payment; nothing prepared                                         |
| PW-MS-019  | B, C          | wallet-api's transaction confirmation on: cancel it, confirm it; and off | nothing signed; submitted with the confirmation; submitted without a prompt                |
| PW-MS-020  | B, C          | the same flows with a password session and an e-mail session             | the same result with the password prompt                                                   |
| PW-MS-021  | B, C          | take over the key set in a second wallet account with a proof            | it moves; the first account no longer lists it                                             |
| PW-MS-022  | B, C          | register a key set without a proof from another account                  | the holder still binds it                                                                  |
| PW-MS-023  | B, C          | remove the wallet, and remove it while a payment is prepared             | removed; refused                                                                           |
| PW-MS-024  | B             | spend the wallet's coins with the node from the sheet and two keys       | the node signs and mines without wallet-api                                                |
| PW-OFF-012 | A             | `walletManagement` or `hardwareWallets` of wallet-api off                | the page offers no account and sends no request of 5.1                                     |
| PW-OFF-013 | B, C          | `ultra` of wallet-api off while the app switch is on                     | the page offers no own-key configuration and sends no Ultra request                        |

In PW-MS-024 the two keys are the wallet key, derived from the exported recovery words, and the key of the simulator's
published test seed.

### 6.5 Live checks

The checks that run against a deployed environment (`e2e-stack/playwright.environments.config.ts`,
`docs/test-environments.md`) get two shared spec files. Which environment runs them is one line each in
`e2e-stack/test-environments.json`.

- **`shared/wallet-own-keys-pages.spec.ts`** reads only and needs no data: it loads `GET /v1/wallet/config` and checks
  that `/wallet/hardware` and `/wallet/ultra` do what SWI-2 and SWI-3 say for the state the environment reports. It
  meets the four criteria of `docs/test-environments.md` for every environment.
- **`shared/wallet-own-keys.spec.ts`** opens a fresh passkey wallet as `shared/wallet-sell.spec.ts` does and is
  skipped, before it creates the wallet, where the app switch `ultra` or wallet-api's feature `ultra` is off. It reads
  the wallet key from the take-over view, builds a descriptor from it and two public test keys with different
  fingerprints kept in the repository, takes it over (bound by the wallet key, no device), checks that the receive
  address is the address of index 0 that the spec derives itself from the descriptor, opens the wallet sheet, and
  removes the wallet again in every outcome. It writes, so it qualifies for the development environment only, with
  one entry in `e2e-stack/allowed-requests.json` for each of its four writes: the challenge, the registration, the
  account view and the removal.

No live check holds a device or a private key, and none pays.

### 6.6 Response times

- Every route of 5.1 is measured at a volume like production's and has its row in wallet-api's list of response
  times; a request over 100 ms is a defect there and is repaired.
- `/wallet/hardware` and `/wallet/ultra` are measured as `docs/100-ms-rule.md` says; a figure over the bound is entered
  in `docs/100-ms-inventory.md`.
- A prompt on a device is no request and has no bound.

### 6.7 What the tests do not prove

- A USB cable, the WebHID implementation of a browser and a hardware BitBox02: the simulator has none of them.
- A refusal typed on the device: the simulator confirms every prompt. The unit tests of PKG-3 cover the refusal the
  SDK reports.
- A payment that arrives on a deployed environment: the live checks cannot pay, so the change of the receive address
  after a payment is proven in the harness only.
- Another maker's device in a taken-over set, and a coordinator other than Bitcoin Core for PW-MS-024.

## 7. Delivery

Each pull request is mergeable and deployable alone, behind the switches of 4.1; none waits for another repository.
The app follows what wallet-api signals, and wallet-api changes only additively.

| Step | Repository          | Content                                                                         | Scenarios it makes runnable  |
| ---- | ------------------- | ------------------------------------------------------------------------------- | ---------------------------- |
| 1    | DFXswiss/app        | harness: simulator instances, relay, `navigator.hid` fixture, the proofs of 8.2 | the BitBox02 on today's page |
| 2    | DFXswiss/wallet-api | API-2, API-4 to API-7 and API-11 for a device account                           |                              |
| 3    | DFXswiss/packages   | the signed message of PKG-3 for the single-key signer, its client types         |                              |
| 4    | DFXswiss/app        | APP-1                                                                           | PW-HW-001 to 012, PW-OFF-012 |
| 5    | DFXswiss/wallet-api | API-1, API-3, API-5, API-7 to API-11 for a key set                              |                              |
| 6    | DFXswiss/packages   | PKG-1 to PKG-6                                                                  |                              |
| 7    | DFXswiss/app        | APP-2 to APP-7: C first, then B                                                 | PW-MS-001 to 024, PW-OFF-013 |
| 8    | DFXswiss/app        | the live checks of 6.5                                                          |                              |

Switching a feature on in an environment is no part of the delivery: it is a pull request of its own that changes
only its switch lines, on a person's order.

## 8. Decisions and proofs

### 8.1 Decisions of this specification

1. B and C are configurations of `/wallet/ultra` behind `ultra`; A stays on `/wallet/hardware`. No switch is added.
2. The wallet key of B comes from the seed (KEY-2), not from the passkey's PRF output.
3. A registration that can spend needs a proof by a key, and a later proof moves it (4.4).
4. The receive address is the first after the highest used index, named by wallet-api and derived again on the device
   (4.5).
5. Signatures of a payment live in the tab until it is submitted; a prepared multisig payment lives 60 minutes
   (MS-16).
6. The account is registered on a BitBox02 at its first use, under a name made from the checksum (MS-3).
7. Two keys with one fingerprint are refused (KEY-6).
8. Multisig, and sending from a device account, are for the BitBox02 only (section 1).

### 8.2 Proofs before anything is built on them

Step 1 of section 7 proves each of these in the harness, with `bitbox-api` on a page of the harness where the product
has no code for it yet. Where one fails, the work stops there and the finding goes to the owner with the alternatives;
nothing is built on an assumption.

| Proof                                                                                    | Passed when                                                               |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The `navigator.hid` fixture and the relay connect the page's `bitbox-api` to a simulator | today's `/wallet/hardware` pairs and reads the account key of a simulator |
| Three simulator instances hold three different seeds                                     | their master fingerprints differ                                          |
| The firmware signs the message of POP-3 with the key at `m/48'/coin'/account'/2'/0/0`    | a verification against the key derived from the account key accepts it    |
| The firmware registers the account of KEY-4 and signs its payment on regtest             | Bitcoin Core accepts a payment signed by two instances                    |
| The amd64 simulator runs under emulation on the arm64 runner within the time of a case   | a full run of the device cases ends green there                           |
